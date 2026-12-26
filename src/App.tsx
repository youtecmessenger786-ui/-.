import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BarChart3,
  Camera,
  Cloud,
  Plus,
  RotateCcw,
  Search,
  Undo2,
  X,
} from "lucide-react";
import type { AppView, Product, StockMovement } from "./types";
import {
  loadAllData,
  putMovement,
  putProduct,
  removeMovement,
  removeProduct,
  replaceAllData,
  resetToSeedData,
} from "./utils/db";
import {
  formatMoney,
  formatNumber,
  generateId,
  getMaxQuantity,
  isLowStock,
  isOutOfStock,
  roundMoney,
  roundQty,
} from "./utils/format";
import { ProductCard } from "./components/ProductCard";
import { StatsView } from "./components/StatsView";
import {
  ProductEditModal,
  type ProductDraft,
} from "./components/ProductEditModal";
import { PhotoCheckerModal } from "./components/PhotoCheckerModal";
import { PWAInstallButton } from "./components/PWAInstallButton";
import { OfflineIndicator } from "./components/OfflineIndicator";
import { DriveSyncModal, CloudSyncedIcon } from "./components/DriveSyncModal";

interface ToastState {
  message: string;
  undo?: () => void;
}

export default function App() {
  const [products, setProducts] = useState<Product[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loading, setLoading] = useState(true);

  const [view, setView] = useState<AppView>("sale");
  const [search, setSearch] = useState("");
  const [minusModeOpen, setMinusModeOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const [checkerOpen, setCheckerOpen] = useState(false);
  const [driveModalOpen, setDriveModalOpen] = useState(false);
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveSynced, setDriveSynced] = useState(false);

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editModalMode, setEditModalMode] = useState<"create" | "edit">("create");
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [newProductDraft, setNewProductDraft] = useState<Partial<ProductDraft> | null>(
    null
  );

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [frozenOrderIds, setFrozenOrderIds] = useState<string[] | null>(null);
  const [minusSessionSales, setMinusSessionSales] = useState<
    Record<string, StockMovement[]>
  >({});
  const minusSessionSalesRef = useRef<Record<string, StockMovement[]>>({});
  const productsRef = useRef<Product[]>(products);
  useEffect(() => {
    productsRef.current = products;
  }, [products]);
  useEffect(() => {
    minusSessionSalesRef.current = minusSessionSales;
  }, [minusSessionSales]);

  useEffect(() => {
    let active = true;
    loadAllData()
      .then((data) => {
        if (!active) return;
        setProducts(data.products);
        setMovements(data.movements);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const sortedProducts = useMemo(() => {
    const priority = (p: Product) => (isOutOfStock(p) ? 0 : isLowStock(p) ? 1 : 2);
    return [...products].sort((a, b) => priority(a) - priority(b));
  }, [products]);

  function setMinusMode(open: boolean) {
    if (open) {
      setFrozenOrderIds(sortedProducts.map((p) => p.id));
      minusSessionSalesRef.current = {};
      setMinusSessionSales({});
      setConfirmReset(false);
      setMinusModeOpen(true);
    } else {
      setMinusModeOpen(false);
      setFrozenOrderIds(null);
      minusSessionSalesRef.current = {};
      setMinusSessionSales({});
    }
  }

  function handleToggleMinus() {
    setMinusMode(!minusModeOpen);
  }

  function showToast(next: ToastState) {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(next);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 5000);
  }

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base =
      minusModeOpen && frozenOrderIds
        ? [
            ...frozenOrderIds
              .map((id) => products.find((p) => p.id === id))
              .filter((p): p is Product => Boolean(p)),
            ...products.filter((p) => !frozenOrderIds.includes(p.id)),
          ]
        : sortedProducts;

    if (!q) return base;
    return base.filter((p) =>
      `${p.name} ${p.aiDescription}`.toLowerCase().includes(q)
    );
  }, [products, sortedProducts, minusModeOpen, frozenOrderIds, search]);

  const sessionTotals = useMemo(() => {
    let qty = 0;
    let sum = 0;
    for (const list of Object.values(minusSessionSales)) {
      for (const m of list) {
        const count = Math.abs(m.delta);
        qty += count;
        sum += count * (m.price || 0);
      }
    }
    return { qty: roundQty(qty), sum: roundMoney(sum) };
  }, [minusSessionSales]);

  async function applyQuantityDelta(
    product: Product,
    delta: number,
    source: "tap" | "checker" | "edit"
  ) {
    const current = productsRef.current.find((p) => p.id === product.id) ?? product;
    const now = new Date().toISOString();
    const nextQty = roundQty(Math.max(0, current.quantity + delta));
    const actualDelta = roundQty(nextQty - current.quantity);
    if (actualDelta === 0) return;

    const prevMax = getMaxQuantity(current);
    const updatedProduct: Product = {
      ...current,
      quantity: nextQty,
      maxQuantity: Math.max(prevMax, nextQty),
      updatedAt: now,
    };

    const movement: StockMovement = {
      id: generateId(),
      productId: current.id,
      productName: current.name,
      type: actualDelta < 0 ? "sale" : "incoming",
      delta: actualDelta,
      price: current.salePrice,
      purchasePrice: current.purchasePrice,
      prevMaxQuantity: prevMax,
      source,
      createdAt: now,
    };

    productsRef.current = productsRef.current.map((p) =>
      p.id === current.id ? updatedProduct : p
    );
    setProducts((prev) => prev.map((p) => (p.id === current.id ? updatedProduct : p)));
    setMovements((prev) => [movement, ...prev]);
    setDriveSynced(false);

    if (source === "tap" && minusModeOpen) {
      const nextSession = {
        ...minusSessionSalesRef.current,
        [current.id]: [...(minusSessionSalesRef.current[current.id] ?? []), movement],
      };
      minusSessionSalesRef.current = nextSession;
      setMinusSessionSales(nextSession);
    }

    await Promise.all([putProduct(updatedProduct), putMovement(movement)]);

    if (source !== "tap") {
      showToast({
        message: `${current.name}: ${actualDelta > 0 ? "+" : "−"}${formatNumber(
          Math.abs(actualDelta)
        )} (${nextQty === 0 ? "снят" : `осталось ${formatNumber(nextQty)}`})`,
        undo: () => {
          void handleUndoMovement(movement);
        },
      });
    }
  }

  async function handleUndoMovement(movement: StockMovement) {
    const target = productsRef.current.find((p) => p.id === movement.productId);
    setMovements((prev) => prev.filter((m) => m.id !== movement.id));
    setDriveSynced(false);
    const currentList = minusSessionSalesRef.current[movement.productId];
    if (currentList) {
      const nextList = currentList.filter((m) => m.id !== movement.id);
      if (nextList.length !== currentList.length) {
        const nextSession = { ...minusSessionSalesRef.current };
        if (nextList.length === 0) {
          delete nextSession[movement.productId];
        } else {
          nextSession[movement.productId] = nextList;
        }
        minusSessionSalesRef.current = nextSession;
        setMinusSessionSales(nextSession);
      }
    }
    await removeMovement(movement.id);

    if (target) {
      const revertedQty = roundQty(Math.max(0, target.quantity - movement.delta));
      const revertedMax =
        movement.delta > 0 && typeof movement.prevMaxQuantity === "number"
          ? Math.max(revertedQty, movement.prevMaxQuantity)
          : Math.max(revertedQty, getMaxQuantity(target));
      const updated: Product = {
        ...target,
        quantity: revertedQty,
        maxQuantity: revertedMax,
        updatedAt: new Date().toISOString(),
      };
      productsRef.current = productsRef.current.map((p) =>
        p.id === target.id ? updated : p
      );
      setProducts((prev) => prev.map((p) => (p.id === target.id ? updated : p)));
      await putProduct(updated);
      if (movement.source !== "tap") {
        showToast({
          message: `Отменено: ${target.name} (сейчас ${formatNumber(revertedQty)})`,
        });
      }
    } else {
      showToast({ message: "Запись удалена из истории." });
    }
  }

  function handleUndoCardTap(productId: string) {
    const list = minusSessionSalesRef.current[productId];
    if (!list || list.length === 0) return;
    const lastMovement = list[list.length - 1];
    void handleUndoMovement(lastMovement);
  }

  async function handleCancelSellSession() {
    const allMovements = Object.values(minusSessionSalesRef.current).flat();
    if (allMovements.length === 0) {
      setMinusMode(false);
      return;
    }

    const idsToRemove = new Set(allMovements.map((m) => m.id));
    const deltaByProduct = new Map<string, number>();
    for (const m of allMovements) {
      deltaByProduct.set(
        m.productId,
        roundQty((deltaByProduct.get(m.productId) ?? 0) + m.delta)
      );
    }

    const now = new Date().toISOString();
    const updatedProducts: Product[] = [];
    const nextProducts = productsRef.current.map((p) => {
      const totalDelta = deltaByProduct.get(p.id);
      if (!totalDelta) return p;
      const revertedQty = roundQty(Math.max(0, p.quantity - totalDelta));
      const updated: Product = {
        ...p,
        quantity: revertedQty,
        maxQuantity: Math.max(revertedQty, getMaxQuantity(p)),
        updatedAt: now,
      };
      updatedProducts.push(updated);
      return updated;
    });

    productsRef.current = nextProducts;
    setProducts(nextProducts);
    setMovements((prev) => prev.filter((m) => !idsToRemove.has(m.id)));
    setDriveSynced(false);
    setMinusMode(false);

    await Promise.all([
      ...allMovements.map((m) => removeMovement(m.id)),
      ...updatedProducts.map((p) => putProduct(p)),
    ]);

    showToast({ message: "Продажа отменена — остатки возвращены." });
  }

  function openCreateModal(draft?: Partial<ProductDraft>) {
    setMinusMode(false);
    setEditModalMode("create");
    setEditingProduct(null);
    setNewProductDraft(draft ?? null);
    setEditModalOpen(true);
  }

  function openEditModal(product: Product) {
    setMinusMode(false);
    setEditModalMode("edit");
    setEditingProduct(product);
    setNewProductDraft(null);
    setEditModalOpen(true);
  }

  async function handleSaveProduct(draft: ProductDraft, existingId?: string) {
    const now = new Date().toISOString();

    if (existingId) {
      const prev = products.find((p) => p.id === existingId);
      if (!prev) return;

      const prevMax = getMaxQuantity(prev);
      const updated: Product = {
        ...prev,
        ...draft,
        maxQuantity: Math.max(prevMax, draft.quantity),
        updatedAt: now,
      };
      setProducts((list) => list.map((p) => (p.id === existingId ? updated : p)));
      setDriveSynced(false);
      await putProduct(updated);

      const diff = roundQty(draft.quantity - prev.quantity);
      if (diff !== 0) {
        const movement: StockMovement = {
          id: generateId(),
          productId: updated.id,
          productName: updated.name,
          type: diff < 0 ? "sale" : "incoming",
          delta: diff,
          price: updated.salePrice,
          purchasePrice: updated.purchasePrice,
          prevMaxQuantity: prevMax,
          source: "edit",
          createdAt: now,
        };
        setMovements((m) => [movement, ...m]);
        await putMovement(movement);
      }

      showToast({ message: `Сохранено: ${updated.name}` });
      return;
    }

    const created: Product = {
      id: generateId(),
      ...draft,
      maxQuantity: draft.quantity,
      updatedAt: now,
    };

    setProducts((list) => [created, ...list]);
    setDriveSynced(false);
    await putProduct(created);

    if (created.quantity > 0) {
      const movement: StockMovement = {
        id: generateId(),
        productId: created.id,
        productName: created.name,
        type: "incoming",
        delta: created.quantity,
        price: created.salePrice,
        purchasePrice: created.purchasePrice,
        source: "edit",
        createdAt: now,
      };
      setMovements((m) => [movement, ...m]);
      await putMovement(movement);
    }

    showToast({ message: `Добавлен: ${created.name}` });
  }

  async function handleDeleteProduct(productId: string) {
    const target = products.find((p) => p.id === productId);
    setProducts((list) => list.filter((p) => p.id !== productId));
    setDriveSynced(false);
    await removeProduct(productId);
    if (target) {
      showToast({ message: `Удалён: ${target.name}` });
    }
  }

  async function handleResetDemo() {
    const data = await resetToSeedData();
    productsRef.current = data.products;
    setProducts(data.products);
    setMovements(data.movements);
    setDriveSynced(false);
    setSearch("");
    setConfirmReset(false);
    setMinusMode(false);
    showToast({ message: "Восстановлен пример товаров." });
  }

  async function handleRestoreFromDrive(
    nextProducts: Product[],
    nextMovements: StockMovement[]
  ) {
    const saved = await replaceAllData(nextProducts, nextMovements);
    productsRef.current = saved.products;
    setProducts(saved.products);
    setMovements(saved.movements);
    setDriveSynced(true);
    setSearch("");
    setConfirmReset(false);
    setMinusMode(false);
    showToast({ message: "Данные загружены из Google Drive." });
  }

  return (
    <div className="min-h-screen bg-[#F6F7F9] dark:bg-[#0F1115] text-[#111827] dark:text-[#F3F4F6] flex flex-col">
      {/* Ultra-clean top bar */}
      <header className="sticky top-0 z-30 bg-white dark:bg-[#171A21] border-b border-[#E4E7EC] dark:border-[#2A2F3A]">
        <div className="max-w-[1360px] mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-4">
          {view === "sale" ? (
            <span className="text-lg font-extrabold tracking-tight text-[#111827] dark:text-[#F3F4F6] whitespace-nowrap shrink-0">
              Дневник лавки
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setView("sale")}
              className="inline-flex items-center gap-1.5 text-sm font-bold text-[#111827] dark:text-[#F3F4F6] hover:text-[#0F766E] dark:hover:text-[#2DD4BF] transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              Статистика
            </button>
          )}

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton disabled={minusModeOpen} />
            <button
              type="button"
              disabled={minusModeOpen}
              onClick={() => {
                if (minusModeOpen) return;
                setDriveModalOpen(true);
              }}
              className={`h-9 w-9 rounded-lg inline-flex items-center justify-center transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
                driveConnected && driveSynced
                  ? "bg-[#F0FDFA] dark:bg-[#0D2926] hover:bg-[#CCFBF1] dark:hover:bg-[#134E4A] text-[#0F766E] dark:text-[#2DD4BF]"
                  : driveConnected
                    ? "bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#0F766E] dark:text-[#2DD4BF]"
                    : "bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6]"
              }`}
              aria-label={
                driveConnected && driveSynced
                  ? "Google Drive — синхронизировано"
                  : driveConnected
                    ? "Google Drive — есть несохранённые изменения"
                    : "Синхронизация через Google Drive"
              }
              title={
                driveConnected && driveSynced
                  ? "Google Drive — синхронизировано"
                  : driveConnected
                    ? "Google Drive — есть несохранённые изменения"
                    : "Google Drive"
              }
            >
              {driveConnected && driveSynced ? (
                <CloudSyncedIcon className="w-[18px] h-[18px]" />
              ) : (
                <Cloud className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              disabled={minusModeOpen}
              onClick={() => {
                if (minusModeOpen) return;
                setView(view === "stats" ? "sale" : "stats");
              }}
              className={`h-9 px-3 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
                view === "stats"
                  ? "bg-[#111827] dark:bg-[#F3F4F6] text-white dark:text-[#111827]"
                  : "bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6]"
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              <span>Статистика</span>
            </button>
          </div>
        </div>
        <OfflineIndicator />
      </header>

      <main
        className={`flex-1 w-full max-w-[1360px] mx-auto ${
          view === "sale"
            ? "pb-24"
            : "px-3 sm:px-6 py-4 sm:py-5 pb-10 space-y-4"
        }`}
      >
        {view === "sale" && (
          <>
            {/* Search bar with integrated Camera icon */}
            <div className="px-3 sm:px-6 py-3">
              <div className="relative w-full">
                <Search className="w-4 h-4 text-[#6B7280] dark:text-[#8B93A1] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Поиск товара..."
                  className="w-full h-11 pl-11 pr-24 bg-white dark:bg-[#171A21] border border-[#E4E7EC] dark:border-[#2A2F3A] rounded-2xl text-sm sm:text-base text-[#111827] dark:text-[#F3F4F6] placeholder:text-[#9CA3AF] dark:placeholder:text-[#6B7280] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                />
                <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch("")}
                      className="h-8 w-8 text-[#6B7280] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6] rounded-xl inline-flex items-center justify-center"
                      aria-label="Очистить поиск"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={minusModeOpen}
                    onClick={() => {
                      if (minusModeOpen) return;
                      setCheckerOpen(true);
                    }}
                    className="h-8 w-8 bg-[#F0FDFA] dark:bg-[#0D2926] hover:bg-[#CCFBF1] dark:hover:bg-[#134E4A] text-[#0F766E] dark:text-[#2DD4BF] rounded-xl inline-flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    aria-label="Поиск и проверка по фото"
                    title="Проверить товар по фото"
                  >
                    <Camera className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {loading ? (
              <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-0.5 sm:gap-1 sm:px-6">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="aspect-[3/4] bg-[#E5E7EB] dark:bg-[#232731] animate-pulse"
                  />
                ))}
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="px-3 sm:px-6">
                <div className="bg-white dark:bg-[#171A21] border border-[#E4E7EC] dark:border-[#2A2F3A] rounded-2xl p-10 text-center">
                  <p className="text-base font-bold text-[#111827] dark:text-[#F3F4F6]">
                    {products.length === 0 ? "Товаров пока нет" : "Ничего не найдено"}
                  </p>
                  <p className="mt-1.5 text-sm text-[#6B7280] dark:text-[#8B93A1]">
                    {products.length === 0
                      ? "Нажмите иконку камеры в поиске или кнопку «+» внизу."
                      : "Попробуйте другое название или найдите по фото."}
                  </p>
                </div>
              </div>
            ) : (
              <section className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-0.5 sm:gap-1 sm:px-6">
                {filteredProducts.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    isMinusOpen={minusModeOpen}
                    sessionCount={minusSessionSales[product.id]?.length ?? 0}
                    onToggleMinus={handleToggleMinus}
                    onSellOne={(p) => void applyQuantityDelta(p, -1, "tap")}
                    onUndoTap={handleUndoCardTap}
                    onEdit={openEditModal}
                  />
                ))}
              </section>
            )}
          </>
        )}

        {view === "stats" && (
          <StatsView
            products={products}
            movements={movements}
            onUndoMovement={(m) => void handleUndoMovement(m)}
          />
        )}
      </main>

      <footer className="max-w-[1360px] w-full mx-auto px-3 sm:px-6 pb-6 pt-2 text-xs text-[#6B7280] dark:text-[#8B93A1] flex flex-wrap items-center justify-between gap-2">
        <span>Тап по товару — изменить · Тап по количеству → «+» продажа</span>

        {confirmReset && !minusModeOpen ? (
          <div className="inline-flex items-center gap-2">
            <span className="text-[#374151] dark:text-[#C4CAD4] font-medium">Стереть всё?</span>
            <button
              type="button"
              onClick={() => void handleResetDemo()}
              className="px-2.5 py-1 bg-[#B91C1C] hover:bg-[#991B1B] text-white font-semibold rounded-md"
            >
              Да
            </button>
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="px-2.5 py-1 bg-[#E5E7EB] dark:bg-[#232731] hover:bg-[#D1D5DB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] font-semibold rounded-md"
            >
              Нет
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={minusModeOpen}
            onClick={() => {
              if (!minusModeOpen) setConfirmReset(true);
            }}
            className="inline-flex items-center gap-1 hover:text-[#111827] dark:hover:text-[#F3F4F6] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Сбросить пример
          </button>
        )}
      </footer>

      {/* Bottom frozen sell bar (cancel X / totals / Done) while sell mode is active, otherwise New Product (+) FAB */}
      {view === "sale" && minusModeOpen ? (
        <div
          data-card-action="true"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-30 w-[calc(100%-24px)] max-w-md bg-[#111827] text-white rounded-full p-2 shadow-xl flex items-center justify-between gap-2.5"
        >
          <button
            type="button"
            onClick={() => void handleCancelSellSession()}
            className="h-10 w-10 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 text-white inline-flex items-center justify-center transition-transform shrink-0"
            aria-label="Отменить продажу"
            title="Отменить всю продажу"
          >
            <X className="w-5 h-5 stroke-[2.25]" />
          </button>

          <div className="flex items-baseline justify-center gap-2 min-w-0 flex-1">
            <span className="text-xs sm:text-sm font-medium text-white/80 whitespace-nowrap">
              <span className="font-mono tabular-nums font-bold text-white">
                {formatNumber(sessionTotals.qty)}
              </span>{" "}
              выбрано
            </span>
            {sessionTotals.sum > 0 && (
              <>
                <span className="text-white/40" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-base sm:text-lg font-extrabold text-white truncate">
                  {formatMoney(sessionTotals.sum)}
                </span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMinusMode(false)}
            className="h-10 px-5 rounded-full bg-[#0EA5E9] hover:bg-[#0284C7] active:scale-95 text-white text-sm font-bold transition-transform whitespace-nowrap shrink-0"
          >
            Готово
          </button>
        </div>
      ) : (
        view === "sale" && (
          <button
            type="button"
            onClick={() => openCreateModal()}
            className="fixed bottom-5 right-5 z-30 h-14 w-14 bg-[#0F766E] hover:bg-[#115E59] active:scale-[0.95] text-white rounded-full shadow-lg inline-flex items-center justify-center transition-transform"
            aria-label="Новый товар"
            title="Новый товар"
          >
            <Plus className="w-7 h-7 stroke-[2.5]" />
          </button>
        )
      )}

      {/* Undo toast shifted cleanly above floating button when on main screen */}
      {toast && (
        <div
          className={`fixed left-1/2 -translate-x-1/2 z-40 w-[calc(100%-24px)] max-w-md bg-[#111827] text-white rounded-xl px-4 py-3 shadow-lg flex items-center justify-between gap-3 ${
            view === "sale" ? "bottom-22" : "bottom-5"
          }`}
        >
          <span className="text-sm font-medium leading-snug">{toast.message}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            {toast.undo && (
              <button
                type="button"
                onClick={toast.undo}
                className="h-8 px-2.5 bg-white/15 hover:bg-white/25 rounded-lg text-xs font-bold inline-flex items-center gap-1"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Отменить
              </button>
            )}
            <button
              type="button"
              onClick={() => setToast(null)}
              className="p-1 text-white/70 hover:text-white"
              aria-label="Закрыть"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <ProductEditModal
        isOpen={editModalOpen}
        mode={editModalMode}
        product={editingProduct}
        existingProducts={products}
        initialDraft={newProductDraft}
        onClose={() => setEditModalOpen(false)}
        onSave={(draft, existingId) => void handleSaveProduct(draft, existingId)}
        onDelete={(id) => void handleDeleteProduct(id)}
      />

      <PhotoCheckerModal
        isOpen={checkerOpen}
        products={products}
        onClose={() => setCheckerOpen(false)}
        onQuickIncoming={(product, addQty) =>
          void applyQuantityDelta(product, addQty, "checker")
        }
        onCreateNewFromPhoto={(draft) => openCreateModal(draft)}
      />

      <DriveSyncModal
        isOpen={driveModalOpen}
        isSynced={driveSynced}
        products={products}
        movements={movements}
        onClose={() => setDriveModalOpen(false)}
        onRestoreData={handleRestoreFromDrive}
        onConnectionChange={(connected) => {
          setDriveConnected(connected);
          if (!connected) setDriveSynced(false);
        }}
        onSyncComplete={() => setDriveSynced(true)}
      />
    </div>
  );
}
