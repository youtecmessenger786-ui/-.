export type AppView = "sale" | "stats";

export interface Product {
  id: string;
  name: string;
  aiDescription: string;
  imageDataUrl: string;
  quantity: number;
  maxQuantity: number;
  salePrice: number;
  purchasePrice: number;
  updatedAt: string;
}

export interface StockMovement {
  id: string;
  productId: string;
  productName: string;
  type: "sale" | "incoming";
  delta: number;
  price: number;
  purchasePrice?: number;
  prevMaxQuantity?: number;
  source: "tap" | "edit" | "checker";
  createdAt: string;
}

export interface ProductMatch {
  productId: string;
  confidence: "high" | "medium" | "low";
  reason: string;
}

export interface IdentifyResult {
  detectedName: string;
  detectedDescription: string;
  matches: ProductMatch[];
}
