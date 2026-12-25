import type { Product, StockMovement } from "../types";

const DB_NAME = "skladfoto_db_v1";
const DB_VERSION = 1;
const STORE_PRODUCTS = "products";
const STORE_MOVEMENTS = "movements";
const STORE_META = "meta";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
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
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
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
}> {
  const db = await openDatabase();

  const seeded = await new Promise<boolean>((resolve) => {
    const tx = db.transaction(STORE_META, "readonly");
    const req = tx.objectStore(STORE_META).get("seeded_v1");
    req.onsuccess = () => resolve(Boolean(req.result));
    req.onerror = () => resolve(false);
  });

  if (!seeded) {
    const seeds = getSeedProducts();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_PRODUCTS, STORE_META], "readwrite");
      const pStore = tx.objectStore(STORE_PRODUCTS);
      for (const item of seeds) {
        pStore.put(item);
      }
      tx.objectStore(STORE_META).put({ key: "seeded_v1", value: true });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return { products: seeds, movements: [] };
  }

  const [rawProducts, movements] = await Promise.all([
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
  ]);

  db.close();

  const products = rawProducts.map((p) => normalizeProduct(p));
  products.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  movements.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return { products, movements };
}

export async function putProduct(product: Product): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PRODUCTS, "readwrite");
    tx.objectStore(STORE_PRODUCTS).put(product);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function removeProduct(productId: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PRODUCTS, "readwrite");
    tx.objectStore(STORE_PRODUCTS).delete(productId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function putMovement(movement: StockMovement): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_MOVEMENTS, "readwrite");
    tx.objectStore(STORE_MOVEMENTS).put(movement);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function removeMovement(movementId: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_MOVEMENTS, "readwrite");
    tx.objectStore(STORE_MOVEMENTS).delete(movementId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function resetToSeedData(): Promise<{
  products: Product[];
  movements: StockMovement[];
}> {
  const db = await openDatabase();
  const seeds = getSeedProducts();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PRODUCTS, STORE_MOVEMENTS, STORE_META], "readwrite");
    tx.objectStore(STORE_PRODUCTS).clear();
    tx.objectStore(STORE_MOVEMENTS).clear();
    const pStore = tx.objectStore(STORE_PRODUCTS);
    for (const item of seeds) {
      pStore.put(item);
    }
    tx.objectStore(STORE_META).put({ key: "seeded_v1", value: true });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return { products: seeds, movements: [] };
}

export async function replaceAllData(
  rawProducts: Product[],
  rawMovements: StockMovement[]
): Promise<{
  products: Product[];
  movements: StockMovement[];
}> {
  const normalizedProducts = rawProducts.map((p) => normalizeProduct(p));
  const cleanMovements = Array.isArray(rawMovements) ? [...rawMovements] : [];
  normalizedProducts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  cleanMovements.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PRODUCTS, STORE_MOVEMENTS, STORE_META], "readwrite");
    const pStore = tx.objectStore(STORE_PRODUCTS);
    const mStore = tx.objectStore(STORE_MOVEMENTS);
    pStore.clear();
    mStore.clear();
    for (const item of normalizedProducts) {
      pStore.put(item);
    }
    for (const movement of cleanMovements) {
      mStore.put(movement);
    }
    tx.objectStore(STORE_META).put({ key: "seeded_v1", value: true });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();

  return { products: normalizedProducts, movements: cleanMovements };
}

