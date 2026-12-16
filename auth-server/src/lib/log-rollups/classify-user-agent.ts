/**
 * Coarse, version-free labels for a `User-Agent` header, kept in place of
 * the header itself in the log rollups: a full user agent string (with its
 * versions, build numbers and extensions) can single a person out; a
 * browser family, an OS family and a device class cannot. Client-safe, no
 * dependencies.
 */
export type BrowserFamily = "chrome" | "edge" | "firefox" | "safari" | "opera" | "samsung" | "bot" | "other" | "none";
export type OsFamily = "windows" | "macos" | "ios" | "android" | "linux" | "chromeos" | "other" | "none";
export type DeviceClass = "desktop" | "mobile" | "tablet" | "bot" | "other" | "none";

export interface UserAgentClass {
  browser: BrowserFamily;
  os: OsFamily;
  device: DeviceClass;
}

const BOT_PATTERN =
  /bot\b|crawler|spider|crawling|headless|curl\/|wget\/|python-requests|python-urllib|httpx|axios\/|node-fetch|undici|okhttp|go-http-client|java\/|postmanruntime|insomnia/i;

function classifyBrowser(ua: string): BrowserFamily {
  if (/SamsungBrowser\//.test(ua)) return "samsung";
  if (/\bEdg(e|A|iOS)?\//.test(ua)) return "edge";
  if (/\bOPR\/|\bOpera\b/.test(ua)) return "opera";
  if (/\bFirefox\/|\bFxiOS\//.test(ua)) return "firefox";
  if (/\bChrome\/|\bCriOS\/|\bChromium\//.test(ua)) return "chrome";
  if (/\bSafari\//.test(ua) && /\bVersion\//.test(ua)) return "safari";
  if (/AppleWebKit\//.test(ua) && /\b(iPhone|iPad|iPod)\b/.test(ua)) return "safari";
  return "other";
}

function classifyOs(ua: string): OsFamily {
  if (/\b(iPhone|iPad|iPod)\b/.test(ua)) return "ios";
  if (/\bAndroid\b/.test(ua)) return "android";
  if (/\bCrOS\b/.test(ua)) return "chromeos";
  if (/\bWindows\b/.test(ua)) return "windows";
  if (/\bMac OS X\b|\bMacintosh\b/.test(ua)) return "macos";
  if (/\bLinux\b|\bX11\b/.test(ua)) return "linux";
  return "other";
}

function classifyDevice(ua: string, os: OsFamily): DeviceClass {
  if (/\biPad\b|\bTablet\b/.test(ua)) return "tablet";
  if (os === "android") return /\bMobile\b/.test(ua) ? "mobile" : "tablet";
  if (/\b(iPhone|iPod)\b|\bMobile\b/.test(ua)) return "mobile";
  if (os === "windows" || os === "macos" || os === "linux" || os === "chromeos") return "desktop";
  return "other";
}

/** Classifies a `User-Agent` header; `none` for a missing or blank one. */
export function classifyUserAgent(userAgent: string | null | undefined): UserAgentClass {
  const ua: string = typeof userAgent === "string" ? userAgent.trim() : "";
  if (ua === "") return { browser: "none", os: "none", device: "none" };
  if (BOT_PATTERN.test(ua)) return { browser: "bot", os: classifyOs(ua), device: "bot" };
  const os: OsFamily = classifyOs(ua);
  return { browser: classifyBrowser(ua), os, device: classifyDevice(ua, os) };
}

export default classifyUserAgent;
