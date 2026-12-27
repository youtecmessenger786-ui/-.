import type { IdentifyResult, Product, ProductMatch } from "../types";
import {
  getOnDeviceGeminiStatus,
  identifyWithOnDeviceGemini,
} from "./onDeviceGemini";
import {
  describeProductLocally,
  matchProductsLocally,
} from "./visualMatch";

export interface PhotoMatchCandidate {
  product: Product;
  match: ProductMatch;
}

export function formatShortSellerText(name: string, description?: string): string {
  const cleanName = (name || "")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/^(на фото|изображение|сгенерированное[^:.,]*[:.,]?)\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const base = cleanName || (description || "").split(/[.,;:\n]/)[0].trim();
  if (!base) return "";
  if (base.length <= 48) return base;
  const shortened = base.slice(0, 48).replace(/\s+\S*$/, "").trim();
  return shortened || base.slice(0, 48).trim();
}

export async function describePhotoInline(
  imageDataUrl: string,
  existingName: string,
  catalog: Product[]
): Promise<string> {
  const detectedMime =
    imageDataUrl.match(/^data:([^;]+);base64,/)?.[1] || "image/jpeg";

  try {
    const deviceStatus = await getOnDeviceGeminiStatus();
    if (
      deviceStatus === "available" ||
      deviceStatus === "downloadable" ||
      deviceStatus === "downloading"
    ) {
      const deviceResult = await identifyWithOnDeviceGemini(imageDataUrl, [], {
        allowDownload: true,
        existingName,
      });
      if (deviceResult) {
        const text = formatShortSellerText(
          deviceResult.detectedName,
          deviceResult.detectedDescription
        );
        if (text) return text;
      }
    }

    if (typeof navigator !== "undefined" && navigator.onLine) {
      const res = await fetch("/api/identify-product", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: imageDataUrl,
          mimeType: detectedMime,
          existingName,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as IdentifyResult;
        const text = formatShortSellerText(
          data.detectedName,
          data.detectedDescription
        );
        if (text) return text;
      }
    }
  } catch {
    // fall through to local description
  }

  const local = await describeProductLocally(imageDataUrl, existingName, catalog);
  return formatShortSellerText(local.name, local.description);
}

export async function identifyPhotoWithCatalog(
  imageDataUrl: string,
  existingName: string,
  catalog: Product[]
): Promise<{
  text: string;
  matchedProduct: Product | null;
  candidates: PhotoMatchCandidate[];
}> {
  const detectedMime =
    imageDataUrl.match(/^data:([^;]+);base64,/)?.[1] || "image/jpeg";
  const byId = new Map(catalog.map((p) => [p.id, p]));
  let candidates: PhotoMatchCandidate[] = [];
  let matchedProduct: Product | null = null;

  // 1. Compare actual image pixels against every product photo on the store FIRST.
  // Text-only AI cannot see store photos and may guess wrong matches by color words.
  try {
    const localResult = await matchProductsLocally(imageDataUrl, catalog);
    candidates = localResult.matches
      .map((match) => {
        const product = byId.get(match.productId);
        return product ? { product, match } : null;
      })
      .filter((item): item is PhotoMatchCandidate => item !== null);

    const top = candidates[0];
    const second = candidates[1];
    const isClearSingleMatch =
      Boolean(top) &&
      top.match.confidence === "high" &&
      (!second ||
        (second.match.confidence !== "high" &&
          (top.match.score ?? 1) - (second.match.score ?? 0) >= 0.08));

    if (isClearSingleMatch && top) {
      matchedProduct = top.product;
    }
  } catch {
    // ignore visual matching errors and continue to description
  }

  // When there's a clear single visual match, still return candidates so callers
  // like the main-screen search can display the unified feed without waiting on AI.
  if (matchedProduct) {
    return {
      text: matchedProduct.name,
      matchedProduct,
      candidates,
    };
  }

  // 2. Either no strong match or multiple similar candidates:
  // describe the photo itself cleanly (no catalog text guessing).
  try {
    const deviceStatus = await getOnDeviceGeminiStatus();
    if (
      deviceStatus === "available" ||
      deviceStatus === "downloadable" ||
      deviceStatus === "downloading"
    ) {
      const deviceResult = await identifyWithOnDeviceGemini(imageDataUrl, [], {
        allowDownload: true,
        existingName,
      });
      if (deviceResult) {
        const text = formatShortSellerText(
          deviceResult.detectedName,
          deviceResult.detectedDescription
        );
        if (text) return { text, matchedProduct: null, candidates };
      }
    }

    if (typeof navigator !== "undefined" && navigator.onLine) {
      const res = await fetch("/api/identify-product", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: imageDataUrl,
          mimeType: detectedMime,
          existingName,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as IdentifyResult;
        const text = formatShortSellerText(
          data.detectedName,
          data.detectedDescription
        );
        if (text) return { text, matchedProduct: null, candidates };
      }
    }
  } catch {
    // fall through to local description
  }

  const fallback = await describeProductLocally(imageDataUrl, existingName, []);
  return {
    text: formatShortSellerText(fallback.name, fallback.description),
    matchedProduct: null,
    candidates,
  };
}
