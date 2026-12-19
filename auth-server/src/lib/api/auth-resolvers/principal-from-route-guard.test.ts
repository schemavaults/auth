import { describe, expect, mock, test } from "bun:test";
import type { UserData } from "@schemavaults/auth-common";
import type { TokenActor } from "@schemavaults/auth-server-sdk";
import { OperationError } from "@schemavaults/openapi-operations";
import type { AuthServerApiContext } from "../context";

mock.module("server-only", () => ({}));

const { principalFromRouteGuard, toPrincipalActor } = await import("./principal-from-route-guard");

const USER = {
  uid: "6f1c1f4e-8a39-4c43-9b3e-2f0d6a1d6a10",
  email: "user@example.com",
  admin: false,
  disabled: false,
} as unknown as UserData;

const AGENT: TokenActor = {
  uid: "0b6a1c1e-7f0e-4c43-9a4e-6d1b0a6c9f11",
  sub: "schemavaults-auth|0b6a1c1e-7f0e-4c43-9a4e-6d1b0a6c9f11",
  client_id: "notes-agents",
  prior_actor: null,
};

const CONTEXT = { db: {} } as unknown as AuthServerApiContext;

function thrown(run: () => unknown): OperationError {
  try {
    run();
  } catch (e: unknown) {
    if (e instanceof OperationError) return e;
    throw e;
  }
  throw new Error("expected an OperationError");
}

describe("principalFromRouteGuard", () => {
  test("a guard without a user resolves nobody", () => {
    expect(principalFromRouteGuard(CONTEXT, "bearer", { user: null, scope: null })).toBeNull();
  });

  test("a revoked token fails the request with 401", () => {
    expect(thrown(() => principalFromRouteGuard(CONTEXT, "bearer", { user: null, scope: null, revoked: true })).status).toBe(401);
  });

  test("a disabled account is refused with 403", () => {
    const disabled = { ...USER, disabled: true } as UserData;
    expect(thrown(() => principalFromRouteGuard(CONTEXT, "bearer", { user: disabled, scope: null })).status).toBe(403);
  });

  test("the user's own token yields a principal without an actor", () => {
    const principal = principalFromRouteGuard(CONTEXT, "bearer", { user: USER, scope: "openid", actor: null });
    expect(principal).toMatchObject({ scheme: "bearer", user: USER, isAdmin: false, scope: "openid" });
    expect(principal).not.toHaveProperty("actor");
  });

  test("a delegated token's actor is on the principal, so delegatedCallers: refused can apply", () => {
    const principal = principalFromRouteGuard(CONTEXT, "bearer", { user: USER, scope: null, actor: AGENT });
    expect(principal?.actor).toEqual({ sub: AGENT.sub, clientId: "notes-agents" });
  });
});

describe("toPrincipalActor", () => {
  test("maps the current actor and keeps prior actors nested", () => {
    expect(toPrincipalActor({ ...AGENT, prior_actor: { ...AGENT, client_id: null, prior_actor: null } })).toEqual({
      sub: AGENT.sub,
      clientId: "notes-agents",
      actor: { sub: AGENT.sub },
    });
  });
});
