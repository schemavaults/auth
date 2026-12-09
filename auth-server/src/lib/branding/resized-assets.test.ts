import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  getResizedCustomBrandingAsset,
  getResizedDefaultBrandingAsset,
} from "./resized-assets";
import type { DefaultBrandingAsset } from "./default-assets";
import type { BrandingAssetContent } from "@/lib/auth-db/branding";

// Reads the width/height from a PNG's IHDR chunk.
function pngDimensions(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(1, 4).toString("ascii")).toBe("PNG");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

async function loadDefaultIcon(): Promise<DefaultBrandingAsset> {
  const bytes = await readFile(
    join(import.meta.dir, "../../../public/branding-defaults/icon.png"),
  );
  return {
    bytes,
    contentType: "image/png",
    contentHash: createHash("sha256").update(bytes).digest("hex"),
  };
}

describe("resized branding assets", () => {
  test("downscales a PNG with sharp", async () => {
    const icon = await loadDefaultIcon();
    const original = pngDimensions(icon.bytes);
    expect(original.width).toBeGreaterThan(64);

    const resized = await getResizedDefaultBrandingAsset("icon", icon, 64);
    expect(resized).not.toBeNull();
    const { width, height } = pngDimensions(resized as Buffer);
    expect(Math.max(width, height)).toBe(64);
  });

  test("does not resize content types other than PNG, JPEG and WebP", async () => {
    const bytes = Buffer.from("not an image");
    const favicon: BrandingAssetContent = {
      key: "favicon",
      contentType: "image/x-icon",
      contentBase64: bytes.toString("base64"),
      contentHash: "0".repeat(64),
      sizeBytes: bytes.length,
      updatedAt: 0,
    };
    const resized = await getResizedCustomBrandingAsset(favicon, 64);
    expect(resized).toBeNull();
  });
});
