import type { IdentifyResult, ProductMatch } from "../types";

export type OnDeviceGeminiStatus =
  | "available"
  | "downloadable"
  | "downloading"
  | "unavailable"
  | "unsupported";

export interface OnDeviceCatalogCandidate {
  id: string;
  name: string;
  aiDescription: string;
  quantity: number;
  maxQuantity: number;
  salePrice: number;
}

interface LanguageModelSession {
  prompt: (
    input: Array<{
      role: "user" | "system";
      content: Array<
        | { type: "text"; value: string }
        | { type: "image"; value: Blob | HTMLImageElement | HTMLCanvasElement | ImageBitmap }
      >;
    }>
  ) => Promise<string>;
  destroy: () => void;
}

interface LanguageModelMonitor {
  addEventListener: (
    type: "downloadprogress",
    listener: (e: { loaded: number; total?: number }) => void
  ) => void;
}

interface LanguageModelOptions {
  expectedInputs?: Array<{ type: "text" | "image" | "audio"; languages?: string[] }>;
  expectedOutputs?: Array<{ type: "text"; languages?: string[] }>;
  monitor?: (m: LanguageModelMonitor) => void;
}

interface LanguageModelAPI {
  availability: (options?: LanguageModelOptions) => Promise<string>;
  create: (options?: LanguageModelOptions) => Promise<LanguageModelSession>;
}

function getLanguageModelApi(): LanguageModelAPI | null {
  const g = globalThis as unknown as { LanguageModel?: LanguageModelAPI };
  if (g.LanguageModel && typeof g.LanguageModel.availability === "function") {
    return g.LanguageModel;
  }
  return null;
}

function normalizeAvailability(raw: string): OnDeviceGeminiStatus {
  if (raw === "available" || raw === "readily") return "available";
  if (raw === "downloadable" || raw === "after-download") return "downloadable";
  if (raw === "downloading") return "downloading";
  return "unavailable";
}

function dataUrlToBlob(dataUrl: string): Blob {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    throw new Error("invalid_data_url");
  }
  const mime = match[1] || "image/jpeg";
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function safeJsonParse(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const fenced =
      trimmed.match(/```json\s*([\s\S]*?)\s*```/i) || trimmed.match(/(\{[\s\S]*\})/);
    if (!fenced) return null;
    try {
      return JSON.parse(fenced[1]) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
}

const MULTIMODAL_OPTIONS_VARIANTS: LanguageModelOptions[] = [
  {
    expectedInputs: [{ type: "text" }, { type: "image" }],
    expectedOutputs: [{ type: "text" }],
  },
  {
    expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }],
    expectedOutputs: [{ type: "text", languages: ["en"] }],
  },
];

async function resolveWorkingOptions(
  api: LanguageModelAPI
): Promise<{ status: OnDeviceGeminiStatus; options: LanguageModelOptions } | null> {
  for (const options of MULTIMODAL_OPTIONS_VARIANTS) {
    try {
      const raw = await api.availability(options);
      const status = normalizeAvailability(raw);
      if (status !== "unavailable") {
        return { status, options };
      }
    } catch {
      // Try next options variant if this Chrome version rejects the schema.
    }
  }
  return { status: "unavailable", options: MULTIMODAL_OPTIONS_VARIANTS[0] };
}

export async function getOnDeviceGeminiStatus(): Promise<OnDeviceGeminiStatus> {
  const api = getLanguageModelApi();
  if (!api) return "unsupported";
  const resolved = await resolveWorkingOptions(api);
  return resolved?.status ?? "unavailable";
}

export async function identifyWithOnDeviceGemini(
  imageDataUrl: string,
  catalog: OnDeviceCatalogCandidate[],
  opts?: {
    allowDownload?: boolean;
    existingName?: string;
    onDownloadProgress?: (pct: number) => void;
  }
): Promise<IdentifyResult | null> {
  const api = getLanguageModelApi();
  if (!api) return null;

  const resolved = await resolveWorkingOptions(api);
  if (!resolved) return null;

  const { status, options } = resolved;
  if (status === "unavailable" || status === "unsupported") return null;
  if ((status === "downloadable" || status === "downloading") && !opts?.allowDownload) {
    return null;
  }

  let session: LanguageModelSession | null = null;
  try {
    session = await api.create({
      ...options,
      monitor(m) {
        if (!opts?.onDownloadProgress) return;
        m.addEventListener("downloadprogress", (e) => {
          const total = e.total && e.total > 0 ? e.total : 1;
          const pct = Math.max(0, Math.min(100, Math.round((e.loaded / total) * 100)));
          opts.onDownloadProgress?.(pct);
        });
      },
    });

    const imageBlob = dataUrlToBlob(imageDataUrl);

    const catalogLines =
      catalog.length > 0
        ? catalog
            .slice(0, 80)
            .map(
              (item) =>
                `id="${item.id}" | название="${item.name}" | описание="${item.aiDescription}"`
            )
            .join("\n")
        : "(каталог пуст)";

    const existingName = opts?.existingName?.trim() || "";
    const nameHint = existingName
      ? `\nПодсказка: владелец уже назвал этот товар «${existingName}». Сохрани это название или аккуратно уточни его, и обязательно подробно опиши внешний вид по фото.`
      : "";

    const promptText =
      catalog.length > 0
        ? `Определи товар на фото и сравни его с моим каталогом. Верни ТОЛЬКО валидный JSON без пояснений:
{"detectedName":"короткое название на русском","detectedDescription":"цвет, тип, упаковка, детали на русском","matches":[{"productId":"id из списка","confidence":"high|medium|low","reason":"короткая причина на русском"}]}${nameHint}

Каталог (выбирай только реальные id, не выдумывай):
${catalogLines}`
        : `Определи товар на фото для карточки магазина. Верни ТОЛЬКО валидный JSON без пояснений:
{"detectedName":"короткое название товара на русском (2-5 слов)","detectedDescription":"точное визуальное описание на русском: тип, цвет, форма, упаковка, размер","matches":[]}${nameHint}`;

    const rawText = await session.prompt([
      {
        role: "user",
        content: [
          { type: "text", value: promptText },
          { type: "image", value: imageBlob },
        ],
      },
    ]);

    const parsed = safeJsonParse(rawText);
    if (!parsed) {
      // Fallback for plain-text responses from on-device Gemini Nano.
      const lines = rawText
        .replace(/```[\s\S]*?```/g, "")
        .split(/\n+/)
        .map((line) => line.replace(/^[-*•\d.)\s]+/, "").trim())
        .filter(Boolean);
      if (lines.length === 0) return null;
      const first = lines[0];
      const detectedName =
        existingName || (first.length <= 70 ? first : first.slice(0, 70).trim());
      const detectedDescription =
        lines.length > 1
          ? lines.slice(1).join(" ").trim()
          : first.length > 70
          ? first
          : "";
      return {
        detectedName,
        detectedDescription,
        matches: [],
      };
    }

    const pickString = (keys: string[]): string => {
      for (const k of keys) {
        const val = parsed[k];
        if (typeof val === "string" && val.trim()) return val.trim();
      }
      return "";
    };

    const parsedName = pickString(["detectedName", "detected_name", "name", "title"]);
    const parsedDesc = pickString([
      "detectedDescription",
      "detected_description",
      "description",
      "details",
    ]);

    const validIds = new Set(catalog.map((c) => c.id));
    const rawMatches = Array.isArray(parsed.matches) ? parsed.matches : [];
    const matches: ProductMatch[] = rawMatches
      .filter(
        (m): m is { productId: string; confidence?: string; reason?: string } =>
          Boolean(m) &&
          typeof m === "object" &&
          typeof (m as { productId?: unknown }).productId === "string" &&
          validIds.has((m as { productId: string }).productId)
      )
      .slice(0, 3)
      .map((m) => ({
        productId: m.productId,
        confidence:
          m.confidence === "high" || m.confidence === "medium" || m.confidence === "low"
            ? m.confidence
            : "medium",
        reason: typeof m.reason === "string" && m.reason.trim() ? m.reason.trim() : "Похожий товар",
      }));

    if (!parsedName && !parsedDesc && matches.length === 0) {
      return null;
    }

    return {
      detectedName: parsedName || existingName,
      detectedDescription: parsedDesc,
      matches,
    };
  } catch {
    return null;
  } finally {
    try {
      session?.destroy();
    } catch {
      // Ignore cleanup errors.
    }
  }
}
