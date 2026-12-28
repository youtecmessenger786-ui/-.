export type AppView = "sale" | "stats" | "shopping" | "help";

export interface Product {
  id: string;
  name: string;
  aiDescription: string;
  imageDataUrl: string;
  quantity: number;
  deficit?: number;
  pendingPhotoHash?: string;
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
  deviceId?: string;
  deviceName?: string;
  adjustment?: boolean;
  source: "tap" | "edit" | "checker";
  createdAt: string;
}

export interface ProductMatch {
  productId: string;
  confidence: "high" | "medium" | "low";
  reason: string;
  score?: number;
}

export interface IdentifyResult {
  detectedName: string;
  detectedDescription: string;
  matches: ProductMatch[];
}

export interface ShoppingNote {
  id: string;
  productId?: string;
  name: string;
  imageDataUrl?: string;
  note?: string;
  quantity?: number;
  salePrice?: number;
  purchasePrice?: number;
  createdAt: string;
}
