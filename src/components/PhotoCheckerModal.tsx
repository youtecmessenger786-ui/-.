import { useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  Loader2,
  Minus,
  Plus,
  Upload,
  X,
  Image as ImageIcon,
} from "lucide-react";
import type { IdentifyResult, Product } from "../types";
import type { ProductDraft } from "./ProductEditModal";
import { compressImageFile } from "../utils/image";
import { matchProductsLocally } from "../utils/visualMatch";
import {
  getOnDeviceGeminiStatus,
  identifyWithOnDeviceGemini,
} from "../utils/onDeviceGemini";
import {
  formatMoney,
  formatNumber,
  getMaxQuantity,
  isLowStock,
  isOutOfStock,
} from "../utils/format";

interface PhotoCheckerModalProps {
  isOpen: boolean;
  products: Product[];
  onClose: () => void;
  onQuickIncoming: (product: Product, addQty: number) => void;
  onCreateNewFromPhoto: (draft: Partial<ProductDraft>) => void;
}

export function PhotoCheckerModal({
  isOpen,
  products,
  onClose,
  onQuickIncoming,
  onCreateNewFromPhoto,
}: PhotoCheckerModalProps) {
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<IdentifyResult | null>(null);
  const [addQtyMap, setAddQtyMap] = useState<Record<string, string>>({});
  const [addedDoneId, setAddedDoneId] = useState<string | null>(null);
  const [sourceMode, setSourceMode] = useState<"device-gemini" | "server-ai" | "local-visual">(
    "local-visual"
  );
  const [canDownloadGemini, setCanDownloadGemini] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);

  if (!isOpen) return null;

  async function processFile(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Выберите фотографию (JPEG, PNG или WebP).");
      return;
    }

    setError(null);
    setResult(null);
    setAddedDoneId(null);

    try {
      const compressed = await compressImageFile(file, 640, 0.8);
      setPreviewUrl(compressed.dataUrl);
      await runIdentify(compressed.dataUrl, compressed.mimeType);
    } catch {
      setError("Не удалось обработать фотографию.");
    }
  }

  function buildDefaultQtyMap(parsed: IdentifyResult): Record<string, string> {
    const defaults: Record<string, string> = {};
    for (const m of parsed.matches) {
      const matched = products.find((p) => p.id === m.productId);
      if (matched && (isOutOfStock(matched) || isLowStock(matched))) {
        defaults[m.productId] = String(
          Math.max(1, Math.ceil(getMaxQuantity(matched) - matched.quantity))
        );
      } else {
        defaults[m.productId] = "1";
      }
    }
    return defaults;
  }

  async function runIdentify(
    dataUrl: string,
    mimeType: string,
    options?: { allowDeviceDownload?: boolean }
  ) {
    setLoading(true);
    setError(null);
    setSourceMode("local-visual");
    setCanDownloadGemini(false);
    setDownloadProgress(null);

    const catalogPayload = products.map((p) => ({
      id: p.id,
      name: p.name,
      aiDescription: p.aiDescription,
      quantity: p.quantity,
      maxQuantity: getMaxQuantity(p),
      salePrice: p.salePrice,
    }));

    // 1. Try device's own built-in Gemini Nano (zero keys, zero server cost).
    const deviceStatus = await getOnDeviceGeminiStatus();
    if (
      deviceStatus === "available" ||
      (options?.allowDeviceDownload &&
        (deviceStatus === "downloadable" || deviceStatus === "downloading"))
    ) {
      const deviceResult = await identifyWithOnDeviceGemini(dataUrl, catalogPayload, {
        allowDownload: options?.allowDeviceDownload,
        onDownloadProgress: (pct) => setDownloadProgress(pct),
      });
      setDownloadProgress(null);
      if (deviceResult) {
        setResult(deviceResult);
        setAddQtyMap(buildDefaultQtyMap(deviceResult));
        setSourceMode("device-gemini");
        setLoading(false);
        return;
      }
    } else if (deviceStatus === "downloadable" || deviceStatus === "downloading") {
      setCanDownloadGemini(true);
    }

    const runLocalFallback = async () => {
      try {
        const localResult = await matchProductsLocally(dataUrl, products);
        setResult(localResult);
        setAddQtyMap(buildDefaultQtyMap(localResult));
        setSourceMode("local-visual");
        setError(null);
      } catch {
        setError("Не удалось сравнить фото на устройстве.");
      }
    };

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      await runLocalFallback();
      setLoading(false);
      return;
    }

    try {
      const response = await fetch("/api/identify-product", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType,
          catalog: catalogPayload,
        }),
      });

      if (!response.ok) {
        // Seamlessly fall back to on-device visual matching when server AI isn't configured.
        await runLocalFallback();
        return;
      }

      const parsed = (await response.json()) as IdentifyResult;
      setResult(parsed);
      setAddQtyMap(buildDefaultQtyMap(parsed));
      setSourceMode("server-ai");
    } catch {
      await runLocalFallback();
    } finally {
      setLoading(false);
    }
  }

  function handleReset() {
    setPreviewUrl(null);
    setResult(null);
    setError(null);
    setAddedDoneId(null);
    setSourceMode("local-visual");
    setCanDownloadGemini(false);
    setDownloadProgress(null);
  }

  function handleCreateNew() {
    onCreateNewFromPhoto({
      name: sourceMode === "local-visual" ? "" : result?.detectedName || "",
      aiDescription: result?.detectedDescription || "",
      imageDataUrl: previewUrl || "",
      quantity: 1,
      salePrice: 0,
      purchasePrice: 0,
    });
    handleReset();
    onClose();
  }

  const resolvedMatches = (result?.matches || [])
    .map((m) => {
      const product = products.find((p) => p.id === m.productId);
      return product ? { ...m, product } : null;
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="photo-checker-title"
    >
      <div className="bg-white dark:bg-[#171A21] dark:border dark:border-[#2A2F3A] w-full sm:max-w-xl rounded-t-2xl sm:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E4E7EC] dark:border-[#2A2F3A] flex items-center justify-between gap-3">
          <div>
            <h2 id="photo-checker-title" className="text-lg font-bold text-[#111827] dark:text-[#F3F4F6]">
              Проверка по фото
            </h2>
            <p className="text-xs text-[#6B7280] dark:text-[#8B93A1] mt-0.5">
              Покажу остаток или помогу добавить новый товар
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 text-[#6B7280] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6] hover:bg-[#F3F4F6] dark:hover:bg-[#232731] rounded-lg inline-flex items-center justify-center shrink-0"
            aria-label="Закрыть"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void processFile(e.target.files?.[0])}
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void processFile(e.target.files?.[0])}
          />

          {!previewUrl ? (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void processFile(e.dataTransfer.files?.[0]);
              }}
              className="py-10 px-6 border-2 border-dashed border-[#D1D5DB] dark:border-[#374151] rounded-2xl flex flex-col items-center justify-center gap-4 text-center"
            >
              <div className="w-14 h-14 rounded-2xl bg-[#F0FDFA] dark:bg-[#0D2926] text-[#0F766E] dark:text-[#2DD4BF] flex items-center justify-center">
                <Camera className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <div className="text-base font-bold text-[#111827] dark:text-[#F3F4F6]">
                  Сделайте фото товара
                </div>
                <div className="text-xs text-[#6B7280] dark:text-[#8B93A1]">
                  Сравню с вашим складом и подскажу, нужно ли докупать
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 w-full max-w-sm">
                <button
                  type="button"
                  onClick={() => cameraRef.current?.click()}
                  className="flex-1 min-w-[140px] h-12 px-5 bg-[#0F766E] hover:bg-[#115E59] text-white text-sm font-bold rounded-xl inline-flex items-center justify-center gap-2"
                >
                  <Camera className="w-4 h-4" />
                  Камера
                </button>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="flex-1 min-w-[140px] h-12 px-5 bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2"
                >
                  <Upload className="w-4 h-4" />
                  Из галереи
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="relative rounded-xl overflow-hidden border border-[#E4E7EC] dark:border-[#2A2F3A] bg-[#F3F4F6] dark:bg-[#232731]">
                <img
                  src={previewUrl}
                  alt="Фото с проверки"
                  className="w-full max-h-[220px] object-contain"
                />
                <button
                  type="button"
                  onClick={handleReset}
                  className="absolute top-2.5 right-2.5 h-8 px-3 bg-white/95 dark:bg-[#171A21]/95 hover:bg-white dark:hover:bg-[#232731] border border-[#E4E7EC] dark:border-[#2A2F3A] rounded-xl text-xs font-semibold text-[#111827] dark:text-[#F3F4F6] shadow-sm"
                >
                  Переснять
                </button>
              </div>

              {loading && (
                <div className="py-8 flex flex-col items-center justify-center gap-2.5 text-sm text-[#4B5563] dark:text-[#C4CAD4]">
                  <Loader2 className="w-6 h-6 animate-spin text-[#0F766E] dark:text-[#2DD4BF]" />
                  <span>
                    {downloadProgress !== null
                      ? `Подготовка распознавания... ${downloadProgress}%`
                      : "Ищу товар..."}
                  </span>
                </div>
              )}

              {error && (
                <div className="text-sm font-medium text-[#991B1B] dark:text-[#FCA5A5] bg-[#FEE2E2]/70 dark:bg-[#311416] px-4 py-3 rounded-xl">
                  {error}
                </div>
              )}

              {result && !loading && (
                <div className="space-y-4">
                  {/* Show concise recognized summary only when there are no matching cards below (or AI text differs) */}
                  {resolvedMatches.length === 0 && (result.detectedName || result.detectedDescription) && (
                    <div className="p-4 bg-[#F6F7F9] dark:bg-[#232731] rounded-xl space-y-1">
                      {result.detectedName && (
                        <div className="text-base font-bold text-[#111827] dark:text-[#F3F4F6]">
                          {result.detectedName}
                        </div>
                      )}
                      {result.detectedDescription && (
                        <p className="text-xs text-[#4B5563] dark:text-[#C4CAD4] leading-relaxed">
                          {result.detectedDescription}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Matches */}
                  {resolvedMatches.length > 0 ? (
                    <div className="space-y-2.5">
                      {resolvedMatches.map(({ product }) => {
                        const isOut = isOutOfStock(product);
                        const isLow = isLowStock(product);
                        const needBuy = isOut || isLow;
                        const addVal = addQtyMap[product.id] ?? "1";
                        const parsedAdd = Number(addVal.replace(",", "."));
                        const safeAdd = Number.isFinite(parsedAdd) && parsedAdd > 0 ? parsedAdd : 1;
                        const isDone = addedDoneId === product.id;

                        return (
                          <div
                            key={product.id}
                            className="p-3.5 border border-[#E4E7EC] dark:border-[#2A2F3A] rounded-2xl bg-white dark:bg-[#171A21] space-y-3"
                          >
                            <div className="flex items-start gap-3">
                              <div className="w-16 h-16 rounded-xl overflow-hidden bg-[#F3F4F6] dark:bg-[#232731] border border-[#E4E7EC] dark:border-[#2A2F3A] shrink-0 flex items-center justify-center">
                                {product.imageDataUrl ? (
                                  <img
                                    src={product.imageDataUrl}
                                    alt={product.name}
                                    referrerPolicy="no-referrer"
                                    className={`w-full h-full object-cover ${
                                      isOut ? "opacity-40" : ""
                                    }`}
                                  />
                                ) : (
                                  <ImageIcon className="w-5 h-5 text-[#9CA3AF]" />
                                )}
                              </div>

                              <div className="flex-1 min-w-0">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="font-bold text-base text-[#111827] dark:text-[#F3F4F6] leading-snug">
                                    {product.name}
                                  </div>
                                  <span className="font-mono tabular-nums text-xs font-semibold text-[#6B7280] dark:text-[#8B93A1] shrink-0">
                                    {product.salePrice > 0
                                      ? formatMoney(product.salePrice)
                                      : ""}
                                  </span>
                                </div>

                                <div
                                  className={`mt-1 text-sm font-bold ${
                                    isOut
                                      ? "text-[#B91C1C] dark:text-[#FCA5A5]"
                                      : needBuy
                                      ? "text-[#B45309] dark:text-[#FCD34D]"
                                      : "text-[#0F766E] dark:text-[#2DD4BF]"
                                  }`}
                                >
                                  {isOut
                                    ? "Нет в наличии · осталось 0"
                                    : needBuy
                                    ? `Заканчивается · осталось ${formatNumber(product.quantity)}`
                                    : `Есть на складе · осталось ${formatNumber(product.quantity)}`}
                                </div>

                                <div className="text-xs text-[#6B7280] dark:text-[#8B93A1] mt-0.5">
                                  Похоже на этот товар
                                </div>
                              </div>
                            </div>

                            {/* Clean incoming row */}
                            <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[#F0F2F5] dark:border-[#232731]">
                              {isDone ? (
                                <span className="text-sm font-semibold text-[#0F766E] dark:text-[#2DD4BF] inline-flex items-center gap-1.5">
                                  <CheckCircle2 className="w-4 h-4" />
                                  Приход добавлен
                                </span>
                              ) : (
                                <>
                                  <span className="text-sm text-[#6B7280] dark:text-[#8B93A1]">
                                    Приход
                                  </span>
                                  <div className="flex items-center gap-2">
                                    <div className="h-9 px-1 rounded-full bg-[#F3F4F6] dark:bg-[#232731] inline-flex items-center">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setAddQtyMap((prev) => ({
                                            ...prev,
                                            [product.id]: String(Math.max(1, safeAdd - 1)),
                                          }))
                                        }
                                        className="h-7 w-7 rounded-full hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] inline-flex items-center justify-center"
                                        aria-label="Уменьшить"
                                      >
                                        <Minus className="w-3.5 h-3.5" />
                                      </button>
                                      <input
                                        type="text"
                                        inputMode="decimal"
                                        value={addVal}
                                        onChange={(e) =>
                                          setAddQtyMap((prev) => ({
                                            ...prev,
                                            [product.id]: e.target.value,
                                          }))
                                        }
                                        className="w-11 text-center font-mono tabular-nums text-sm font-bold text-[#111827] dark:text-[#F3F4F6] bg-transparent focus:outline-none"
                                        aria-label="Количество"
                                      />
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setAddQtyMap((prev) => ({
                                            ...prev,
                                            [product.id]: String(safeAdd + 1),
                                          }))
                                        }
                                        className="h-7 w-7 rounded-full hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] inline-flex items-center justify-center"
                                        aria-label="Увеличить"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (!Number.isFinite(parsedAdd) || parsedAdd <= 0) return;
                                        onQuickIncoming(product, parsedAdd);
                                        setAddedDoneId(product.id);
                                      }}
                                      className="h-9 px-4 bg-[#0F766E] hover:bg-[#115E59] text-white text-sm font-bold rounded-full whitespace-nowrap"
                                    >
                                      Добавить
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-4 border border-[#E4E7EC] dark:border-[#2A2F3A] rounded-2xl text-sm text-[#4B5563] dark:text-[#C4CAD4]">
                      Такого товара пока нет на складе
                    </div>
                  )}

                  {canDownloadGemini && previewUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        void runIdentify(previewUrl, "image/jpeg", {
                          allowDeviceDownload: true,
                        })
                      }
                      className="w-full py-2 text-xs font-semibold text-[#0F766E] dark:text-[#2DD4BF] hover:underline"
                    >
                      Улучшить распознавание на этом устройстве
                    </button>
                  )}

                  {/* Create new from this photo */}
                  <button
                    type="button"
                    onClick={handleCreateNew}
                    className="w-full h-12 bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] text-sm font-bold rounded-2xl inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    Добавить как новый товар
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
