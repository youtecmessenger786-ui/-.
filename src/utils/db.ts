import type { Product, ShoppingNote, StockMovement } from "../types";

import { profile } from "./shopProfile";
const DB_NAME = profile.database;
const DB_VERSION = 2;
const STORE_PRODUCTS = "products";
const STORE_MOVEMENTS = "movements";
const STORE_META = "meta";
const STORE_SHOPPING_NOTES = "shoppingNotes";

type DbErrorHandler = (message: string) => void;
let dbErrorHandler: DbErrorHandler | null = null;

export function setDbErrorHandler(handler: DbErrorHandler | null): void {
  dbErrorHandler = handler;
}

function formatDbError(err: unknown): string {
  const name = err && typeof err === "object" && "name" in err ? String(err.name) : "";
  if (name === "QuotaExceededError") {
    return "Не хватает памяти на устройстве — изменение не сохранилось.";
  }
  return "Не удалось сохранить данные на устройстве.";
}

function notifyDbError(err: unknown): void {
  if (dbErrorHandler) {
    dbErrorHandler(formatDbError(err));
  }
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function resetDbConnection(): void {
  cachedDbPromise = null;
}

function getDatabase(): Promise<IDBDatabase> {
  if (cachedDbPromise) {
    return cachedDbPromise;
  }

  cachedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PRODUCTS)) {
        db.createObjectStore(STORE_PRODUCTS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_MOVEMENTS)) {
        db.createObjectStore(STORE_MOVEMENTS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORE_SHOPPING_NOTES)) {
        db.createObjectStore(STORE_SHOPPING_NOTES, { keyPath: "id" });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => resetDbConnection();
      db.onversionchange = () => {
        db.close();
        resetDbConnection();
      };
      // If browser settings were cleared independently, do not expose an
      // already claimed database as a guest catalog.
      const tx = db.transaction(STORE_META, "readwrite");
      const meta = tx.objectStore(STORE_META);
      const owner = meta.get("shopOwner");
      owner.onsuccess = () => {
        if (!owner.result) meta.put({key:"shopOwner",value:profile.account});
        else if (owner.result.value !== profile.account) tx.abort();
      };
      tx.oncomplete = () => resolve(db);
      tx.onabort = () => {
        db.close();
        resetDbConnection();
        reject(new Error("Не удалось проверить владельца лавки"));
      };
    };

    request.onerror = () => {
      resetDbConnection();
      reject(request.error);
    };

    request.onblocked = () => {
      resetDbConnection();
      reject(new Error("IndexedDB blocked"));
    };
  });

  return cachedDbPromise;
}

async function runWriteTx(
  storeNames: string | string[],
  action: (tx: IDBTransaction) => void
): Promise<void> {
  try {
    const db = await getDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeNames, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction error"));
      tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
      try { action(tx); } catch (error) { tx.abort(); reject(error); }
    });
  } catch (err) {
    notifyDbError(err);
    throw err;
  }
}

export function getSeedProducts(): Product[] {
  const now = new Date().toISOString();
  return [
    {
      id: "seed-usbc-cable",
      name: "Кабель USB-C плетёный 1м",
      aiDescription:
        "Белый плетёный кабель для зарядки и передачи данных, разъём USB Type-C с металлическими наконечниками.",
      imageDataUrl: "/src/assets/images/prod_usbc_cable_1798108278759.jpg",
      quantity: 12,
      maxQuantity: 20,
      salePrice: 35,
      purchasePrice: 20,
      updatedAt: now,
    },
    {
      id: "seed-phone-case",
      name: "Чехол силиконовый зелёный",
      aiDescription:
        "Матовый тёмно-зелёный защитный силиконовый чехол для смартфона с вырезом под тройную камеру.",
      imageDataUrl: "/src/assets/images/prod_phone_case_1798108279421.jpg",
      quantity: 2,
      maxQuantity: 25,
      salePrice: 45,
      purchasePrice: 22,
      updatedAt: now,
    },
    {
      id: "seed-photo-frame",
      name: "Фоторамка дерево дуб 10×15",
      aiDescription:
        "Прямоугольная деревянная фоторамка цвета натуральный дуб со светлым паспарту внутри.",
      imageDataUrl: "/src/assets/images/prod_photo_frame_1798108277693.jpg",
      quantity: 0,
      maxQuantity: 15,
      salePrice: 40,
      purchasePrice: 24,
      updatedAt: now,
    },
    {
      id: "seed-notebook-pen",
      name: "Блокнот бирюзовый + ручка",
      aiDescription:
        "Твёрдый блокнот цвета морской волны (бирюзовый) с чёрной металлической шариковой ручкой.",
      imageDataUrl: "/src/assets/images/prod_notebook_pen_1798108279626.jpg",
      quantity: 9,
      maxQuantity: 15,
      salePrice: 30,
      purchasePrice: 17,
      updatedAt: now,
    },
    {
      id: "seed-wireless-earbuds",
      name: "Наушники беспроводные белые",
      aiDescription:
        "Компактные матовые белые TWS-наушники в зарядном кейсе с разъёмом Type-C и серым вкладышем.",
      imageDataUrl: "/src/assets/images/prod_wireless_earbuds_1798108280006.jpg",
      quantity: 1,
      maxQuantity: 12,
      salePrice: 165,
      purchasePrice: 110,
      updatedAt: now,
    },
    {
      id: "seed-power-bank",
      name: "Повербанк чёрный тонкий",
      aiDescription:
        "Тонкий матовый чёрный внешний аккумулятор (повербанк) с USB-A и Type-C портами и белыми индикаторами.",
      imageDataUrl: "/src/assets/images/prod_power_bank_1798108278310.jpg",
      quantity: 0,
      maxQuantity: 10,
      salePrice: 190,
      purchasePrice: 135,
      updatedAt: now,
    },
  ];
}

function normalizeProduct(raw: Product & { minStock?: number }): Product {
  const qty = Number.isFinite(raw.quantity) ? Math.max(0, raw.quantity) : 0;
  const maxRaw = Number(raw.maxQuantity);
  const maxQuantity =
    Number.isFinite(maxRaw) && maxRaw > 0 ? Math.max(maxRaw, qty) : qty;

  return {
    id: raw.id,
    name: raw.name || "",
    aiDescription: raw.aiDescription || "",
    imageDataUrl: raw.imageDataUrl || "",
    quantity: qty,
    deficit: Math.max(0, raw.deficit || 0),
    pendingPhotoHash:raw.pendingPhotoHash,
    maxQuantity,
    salePrice: Number.isFinite(raw.salePrice) ? raw.salePrice : 0,
    purchasePrice: Number.isFinite(raw.purchasePrice) ? raw.purchasePrice : 0,
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}

export async function loadAllData(): Promise<{
  products: Product[];
  movements: StockMovement[];
  shoppingNotes: ShoppingNote[];
}> {
  const db = await getDatabase();

  const seeded = await new Promise<boolean>((resolve,reject) => {
    const tx = db.transaction(STORE_META, "readonly");
    const req = tx.objectStore(STORE_META).get("seeded_v1");
    req.onsuccess = () => resolve(Boolean(req.result));
    req.onerror = () => reject(req.error);
  });

  if (!seeded) {
    const seeds = profile.account || localStorage.getItem("dnevnik_account") ? [] : getSeedProducts();
    await runWriteTx([STORE_PRODUCTS, STORE_META], (tx) => {
      const pStore = tx.objectStore(STORE_PRODUCTS);
      for (const item of seeds) {
        pStore.put(item);
      }
      tx.objectStore(STORE_META).put({ key: "seeded_v1", value: true });
    });
    return { products: seeds, movements: [], shoppingNotes: [] };
  }

  const [rawProducts, movements, shoppingNotes] = await Promise.all([
    new Promise<Product[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PRODUCTS, "readonly");
      const req = tx.objectStore(STORE_PRODUCTS).getAll();
      req.onsuccess = () => resolve((req.result as Product[]) || []);
      req.onerror = () => reject(req.error);
    }),
    new Promise<StockMovement[]>((resolve, reject) => {
      const tx = db.transaction(STORE_MOVEMENTS, "readonly");
      const req = tx.objectStore(STORE_MOVEMENTS).getAll();
      req.onsuccess = () => resolve((req.result as StockMovement[]) || []);
      req.onerror = () => reject(req.error);
    }),
    new Promise<ShoppingNote[]>((resolve, reject) => {
      const tx = db.transaction(STORE_SHOPPING_NOTES, "readonly");
      const req = tx.objectStore(STORE_SHOPPING_NOTES).getAll();
      req.onsuccess = () => resolve((req.result as ShoppingNote[]) || []);
      req.onerror = () => reject(req.error);
    }),
  ]);

  const products = rawProducts.map((p) => normalizeProduct(p));
  products.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  movements.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  shoppingNotes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return { products, movements, shoppingNotes };
}

type Deletes = import("./multiDeviceSync").SyncTombstoneMap;
export interface Batch {
  products?: Product[];
  movements?: StockMovement[];
  notes?: ShoppingNote[];
  removeProducts?: string[];
  removeMovements?: string[];
  removeNotes?: string[];
}

export async function readDeletes(): Promise<Deletes | undefined> {
  const db = await getDatabase();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE_META).objectStore(STORE_META).get("deletes");
    req.onsuccess = () => resolve(req.result?.value);
    req.onerror = () => reject(req.error);
  });
}

export async function commitBatch(batch: Batch, deletes: Deletes): Promise<void> {
  await runWriteTx([STORE_PRODUCTS,STORE_MOVEMENTS,STORE_SHOPPING_NOTES,STORE_META], tx => {
    const p = tx.objectStore(STORE_PRODUCTS);
    const m = tx.objectStore(STORE_MOVEMENTS);
    const n = tx.objectStore(STORE_SHOPPING_NOTES);
    for (const id of batch.removeProducts ?? []) p.delete(id);
    for (const id of batch.removeMovements ?? []) m.delete(id);
    for (const id of batch.removeNotes ?? []) n.delete(id);
    for (const item of batch.products ?? []) p.put(item);
    for (const item of batch.movements ?? []) m.add(item);
    for (const item of batch.notes ?? []) n.put(item);
    tx.objectStore(STORE_META).put({key:"deletes",value:deletes});
  });
}

export async function replaceAllData(
  rawProducts: Product[],
  rawMovements: StockMovement[],
  rawShoppingNotes: ShoppingNote[] = [],
  syncDeletes?: Deletes
): Promise<{
  products: Product[];
  movements: StockMovement[];
  shoppingNotes: ShoppingNote[];
}> {
  const normalizedProducts = rawProducts.map((p) => normalizeProduct(p));
  const cleanMovements = Array.isArray(rawMovements) ? [...rawMovements] : [];
  const cleanNotes = Array.isArray(rawShoppingNotes) ? [...rawShoppingNotes] : [];
  normalizedProducts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  cleanMovements.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  cleanNotes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  await runWriteTx(
    [STORE_PRODUCTS, STORE_MOVEMENTS, STORE_SHOPPING_NOTES, STORE_META],
    (tx) => {
      const pStore = tx.objectStore(STORE_PRODUCTS);
      const mStore = tx.objectStore(STORE_MOVEMENTS);
      const nStore = tx.objectStore(STORE_SHOPPING_NOTES);
      if (syncDeletes) tx.objectStore(STORE_META).put({key:"deletes",value:syncDeletes});
      pStore.clear();
      mStore.clear();
      nStore.clear();
      for (const item of normalizedProducts) {
        pStore.put(item);
      }
      for (const movement of cleanMovements) {
        mStore.put(movement);
      }
      for (const note of cleanNotes) {
        nStore.put(note);
      }
      tx.objectStore(STORE_META).put({ key: "seeded_v1", value: true });
    }
  );

  return {
    products: normalizedProducts,
    movements: cleanMovements,
    shoppingNotes: cleanNotes,
  };
}
