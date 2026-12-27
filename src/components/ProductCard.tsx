import { useRef, useState } from "react";
import { Check, Image as ImageIcon, Minus, Plus } from "lucide-react";
import type { Product } from "../types";
import { formatNumber, isLowStock, isOutOfStock } from "../utils/format";

interface ProductCardProps {
  product: Product;
  isMinusOpen: boolean;
  isSelectMode?: boolean;
  isSelected?: boolean;
  isHighlighted?: boolean;
  sessionCount: number;
  onToggleMinus: () => void;
  onSellOne: (product: Product) => void;
  onUndoTap: (productId: string) => void;
  onEdit: (product: Product) => void;
  onLongPress?: (product: Product) => void;
  onToggleSelect?: (productId: string) => void;
}

const LONG_PRESS_MS = 450;
const MOVE_CANCEL_PX = 10;

export function ProductCard({
  product,
  isMinusOpen,
  isSelectMode = false,
  isSelected = false,
  isHighlighted = false,
  sessionCount,
  onToggleMinus,
  onSellOne,
  onUndoTap,
  onEdit,
  onLongPress,
  onToggleSelect,
}: ProductCardProps) {
  const [imgError, setImgError] = useState(false);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);
  const startPointRef = useRef<{ x: number; y: number } | null>(null);

  const isOut = isOutOfStock(product);
  const isLow = isLowStock(product);

  function clearLongPressTimer() {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    startPointRef.current = null;
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!onLongPress || isMinusOpen || isSelectMode) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if ((e.target as HTMLElement).closest("[data-card-action]")) return;

    longPressTriggeredRef.current = false;
    startPointRef.current = { x: e.clientX, y: e.clientY };
    clearLongPressTimer();
    startPointRef.current = { x: e.clientX, y: e.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressTriggeredRef.current = true;
      startPointRef.current = null;
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(20);
      }
      onLongPress(product);
    }, LONG_PRESS_MS);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!startPointRef.current || longPressTimerRef.current === null) return;
    const dx = e.clientX - startPointRef.current.x;
    const dy = e.clientY - startPointRef.current.y;
    if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) {
      clearLongPressTimer();
    }
  }

  function handleCardClick(e: React.MouseEvent<HTMLDivElement>) {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (isSelectMode) {
      onToggleSelect?.(product.id);
      return;
    }
    if ((e.target as HTMLElement).closest("[data-card-action]")) return;
    if (isMinusOpen) return;
    onEdit(product);
  }

  return (
    <div
      data-product-id={product.id}
      onClick={handleCardClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={clearLongPressTimer}
      onPointerCancel={clearLongPressTimer}
      onPointerLeave={clearLongPressTimer}
      onContextMenu={(e) => {
        if (onLongPress && !isMinusOpen) {
          e.preventDefault();
        }
      }}
      className={`group relative aspect-[4/5] w-full rounded-[4px] sm:rounded-xl overflow-hidden bg-gradient-to-b from-[#EEF1F2] to-[#E2E6E8] dark:from-[#1E272D] dark:to-[#151C21] select-none touch-manipulation transition-all scroll-mt-32 ${
        isHighlighted
          ? "ring-[3px] ring-[#0D746C] ring-offset-1 ring-offset-[#F4F7F8] dark:ring-offset-[#0E1317] scale-[1.01]"
          : isSelectMode
          ? isSelected
            ? "cursor-pointer ring-[3px] ring-[#0D746C] ring-inset scale-[0.98]"
            : "cursor-pointer opacity-90 hover:opacity-100"
          : isMinusOpen
          ? sessionCount > 0
            ? "cursor-default ring-[2.5px] ring-[#0D746C] ring-inset"
            : "cursor-default"
          : "cursor-pointer active:opacity-95"
      }`}
      role={isMinusOpen ? undefined : "button"}
      tabIndex={isMinusOpen ? undefined : 0}
      onKeyDown={(e) => {
        if (isMinusOpen || e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (isSelectMode) {
            onToggleSelect?.(product.id);
          } else {
            onEdit(product);
          }
        }
      }}
      aria-label={
        isMinusOpen
          ? undefined
          : isSelectMode
          ? `${isSelected ? "Снять выбор" : "Выбрать"} ${product.name}`
          : `Редактировать ${product.name}`
      }
      aria-pressed={isSelectMode ? isSelected : undefined}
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

      {/* Subtle tint when selected */}
      {isSelectMode && isSelected && (
        <div className="absolute inset-0 bg-[#0D746C]/18 pointer-events-none" aria-hidden="true" />
      )}

      {/* Measured bottom contrast scrim for legible overlays */}
      <div
        className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/80 via-black/35 to-transparent pointer-events-none"
        aria-hidden="true"
      />

      {/* Top-right: selection circle in select mode, or "Нет" label when out of stock */}
      {isSelectMode ? (
        <div className="absolute top-1.5 right-1.5 pointer-events-none">
          <span
            className={`h-7 w-7 rounded-full inline-flex items-center justify-center transition-all shadow-md ${
              isSelected
                ? "bg-[#0D746C] text-white border-2 border-white scale-105"
                : "bg-black/30 border-2 border-white/95"
            }`}
          >
            {isSelected && <Check className="w-4 h-4 stroke-[3]" />}
          </span>
        </div>
      ) : (
        isOut && (
          <div className="absolute top-1.5 right-1.5 pointer-events-none">
            <span className="h-6 sm:h-7 px-1.5 sm:px-2 rounded-[4px] sm:rounded-lg bg-white/95 dark:bg-[#171E24]/95 text-[#0E1E24] dark:text-[#EDF2F4] text-[10px] sm:text-[11px] font-bold inline-flex items-center shadow-sm">
              Нет
            </span>
          </div>
        )
      )}

      {/* Top-left: crisp tappable stock count */}
      <div className="absolute top-1.5 left-1.5" data-card-action="true">
        <button
          type="button"
          onClick={(e) => {
            if (isSelectMode) {
              return;
            }
            e.stopPropagation();
            if (isMinusOpen) return;
            if (isOut) {
              onEdit(product);
              return;
            }
            onToggleMinus();
          }}
          disabled={isMinusOpen}
          className={`h-6 sm:h-7 min-w-[24px] sm:min-w-[28px] px-1.5 sm:px-2 rounded-[4px] sm:rounded-lg font-mono tabular-nums text-[12px] sm:text-[13px] font-extrabold leading-none shadow-sm transition-colors whitespace-nowrap ${
            isOut
              ? "bg-[#C23B2B] text-white"
              : isLow
              ? "bg-[#C98E1A] text-white"
              : isMinusOpen
              ? "bg-white text-[#0E1E24] ring-1 ring-[#0D746C]/40"
              : "bg-white/95 hover:bg-white text-[#0E1E24]"
          }`}
          aria-label={
            isSelectMode
              ? undefined
              : isOut
              ? `${product.name}: 0, открыть редактирование`
              : `${product.name}: остаток ${formatNumber(product.quantity)}. Нажмите, чтобы начать продажу.`
          }
        >
          {formatNumber(product.quantity)}
        </button>
      </div>

      {/* Bottom overlay: clean name/price row + white pill stepper with bright blue '+' during sell mode */}
      <div className="absolute inset-x-0 bottom-0 p-1.5 sm:p-2.5 flex flex-col gap-1 pointer-events-none">
        <div className="flex items-end justify-between gap-1.5">
          <div className="text-[12px] font-medium text-white leading-tight truncate min-w-0">
            {product.name}
          </div>

          <div className="flex flex-col items-end gap-1.5 shrink-0">
            {isMinusOpen && sessionCount === 0 && !isOut && (
              <button
                type="button"
                data-card-action="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onSellOne(product);
                }}
                className="pointer-events-auto h-8 w-8 rounded-full bg-[#1D72F3] hover:bg-[#155CC9] active:scale-90 text-white inline-flex items-center justify-center shadow-md ring-2 ring-white/90 transition-transform"
                aria-label={`Добавить 1 ${product.name} в продажу`}
              >
                <Plus className="w-4 h-4 stroke-[3]" />
              </button>
            )}

            {product.salePrice > 0 && (
              <div className="text-[14px] sm:text-[15px] font-mono tabular-nums font-extrabold text-white leading-none shrink-0">
                {formatNumber(product.salePrice)}
              </div>
            )}
          </div>
        </div>

        {isMinusOpen && sessionCount > 0 && (
          <div
            data-card-action="true"
            onClick={(e) => e.stopPropagation()}
            className="pointer-events-auto h-8 px-0.5 rounded-full bg-white text-[#0E1E24] inline-flex items-center justify-between shadow-lg w-full"
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onUndoTap(product.id);
              }}
              className="h-7 w-7 rounded-full bg-[#E8EDEF] hover:bg-[#DCE4E7] active:scale-90 text-[#4B5B63] inline-flex items-center justify-center transition-transform"
              aria-label={`Убрать 1 ${product.name} из продажи`}
              title="Убрать 1 (вернуть в остаток)"
            >
              <Minus className="w-3.5 h-3.5 stroke-[2.75]" />
            </button>
            <span className="min-w-[20px] text-center font-mono tabular-nums text-[13px] font-extrabold leading-none select-none">
              {sessionCount}
            </span>
            <button
              type="button"
              disabled={isOut}
              onClick={(e) => {
                e.stopPropagation();
                if (!isOut) onSellOne(product);
              }}
              className="h-7 w-7 rounded-full bg-[#1D72F3] hover:bg-[#155CC9] active:scale-90 disabled:opacity-40 disabled:cursor-not-allowed text-white inline-flex items-center justify-center transition-transform"
              aria-label={`Добавить ещё 1 ${product.name} в продажу`}
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.75]" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
