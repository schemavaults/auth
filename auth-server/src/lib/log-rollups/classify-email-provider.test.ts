import { describe, expect, test } from "bun:test";
import { classifyEmailProvider } from "./classify-email-provider";

describe("classifyEmailProvider", () => {
  test("names the large providers", () => {
    expect(classifyEmailProvider("someone@gmail.com")).toBe("gmail");
    expect(classifyEmailProvider("Someone@GoogleMail.COM")).toBe("gmail");
    expect(classifyEmailProvider("a@hotmail.ca")).toBe("outlook");
    expect(classifyEmailProvider("a@icloud.com")).toBe("icloud");
    expect(classifyEmailProvider("a@proton.me")).toBe("proton");
  });

  test("never names any other domain", () => {
    expect(classifyEmailProvider("alex@their-own-name.ca")).toBe("other");
    expect(classifyEmailProvider("dev@schemavaults.com")).toBe("other");
  });

  test("is none without a usable address", () => {
    expect(classifyEmailProvider(null)).toBe("none");
    expect(classifyEmailProvider("no-at-sign")).toBe("none");
    expect(classifyEmailProvider("trailing@")).toBe("none");
  });
});
