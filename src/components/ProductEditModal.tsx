import { useEffect, useRef, useState } from "react";
import {
  Camera,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  Minus,
  Package,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type { IdentifyResult, Product } from "../types";
import { compressImageFile } from "../utils/image";
import { roundMoney, roundQty } from "../utils/format";
import {
  getOnDeviceGeminiStatus,
  identifyWithOnDeviceGemini,
} from "../utils/onDeviceGemini";
import { describeProductLocally } from "../utils/visualMatch";

export interface ProductDraft {
  name: string;
  aiDescription: string;
  imageDataUrl: string;
  quantity: number;
  salePrice: number;
  purchasePrice: number;
}

interface ProductEditModalProps {
  isOpen: boolean;
  mode: "create" | "edit";
  product: Product | null;
  existingProducts?: Product[];
  initialDraft?: Partial<ProductDraft> | null;
  onClose: () => void;
  onSave: (draft: ProductDraft, existingId?: string) => void;
  onDelete?: (productId: string) => void;
}

export function ProductEditModal({
  isOpen,
  mode,
  product,
  existingProducts = [],
  initialDraft,
  onClose,
  onSave,
  onDelete,
}: ProductEditModalProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);

  const [name, setName] = useState("");
  const [aiDescription, setAiDescription] = useState("");
  const [imageDataUrl, setImageDataUrl] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [salePrice, setSalePrice] = useState("");
  const [purchasePrice, setPurchasePrice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setHint(null);
    setConfirmDelete(false);
    setAiLoading(false);

    if (mode === "edit" && product) {
      setName(product.name);
      setAiDescription(product.aiDescription);
      setImageDataUrl(product.imageDataUrl);
      setQuantity(String(roundQty(product.quantity)));
      setSalePrice(product.salePrice > 0 ? String(product.salePrice) : "");
      setPurchasePrice(product.purchasePrice > 0 ? String(product.purchasePrice) : "");
    } else {
      setName(initialDraft?.name ?? "");
      setAiDescription(initialDraft?.aiDescription ?? "");
      setImageDataUrl(initialDraft?.imageDataUrl ?? "");
      setQuantity(
        initialDraft?.quantity !== undefined ? String(roundQty(initialDraft.quantity)) : "1"
      );
      setSalePrice(
        initialDraft?.salePrice && initialDraft.salePrice > 0
          ? String(initialDraft.salePrice)
          : ""
      );
      setPurchasePrice(
        initialDraft?.purchasePrice && initialDraft.purchasePrice > 0
          ? String(initialDraft.purchasePrice)
          : ""
      );
    }
  }, [isOpen, mode, product, initialDraft]);

  if (!isOpen) return null;

  async function handleFileChange(file: File | undefined) {
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 560, 0.8);
      setImageDataUrl(compressed.dataUrl);
      setError(null);
      setHint("Нажмите звёздочку справа вверху, чтобы ИИ описал фото");
    } catch {
      setError("Не удалось загрузить фото");
    }
  }

  async function handleAutoDescribe() {
    if (!imageDataUrl) {
      setError("Сначала приложите фото товара");
      return;
    }
    if (aiLoading) return;

    setAiLoading(true);
    setError(null);
    setHint(null);

    const currentName = name.trim();
    const otherProducts =
      mode === "edit" && product
        ? existingProducts.filter((p) => p.id !== product.id)
        : existingProducts;
    const detectedMime =
      imageDataUrl.match(/^data:([^;]+);base64,/)?.[1] || "image/jpeg";

    const runLocalDescribeFallback = async () => {
      try {
        const local = await describeProductLocally(
          imageDataUrl,
          currentName,
          otherProducts
        );
        if (!currentName && local.name) {
          setName(local.name);
        }
        if (local.description) {
          setAiDescription(local.description);
        }
        setHint(
          local.matchedFromCatalog
            ? "Описание взято у похожего товара локально"
            : "Описание собрано локально по фото (цвета/детали)"
        );
      } catch {
        setError("Не удалось проанализировать фото — напишите описание вручную");
      }
    };

    try {
      // 1. Try built-in Gemini Nano on the user's device first (zero keys, zero cost).
      const deviceStatus = await getOnDeviceGeminiStatus();
      if (
        deviceStatus === "available" ||
        deviceStatus === "downloadable" ||
        deviceStatus === "downloading"
      ) {
        if (deviceStatus === "downloadable" || deviceStatus === "downloading") {
          setHint("Загружаю встроенный Gemini в браузер...");
        }
        const deviceResult = await identifyWithOnDeviceGemini(imageDataUrl, [], {
          allowDownload: true,
          existingName: currentName,
          onDownloadProgress: (pct) => setHint(`Загрузка Gemini на устройство: ${pct}%`),
        });
        if (deviceResult && (deviceResult.detectedName || deviceResult.detectedDescription)) {
          if (!currentName && deviceResult.detectedName) {
            setName(deviceResult.detectedName);
          }
          if (deviceResult.detectedDescription) {
            setAiDescription(deviceResult.detectedDescription);
          }
          setHint("Заполнено встроенным Gemini на устройстве");
          return;
        }
      }

      // 2. Fallback to optional server AI if configured.
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await runLocalDescribeFallback();
        return;
      }

      const response = await fetch("/api/identify-product", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: imageDataUrl,
          mimeType: detectedMime,
          existingName: currentName,
          catalog: [],
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status === 503) {
          await runLocalDescribeFallback();
          return;
        }
        await runLocalDescribeFallback();
        if (data?.error) setHint("Заполнено локально по фото (серверный ИИ недоступен)");
        return;
      }
      const parsed = data as IdentifyResult;
      if (!currentName && parsed.detectedName) setName(parsed.detectedName);
      if (parsed.detectedDescription) setAiDescription(parsed.detectedDescription);
      setHint("Описание заполнено — можно поправить");
    } catch {
      await runLocalDescribeFallback();
    } finally {
      setAiLoading(false);
    }
  }

  function stepQty(delta: number) {
    const current = Number(quantity.replace(",", ".")) || 0;
    setQuantity(String(Math.max(0, roundQty(current + delta))));
  }

  const canSave = name.trim().length > 0;
  const parsedQtyNum = Number(quantity.replace(",", ".")) || 0;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Напишите название товара");
      return;
    }

    const qty = Number(quantity.replace(",", "."));
    const sell = salePrice.trim() ? Number(salePrice.replace(",", ".")) : 0;
    const buy = purchasePrice.trim() ? Number(purchasePrice.replace(",", ".")) : 0;

    if (!Number.isFinite(qty) || qty < 0) {
      setError("Некорректное количество");
      return;
    }
    if (!Number.isFinite(sell) || sell < 0 || !Number.isFinite(buy) || buy < 0) {
      setError("Некорректная цена");
      return;
    }

    onSave(
      {
        name: cleanName,
        aiDescription: aiDescription.trim(),
        imageDataUrl,
        quantity: roundQty(qty),
        salePrice: roundMoney(sell),
        purchasePrice: roundMoney(buy),
      },
      mode === "edit" && product ? product.id : undefined
    );
    onClose();
  }

  const statusText = error
    ? error
    : hint
    ? hint
    : canSave
    ? "Готово к сохранению"
    : "Опишите товар";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 dark:bg-black/65 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="composer-modal-title"
    >
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-[#171A21] dark:border dark:border-[#2A2F3A] w-full h-full sm:h-auto sm:max-h-[88vh] sm:max-w-[520px] sm:rounded-3xl flex flex-col overflow-hidden sm:shadow-2xl"
      >
        {/* Minimal 3-part Header (X — Title — AI action) */}
        <div className="px-4 h-14 border-b border-[#F0F2F5] dark:border-[#232731] flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-10 w-10 -ml-2 text-[#111827] dark:text-[#F3F4F6] hover:bg-[#F3F4F6] dark:hover:bg-[#232731] rounded-full inline-flex items-center justify-center transition-colors"
            aria-label="Закрыть"
          >
            <X className="w-6 h-6 stroke-[1.75]" />
          </button>

          <h2
            id="composer-modal-title"
            className="text-base font-bold text-[#111827] dark:text-[#F3F4F6] tracking-tight"
          >
            {mode === "edit" ? "Товар" : "Новый товар"}
          </h2>

          <button
            type="button"
            onClick={() => void handleAutoDescribe()}
            disabled={aiLoading}
            className="h-10 w-10 -mr-2 text-[#6B7280] dark:text-[#8B93A1] hover:text-[#0F766E] dark:hover:text-[#2DD4BF] hover:bg-[#F0FDFA] dark:hover:bg-[#0D2926] rounded-full inline-flex items-center justify-center transition-colors disabled:opacity-50"
            title="Описать товар по фото с помощью ИИ"
            aria-label="Описать по фото"
          >
            {aiLoading ? (
              <Loader2 className="w-5 h-5 animate-spin text-[#0F766E] dark:text-[#2DD4BF]" />
            ) : (
              <Sparkles className="w-5 h-5 stroke-[1.75]" />
            )}
          </button>
        </div>

        {/* Hidden file inputs */}
        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => void handleFileChange(e.target.files?.[0])}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => void handleFileChange(e.target.files?.[0])}
        />

        {/* Airy vertical-rail body */}
        <div className="flex-1 overflow-y-auto px-5 py-6">
          {/* Section 1: Name, description, photo, minimal icons */}
          <div className="flex gap-3.5">
            <div className="flex flex-col items-center pt-1.5 shrink-0">
              <span className="w-3.5 h-3.5 rounded-full border-[2.5px] border-[#111827] dark:border-[#F3F4F6] bg-white dark:bg-[#171A21]" />
              <span className="w-[1.5px] flex-1 bg-[#E5E7EB] dark:bg-[#2A2F3A] mt-2 min-h-[120px]" />
            </div>

            <div className="flex-1 min-w-0 pb-7 space-y-2">
              <input
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(null);
                }}
                placeholder="Название товара..."
                className="w-full bg-transparent text-[17px] font-semibold text-[#111827] dark:text-[#F3F4F6] placeholder:text-[#9CA3AF] dark:placeholder:text-[#6B7280] placeholder:font-normal focus:outline-none"
              />

              <textarea
                rows={3}
                value={aiDescription}
                onChange={(e) => setAiDescription(e.target.value)}
                placeholder={"Приложите фото и опишите товар.\nЦвет, модель, размер — поможет ИИ находить похожие."}
                className="w-full bg-transparent text-[15px] leading-relaxed text-[#374151] dark:text-[#C4CAD4] placeholder:text-[#9CA3AF] dark:placeholder:text-[#6B7280] focus:outline-none resize-none"
              />

              {imageDataUrl && (
                <div className="relative inline-block mt-1">
                  <img
                    src={imageDataUrl}
                    alt={name || "Фото товара"}
                    referrerPolicy="no-referrer"
                    className="w-32 h-32 rounded-2xl object-cover bg-[#F3F4F6] dark:bg-[#232731]"
                  />
                  <button
                    type="button"
                    onClick={() => setImageDataUrl("")}
                    className="absolute top-1.5 right-1.5 h-7 w-7 bg-black/65 hover:bg-black/80 text-white rounded-full inline-flex items-center justify-center"
                    aria-label="Убрать фото"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Minimal icon-only media row */}
              <div className="flex items-center gap-4 pt-2 text-[#6B7280] dark:text-[#8B93A1]">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="p-1.5 -ml-1.5 hover:text-[#111827] dark:hover:text-[#F3F4F6] transition-colors"
                  aria-label="Выбрать из галереи"
                  title="Из галереи"
                >
                  <ImageIcon className="w-[22px] h-[22px] stroke-[1.6]" />
                </button>
                <button
                  type="button"
                  onClick={() => cameraRef.current?.click()}
                  className="p-1.5 hover:text-[#111827] dark:hover:text-[#F3F4F6] transition-colors"
                  aria-label="Сделать фото"
                  title="Камера"
                >
                  <Camera className="w-[22px] h-[22px] stroke-[1.6]" />
                </button>
              </div>
            </div>
          </div>

          {/* Section 2: Quantity only (no manual reminder, no unit switcher) */}
          <div className="flex gap-3.5">
            <div className="flex flex-col items-center pt-1 shrink-0">
              <Package className="w-4 h-4 text-[#111827] dark:text-[#F3F4F6] stroke-[1.8]" />
              <span className="w-[1.5px] flex-1 bg-[#E5E7EB] dark:bg-[#2A2F3A] mt-2 min-h-[36px]" />
            </div>

            <div className="flex-1 min-w-0 pb-7">
              <div className="flex items-center justify-between gap-3">
                <div className="text-[15px] font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  Количество
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => stepQty(-1)}
                    className="h-9 w-9 rounded-full bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] inline-flex items-center justify-center transition-colors"
                    aria-label="Уменьшить"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    aria-label="Количество"
                    className="w-16 text-center text-lg font-bold font-mono tabular-nums text-[#111827] dark:text-[#F3F4F6] bg-transparent focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => stepQty(1)}
                    className="h-9 w-9 rounded-full bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] inline-flex items-center justify-center transition-colors"
                    aria-label="Увеличить"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Price & optional purchase price (no currency labels) */}
          <div className="flex gap-3.5">
            <div className="flex flex-col items-center pt-1 shrink-0">
              <Tag className="w-4 h-4 text-[#111827] dark:text-[#F3F4F6] stroke-[1.8]" />
            </div>

            <div className="flex-1 min-w-0 space-y-3">
              <div className="flex items-center justify-between gap-4">
                <label
                  htmlFor="composer-sale-price"
                  className="text-[15px] font-semibold text-[#111827] dark:text-[#F3F4F6]"
                >
                  Цена продажи
                </label>
                <input
                  id="composer-sale-price"
                  type="text"
                  inputMode="decimal"
                  value={salePrice}
                  onChange={(e) => setSalePrice(e.target.value)}
                  placeholder="0"
                  className="w-28 text-right font-mono tabular-nums text-[17px] font-bold text-[#111827] dark:text-[#F3F4F6] placeholder:text-[#9CA3AF] dark:placeholder:text-[#6B7280] bg-transparent border-b border-transparent focus:border-[#0F766E] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-4 text-sm">
                <label htmlFor="composer-buy-price" className="text-[#6B7280] dark:text-[#8B93A1]">
                  Закуп (необязательно)
                </label>
                <input
                  id="composer-buy-price"
                  type="text"
                  inputMode="decimal"
                  value={purchasePrice}
                  onChange={(e) => setPurchasePrice(e.target.value)}
                  placeholder="0"
                  className="w-28 text-right font-mono tabular-nums text-sm font-medium text-[#374151] dark:text-[#C4CAD4] placeholder:text-[#9CA3AF] dark:placeholder:text-[#6B7280] bg-transparent border-b border-transparent focus:border-[#0F766E] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Quiet secondary edit actions (remove from sale / delete) */}
          {mode === "edit" && product && (
            <div className="mt-10 pt-5 border-t border-[#F0F2F5] dark:border-[#232731] flex flex-wrap items-center justify-between gap-3">
              {parsedQtyNum > 0 ? (
                <button
                  type="button"
                  onClick={() => setQuantity("0")}
                  className="text-sm font-medium text-[#6B7280] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6] inline-flex items-center gap-1.5 transition-colors"
                >
                  <EyeOff className="w-4 h-4" />
                  Снять (0)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setQuantity("1")}
                  className="text-sm font-medium text-[#0F766E] dark:text-[#2DD4BF] hover:text-[#115E59] inline-flex items-center gap-1.5 transition-colors"
                >
                  <Eye className="w-4 h-4" />
                  Вернуть (1)
                </button>
              )}

              {onDelete &&
                (confirmDelete ? (
                  <div className="inline-flex items-center gap-2 text-sm">
                    <span className="text-[#6B7280] dark:text-[#8B93A1]">Удалить?</span>
                    <button
                      type="button"
                      onClick={() => {
                        onDelete(product.id);
                        onClose();
                      }}
                      className="px-3 py-1 bg-[#B91C1C] text-white text-xs font-semibold rounded-full"
                    >
                      Да
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-3 py-1 bg-[#F3F4F6] dark:bg-[#232731] text-[#374151] dark:text-[#C4CAD4] text-xs font-semibold rounded-full"
                    >
                      Нет
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="text-sm font-medium text-[#B91C1C] dark:text-[#FCA5A5] hover:text-[#991B1B] inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                    Удалить
                  </button>
                ))}
            </div>
          )}
        </div>

        {/* Fixed minimal bottom bar */}
        <div className="px-5 py-3.5 border-t border-[#F0F2F5] dark:border-[#232731] bg-white dark:bg-[#171A21] flex items-center justify-between gap-4 shrink-0">
          <span
            className={`text-xs sm:text-sm truncate ${
              error ? "text-[#B91C1C] dark:text-[#FCA5A5] font-medium" : "text-[#6B7280] dark:text-[#8B93A1]"
            }`}
          >
            {statusText}
          </span>

          <button
            type="submit"
            disabled={!canSave}
            className="h-11 px-6 rounded-full bg-[#0F766E] hover:bg-[#115E59] disabled:bg-[#0F766E]/35 disabled:cursor-not-allowed text-white text-sm font-bold transition-colors whitespace-nowrap shrink-0"
          >
            {mode === "edit" ? "Сохранить" : "Добавить"}
          </button>
        </div>
      </form>
    </div>
  );
}
