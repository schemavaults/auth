import {
  DEFAULT_ORGANIZATION_MEMBERSHIP_VISIBILITY,
  type ResourceOwnership,
} from "@schemavaults/app-definitions";
import { requireAuth } from "@schemavaults/openapi-operations";
import { defineOperation } from "@/lib/api/context";
import { sessionSchemes } from "@/lib/api/auth-schemes";
import { ApiServerCreationRequest, CreateApiServerResponse } from "@/lib/api/domain-schemas/apis";
import { ErrorResponse, sessionErrorResponses, validationErrorResponse } from "@/lib/api/schemas";
import { API_TAGS } from "@/lib/api/tags";
import { registerApiServerWithDomains, type RegisteredApiServerDomains } from "@/lib/auth-db/apis";
import captureServerException from "@/lib/captureServerException";
import { ConflictError } from "@/lib/error/ConflictError";
import { resolveRequestedOwnershipForCreation } from "@/lib/ownership/requested-ownership";

const ROUTE = "/api/apis";

export const createApiServer = defineOperation({
  method: "post",
  path: ROUTE,
  summary: "Register an API server",
  description:
    "Registers a new API server (resource server). The body's ownership fields decide who owns it: platform (administrators only), an organization the caller owns/administers, or the caller's own account (when user-owned resources are enabled). `hardcoded` must be false; `created_at`/`created_by` are set by the server. Every API server starts with the `owning_organization` membership visibility: a body asking for any other value is refused with 400, since widening it is a platform administrator's decision made afterwards with `PUT /api/apis/{api_server_id}/organization-membership-visibility`. Likewise every API server starts without delegated tokens (`accept_delegated_tokens: true` is refused with 400); its managers turn them on afterwards with `PUT /api/apis/{api_server_id}/delegated-token-policy`. The optional `initial_domains` (http(s) base URLs, each in one app environment) are registered in the same transaction as the API server: if any is refused, nothing is created. Domain verification is required after creation: every domain starts unverified, and the response's `domain_verifications` name the DNS TXT record that verifies each one (publish it, then call `POST /api/apis/{api_server_id}/domains/{api_server_domain_ref_id}/verify`; hosts DNS cannot verify, such as localhost or IP literals, only a platform administrator can attest). Until then another API server's verified registration of the same domain takes precedence, and unverified domains stop resolving RFC 8707 resource URLs once the `require_api_server_domain_verification` server setting is on.",
  tags: [API_TAGS.apis],
  auth: requireAuth({
    schemes: sessionSchemes,
    notes:
      "Platform-owned API servers: administrators only. Organization-owned: organization owners/admins. User-owned: any user when the `allow_user_owned_resource_creation` setting is on.",
  }),
  request: {
    body: {
      lenientContentType: true,
      schema: ApiServerCreationRequest,
      description:
        "The API server to register (`hardcoded` must be `false`) plus optional initial domains. `created_at`/`created_by` and the ownership are derived from the server's clock, the caller and the requested owner fields.",
    },
  },
  responses: {
    200: {
      description:
        "The API server was registered, with its initial domains (unverified: see `domain_verifications`)",
      schema: CreateApiServerResponse,
    },
    // 400: the body failed validation (including an initial domain that is not
    // an http(s) base URL, or one listed twice for an environment), declares a
    // hardcoded API server, asks for a non-default organization membership
    // visibility or for delegated tokens, or names an invalid owner
    ...validationErrorResponse,
    ...sessionErrorResponses,
    409: {
      description:
        "An API server with that id already exists (its domains are left untouched), or the id is reserved by the platform",
      schema: ErrorResponse,
    },
    500: { description: "Failed to register the API server", schema: ErrorResponse },
  },
  handler: async (ctx) => {
    const user = ctx.auth.user;
    const { db, redis, environment } = ctx.context;
    if (environment === "development") {
      console.log("[/api/apis] POST request received");
    }

    const newResource = ctx.body;
    // Hardcoded API server definitions may not be dynamically created at this endpoint.
    if (typeof newResource.hardcoded !== "boolean" || newResource.hardcoded) {
      return ctx.json(400, {
        success: false,
        message: "Failed to parse new API server details from request body",
      });
    }

    // The organization membership visibility is a platform grant, set only
    // by administrators through its own endpoint. Refused here rather than
    // dropped, for administrators too, so that no creation path can ever
    // carry it.
    if (
      newResource.organization_membership_visibility !== undefined &&
      newResource.organization_membership_visibility !== DEFAULT_ORGANIZATION_MEMBERSHIP_VISIBILITY
    ) {
      return ctx.json(400, {
        success: false,
        message: `New API servers always start with the '${DEFAULT_ORGANIZATION_MEMBERSHIP_VISIBILITY}' organization membership visibility; platform administrators change it with PUT /api/apis/{api_server_id}/organization-membership-visibility`,
      });
    }

    // Delegated tokens are a decision about the running resource server
    // (older SDKs reject tokens carrying `act`), made by its managers with
    // the dedicated endpoint once it is ready. Refused here rather than
    // silently dropped: the registry never writes the column at creation.
    if (newResource.accept_delegated_tokens === true) {
      return ctx.json(400, {
        success: false,
        message:
          "New API servers always start without delegated tokens; their managers turn them on with PUT /api/apis/{api_server_id}/delegated-token-policy once the resource server accepts them",
      });
    }

    // Who will own the new API server (platform / organization / user),
    // and is the caller allowed to create API servers for that owner?
    let ownership: ResourceOwnership;
    try {
      const resolved = await resolveRequestedOwnershipForCreation(db, user, newResource, redis.client);
      if (!resolved.ok) {
        return ctx.json(resolved.status, { success: false, message: resolved.message });
      }
      ownership = resolved.ownership;
    } catch (e: unknown) {
      await captureServerException(db, e, {
        op_name: "POST_api_creation_handler.resolveRequestedOwnership",
        route: ROUTE,
        uid: user.uid,
        context: { api_server_id: newResource.api_server_id },
      });
      return ctx.json(500, { success: false, message: "Failed to resolve who should own the new API server" });
    }

    // The API server row and its initial domains are written in one
    // transaction: if any is refused, nothing is created.
    let registered: RegisteredApiServerDomains;
    try {
      registered = await registerApiServerWithDomains(db, {
        api_server: {
          api_server_id: newResource.api_server_id,
          api_server_name: newResource.api_server_name,
          api_server_description: newResource.api_server_description,
          publicly_listed: newResource.public satisfies boolean,
          ownership,
          created_by: user.uid,
        },
        initial_domains: newResource.initial_domains,
      });
    } catch (e: unknown) {
      if (e instanceof ConflictError) {
        return ctx.json(409, { success: false, message: e.message });
      }
      await captureServerException(db, e, {
        op_name: "POST_api_creation_handler.registerApiServer",
        route: ROUTE,
        uid: user.uid,
        context: {
          api_server_id: newResource.api_server_id,
          ownership,
          initial_domain_count: newResource.initial_domains?.length ?? 0,
        },
      });
      return ctx.json(500, { success: false, message: "Failed to create new API server" });
    }

    return ctx.json(200, {
      success: true,
      message:
        registered.domains.length > 0
          ? "Successfully created new API server; verify the ownership of its domains"
          : "Successfully created new API server",
      resource_id: newResource.api_server_id,
      domains: registered.domains,
      domain_verifications: registered.domain_verifications,
    });
  },
});
