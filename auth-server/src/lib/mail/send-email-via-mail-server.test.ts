import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";
import type { RedisCache } from "@/lib/redis";
import type { ISpoofSuperuserTokenOpts } from "@/lib/spoofSuperuserAccessToken";

const MAIL_API_SERVER_ID = "schemavaults-mail" as const;
const MAIL_SERVER_URL = "https://mail.example.test" as const;
const SPOOFED_TOKEN = "spoofed-superuser-access-token" as const;

// Stand-ins for everything that needs a database: the mail server's id and
// URL, and the superuser token (whose options are recorded).
const spoofCalls: ISpoofSuperuserTokenOpts[] = [];
mock.module("@/lib/spoofSuperuserAccessToken", () => ({
  default: async (opts: ISpoofSuperuserTokenOpts) => {
    spoofCalls.push(opts);
    return { token: SPOOFED_TOKEN };
  },
}));
mock.module("./resolve-mail-server-id", () => ({
  default: async () => MAIL_API_SERVER_ID,
}));
mock.module("./resolve-mail-server-url", () => ({
  default: async () => MAIL_SERVER_URL,
}));

interface RecordedRequest {
  url: string;
  authorization: string | null;
}

const originalFetch = globalThis.fetch;
let requests: RecordedRequest[] = [];

beforeEach(() => {
  spoofCalls.length = 0;
  requests = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({
      url: String(input),
      authorization: new Headers(init?.headers).get("Authorization"),
    });
    return Response.json({ success: true }, { status: 200 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

async function send(): Promise<void> {
  const { sendEmailViaMailServer } = await import("./send-email-via-mail-server");
  await sendEmailViaMailServer(
    {
      to: "someone@example.com",
      subject: "Hello",
      message: { text: "Hello there", html: "<p>Hello there</p>" },
    },
    {} as Kysely<AuthDatabase>,
    { client: {} } as unknown as RedisCache,
    // Not a debug environment, so the email is not logged.
    "production",
  );
}

describe("sendEmailViaMailServer", () => {
  test("presents a superuser token for the mail server holding its `mail:send` scope", async () => {
    await send();

    expect(spoofCalls).toHaveLength(1);
    expect(spoofCalls[0]?.audience_id).toBe(MAIL_API_SERVER_ID);
    // The mail server's /api/send requires `mail:send` of every access
    // token, administrators' included.
    expect(spoofCalls[0]?.scope).toBe("mail:send");

    expect(requests).toEqual([
      { url: `${MAIL_SERVER_URL}/api/send`, authorization: `Bearer ${SPOOFED_TOKEN}` },
    ]);
  });
});
