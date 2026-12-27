import type { Product, ShoppingNote, StockMovement } from "../types";

const DB_NAME = "skladfoto_db_v1";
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
      resolve(db);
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
      action(tx);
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

  const seeded = await new Promise<boolean>((resolve) => {
    const tx = db.transaction(STORE_META, "readonly");
    const req = tx.objectStore(STORE_META).get("seeded_v1");
    req.onsuccess = () => resolve(Boolean(req.result));
    req.onerror = () => resolve(false);
  });

  if (!seeded) {
    const seeds = getSeedProducts();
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

export async function putProduct(product: Product): Promise<void> {
  await runWriteTx(STORE_PRODUCTS, (tx) => {
    tx.objectStore(STORE_PRODUCTS).put(product);
  });
}

export async function removeProduct(productId: string): Promise<void> {
  await runWriteTx(STORE_PRODUCTS, (tx) => {
    tx.objectStore(STORE_PRODUCTS).delete(productId);
  });
}

export async function putMovement(movement: StockMovement): Promise<void> {
  await runWriteTx(STORE_MOVEMENTS, (tx) => {
    tx.objectStore(STORE_MOVEMENTS).put(movement);
  });
}

export async function removeMovement(movementId: string): Promise<void> {
  await runWriteTx(STORE_MOVEMENTS, (tx) => {
    tx.objectStore(STORE_MOVEMENTS).delete(movementId);
  });
}

export async function putShoppingNote(note: ShoppingNote): Promise<void> {
  await runWriteTx(STORE_SHOPPING_NOTES, (tx) => {
    tx.objectStore(STORE_SHOPPING_NOTES).put(note);
  });
}

export async function removeShoppingNote(noteId: string): Promise<void> {
  await runWriteTx(STORE_SHOPPING_NOTES, (tx) => {
    tx.objectStore(STORE_SHOPPING_NOTES).delete(noteId);
  });
}

export async function resetToSeedData(): Promise<{
  products: Product[];
  movements: StockMovement[];
  shoppingNotes: ShoppingNote[];
}> {
  const seeds = getSeedProducts();
  await runWriteTx(
    [STORE_PRODUCTS, STORE_MOVEMENTS, STORE_SHOPPING_NOTES, STORE_META],
    (tx) => {
      tx.objectStore(STORE_PRODUCTS).clear();
      tx.objectStore(STORE_MOVEMENTS).clear();
      tx.objectStore(STORE_SHOPPING_NOTES).clear();
      const pStore = tx.objectStore(STORE_PRODUCTS);
      for (const item of seeds) {
        pStore.put(item);
      }
      tx.objectStore(STORE_META).put({ key: "seeded_v1", value: true });
    }
  );
  return { products: seeds, movements: [], shoppingNotes: [] };
}

export async function replaceAllData(
  rawProducts: Product[],
  rawMovements: StockMovement[],
  rawShoppingNotes: ShoppingNote[] = []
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
