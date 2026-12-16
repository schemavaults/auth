import { describe, expect, test } from "bun:test";
import { classifyUserAgent } from "./classify-user-agent";

describe("classifyUserAgent", () => {
  test("labels common browsers by family, OS and device, with no version", () => {
    expect(
      classifyUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      ),
    ).toEqual({ browser: "chrome", os: "macos", device: "desktop" });
    expect(
      classifyUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      ),
    ).toEqual({ browser: "safari", os: "ios", device: "mobile" });
    expect(
      classifyUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0"),
    ).toEqual({ browser: "firefox", os: "windows", device: "desktop" });
    expect(
      classifyUserAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      ),
    ).toEqual({ browser: "edge", os: "windows", device: "desktop" });
    expect(
      classifyUserAgent(
        "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
      ),
    ).toEqual({ browser: "samsung", os: "android", device: "mobile" });
    expect(
      classifyUserAgent(
        "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
      ),
    ).toEqual({ browser: "safari", os: "ios", device: "tablet" });
  });

  test("labels scripts and crawlers as bots", () => {
    expect(classifyUserAgent("curl/8.5.0").device).toBe("bot");
    expect(classifyUserAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)").browser).toBe("bot");
  });

  test("labels a missing user agent none, and an unknown one other", () => {
    expect(classifyUserAgent(null)).toEqual({ browser: "none", os: "none", device: "none" });
    expect(classifyUserAgent("   ")).toEqual({ browser: "none", os: "none", device: "none" });
    expect(classifyUserAgent("SchemaVaultsCLI")).toEqual({ browser: "other", os: "other", device: "other" });
  });
});
