import type { Product, ShoppingNote, StockMovement } from "../types";
import { getMaxQuantity, roundQty } from "./format";

export const DEVICE_SYNC_PREFIX = "dnevnik_sync_";
export const DEVICE_PHOTO_PREFIX = "dnevnik_photo_";

import { profile } from "./shopProfile";
const DEVICE_ID_KEY = profile.device;
const TOMBSTONES_KEY = profile.deletes;

export interface SyncTombstoneMap {
  products: Record<string, string>; // id -> deletedAt ISO
  notes: Record<string, string>;
  movements: Record<string, string>;
}

export interface SyncProductMeta {
  id: string;
  name: string;
  aiDescription: string;
  /** Present only for static bundled seed paths like "/src/assets/images/...". */
  imageRef?: string;
  /** Fast hash + length of imageDataUrl so devices fetch photos only once on change. */
  imageHash?: string;
  quantity: number;
  deficit?: number;
  maxQuantity: number;
  salePrice: number;
  purchasePrice: number;
  updatedAt: string;
}

export interface DeviceSyncPayload {
  version: 1;
  completeJournal?: boolean;
  deviceId: string;
  deviceName: string;
  updatedAt: string;
  products: SyncProductMeta[];
  movements: StockMovement[];
  shoppingNotes: ShoppingNote[];
  deletedProducts: Record<string, string>;
  deletedNotes: Record<string, string>;
  deletedMovements: Record<string, string>;
}

export interface ConnectedDeviceInfo {
  deviceId: string;
  deviceName: string;
  updatedAt: string;
  fileId: string;
  isCurrentDevice: boolean;
}

export function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return "localdevice";
  }
}

export function getDefaultDeviceName(): string {
  if (typeof navigator === "undefined") return "Устройство";
  const ua = navigator.userAgent || "";
  const lower = ua.toLowerCase();
  if (/ipad/.test(lower) || (/macintosh/.test(lower) && navigator.maxTouchPoints > 1)) {
    return "iPad";
  }
  if (/iphone/.test(lower)) return "iPhone";
  if (/android/.test(lower)) {
    return /mobile/.test(lower) ? "Android" : "Android-планшет";
  }
  if (/tablet/.test(lower)) return "Планшет";
  if (/mobile/.test(lower)) return "Телефон";
  if (/windows/.test(lower)) return "Windows";
  if (/macintosh|mac os x/.test(lower)) return "Mac";
  if (/linux/.test(lower)) return "Linux";
  return "Компьютер";
}

export function getDeviceName(): string {
  return getDefaultDeviceName();
}

export function loadTombstones(): SyncTombstoneMap {
  try {
    const raw = localStorage.getItem(TOMBSTONES_KEY);
    if (!raw) return { products: {}, notes: {}, movements: {} };
    const parsed = JSON.parse(raw) as Partial<SyncTombstoneMap>;
    return {
      products: parsed.products && typeof parsed.products === "object" ? parsed.products : {},
      notes: parsed.notes && typeof parsed.notes === "object" ? parsed.notes : {},
      movements: parsed.movements && typeof parsed.movements === "object" ? parsed.movements : {},
    };
  } catch {
    return { products: {}, notes: {}, movements: {} };
  }
}

// Old offline clients may return at any time. Keep deletion IDs until explicit compaction.
function pruneTombstones(map: Record<string, string>) { return map; }

export function stockBalance(p: {quantity: number; deficit?: number}) {
  return roundQty(p.quantity - (p.deficit || 0));
}

export function stockFields(balance: number) {
  return { quantity: Math.max(0, roundQty(balance)), deficit: Math.max(0, -roundQty(balance)) };
}

function totals(rows: StockMovement[]) {
  const map = new Map<string, number>();
  for (const row of rows) {
    map.set(row.productId, roundQty((map.get(row.productId) ?? 0) + row.delta));
  }
  return map;
}

export function saveTombstones(next: SyncTombstoneMap): SyncTombstoneMap {
  const pruned: SyncTombstoneMap = {
    products: pruneTombstones(next.products),
    notes: pruneTombstones(next.notes),
    movements: pruneTombstones(next.movements),
  };
  try {
    localStorage.setItem(TOMBSTONES_KEY, JSON.stringify(pruned));
  } catch {
    // ignore storage errors
  }
  return pruned;
}

export function isStaticImageRef(imageDataUrl: string): boolean {
  return Boolean(imageDataUrl) && !imageDataUrl.startsWith("data:");
}

/** Fast non-crypto FNV-1a hash + length string for photo change detection. */
export function computePhotoHash(imageDataUrl: string): string {
  if (!imageDataUrl || isStaticImageRef(imageDataUrl)) return "";
  let hash = 0x811c9dc5;
  const step = Math.max(1, Math.floor(imageDataUrl.length / 4096));
  for (let i = 0; i < imageDataUrl.length; i += step) {
    hash ^= imageDataUrl.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(36)}_${imageDataUrl.length.toString(36)}`;
}

export function getPhotoFileName(productId: string, hash: string): string {
  const safeId = productId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "item";
  const safeHash = hash.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "0";
  return `${DEVICE_PHOTO_PREFIX}${safeId}_${safeHash}.txt`;
}

export function toSyncProductMeta(product: Product): SyncProductMeta {
  const isStatic = isStaticImageRef(product.imageDataUrl);
  return {
    id: product.id,
    name: product.name,
    aiDescription: product.aiDescription,
    imageRef: !product.pendingPhotoHash && isStatic ? product.imageDataUrl : undefined,
    imageHash: product.pendingPhotoHash || (!isStatic && product.imageDataUrl ? computePhotoHash(product.imageDataUrl) : undefined),
    quantity: product.quantity,
    deficit: product.deficit,
    maxQuantity: getMaxQuantity(product),
    salePrice: product.salePrice,
    purchasePrice: product.purchasePrice,
    updatedAt: product.updatedAt,
  };
}

export function buildDeviceSyncPayload(input: {
  deviceId: string;
  deviceName: string;
  products: Product[];
  movements: StockMovement[];
  shoppingNotes: ShoppingNote[];
  tombstones: SyncTombstoneMap;
}): DeviceSyncPayload {
  const recentMovements = input.movements;

  return {
    version: 1, completeJournal: true,
    deviceId: input.deviceId,
    deviceName: input.deviceName,
    updatedAt: new Date().toISOString(),
    products: input.products.map(toSyncProductMeta),
    movements: recentMovements,
    shoppingNotes: input.shoppingNotes,
    deletedProducts: input.tombstones.products,
    deletedNotes: input.tombstones.notes,
    deletedMovements: input.tombstones.movements,
  };
}

export function isUntouchedSeedCatalog(
  products: Product[],
  movements: StockMovement[],
  shoppingNotes: ShoppingNote[]
): boolean {
  if (movements.length > 0 || shoppingNotes.length > 0) return false;
  if (products.length === 0) return true;
  return products.every((p) => p.id.startsWith("seed-"));
}

export interface MergeResult {
  products: Product[];
  movements: StockMovement[];
  shoppingNotes: ShoppingNote[];
  tombstones: SyncTombstoneMap;
  changed: boolean;
  missingPhotos: Array<{ productId: string; hash: string }>;
  newRemoteMovementsCount: number;
}

function mergeTombstoneMaps(
  base: Record<string, string>,
  incoming: Record<string, string>
): Record<string, string> {
  const out = { ...base };
  for (const [id, ts] of Object.entries(incoming || {})) {
    if (!id || typeof ts !== "string") continue;
    if (!out[id] || ts > out[id]) {
      out[id] = ts;
    }
  }
  return out;
}

/**
 * Pure, conflict-safe merge of local catalog with remote device delta payloads.
 * - Movements merge by union (no lost simultaneous sales across phones).
 * - Deleted movements reverse their delta exactly once on devices that had applied them.
 * - Product metadata merges LWW by updatedAt; quantity stays accurate via movement deltas.
 * - Photo blobs are tracked by hash and downloaded lazily once per change.
 */
export function mergeSyncState(input: {
  localProducts: Product[];
  localMovements: StockMovement[];
  localNotes: ShoppingNote[];
  localTombstones: SyncTombstoneMap;
  remotePayloads: DeviceSyncPayload[];
}): MergeResult {
  let changed = false;
  let newRemoteMovementsCount = 0;

  let mergedProductDeletes = { ...input.localTombstones.products };
  let mergedNoteDeletes = { ...input.localTombstones.notes };
  let mergedMovementDeletes = { ...input.localTombstones.movements };

  for (const remote of input.remotePayloads) {
    mergedProductDeletes = mergeTombstoneMaps(mergedProductDeletes, remote.deletedProducts);
    mergedNoteDeletes = mergeTombstoneMaps(mergedNoteDeletes, remote.deletedNotes);
    mergedMovementDeletes = mergeTombstoneMaps(mergedMovementDeletes, remote.deletedMovements);
  }

  const productMap = new Map<string, Product>(
    input.localProducts.map((p) => [p.id, { ...p }])
  );
  const localMovementById = new Map<string, StockMovement>(
    input.localMovements.map((m) => [m.id, m])
  );
  const movementMap = new Map<string, StockMovement>(localMovementById);
  const noteMap = new Map<string, ShoppingNote>(
    input.localNotes.map((n) => [n.id, { ...n }])
  );

  const missingPhotosMap = new Map<string, string>();
  const opening = new Map<string, number>();
  const capture = (items: SyncProductMeta[] | Product[], rows: StockMovement[]) => {
    const sums = totals(rows);
    for (const p of items) {
      opening.set(p.id, roundQty(stockBalance(p) - (sums.get(p.id) ?? 0)));
    }
  };
  // Recover each original balance from the SAME snapshot as its journal.
  // Prefer the newest snapshot for legacy manual corrections.
  const snapshots = [
    ...input.remotePayloads.map(p => ({products:p.products, movements:p.movements})),
    {products:input.localProducts, movements:input.localMovements}
  ];
  const latest = new Map<string, string>();
  for (const snapshot of snapshots) {
    capture(snapshot.products.filter(p => {
      if (latest.has(p.id) && latest.get(p.id)! >= p.updatedAt) return false;
      latest.set(p.id, p.updatedAt);
      return true;
    }), snapshot.movements);
  }
  for (const id of movementMap.keys()) {
    if (mergedMovementDeletes[id]) {
      movementMap.delete(id);
      changed = true;
    }
  }
  if (JSON.stringify([mergedProductDeletes,mergedNoteDeletes,mergedMovementDeletes]) !==
      JSON.stringify([input.localTombstones.products,input.localTombstones.notes,input.localTombstones.movements])) changed = true;

  // 2. Apply remote product metadata (LWW by updatedAt) & discover brand-new products.
  const remoteProductsById = new Map<string, SyncProductMeta>();
  for (const remote of input.remotePayloads) {
    for (const meta of remote.products || []) {
      if (!meta?.id) continue;
      const deletedAt = mergedProductDeletes[meta.id];
      if (deletedAt) continue;
      const prev = remoteProductsById.get(meta.id);
      if (!prev || (meta.updatedAt || "") > (prev.updatedAt || "")) {
        remoteProductsById.set(meta.id, meta);
      }
    }
  }

  for (const [pId, meta] of remoteProductsById.entries()) {
    const local = productMap.get(pId);
    if (!local) {

      const created: Product = {
        id: meta.id,
        name: meta.name || "",
        aiDescription: meta.aiDescription || "",
        imageDataUrl: meta.imageRef || "",
        pendingPhotoHash:meta.imageHash,
        quantity: Number.isFinite(meta.quantity) ? Math.max(0, meta.quantity) : 0,
        maxQuantity: Number.isFinite(meta.maxQuantity) ? Math.max(0, meta.maxQuantity) : Math.max(0, meta.quantity || 0),
        salePrice: Number.isFinite(meta.salePrice) ? meta.salePrice : 0,
        purchasePrice: Number.isFinite(meta.purchasePrice) ? meta.purchasePrice : 0,
        updatedAt: meta.updatedAt || new Date().toISOString(),
      };
      productMap.set(pId, created);
      if (!meta.imageRef && meta.imageHash) {
        missingPhotosMap.set(pId, meta.imageHash);
      }
      changed = true;
    } else if (meta.updatedAt === local.updatedAt && meta.imageHash && !local.imageDataUrl) {
      missingPhotosMap.set(pId,meta.imageHash);
    } else if ((meta.updatedAt || "") > (local.updatedAt || "")) {
      const localHash = computePhotoHash(local.imageDataUrl);
      const needsRemotePhoto = Boolean(meta.imageHash && meta.imageHash !== localHash);
      const nextImage = meta.imageRef
        ? meta.imageRef
        : !meta.imageHash
        ? ""
        : local.imageDataUrl;

      productMap.set(pId, {
        ...local,
        name: meta.name ?? local.name,
        aiDescription: meta.aiDescription ?? local.aiDescription,
        imageDataUrl: nextImage,
        pendingPhotoHash:needsRemotePhoto ? meta.imageHash : undefined,
        salePrice: Number.isFinite(meta.salePrice) ? meta.salePrice : local.salePrice,
        purchasePrice: Number.isFinite(meta.purchasePrice)
          ? meta.purchasePrice
          : local.purchasePrice,
        maxQuantity: Math.max(getMaxQuantity(local), meta.maxQuantity || 0),
        updatedAt: meta.updatedAt,
      });
      if (needsRemotePhoto && meta.imageHash) {
        missingPhotosMap.set(pId, meta.imageHash);
      }
      changed = true;
    }
  }

  // IDs are never reused. Deletion wins over stale offline edits.
  for (const [pId, deletedAt] of Object.entries(mergedProductDeletes)) {
    const existing = productMap.get(pId);
    if (existing && deletedAt) {
      productMap.delete(pId);
      missingPhotosMap.delete(pId);
      changed = true;
    }
  }

  // 4. Union new remote movements and apply their quantity delta onto existing local products.
  for (const remote of input.remotePayloads) {
    for (const m of remote.movements || []) {
      if (!m?.id || mergedMovementDeletes[m.id] || movementMap.has(m.id)) continue;
      movementMap.set(m.id, m);
      changed = true;
      newRemoteMovementsCount += 1;

    }
  }
  const sums = totals(Array.from(movementMap.values()));
  for (const p of productMap.values()) {
    const balance = roundQty((opening.get(p.id) ?? 0) + (sums.get(p.id) ?? 0));
    if (balance !== stockBalance(p)) changed = true;
    Object.assign(p, stockFields(balance));
    p.maxQuantity = Math.max(getMaxQuantity(p), p.quantity);
  }

  // 5. Merge shopping notes by id (LWW by createdAt) + apply note tombstones.
  for (const remote of input.remotePayloads) {
    for (const note of remote.shoppingNotes || []) {
      if (!note?.id) continue;
      const deletedAt = mergedNoteDeletes[note.id];
      if (deletedAt) continue;
      const existing = noteMap.get(note.id);
      if (!existing) {
        noteMap.set(note.id, { ...note });
        changed = true;
      } else if ((note.createdAt || "") > (existing.createdAt || "")) {
        noteMap.set(note.id, { ...note });
        changed = true;
      }
    }
  }
  for (const [noteId, deletedAt] of Object.entries(mergedNoteDeletes)) {
    const existing = noteMap.get(noteId);
    if (existing && deletedAt) {
      noteMap.delete(noteId);
      changed = true;
    }
  }

  for (const p of productMap.values()) {
    if (p.pendingPhotoHash) missingPhotosMap.set(p.id,p.pendingPhotoHash);
  }
  const nextProducts = Array.from(productMap.values()).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );
  const nextMovements = Array.from(movementMap.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
  const nextNotes = Array.from(noteMap.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );

  return {
    products: nextProducts,
    movements: nextMovements,
    shoppingNotes: nextNotes,
    tombstones: {
      products: mergedProductDeletes,
      notes: mergedNoteDeletes,
      movements: mergedMovementDeletes,
    },
    changed,
    missingPhotos: Array.from(missingPhotosMap.entries()).map(([productId, hash]) => ({
      productId,
      hash,
    })),
    newRemoteMovementsCount,
  };
}
