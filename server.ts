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
const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-helium";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

// Simple in-memory sliding-window rate limiter to protect GEMINI_API_KEY quota.
const RATE_WINDOW_MINUTE_MS = 60_000;
const RATE_LIMIT_PER_MINUTE = 15;
const RATE_WINDOW_HOUR_MS = 60 * 60_000;
const RATE_LIMIT_PER_HOUR = 200;
const requestHits = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const prev = requestHits.get(ip) || [];
  const recentHour = prev.filter((ts) => now - ts < RATE_WINDOW_HOUR_MS);
  const recentMinute = recentHour.filter((ts) => now - ts < RATE_WINDOW_MINUTE_MS);

  if (recentMinute.length >= RATE_LIMIT_PER_MINUTE || recentHour.length >= RATE_LIMIT_PER_HOUR) {
    requestHits.set(ip, recentHour);
    return true;
  }

  recentHour.push(now);
  requestHits.set(ip, recentHour);

  // Opportunistic cleanup so map cannot grow unbounded on long-running instances.
  if (requestHits.size > 5000) {
    for (const [key, timestamps] of requestHits.entries()) {
      const alive = timestamps.filter((ts) => now - ts < RATE_WINDOW_HOUR_MS);
      if (alive.length === 0) requestHits.delete(key);
      else requestHits.set(key, alive);
    }
  }
  return false;
}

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

const MAX_BASE64_LENGTH = 900_000; // ~675 KB binary image limit

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb" }));

// Clean Russian error response for oversized payloads.
app.use(
  (
    err: { type?: string; status?: number },
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (err?.type === "entity.too.large" || err?.status === 413) {
      res.status(413).json({ error: "Фото слишком большое. Попробуйте снять ещё раз." });
      return;
    }
    next(err);
  }
);

app.post("/api/identify-product", async (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || "unknown";
  if (isRateLimited(clientIp)) {
    res.status(429).json({
      error: "Слишком много запросов подряд. Подождите минуту и попробуйте снова.",
    });
    return;
  }

  try {
    const imageBase64 = typeof req.body?.imageBase64 === "string" ? req.body.imageBase64 : "";
    const mimeType = typeof req.body?.mimeType === "string" ? req.body.mimeType : "image/jpeg";
    const existingName =
      typeof req.body?.existingName === "string"
        ? req.body.existingName.trim().slice(0, 120)
        : "";

    if (!imageBase64) {
      res.status(400).json({ error: "Не выбрано фото товара." });
      return;
    }

    const allowedMime = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    const safeMime = allowedMime.includes(mimeType) ? mimeType : "image/jpeg";
    const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");

    if (!cleanBase64 || cleanBase64.length > MAX_BASE64_LENGTH) {
      res.status(413).json({ error: "Фото слишком большое. Попробуйте снять ещё раз." });
      return;
    }

    const systemInstruction = `Ты — помощник для владельца магазина. По фото товара нужно дать МАКСИМАЛЬНО КОРОТКОЕ понятное продавцу название на русском языке (2–5 слов, без лишних слов и без фраз вроде "на фото изображено" или "сгенерированное изображение").
1. detectedName: короткое название, чтобы продавец сразу узнал товар (например: "Чехол iPhone чёрный", "Кабель USB-C белый", "Шампунь 400 мл").
2. detectedDescription: оставь пустым или добавь максимум 1 короткую деталь (цвет, размер, объём), если она важна для отличия.`;

    const namePromptHint = existingName
      ? ` Владелец уже написал: «${existingName}». Оставь коротко и понятно для продавца (2–5 слов).`
      : "";

    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      input: [
        {
          type: "image",
          mime_type: safeMime,
          data: cleanBase64,
        },
        {
          type: "text",
          text: `Коротко назови товар на фото для продавца.${namePromptHint}`,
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
          },
          required: ["detectedName", "detectedDescription"],
        },
      },
    });

    const parsed = safeJsonParse(interaction.output_text);
    if (!parsed) {
      res.status(502).json({ error: "Не удалось разобрать ответ ИИ. Попробуйте ещё раз." });
      return;
    }

    res.json({
      detectedName:
        typeof parsed.detectedName === "string" && parsed.detectedName.trim()
          ? parsed.detectedName.trim()
          : "Новый товар",
      detectedDescription:
        typeof parsed.detectedDescription === "string" ? parsed.detectedDescription.trim() : "",
      matches: [],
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
