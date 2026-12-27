import type { IdentifyResult, Product, ProductMatch } from "../types";

interface ImageSignature {
  colorHist: Float32Array;
  layoutRgb: Float32Array;
  gradMag: Float32Array;
}

const SIZE = 32;
const GRID = 8;
const signatureCache = new Map<string, ImageSignature>();

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image_load_failed"));
    img.src = src;
  });
}

function l2Normalize(vec: Float32Array): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq) || 1;
  for (let i = 0; i < vec.length; i++) {
    vec[i] /= norm;
  }
  return vec;
}

function cosineSim(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
  }
  return Math.max(0, Math.min(1, dot));
}

function histIntersection(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    sum += Math.min(a[i], b[i]);
  }
  return Math.max(0, Math.min(1, sum));
}

function computeSignatureFromCanvas(
  img: HTMLImageElement,
  cropRatio = 1
): ImageSignature {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("canvas_unavailable");

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const cropW = srcW * cropRatio;
  const cropH = srcH * cropRatio;
  const sx = (srcW - cropW) / 2;
  const sy = (srcH - cropH) / 2;

  ctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, SIZE, SIZE);
  const { data } = ctx.getImageData(0, 0, SIZE, SIZE);

  // 1. HSV color histogram: 12 hues * 3 sat levels + 4 luminance bins for grays = 40 bins
  const colorHist = new Float32Array(40);
  const totalPixels = SIZE * SIZE;
  const luma = new Float32Array(totalPixels);

  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const r = data[idx] / 255;
    const g = data[idx + 1] / 255;
    const b = data[idx + 2] / 255;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[i] = lum;

    const sat = max === 0 ? 0 : delta / max;
    if (sat < 0.16) {
      const grayBin = Math.min(3, Math.floor(lum * 4));
      colorHist[36 + grayBin] += 1;
    } else {
      let hue = 0;
      if (max === r) hue = ((g - b) / delta + (g < b ? 6 : 0)) / 6;
      else if (max === g) hue = ((b - r) / delta + 2) / 6;
      else hue = ((r - g) / delta + 4) / 6;

      const hueBin = Math.min(11, Math.floor(hue * 12));
      const satBin = sat < 0.42 ? 0 : sat < 0.72 ? 1 : 2;
      colorHist[hueBin * 3 + satBin] += 1;
    }
  }

  for (let i = 0; i < colorHist.length; i++) {
    colorHist[i] /= totalPixels;
  }

  // 2. 8x8 RGB layout vector (mean-centered luminance resilience)
  const blockSize = SIZE / GRID;
  const layoutRgb = new Float32Array(GRID * GRID * 3);
  const gridLuma = new Float32Array(GRID * GRID);

  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sl = 0;
      for (let py = 0; py < blockSize; py++) {
        for (let px = 0; px < blockSize; px++) {
          const pIdx = (gy * blockSize + py) * SIZE + (gx * blockSize + px);
          const dIdx = pIdx * 4;
          sr += data[dIdx] / 255;
          sg += data[dIdx + 1] / 255;
          sb += data[dIdx + 2] / 255;
          sl += luma[pIdx];
        }
      }
      const area = blockSize * blockSize;
      const gIdx = gy * GRID + gx;
      layoutRgb[gIdx * 3] = sr / area;
      layoutRgb[gIdx * 3 + 1] = sg / area;
      layoutRgb[gIdx * 3 + 2] = sb / area;
      gridLuma[gIdx] = sl / area;
    }
  }
  l2Normalize(layoutRgb);

  // 3. 8x8 Sobel-like gradient magnitude (structure / text / packaging edges)
  const gradMag = new Float32Array(GRID * GRID);
  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      const left = gridLuma[gy * GRID + Math.max(0, gx - 1)];
      const right = gridLuma[gy * GRID + Math.min(GRID - 1, gx + 1)];
      const up = gridLuma[Math.max(0, gy - 1) * GRID + gx];
      const down = gridLuma[Math.min(GRID - 1, gy + 1) * GRID + gx];
      const dx = right - left;
      const dy = down - up;
      gradMag[gy * GRID + gx] = Math.sqrt(dx * dx + dy * dy);
    }
  }
  l2Normalize(gradMag);

  return { colorHist, layoutRgb, gradMag };
}

function compareSignatures(a: ImageSignature, b: ImageSignature): number {
  const color = histIntersection(a.colorHist, b.colorHist);
  const layout = cosineSim(a.layoutRgb, b.layoutRgb);
  const grad = cosineSim(a.gradMag, b.gradMag);
  return 0.45 * color + 0.35 * layout + 0.2 * grad;
}

async function getProductSignature(product: Product): Promise<ImageSignature | null> {
  if (!product.imageDataUrl) return null;
  const cacheKey = `${product.id}:${product.imageDataUrl.slice(-48)}:${product.imageDataUrl.length}`;
  const cached = signatureCache.get(cacheKey);
  if (cached) return cached;

  try {
    const img = await loadImage(product.imageDataUrl);
    const sig = computeSignatureFromCanvas(img, 1);
    signatureCache.set(cacheKey, sig);
    return sig;
  } catch {
    return null;
  }
}

interface BrowserTextDetector {
  detect: (source: HTMLImageElement | HTMLCanvasElement) => Promise<Array<{ rawValue?: string }>>;
}

function classifyColorName(r: number, g: number, b: number): string {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const sat = max === 0 ? 0 : delta / max;

  if (sat < 0.17) {
    if (lum < 0.22) return "чёрный";
    if (lum < 0.48) return "тёмно-серый";
    if (lum < 0.78) return "серый";
    return "белый";
  }

  let hue = 0;
  if (max === r) hue = ((g - b) / delta + (g < b ? 6 : 0)) / 6;
  else if (max === g) hue = ((b - r) / delta + 2) / 6;
  else hue = ((r - g) / delta + 4) / 6;
  const deg = hue * 360;

  if (deg >= 15 && deg < 48) {
    if (lum < 0.42) return "коричневый";
    if (sat < 0.45 && lum > 0.6) return "бежевый";
    return "оранжевый";
  }
  if (deg >= 48 && deg < 72) return lum < 0.45 ? "коричневый" : "жёлтый";
  if (deg >= 72 && deg < 160) return "зелёный";
  if (deg >= 160 && deg < 200) return "бирюзовый";
  if (deg >= 200 && deg < 258) return "синий";
  if (deg >= 258 && deg < 305) return "фиолетовый";
  if (deg >= 305 && deg < 342) return "розовый";
  return "красный";
}

async function detectTextLocally(img: HTMLImageElement): Promise<string[]> {
  try {
    const g = globalThis as unknown as {
      TextDetector?: new () => BrowserTextDetector;
    };
    if (typeof g.TextDetector !== "function") return [];
    const detector = new g.TextDetector();
    const blocks = await detector.detect(img);
    const cleaned: string[] = [];
    const seen = new Set<string>();
    for (const block of blocks) {
      const text = (block.rawValue || "")
        .replace(/\s+/g, " ")
        .trim();
      if (text.length < 2) continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cleaned.push(text);
      if (cleaned.length >= 4) break;
    }
    return cleaned;
  } catch {
    return [];
  }
}

export async function analyzeImageLocally(imgOrUrl: HTMLImageElement | string): Promise<{
  colors: string[];
  orientation: string;
  textSnippets: string[];
  summary: string;
}> {
  const img = typeof imgOrUrl === "string" ? await loadImage(imgOrUrl) : imgOrUrl;
  const w = img.naturalWidth || img.width || 1;
  const h = img.naturalHeight || img.height || 1;
  const ratio = w / h;
  const orientation =
    ratio > 1.22 ? "горизонтальное фото" : ratio < 0.82 ? "вертикальное фото" : "квадратное фото";

  const canvas = document.createElement("canvas");
  canvas.width = 48;
  canvas.height = 48;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const counts = new Map<string, number>();

  if (ctx) {
    // Focus slightly inside the frame to emphasize the product over outer edges.
    const crop = 0.84;
    const cw = w * crop;
    const ch = h * crop;
    ctx.drawImage(img, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, 48, 48);
    const { data } = ctx.getImageData(0, 0, 48, 48);
    const total = 48 * 48;
    for (let i = 0; i < total; i++) {
      const idx = i * 4;
      const color = classifyColorName(data[idx] / 255, data[idx + 1] / 255, data[idx + 2] / 255);
      counts.set(color, (counts.get(color) || 0) + 1);
    }
  }

  const colors = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .filter(([, count]) => count >= 48 * 48 * 0.08)
    .slice(0, 3)
    .map(([name]) => name);

  const textSnippets = await detectTextLocally(img);

  const parts: string[] = [];
  if (colors.length > 0) parts.push(`Цвета: ${colors.join(", ")}`);
  if (textSnippets.length > 0) parts.push(`Текст на фото: ${textSnippets.join(" · ").slice(0, 90)}`);
  parts.push(orientation);

  return {
    colors,
    orientation,
    textSnippets,
    summary: parts.join(". "),
  };
}

export async function matchProductsLocally(
  queryDataUrl: string,
  products: Product[]
): Promise<IdentifyResult> {
  const queryImg = await loadImage(queryDataUrl);
  const analysis = await analyzeImageLocally(queryImg);
  const withImages = products.filter((p) => Boolean(p.imageDataUrl));

  if (withImages.length === 0) {
    return {
      detectedName: analysis.textSnippets[0]?.slice(0, 48) || "",
      detectedDescription: analysis.summary,
      matches: [],
    };
  }

  const queryFull = computeSignatureFromCanvas(queryImg, 1);
  const queryCrop = computeSignatureFromCanvas(queryImg, 0.72);

  const scored: Array<{ product: Product; score: number }> = [];

  for (const product of withImages) {
    const prodSig = await getProductSignature(product);
    if (!prodSig) continue;
    const score = Math.max(
      compareSignatures(queryFull, prodSig),
      compareSignatures(queryCrop, prodSig)
    );
    if (score >= 0.56) {
      scored.push({ product, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  const matches: ProductMatch[] = scored.slice(0, 6).map(({ product, score }) => {
    const pct = Math.round(score * 100);
    if (score >= 0.8) {
      return {
        productId: product.id,
        confidence: "high",
        reason: `Совпадение ${pct}% по фото`,
        score,
      };
    }
    if (score >= 0.68) {
      return {
        productId: product.id,
        confidence: "medium",
        reason: `Похоже на ${pct}% по цвету и форме`,
        score,
      };
    }
    return {
      productId: product.id,
      confidence: "low",
      reason: `Сходство ${pct}% — проверьте вручную`,
      score,
    };
  });

  const best = scored[0]?.product;
  const detectedName = best
    ? best.name
    : analysis.textSnippets[0]?.slice(0, 48) || "";
  const detectedDescription = best?.aiDescription
    ? best.aiDescription
    : analysis.summary;

  return {
    detectedName,
    detectedDescription,
    matches,
  };
}

export async function describeProductLocally(
  imageDataUrl: string,
  existingName: string,
  otherProducts: Product[]
): Promise<{ name: string; description: string; matchedFromCatalog: boolean }> {
  const cleanName = existingName.trim();
  const result = await matchProductsLocally(imageDataUrl, otherProducts);
  const topMatch = result.matches[0];
  const matchedProduct =
    topMatch && (topMatch.confidence === "high" || topMatch.confidence === "medium")
      ? otherProducts.find((p) => p.id === topMatch.productId)
      : undefined;

  if (matchedProduct) {
    const descParts: string[] = [];
    if (matchedProduct.aiDescription) {
      descParts.push(matchedProduct.aiDescription);
    } else if (result.detectedDescription) {
      descParts.push(result.detectedDescription);
    }
    return {
      name: cleanName || matchedProduct.name,
      description: descParts.join(" ").trim(),
      matchedFromCatalog: true,
    };
  }

  const analysis = await analyzeImageLocally(imageDataUrl);
  const descParts: string[] = [];
  if (cleanName) descParts.push(cleanName);
  if (analysis.summary) descParts.push(analysis.summary);

  return {
    name: cleanName || analysis.textSnippets[0]?.slice(0, 48) || "",
    description: descParts.join(". ").trim(),
    matchedFromCatalog: false,
  };
}
