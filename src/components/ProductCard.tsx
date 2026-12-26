import { useState } from "react";
import { Image as ImageIcon, Minus, Plus } from "lucide-react";
import type { Product } from "../types";
import { formatNumber, isLowStock, isOutOfStock } from "../utils/format";

interface ProductCardProps {
  product: Product;
  isMinusOpen: boolean;
  sessionCount: number;
  onToggleMinus: () => void;
  onSellOne: (product: Product) => void;
  onUndoTap: (productId: string) => void;
  onEdit: (product: Product) => void;
}

export function ProductCard({
  product,
  isMinusOpen,
  sessionCount,
  onToggleMinus,
  onSellOne,
  onUndoTap,
  onEdit,
}: ProductCardProps) {
  const [imgError, setImgError] = useState(false);

  const isOut = isOutOfStock(product);
  const isLow = isLowStock(product);

  function handleCardClick(e: React.MouseEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest("[data-card-action]")) return;
    if (isMinusOpen) return;
    onEdit(product);
  }

  return (
    <div
      onClick={handleCardClick}
      className={`group relative aspect-[3/4] w-full rounded-xl overflow-hidden bg-[#E5E7EB] dark:bg-[#232731] select-none touch-manipulation transition-all ${
        isMinusOpen
          ? sessionCount > 0
            ? "cursor-default ring-2 ring-[#0F766E] ring-inset"
            : "cursor-default"
          : "cursor-pointer active:opacity-95"
      }`}
      role={isMinusOpen ? undefined : "button"}
      tabIndex={isMinusOpen ? undefined : 0}
      onKeyDown={(e) => {
        if (isMinusOpen || e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onEdit(product);
        }
      }}
      aria-label={isMinusOpen ? undefined : `Редактировать ${product.name}`}
    >
      {/* Edge-to-edge borderless photo */}
      {product.imageDataUrl && !imgError ? (
        <img
          src={product.imageDataUrl}
          alt={product.name}
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setImgError(true)}
          className={`w-full h-full object-cover transition-opacity duration-200 ${
            isOut ? "opacity-40 grayscale-[40%]" : "opacity-100"
          }`}
        />
      ) : (
        <div
          className={`w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#F3F4F6] to-[#D1D5DB] dark:from-[#232731] dark:to-[#171A21] text-[#6B7280] dark:text-[#8B93A1] px-2 text-center ${
            isOut ? "opacity-40" : ""
          }`}
        >
          <ImageIcon className="w-7 h-7 stroke-[1.5]" />
          <span className="mt-1.5 text-[11px] font-medium line-clamp-2 leading-tight">
            {product.name}
          </span>
        </div>
      )}

      {/* Measured bottom contrast scrim for TikTok-style legible overlays */}
      <div
        className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/80 via-black/35 to-transparent pointer-events-none"
        aria-hidden="true"
      />

      {/* Top-right "Нет" label when quantity is 0 */}
      {isOut && (
        <div className="absolute top-1.5 right-1.5 pointer-events-none">
          <span className="h-7 px-2 rounded-lg bg-white/90 dark:bg-[#171A21]/90 text-[#111827] dark:text-[#F3F4F6] text-[11px] font-bold inline-flex items-center shadow-sm">
            Нет
          </span>
        </div>
      )}

      {/* Top-left: clear tappable stock count */}
      <div className="absolute top-1.5 left-1.5" data-card-action="true">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (isMinusOpen) return;
            if (isOut) {
              onEdit(product);
              return;
            }
            onToggleMinus();
          }}
          disabled={isMinusOpen}
          className={`h-7 min-w-[28px] px-2 rounded-lg font-mono tabular-nums text-xs font-extrabold leading-none shadow-sm transition-colors whitespace-nowrap ${
            isOut
              ? "bg-[#B91C1C] text-white"
              : isMinusOpen
              ? "bg-[#0F766E] text-white ring-1 ring-white/80"
              : isLow
              ? "bg-[#D97706] text-white"
              : "bg-white/95 hover:bg-white text-[#111827]"
          }`}
          aria-label={
            isOut
              ? `${product.name}: 0, открыть редактирование`
              : `${product.name}: остаток ${formatNumber(product.quantity)}. Нажмите, чтобы начать продажу.`
          }
        >
          {formatNumber(product.quantity)}
        </button>
      </div>

      {/* Bottom overlay: product name bottom-left, blue '+' circle or [- N +] pill above price bottom-right */}
      <div className="absolute inset-x-0 bottom-0 p-2 flex items-end justify-between gap-1.5 pointer-events-none">
        <div className="text-[11px] font-medium text-white/95 leading-tight truncate min-w-0">
          {product.name}
        </div>

        <div className="flex flex-col items-end gap-1.5 shrink-0">
          {isMinusOpen && (sessionCount > 0 || !isOut) && (
            sessionCount > 0 ? (
              <div
                data-card-action="true"
                onClick={(e) => e.stopPropagation()}
                className="pointer-events-auto h-8 px-0.5 rounded-full bg-[#0EA5E9] text-white inline-flex items-center shadow-md ring-2 ring-white/85"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUndoTap(product.id);
                  }}
                  className="h-7 w-7 rounded-full hover:bg-[#0284C7] active:scale-90 inline-flex items-center justify-center transition-transform"
                  aria-label={`Убрать 1 ${product.name} из продажи`}
                  title="Убрать 1 (вернуть в остаток)"
                >
                  <Minus className="w-3.5 h-3.5 stroke-[3]" />
                </button>
                <span className="min-w-[20px] text-center font-mono tabular-nums text-xs font-bold leading-none select-none">
                  {sessionCount}
                </span>
                <button
                  type="button"
                  disabled={isOut}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!isOut) onSellOne(product);
                  }}
                  className="h-7 w-7 rounded-full hover:bg-[#0284C7] active:scale-90 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center transition-transform"
                  aria-label={`Добавить ещё 1 ${product.name} в продажу`}
                >
                  <Plus className="w-3.5 h-3.5 stroke-[3]" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-card-action="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onSellOne(product);
                }}
                className="pointer-events-auto h-8 w-8 rounded-full bg-[#0EA5E9] hover:bg-[#0284C7] active:scale-90 text-white inline-flex items-center justify-center shadow-md ring-2 ring-white/85 transition-transform"
                aria-label={`Добавить 1 ${product.name} в продажу`}
              >
                <Plus className="w-4 h-4 stroke-[3]" />
              </button>
            )
          )}

          {product.salePrice > 0 && (
            <div className="text-xs sm:text-sm font-mono tabular-nums font-bold text-white leading-none shrink-0">
              {formatNumber(product.salePrice)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
