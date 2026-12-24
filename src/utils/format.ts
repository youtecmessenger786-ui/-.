import type { Product } from "../types";

export function formatMoney(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  return rounded.toLocaleString("ru-RU", {
    minimumFractionDigits: rounded % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 1000) / 1000;
  return rounded.toLocaleString("ru-RU", { maximumFractionDigits: 3 });
}

export function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function isToday(iso: string): boolean {
  const date = new Date(iso);
  const now = new Date();
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

export function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export function getMaxQuantity(product: Product): number {
  const max = Number(product.maxQuantity);
  if (Number.isFinite(max) && max > 0) return Math.max(max, product.quantity);
  return Math.max(0, product.quantity);
}

export function getLowStockThreshold(product: Product): number {
  const max = getMaxQuantity(product);
  if (max <= 0) return 0;
  return Math.max(3, max * 0.3);
}

export function isOutOfStock(product: Product): boolean {
  return product.quantity <= 0;
}

export function isLowStock(product: Product): boolean {
  if (product.quantity <= 0) return false;
  const max = getMaxQuantity(product);
  if (max <= 0 || product.quantity >= max) return false;
  return product.quantity < Math.max(3, max * 0.3);
}

export function isNeedBuy(product: Product): boolean {
  return isOutOfStock(product) || isLowStock(product);
}
