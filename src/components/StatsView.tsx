import { useMemo, useState } from "react";
import { Undo2 } from "lucide-react";
import type { Product, StockMovement } from "../types";
import {
  formatMoney,
  formatNumber,
  formatTime,
  isLowStock,
  isOutOfStock,
  roundMoney,
  roundQty,
} from "../utils/format";

type Period = "today" | "week" | "month" | "all";

interface StatsViewProps {
  products: Product[];
  movements: StockMovement[];
  onUndoMovement: (movement: StockMovement) => void;
}

const PERIOD_LABELS: Array<{ id: Period; label: string }> = [
  { id: "today", label: "Сегодня" },
  { id: "week", label: "7 дней" },
  { id: "month", label: "30 дней" },
  { id: "all", label: "Всё время" },
];

function formatDateLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "short",
    });
  } catch {
    return "";
  }
}

export function StatsView({ products, movements, onUndoMovement }: StatsViewProps) {
  const [period, setPeriod] = useState<Period>("today");

  const productMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      map.set(p.id, p);
    }
    return map;
  }, [products]);

  const filteredMovements = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    ).getTime();

    return movements.filter((m) => {
      const ts = new Date(m.createdAt).getTime();
      if (period === "today") return ts >= startOfToday;
      if (period === "week") return ts >= startOfToday - 6 * 86_400_000;
      if (period === "month") return ts >= startOfToday - 29 * 86_400_000;
      return true;
    });
  }, [movements, period]);

  const metrics = useMemo(() => {
    let revenue = 0;
    let soldCost = 0;
    let profit = 0;
    let hasMissingBuyPrice = false;
    let soldQty = 0;
    let incomingQty = 0;
    let incomingCost = 0;

    const topMap = new Map<
      string,
      { id: string; name: string; qty: number; revenue: number }
    >();

    for (const m of filteredMovements) {
      const qty = Math.abs(m.delta);
      const buyPrice =
        typeof m.purchasePrice === "number"
          ? m.purchasePrice
          : productMap.get(m.productId)?.purchasePrice ?? 0;

      if (m.type === "sale") {
        const lineRevenue = qty * (m.price || 0);
        revenue += lineRevenue;
        soldQty += qty;

        if (buyPrice > 0 && m.price > 0) {
          soldCost += qty * buyPrice;
          profit += qty * (m.price - buyPrice);
        } else {
          hasMissingBuyPrice = true;
        }

        const existing = topMap.get(m.productId);
        if (existing) {
          existing.qty = roundQty(existing.qty + qty);
          existing.revenue = roundMoney(existing.revenue + lineRevenue);
        } else {
          topMap.set(m.productId, {
            id: m.productId,
            name: m.productName,
            qty: roundQty(qty),
            revenue: roundMoney(lineRevenue),
          });
        }
      } else {
        incomingQty += qty;
        incomingCost += qty * buyPrice;
      }
    }

    const topProducts = Array.from(topMap.values())
      .sort((a, b) => b.revenue - a.revenue || b.qty - a.qty)
      .slice(0, 6);

    const stockSaleValue = roundMoney(
      products.reduce((s, p) => s + Math.max(0, p.quantity) * p.salePrice, 0)
    );
    const stockBuyValue = roundMoney(
      products.reduce((s, p) => s + Math.max(0, p.quantity) * p.purchasePrice, 0)
    );
    const outCount = products.filter((p) => isOutOfStock(p)).length;
    const lowCount = products.filter((p) => isLowStock(p)).length;

    return {
      revenue: roundMoney(revenue),
      soldCost: roundMoney(soldCost),
      profit: roundMoney(profit),
      hasMissingBuyPrice,
      soldQty: roundQty(soldQty),
      incomingQty: roundQty(incomingQty),
      incomingCost: roundMoney(incomingCost),
      topProducts,
      stockSaleValue,
      stockBuyValue,
      outCount,
      lowCount,
    };
  }, [filteredMovements, productMap, products]);

  const maxTopRevenue = metrics.topProducts[0]?.revenue || 1;

  return (
    <div className="space-y-5">
      {/* Period switcher */}
      <div className="inline-flex items-center p-1 bg-[#E5E7EB]/60 dark:bg-[#232731] rounded-xl overflow-x-auto max-w-full">
        {PERIOD_LABELS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setPeriod(item.id)}
            className={`px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              period === item.id
                ? "bg-white dark:bg-[#171A21] text-[#111827] dark:text-[#F3F4F6] shadow-xs"
                : "text-[#4B5563] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6]"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Vertical list: Выручка → Себестоимость → Остаток → Прибыль */}
      <section className="bg-white dark:bg-[#171A21] border border-[#E4E7EC] dark:border-[#2A2F3A] rounded-2xl divide-y divide-[#E4E7EC] dark:divide-[#2A2F3A] overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
              Выручка
            </div>
            <div className="text-xs text-[#6B7280] dark:text-[#8B93A1] tabular-nums mt-0.5">
              {formatNumber(metrics.soldQty)} продано
            </div>
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#111827] dark:text-[#F3F4F6] shrink-0">
            {formatMoney(metrics.revenue)}
          </div>
        </div>

        <div className="px-4 sm:px-5 py-3.5 sm:py-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
              Себестоимость
            </div>
            <div className="text-xs text-[#6B7280] dark:text-[#8B93A1] tabular-nums mt-0.5">
              проданных товаров
              {metrics.incomingQty > 0 && (
                <> · закуп +{formatNumber(metrics.incomingQty)} ({formatMoney(metrics.incomingCost)})</>
              )}
            </div>
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#111827] dark:text-[#F3F4F6] shrink-0">
            {formatMoney(metrics.soldCost)}
          </div>
        </div>

        <div className="px-4 sm:px-5 py-3.5 sm:py-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
              Остаток
            </div>
            <div className="text-xs text-[#6B7280] dark:text-[#8B93A1] tabular-nums mt-0.5">
              в закупе {formatMoney(metrics.stockBuyValue)} · {metrics.outCount} снято · {metrics.lowCount} мало
            </div>
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#111827] dark:text-[#F3F4F6] shrink-0">
            {formatMoney(metrics.stockSaleValue)}
          </div>
        </div>

        <div className="px-4 sm:px-5 py-3.5 sm:py-4 flex items-center justify-between gap-3 bg-[#F6FBFA] dark:bg-[#112422]/60">
          <div className="min-w-0">
            <div className="text-sm font-bold text-[#0F766E] dark:text-[#2DD4BF]">
              Прибыль
            </div>
            <div className="text-xs text-[#6B7280] dark:text-[#8B93A1] mt-0.5">
              {metrics.hasMissingBuyPrice && metrics.soldQty > 0
                ? "у некоторых нет цены закупа"
                : "выручка минус себестоимость"}
            </div>
          </div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-[#0F766E] dark:text-[#2DD4BF] shrink-0">
            {formatMoney(metrics.profit)}
          </div>
        </div>
      </section>

      {/* Bottom section kept as before */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Top selling items */}
        <section className="lg:col-span-5 bg-white dark:bg-[#171A21] border border-[#E4E7EC] dark:border-[#2A2F3A] rounded-2xl p-5 space-y-4">
          <h2 className="text-base font-bold text-[#111827] dark:text-[#F3F4F6]">Популярные товары</h2>

          {metrics.topProducts.length === 0 ? (
            <p className="text-sm text-[#6B7280] dark:text-[#8B93A1] py-4">
              За выбранный период продаж ещё не было.
            </p>
          ) : (
            <div className="space-y-3.5">
              {metrics.topProducts.map((item) => {
                const widthPct = Math.max(8, Math.round((item.revenue / maxTopRevenue) * 100));
                return (
                  <div key={item.id} className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="font-semibold text-[#111827] dark:text-[#F3F4F6] truncate">
                        {item.name}
                      </span>
                      <span className="font-mono tabular-nums text-xs font-bold text-[#0F766E] dark:text-[#2DD4BF] shrink-0">
                        {formatMoney(item.revenue)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <div className="flex-1 h-2 bg-[#F3F4F6] dark:bg-[#232731] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#0F766E] dark:bg-[#14B8A6] rounded-full"
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-[#6B7280] dark:text-[#8B93A1] shrink-0">
                        {formatNumber(item.qty)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-3 border-t border-[#F0F2F5] dark:border-[#232731] flex items-center justify-between text-xs text-[#6B7280] dark:text-[#8B93A1]">
            <span>Себестоимость остатка</span>
            <span className="font-mono tabular-nums font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {formatMoney(metrics.stockBuyValue)}
            </span>
          </div>
        </section>

        {/* Period history with undo */}
        <section className="lg:col-span-7 bg-white dark:bg-[#171A21] border border-[#E4E7EC] dark:border-[#2A2F3A] rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E4E7EC] dark:border-[#2A2F3A] flex items-center justify-between">
            <h2 className="text-base font-bold text-[#111827] dark:text-[#F3F4F6]">
              Операции ({filteredMovements.length})
            </h2>
          </div>

          {filteredMovements.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#6B7280] dark:text-[#8B93A1]">
              За выбранный период операций нет.
            </div>
          ) : (
            <div className="divide-y divide-[#F0F2F5] dark:divide-[#232731] max-h-[460px] overflow-y-auto">
              {filteredMovements.map((m) => (
                <div
                  key={m.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] truncate">
                      {m.productName}
                      {m.deviceId && <small className="block opacity-70">{m.deviceName} · {m.deviceId.slice(-4)}</small>}
                    </div>
                    <div className="text-xs text-[#6B7280] dark:text-[#8B93A1] mt-0.5">
                      {period === "today"
                        ? formatTime(m.createdAt)
                        : `${formatDateLabel(m.createdAt)}, ${formatTime(m.createdAt)}`}
                      <span className="mx-1.5">·</span>
                      {m.type === "sale" ? "продажа" : "пополнение"}
                      {m.type === "sale" && m.price > 0 && (
                        <>
                          <span className="mx-1.5">·</span>
                          {formatMoney(m.price * Math.abs(m.delta))}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <span
                      className={`font-mono tabular-nums text-sm font-bold ${
                        m.type === "sale"
                          ? "text-[#111827] dark:text-[#F3F4F6]"
                          : "text-[#0F766E] dark:text-[#2DD4BF]"
                      }`}
                    >
                      {m.type === "sale" ? "−" : "+"}
                      {formatNumber(Math.abs(m.delta))}
                    </span>
                    <button
                      type="button"
                      onClick={() => onUndoMovement(m)}
                      className="h-8 w-8 text-[#9CA3AF] hover:text-[#B91C1C] dark:hover:text-[#FCA5A5] hover:bg-[#FEE2E2]/60 dark:hover:bg-[#311416] rounded-lg inline-flex items-center justify-center transition-colors"
                      title="Отменить операцию"
                      aria-label="Отменить операцию"
                    >
                      <Undo2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
