import { useEffect } from "react";
import { ArrowLeft, Camera, Loader2, Plus, X } from "lucide-react";
import type { Product } from "../types";
import type { PhotoMatchCandidate } from "../utils/identifyPhoto";
import { formatNumber, isLowStock, isOutOfStock } from "../utils/format";

export type MatchCandidate = PhotoMatchCandidate;

interface MatchPickerScreenProps {
  queryImage: string;
  suggestedNewName: string;
  candidates: PhotoMatchCandidate[];
  loading?: boolean;
  onRetake?: () => void;
  onSelectProduct: (product: Product) => void;
  onAddAsNew: (suggestedName: string) => void;
  onClose: () => void;
}

export function MatchPickerScreen({
  queryImage,
  suggestedNewName,
  candidates,
  loading = false,
  onRetake,
  onSelectProduct,
  onAddAsNew,
  onClose,
}: MatchPickerScreenProps) {
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const hasExactSingle =
    candidates.length > 0 && candidates[0].match.confidence === "high";

  return (
    <div className="fixed inset-0 z-50 bg-[#F4F7F8] dark:bg-[#0E1317] flex flex-col">
      {/* Top navigation bar */}
      <header className="sticky top-0 z-10 h-14 px-3 sm:px-5 bg-white/95 dark:bg-[#161D22]/95 backdrop-blur-sm border-b border-[#DCE4E7] dark:border-[#26323A] flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="h-9 px-2.5 -ml-1 rounded-xl text-[#0E1E24] dark:text-[#EDF2F4] hover:bg-[#EEF2F3] dark:hover:bg-[#1F2930] inline-flex items-center gap-1.5 font-bold text-sm"
          aria-label="Назад"
        >
          <ArrowLeft className="w-5 h-5" />
          <span>Похожие товары</span>
        </button>

        <button
          type="button"
          onClick={onClose}
          className="h-9 w-9 rounded-xl text-[#6C7B82] dark:text-[#8FA0A8] hover:bg-[#EEF2F3] dark:hover:bg-[#1F2930] inline-flex items-center justify-center shrink-0"
          aria-label="Закрыть"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      {/* Scrollable feed */}
      <main className="flex-1 overflow-y-auto px-3 sm:px-5 py-4">
        <div className="max-w-xl mx-auto flex flex-col gap-3 pb-8">
          {/* Query photo preview */}
          <div className="p-3 rounded-2xl bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#26323A] flex items-center gap-3 shadow-[0_1px_2px_rgba(14,30,36,0.03)]">
            <img
              src={queryImage}
              alt="Ваше фото"
              className="w-20 h-20 rounded-xl object-cover shrink-0 bg-[#EEF2F3] dark:bg-[#1F2930]"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#0D746C] dark:text-[#4AD5C8]">
                  Ваше фото
                </span>
                {onRetake && (
                  <button
                    type="button"
                    onClick={onRetake}
                    className="h-7 px-2.5 rounded-lg bg-[#EDF1F2] dark:bg-[#1F2930] hover:bg-[#DCE4E7] dark:hover:bg-[#29363E] text-[11px] font-bold text-[#0E1E24] dark:text-[#EDF2F4] inline-flex items-center gap-1 shrink-0"
                  >
                    <Camera className="w-3 h-3" />
                    Другое
                  </button>
                )}
              </div>
              <div className="text-sm font-bold text-[#0E1E24] dark:text-[#EDF2F4] mt-0.5 leading-snug">
                {loading
                  ? "Ищу похожие товары..."
                  : suggestedNewName ||
                    (candidates.length > 0
                      ? "Выберите товар ниже"
                      : "Совпадений не найдено")}
              </div>
              {!loading && (
                <p className="text-xs text-[#6C7B82] dark:text-[#8FA0A8] mt-1 leading-snug">
                  {candidates.length === 0
                    ? "Такого товара ещё нет на складе — можно добавить как новый."
                    : hasExactSingle
                    ? "Нажмите на нужный товар или добавьте фото как новое."
                    : "Точного совпадения нет. Укажите нужный товар или добавьте как новый."}
                </p>
              )}
            </div>
          </div>

          {loading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-sm text-[#5B6B73] dark:text-[#8FA0A8]">
              <Loader2 className="w-6 h-6 animate-spin text-[#0D746C] dark:text-[#4AD5C8]" />
              <span>Сравниваю со складом...</span>
            </div>
          ) : (
            <>
              {/* Add as new option */}
              <button
                type="button"
                onClick={() => onAddAsNew(suggestedNewName)}
                className="w-full p-3.5 rounded-2xl border-2 border-dashed border-[#0D746C]/45 bg-[#F2F8F7] dark:bg-[#122624]/65 hover:bg-[#E7F4F2] dark:hover:bg-[#14302D] active:scale-[0.99] transition-all flex items-center gap-3 text-left"
              >
                <span className="w-12 h-12 rounded-xl bg-[#C8EAE6] dark:bg-[#133A37] text-[#0C5D58] dark:text-[#4AD5C8] flex items-center justify-center shrink-0">
                  <Plus className="w-6 h-6 stroke-[2.5]" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-extrabold text-[#0C5D58] dark:text-[#7CE5DB]">
                    Добавить как новый
                  </div>
                  <div className="text-xs text-[#4C6462] dark:text-[#98B4B1] mt-0.5 leading-snug">
                    {suggestedNewName
                      ? `Название: ${suggestedNewName}`
                      : "Создать отдельную позицию в списке"}
                  </div>
                </div>
              </button>

              {/* Candidates section */}
              {candidates.length > 0 ? (
                <>
                  <div className="flex items-center justify-between px-1 pt-1">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#6C7B82] dark:text-[#8FA0A8]">
                      На складе · {candidates.length}
                    </span>
                  </div>

                  <div className="flex flex-col gap-2.5">
                    {candidates.map(({ product, match }) => {
                      const isOut = isOutOfStock(product);
                      const isLow = isLowStock(product);
                      return (
                        <button
                          key={product.id}
                          type="button"
                          onClick={() => onSelectProduct(product)}
                          className="w-full p-3 rounded-2xl bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#26323A] hover:border-[#0D746C] dark:hover:border-[#4AD5C8] active:scale-[0.99] transition-all flex items-center gap-3 text-left shadow-[0_1px_2px_rgba(14,30,36,0.03)]"
                        >
                          <div className="w-16 h-16 rounded-xl overflow-hidden bg-[#EEF2F3] dark:bg-[#1F2930] shrink-0 flex items-center justify-center">
                            {product.imageDataUrl ? (
                              <img
                                src={product.imageDataUrl}
                                alt={product.name}
                                referrerPolicy="no-referrer"
                                className={`w-full h-full object-cover ${
                                  isOut ? "opacity-55" : ""
                                }`}
                              />
                            ) : (
                              <Camera className="w-5 h-5 text-[#7D8B91]" />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-bold text-[#0E1E24] dark:text-[#EDF2F4] leading-snug">
                              {product.name}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-xs">
                              <span
                                className={`font-bold ${
                                  isOut
                                    ? "text-[#C23B2B] dark:text-[#FCA5A5]"
                                    : isLow
                                    ? "text-[#B47A0E] dark:text-[#FCD34D]"
                                    : "text-[#0D746C] dark:text-[#4AD5C8]"
                                }`}
                              >
                                {isOut
                                  ? "Нет · 0"
                                  : isLow
                                  ? `Мало · ${formatNumber(product.quantity)}`
                                  : `В наличии · ${formatNumber(product.quantity)}`}
                              </span>
                              {product.salePrice > 0 && (
                                <span className="font-mono tabular-nums font-semibold text-[#526269] dark:text-[#A4B3B9]">
                                  · {formatNumber(product.salePrice)}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-medium text-[#7D8B91] dark:text-[#84959C] mt-0.5">
                              {match.reason}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <p className="text-center text-xs text-[#6C7B82] dark:text-[#84959C] pt-1">
                  Похожих товаров на складе не нашлось.
                </p>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
