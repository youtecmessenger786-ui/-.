import express from "express";
import dotenv from "dotenv";
import http from "http";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 503,
      message: "Серверный ИИ не подключён — используется локальное сравнение по фото.",
    };
  }
  if (lower.includes("api_key_invalid") || lower.includes("permission_denied") || lower.includes("403")) {
    return {
      status: 403,
      message: "Ошибка доступа к серверному ИИ.",
    };
  }
  if (lower.includes("resource_exhausted") || lower.includes("429") || lower.includes("quota")) {
    return {
      status: 429,
      message:
        "Превышен лимит запросов к Gemini API. Подождите немного и попробуйте снова.",
    };
  }

  return {
    status: 500,
    message: "Не удалось распознать фото. Попробуйте сделать кадр чётче и повторите.",
  };
}

function safeJsonParse(text: string | undefined): Record<string, unknown> | null {
  if (!text) return null;
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const match = trimmed.match(/```json\s*([\s\S]*?)\s*```/) || trimmed.match(/(\{[\s\S]*\})/);
    if (!match) return null;
    try {
      return JSON.parse(match[1]) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
}

interface CatalogCandidate {
  id: string;
  name: string;
  aiDescription: string;
  quantity: number;
  maxQuantity: number;
  salePrice: number;
}

const app = express();
app.use(express.json({ limit: "15mb" }));

app.post("/api/identify-product", async (req, res) => {
  try {
    const imageBase64 = typeof req.body?.imageBase64 === "string" ? req.body.imageBase64 : "";
    const mimeType = typeof req.body?.mimeType === "string" ? req.body.mimeType : "image/jpeg";
    const existingName =
      typeof req.body?.existingName === "string" ? req.body.existingName.trim() : "";
    const catalog: CatalogCandidate[] = Array.isArray(req.body?.catalog) ? req.body.catalog : [];

    if (!imageBase64) {
      res.status(400).json({ error: "Не выбрано фото товара." });
      return;
    }

    const allowedMime = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    const safeMime = allowedMime.includes(mimeType) ? mimeType : "image/jpeg";
    const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");

    const catalogText =
      catalog.length > 0
        ? catalog
            .slice(0, 200)
            .map(
              (item) =>
                `id="${item.id}" | название="${item.name}" | описание="${item.aiDescription}" | остаток=${item.quantity} | макс=${item.maxQuantity}`
            )
            .join("\n")
        : "(в базе пока нет товаров)";

    const systemInstruction = `Ты — умный помощник для владельца магазина. Тебе присылают фотографию товара (например, с оптовой базы или при приходе).
Твоя задача:
1. Понятно описать товар на русском языке: короткое название (detectedName) и точное визуальное описание (detectedDescription — тип, цвет, форма, материал, разъём/размер, особенности упаковки, чтобы потом легко отличить похожие товары).
2. Сравнить фото со списком товаров, которые уже есть в магазине, и вернуть от 0 до 3 самых похожих совпадений (matches).
   - Указывай ТОЛЬКО действительно похожие товары из списка ниже (не выдумывай id!).
   - confidence: "high" (почти точно этот же товар), "medium" (очень похож, но стоит проверить цвет/модель/объём), "low" (отдалённо похожая категория).
   - reason: очень короткое объяснение на русском (1 короткая фраза, например: "Такой же белый плетёный кабель USB-C").

Товары в магазине:
${catalogText}`;

    const namePromptHint = existingName
      ? ` Владелец уже указал название: «${existingName}». Опиши товар подробно по фото с учётом этого названия.`
      : "";

    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      input: [
        {
          type: "image",
          mime_type: safeMime,
          data: cleanBase64,
        },
        {
          type: "text",
          text: `Определи товар на фото, опиши его и найди 1–3 самых похожих товара в моей базе.${namePromptHint}`,
        },
      ],
      system_instruction: systemInstruction,
      store: false,
      generation_config: { thinking_level: "medium" },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            detectedName: { type: "string" },
            detectedDescription: { type: "string" },
            matches: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  productId: { type: "string" },
                  confidence: { type: "string", enum: ["high", "medium", "low"] },
                  reason: { type: "string" },
                },
                required: ["productId", "confidence", "reason"],
              },
            },
          },
          required: ["detectedName", "detectedDescription", "matches"],
        },
      },
    });

    const parsed = safeJsonParse(interaction.output_text);
    if (!parsed) {
      res.status(502).json({ error: "Не удалось разобрать ответ ИИ. Попробуйте ещё раз." });
      return;
    }

    const validIds = new Set(catalog.map((c) => c.id));
    const rawMatches = Array.isArray(parsed.matches) ? parsed.matches : [];
    const safeMatches = rawMatches
      .filter(
        (m): m is { productId: string; confidence: string; reason: string } =>
          Boolean(m) &&
          typeof m === "object" &&
          typeof (m as { productId?: unknown }).productId === "string" &&
          validIds.has((m as { productId: string }).productId)
      )
      .slice(0, 3);

    res.json({
      detectedName:
        typeof parsed.detectedName === "string" && parsed.detectedName.trim()
          ? parsed.detectedName.trim()
          : "Новый товар",
      detectedDescription:
        typeof parsed.detectedDescription === "string" ? parsed.detectedDescription.trim() : "",
      matches: safeMatches,
    });
  } catch (err) {
    console.error("identify-product error:", err);
    const { status, message } = formatGeminiError(err);
    res.status(status).json({ error: message });
  }
});

async function startServer() {
  const httpServer = http.createServer(app);

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
        watch: null,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
