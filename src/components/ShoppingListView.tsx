import {
  type TextareaHTMLAttributes,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Camera,
  Check,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";
import type { Product, ShoppingNote, StockMovement } from "../types";
import { compressImageFile } from "../utils/image";
import {
  formatNumber,
  getMaxQuantity,
  isLowStock,
  isOutOfStock,
  roundMoney,
  roundQty,
} from "../utils/format";
import {
  describePhotoInline,
  identifyPhotoWithCatalog,
} from "../utils/identifyPhoto";
import {
  type MatchCandidate,
  MatchPickerScreen,
} from "./MatchPickerScreen";

export interface BoughtRestockItem {
  product: Product;
  qty: number;
  purchasePrice?: number;
  salePrice?: number;
}

export interface BoughtNewNoteItem {
  note: ShoppingNote;
  qty: number;
  purchasePrice?: number;
  salePrice?: number;
}

interface ShoppingListViewProps {
  products: Product[];
  movements: StockMovement[];
  shoppingNotes: ShoppingNote[];
  focusProductId?: string | null;
  onFocusHandled?: () => void;
  draftPrefill?: {
    name: string;
    imageDataUrl: string;
    nonce: number;
  } | null;
  onDraftPrefillHandled?: () => void;
  clearChecksSignal?: number;
  onCommitBoughtItems: (
    restockItems: BoughtRestockItem[],
    newNoteItems: BoughtNewNoteItem[]
  ) => void;
  onSaveNote: (note: {
    id?: string;
    productId?: string;
    name: string;
    imageDataUrl?: string;
    quantity?: number;
    purchasePrice?: number;
    salePrice?: number;
  }) => void;
  onUpdateProduct?: (
    productId: string,
    patch: { name?: string; imageDataUrl?: string; quantity?: number }
  ) => void;
  onDeleteNote: (noteId: string) => void;
}

const STORAGE_KEY = "lavka_shopping_checks_v2";

interface CardEdits {
  qty?: string;
  buy?: string;
  sell?: string;
}

interface PersistedState {
  boughtRestock: Record<string, boolean>;
  boughtNotes: Record<string, boolean>;
  restockEdits: Record<string, CardEdits>;
  noteEdits: Record<string, CardEdits>;
}

function loadState(): PersistedState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { boughtRestock: {}, boughtNotes: {}, restockEdits: {}, noteEdits: {} };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    return {
      boughtRestock:
        parsed.boughtRestock && typeof parsed.boughtRestock === "object"
          ? parsed.boughtRestock
          : {},
      boughtNotes:
        parsed.boughtNotes && typeof parsed.boughtNotes === "object"
          ? parsed.boughtNotes
          : {},
      restockEdits:
        parsed.restockEdits && typeof parsed.restockEdits === "object"
          ? parsed.restockEdits
          : {},
      noteEdits:
        parsed.noteEdits && typeof parsed.noteEdits === "object"
          ? parsed.noteEdits
          : {},
    };
  } catch {
    return { boughtRestock: {}, boughtNotes: {}, restockEdits: {}, noteEdits: {} };
  }
}

function saveState(next: PersistedState) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
}

function getTargetAndSuggestedQty(
  product: Product,
  lastIncomingQty: number
): { targetFull: number; suggestedQty: number } {
  const maxQty = getMaxQuantity(product);
  const targetFull = Math.max(lastIncomingQty, maxQty);

  if (targetFull > product.quantity) {
    return {
      targetFull: roundQty(targetFull),
      suggestedQty: Math.max(1, roundQty(targetFull - product.quantity)),
    };
  }
  if (lastIncomingQty > 0) {
    return {
      targetFull: roundQty(targetFull),
      suggestedQty: Math.max(1, roundQty(lastIncomingQty)),
    };
  }
  return {
    targetFull: roundQty(targetFull),
    suggestedQty: 1,
  };
}

function parsePositiveQty(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const parsed = Number(raw.replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? roundQty(parsed) : fallback;
}

function parseOptionalMoney(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const parsed = Number(trimmed.replace(",", "."));
  return Number.isFinite(parsed) && parsed >= 0 ? roundMoney(parsed) : fallback;
}

function AutoResizeTextarea({
  value,
  className = "",
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  const syncHeight = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };

  useLayoutEffect(() => {
    syncHeight();
  }, [value]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let lastWidth = el.clientWidth;

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width ?? el.clientWidth;
        if (width !== lastWidth) {
          lastWidth = width;
          syncHeight();
        }
      });
      observer.observe(el);
      return () => observer.disconnect();
    }

    window.addEventListener("resize", syncHeight);
    return () => window.removeEventListener("resize", syncHeight);
  }, []);

  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      className={`overflow-hidden resize-none ${className}`}
      {...props}
    />
  );
}

export function ShoppingListView({
  products,
  movements,
  shoppingNotes,
  focusProductId = null,
  onFocusHandled,
  draftPrefill = null,
  onDraftPrefillHandled,
  clearChecksSignal = 0,
  onCommitBoughtItems,
  onSaveNote,
  onUpdateProduct,
  onDeleteNote,
}: ShoppingListViewProps) {
  const newPhotoRef = useRef<HTMLInputElement | null>(null);
  const notePhotoInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const restockPhotoInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // Inline composer (first card in the list row — no bottom sheet needed).
  const [draftImage, setDraftImage] = useState("");
  const [draftText, setDraftText] = useState("");
  const [draftQty, setDraftQty] = useState("");
  const [draftBuy, setDraftBuy] = useState("");
  const [draftSell, setDraftSell] = useState("");
  const [draftAiLoading, setDraftAiLoading] = useState(false);
  const [draftMatchedProductId, setDraftMatchedProductId] = useState<string | null>(
    null
  );

  const [aiLoadingNoteId, setAiLoadingNoteId] = useState<string | null>(null);
  const [noteTextDrafts, setNoteTextDrafts] = useState<Record<string, string>>({});
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);

  const [aiLoadingRestockId, setAiLoadingRestockId] = useState<string | null>(null);
  const [restockNameDrafts, setRestockNameDrafts] = useState<Record<string, string>>({});
  const [editingRestockId, setEditingRestockId] = useState<string | null>(null);

  const [adjustingStockProductId, setAdjustingStockProductId] = useState<string | null>(
    null
  );
  const [stockDraft, setStockDraft] = useState("");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const [photoPreview, setPhotoPreview] = useState<{
    src: string;
    alt: string;
    onReplace: () => void;
  } | null>(null);

  const [matchPicker, setMatchPicker] = useState<{
    queryImage: string;
    suggestedNewName: string;
    candidates: MatchCandidate[];
  } | null>(null);

  const restockEditBackupRef = useRef<
    Record<string, { name: string | undefined; edits: CardEdits | undefined }>
  >({});
  const noteEditBackupRef = useRef<
    Record<string, { name: string | undefined; edits: CardEdits | undefined }>
  >({});
  const cancellingRestockIdRef = useRef<string | null>(null);
  const cancellingNoteIdRef = useRef<string | null>(null);

  const [state, setState] = useState<PersistedState>(() => loadState());

  useEffect(() => {
    saveState(state);
  }, [state]);

  useEffect(() => {
    if (clearChecksSignal === 0) return;
    setState((prev) => ({
      ...prev,
      boughtRestock: {},
      boughtNotes: {},
    }));
  }, [clearChecksSignal]);

  useEffect(() => {
    if (!focusProductId) return;
    const timer = window.setTimeout(() => {
      const target = Array.from(
        document.querySelectorAll<HTMLElement>("[data-restock-product-id]")
      ).find((el) => el.dataset.restockProductId === focusProductId);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      setHighlightedId(focusProductId);
      onFocusHandled?.();
    }, 90);
    const clearTimer = window.setTimeout(() => {
      setHighlightedId((prev) => (prev === focusProductId ? null : prev));
    }, 2400);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(clearTimer);
    };
  }, [focusProductId, onFocusHandled]);

  useEffect(() => {
    if (!draftPrefill) return;
    setDraftImage(draftPrefill.imageDataUrl);
    setDraftText(draftPrefill.name);
    setDraftMatchedProductId(null);
    setDraftQty("");
    setDraftBuy("");
    setDraftSell("");
    window.scrollTo({ top: 0, behavior: "smooth" });
    onDraftPrefillHandled?.();
  }, [draftPrefill, onDraftPrefillHandled]);

  const lastIncomingByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of movements) {
      if (m.type === "incoming" && m.delta > 0 && !map.has(m.productId)) {
        map.set(m.productId, m.delta);
      }
    }
    return map;
  }, [movements]);

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  const { restockEntries, newItemNotes } = useMemo(() => {
    const manualNoteByProductId = new Map<string, ShoppingNote>();
    const notesList: ShoppingNote[] = [];

    for (const note of shoppingNotes) {
      if (note.productId && productById.has(note.productId)) {
        if (!manualNoteByProductId.has(note.productId)) {
          manualNoteByProductId.set(note.productId, note);
        }
      } else {
        notesList.push(note);
      }
    }

    const seenProductIds = new Set<string>();
    const restock: { product: Product; manualNote?: ShoppingNote }[] = [];

    for (const p of products) {
      if (isOutOfStock(p) || isLowStock(p)) {
        seenProductIds.add(p.id);
        restock.push({
          product: p,
          manualNote: manualNoteByProductId.get(p.id),
        });
      }
    }

    for (const [productId, manualNote] of manualNoteByProductId.entries()) {
      if (!seenProductIds.has(productId)) {
        const product = productById.get(productId);
        if (product) {
          seenProductIds.add(productId);
          restock.push({ product, manualNote });
        }
      }
    }

    restock.sort((a, b) => {
      const rank = (entry: { product: Product; manualNote?: ShoppingNote }) =>
        isOutOfStock(entry.product) ? 0 : isLowStock(entry.product) ? 1 : 2;
      return rank(a) - rank(b);
    });

    return { restockEntries: restock, newItemNotes: notesList };
  }, [products, productById, shoppingNotes]);

  const boughtRestockEntries = restockEntries.filter(
    (entry) => state.boughtRestock[entry.product.id]
  );
  const boughtNoteEntries = newItemNotes.filter(
    (note) => state.boughtNotes[note.id]
  );
  const boughtCount = boughtRestockEntries.length + boughtNoteEntries.length;
  const totalCount = restockEntries.length + newItemNotes.length;

  function keepVisible(el: HTMLElement) {
    window.setTimeout(() => {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 120);
  }

  async function handleDraftPhoto(file: File | undefined) {
    if (!file || !file.type.startsWith("image/")) return;
    try {
      const compressed = await compressImageFile(file, 560, 0.8);
      setDraftImage(compressed.dataUrl);
      setDraftMatchedProductId(null);
    } catch {
      // ignore invalid image
    }
  }

  function applyMatchedProductToDraft(matchedProduct: Product) {
    const lastIncoming = lastIncomingByProductId.get(matchedProduct.id) ?? 0;
    const { suggestedQty } = getTargetAndSuggestedQty(
      matchedProduct,
      lastIncoming
    );
    setDraftMatchedProductId(matchedProduct.id);
    setDraftText(matchedProduct.name);
    setDraftQty(String(suggestedQty > 0 ? suggestedQty : 1));
    setDraftBuy(
      matchedProduct.purchasePrice > 0
        ? String(matchedProduct.purchasePrice)
        : ""
    );
    setDraftSell(
      matchedProduct.salePrice > 0 ? String(matchedProduct.salePrice) : ""
    );
  }

  async function handleDraftAi() {
    if (!draftImage || draftAiLoading) return;
    setDraftAiLoading(true);
    try {
      const { text, matchedProduct, candidates } = await identifyPhotoWithCatalog(
        draftImage,
        draftText.trim(),
        products
      );
      if (matchedProduct) {
        applyMatchedProductToDraft(matchedProduct);
      } else if (candidates.length > 0) {
        setMatchPicker({
          queryImage: draftImage,
          suggestedNewName: text || draftText.trim(),
          candidates,
        });
      } else {
        setDraftMatchedProductId(null);
        if (text) setDraftText(text);
      }
    } finally {
      setDraftAiLoading(false);
    }
  }

  function handleAddDraftToList() {
    const cleanText = draftText.trim();
    if (!cleanText && !draftImage) return;
    const matched = draftMatchedProductId
      ? productById.get(draftMatchedProductId)
      : undefined;

    if (matched) {
      const nextQty = parsePositiveQty(draftQty, 1);
      const nextBuy = parseOptionalMoney(draftBuy, matched.purchasePrice);
      const nextSell = parseOptionalMoney(draftSell, matched.salePrice);
      updateRestockEdit(matched.id, {
        qty: String(nextQty),
        buy: nextBuy > 0 ? String(nextBuy) : "",
        sell: nextSell > 0 ? String(nextSell) : "",
      });
      onSaveNote({
        productId: matched.id,
        name: cleanText || matched.name,
        imageDataUrl: matched.imageDataUrl || draftImage || undefined,
        quantity: nextQty,
        purchasePrice: nextBuy,
        salePrice: nextSell,
      });
    } else {
      onSaveNote({
        name: cleanText || "Новый товар к покупке",
        imageDataUrl: draftImage || undefined,
        quantity: parsePositiveQty(draftQty, 1),
        purchasePrice: parseOptionalMoney(draftBuy, 0),
        salePrice: parseOptionalMoney(draftSell, 0),
      });
    }

    setDraftImage("");
    setDraftText("");
    setDraftQty("");
    setDraftBuy("");
    setDraftSell("");
    setDraftMatchedProductId(null);
  }

  function clearDraft() {
    setDraftImage("");
    setDraftText("");
    setDraftQty("");
    setDraftBuy("");
    setDraftSell("");
    setDraftMatchedProductId(null);
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  function startEditingRestock(product: Product) {
    if (editingRestockId === product.id) return;
    restockEditBackupRef.current[product.id] = {
      name: restockNameDrafts[product.id],
      edits: state.restockEdits[product.id]
        ? { ...state.restockEdits[product.id] }
        : undefined,
    };
    setEditingRestockId(product.id);
  }

  function cancelEditingRestock(product: Product) {
    const backup = restockEditBackupRef.current[product.id];
    cancellingRestockIdRef.current = product.id;

    setRestockNameDrafts((prev) => {
      const next = { ...prev };
      if (backup?.name === undefined) delete next[product.id];
      else next[product.id] = backup.name;
      return next;
    });

    setState((prev) => {
      const nextEdits = { ...prev.restockEdits };
      if (backup?.edits === undefined) delete nextEdits[product.id];
      else nextEdits[product.id] = backup.edits;
      return { ...prev, restockEdits: nextEdits };
    });

    delete restockEditBackupRef.current[product.id];
    setEditingRestockId((prev) => (prev === product.id ? null : prev));
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    window.setTimeout(() => {
      if (cancellingRestockIdRef.current === product.id) {
        cancellingRestockIdRef.current = null;
      }
    }, 0);
  }

  function startEditingNote(note: ShoppingNote) {
    if (editingNoteId === note.id) return;
    noteEditBackupRef.current[note.id] = {
      name: noteTextDrafts[note.id],
      edits: state.noteEdits[note.id]
        ? { ...state.noteEdits[note.id] }
        : undefined,
    };
    setEditingNoteId(note.id);
  }

  function cancelEditingNote(note: ShoppingNote) {
    const backup = noteEditBackupRef.current[note.id];
    cancellingNoteIdRef.current = note.id;

    setNoteTextDrafts((prev) => {
      const next = { ...prev };
      if (backup?.name === undefined) delete next[note.id];
      else next[note.id] = backup.name;
      return next;
    });

    setState((prev) => {
      const nextEdits = { ...prev.noteEdits };
      if (backup?.edits === undefined) delete nextEdits[note.id];
      else nextEdits[note.id] = backup.edits;
      return { ...prev, noteEdits: nextEdits };
    });

    delete noteEditBackupRef.current[note.id];
    setEditingNoteId((prev) => (prev === note.id ? null : prev));
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    window.setTimeout(() => {
      if (cancellingNoteIdRef.current === note.id) {
        cancellingNoteIdRef.current = null;
      }
    }, 0);
  }

  function finishEditingRestock(product: Product) {
    handleRestockNameBlur(product);
    delete restockEditBackupRef.current[product.id];
    setEditingRestockId((prev) => (prev === product.id ? null : prev));
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  function finishEditingNote(note: ShoppingNote) {
    handleNoteTextBlur(note);
    delete noteEditBackupRef.current[note.id];
    setEditingNoteId((prev) => (prev === note.id ? null : prev));
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  async function handleNotePhotoChange(note: ShoppingNote, file: File | undefined) {
    if (!file || !file.type.startsWith("image/")) return;
    try {
      const compressed = await compressImageFile(file, 560, 0.8);
      onSaveNote({
        id: note.id,
        name: (noteTextDrafts[note.id] ?? note.name).trim() || note.name,
        imageDataUrl: compressed.dataUrl,
        quantity: note.quantity,
        purchasePrice: note.purchasePrice,
        salePrice: note.salePrice,
      });
    } catch {
      // ignore invalid image
    }
  }

  async function handleNoteAi(note: ShoppingNote) {
    if (!note.imageDataUrl || aiLoadingNoteId) return;
    setAiLoadingNoteId(note.id);
    try {
      const currentText = (noteTextDrafts[note.id] ?? note.name).trim();
      const text = await describePhotoInline(note.imageDataUrl, currentText, products);
      if (text) {
        setNoteTextDrafts((prev) => ({ ...prev, [note.id]: text }));
        onSaveNote({
          id: note.id,
          name: text,
          imageDataUrl: note.imageDataUrl,
          quantity: note.quantity,
          purchasePrice: note.purchasePrice,
          salePrice: note.salePrice,
        });
      }
    } finally {
      setAiLoadingNoteId(null);
    }
  }

  function handleNoteTextBlur(note: ShoppingNote) {
    const draft = noteTextDrafts[note.id];
    if (draft === undefined) return;
    const clean = draft.trim();
    if (clean && clean !== note.name) {
      onSaveNote({
        id: note.id,
        name: clean,
        imageDataUrl: note.imageDataUrl,
        quantity: note.quantity,
        purchasePrice: note.purchasePrice,
        salePrice: note.salePrice,
      });
    }
  }

  async function handleRestockPhotoChange(product: Product, file: File | undefined) {
    if (!file || !file.type.startsWith("image/")) return;
    try {
      const compressed = await compressImageFile(file, 560, 0.8);
      onUpdateProduct?.(product.id, { imageDataUrl: compressed.dataUrl });
    } catch {
      // ignore invalid image
    }
  }

  async function handleRestockAi(product: Product) {
    if (!product.imageDataUrl || aiLoadingRestockId) return;
    setAiLoadingRestockId(product.id);
    try {
      const currentName = (restockNameDrafts[product.id] ?? product.name).trim();
      const otherProducts = products.filter((p) => p.id !== product.id);
      const text = await describePhotoInline(
        product.imageDataUrl,
        currentName,
        otherProducts
      );
      if (text) {
        setRestockNameDrafts((prev) => ({ ...prev, [product.id]: text }));
        onUpdateProduct?.(product.id, { name: text });
      }
    } finally {
      setAiLoadingRestockId(null);
    }
  }

  function handleRestockNameBlur(product: Product) {
    const draft = restockNameDrafts[product.id];
    if (draft === undefined) return;
    const clean = draft.trim();
    if (clean && clean !== product.name) {
      onUpdateProduct?.(product.id, { name: clean });
    }
  }

  function updateRestockEdit(productId: string, patch: CardEdits) {
    setState((prev) => ({
      ...prev,
      restockEdits: {
        ...prev.restockEdits,
        [productId]: { ...prev.restockEdits[productId], ...patch },
      },
    }));
  }

  function updateNoteEdit(noteId: string, patch: CardEdits) {
    setState((prev) => ({
      ...prev,
      noteEdits: {
        ...prev.noteEdits,
        [noteId]: { ...prev.noteEdits[noteId], ...patch },
      },
    }));
  }

  function toggleRestockBought(productId: string) {
    setState((prev) => {
      const next = { ...prev.boughtRestock };
      if (next[productId]) delete next[productId];
      else next[productId] = true;
      return { ...prev, boughtRestock: next };
    });
  }

  function toggleNoteBought(noteId: string) {
    setState((prev) => {
      const next = { ...prev.boughtNotes };
      if (next[noteId]) delete next[noteId];
      else next[noteId] = true;
      return { ...prev, boughtNotes: next };
    });
  }

  function handleClearAllChecks() {
    setState((prev) => ({
      ...prev,
      boughtRestock: {},
      boughtNotes: {},
    }));
  }

  function handleCommitAll() {
    if (boughtCount === 0) return;

    const restockPayload: BoughtRestockItem[] = boughtRestockEntries.map(
      ({ product }) => {
        const lastIncoming = lastIncomingByProductId.get(product.id) ?? 0;
        const { suggestedQty } = getTargetAndSuggestedQty(product, lastIncoming);
        const edits = state.restockEdits[product.id];
        const latestName = (restockNameDrafts[product.id] ?? product.name).trim();
        const patchedProduct =
          latestName && latestName !== product.name
            ? { ...product, name: latestName }
            : product;
        return {
          product: patchedProduct,
          qty: parsePositiveQty(edits?.qty, suggestedQty),
          purchasePrice: parseOptionalMoney(edits?.buy, product.purchasePrice),
          salePrice: parseOptionalMoney(edits?.sell, product.salePrice),
        };
      }
    );

    const notePayload: BoughtNewNoteItem[] = boughtNoteEntries.map((note) => {
      const edits = state.noteEdits[note.id];
      const fallbackQty = note.quantity && note.quantity > 0 ? note.quantity : 1;
      const latestName = (noteTextDrafts[note.id] ?? note.name).trim() || note.name;
      return {
        note: { ...note, name: latestName },
        qty: parsePositiveQty(edits?.qty, fallbackQty),
        purchasePrice: parseOptionalMoney(edits?.buy, note.purchasePrice ?? 0),
        salePrice: parseOptionalMoney(edits?.sell, note.salePrice ?? 0),
      };
    });

    setState((prev) => {
      const nextBoughtRestock = { ...prev.boughtRestock };
      const nextRestockEdits = { ...prev.restockEdits };
      for (const item of restockPayload) {
        delete nextBoughtRestock[item.product.id];
        delete nextRestockEdits[item.product.id];
      }
      const nextBoughtNotes = { ...prev.boughtNotes };
      const nextNoteEdits = { ...prev.noteEdits };
      for (const item of notePayload) {
        delete nextBoughtNotes[item.note.id];
        delete nextNoteEdits[item.note.id];
      }
      return {
        boughtRestock: nextBoughtRestock,
        boughtNotes: nextBoughtNotes,
        restockEdits: nextRestockEdits,
        noteEdits: nextNoteEdits,
      };
    });

    onCommitBoughtItems(restockPayload, notePayload);
  }

  const canAddDraft = draftText.trim().length > 0 || draftImage.length > 0;
  const hasDraftContent =
    canAddDraft ||
    draftQty.trim().length > 0 ||
    draftBuy.trim().length > 0 ||
    draftSell.trim().length > 0 ||
    Boolean(draftMatchedProductId);

  return (
    <div className={boughtCount > 0 ? "space-y-4 pb-24" : "space-y-4"}>
      <input
        ref={newPhotoRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          void handleDraftPhoto(file);
        }}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3 items-start">
        {/* Card #1: inline new product / shopping note — exact same shape as every list card */}
        <div className="p-3 rounded-2xl border-2 border-dashed border-[#0D746C]/35 bg-[#F2F8F7] dark:bg-[#122624]/55 flex flex-col gap-2.5">
          <div className="flex items-start gap-2">
            <button
              type="button"
              onClick={() => {
                if (draftImage) {
                  setPhotoPreview({
                    src: draftImage,
                    alt: draftText.trim() || "Фото товара",
                    onReplace: () => newPhotoRef.current?.click(),
                  });
                } else {
                  newPhotoRef.current?.click();
                }
              }}
              className="w-12 h-12 rounded-xl overflow-hidden bg-white dark:bg-[#1B2329] border border-[#DCE4E7] dark:border-[#2C3A42] flex items-center justify-center shrink-0"
              aria-label={draftImage ? "Посмотреть или заменить фото" : "Добавить фото"}
              title={draftImage ? "Посмотреть или заменить фото" : "Камера или галерея"}
            >
              {draftImage ? (
                <img
                  src={draftImage}
                  alt="Фото"
                  className="w-full h-full object-cover"
                />
              ) : (
                <Camera className="w-5 h-5 text-[#0D746C] dark:text-[#4AD5C8]" />
              )}
            </button>

            <div className="flex-1 min-w-0 flex items-start gap-1">
              <AutoResizeTextarea
                value={draftText}
                onFocus={(e) => keepVisible(e.currentTarget)}
                onChange={(e) => setDraftText(e.target.value)}
                placeholder="Новый товар или описание..."
                className="flex-1 min-w-0 min-h-10 px-2.5 py-2 rounded-xl bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#26323A] text-[13px] font-medium text-[#0E1E24] dark:text-[#EDF2F4] placeholder:text-[#8B979D] focus:outline-none focus:ring-2 focus:ring-[#0D746C]/20 focus:border-[#0D746C] leading-snug"
              />

              <div className="flex flex-col items-center gap-1 shrink-0 -mr-1 -mt-0.5">
                <button
                  type="button"
                  onClick={clearDraft}
                  disabled={!hasDraftContent}
                  className={`h-7 w-8 rounded-lg inline-flex items-center justify-center transition-colors ${
                    hasDraftContent
                      ? "text-[#7D8B91] hover:text-[#0E1E24] dark:hover:text-[#EDF2F4] hover:bg-[#E2ECEB] dark:hover:bg-[#1B3330]"
                      : "text-[#9AA7AE] dark:text-[#5B6B73] opacity-35 cursor-not-allowed"
                  }`}
                  aria-label="Очистить и отменить"
                  title="Отменить"
                >
                  <X className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDraftAi()}
                  disabled={!draftImage || draftAiLoading}
                  className={`h-8 w-8 rounded-xl inline-flex items-center justify-center shrink-0 transition-colors ${
                    draftImage
                      ? "bg-[#C8EAE6] dark:bg-[#133A37] text-[#0C5D58] dark:text-[#4AD5C8] hover:bg-[#B4E0DB]"
                      : "text-[#9AA7AE] dark:text-[#5B6B73] opacity-50 cursor-not-allowed"
                  }`}
                  aria-label="Сверить со складом и описать по фото"
                  title="Сверить со складом и описать по фото"
                >
                  {draftAiLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {draftMatchedProductId && productById.get(draftMatchedProductId) && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-xl bg-[#DDF2EF] dark:bg-[#133A37] text-[11px] font-semibold text-[#0C5D58] dark:text-[#7CE5DB]">
              <span className="truncate">
                На складе: {productById.get(draftMatchedProductId)!.name} · ост.{" "}
                {formatNumber(productById.get(draftMatchedProductId)!.quantity)}
              </span>
              <button
                type="button"
                onClick={() => setDraftMatchedProductId(null)}
                className="shrink-0 opacity-75 hover:opacity-100"
                aria-label="Создать как новый товар"
                title="Создать как новый товар"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              inputMode="decimal"
              value={draftQty}
              onFocus={(e) => keepVisible(e.currentTarget)}
              onChange={(e) => setDraftQty(e.target.value)}
              placeholder="Кол-во"
              aria-label="Количество"
              title="Количество"
              className="flex-1 min-w-0 h-9 px-1.5 rounded-xl bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#26323A] text-center font-mono tabular-nums text-xs font-bold text-[#0E1E24] dark:text-[#EDF2F4] placeholder:font-sans placeholder:font-medium placeholder:text-[11px] placeholder:text-[#8B979D] focus:outline-none focus:border-[#0D746C]"
            />

            <input
              type="text"
              inputMode="decimal"
              value={draftBuy}
              onFocus={(e) => keepVisible(e.currentTarget)}
              onChange={(e) => setDraftBuy(e.target.value)}
              placeholder="Закуп"
              aria-label="Закупочная цена"
              title="Закупочная цена"
              className="flex-1 min-w-0 h-9 px-1.5 rounded-xl bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#26323A] text-center font-mono tabular-nums text-xs font-semibold text-[#0E1E24] dark:text-[#EDF2F4] placeholder:font-sans placeholder:font-medium placeholder:text-[11px] placeholder:text-[#8B979D] focus:outline-none focus:border-[#0D746C]"
            />

            <input
              type="text"
              inputMode="decimal"
              value={draftSell}
              onFocus={(e) => keepVisible(e.currentTarget)}
              onChange={(e) => setDraftSell(e.target.value)}
              placeholder="Продажа"
              aria-label="Цена продажи"
              title="Цена продажи"
              className="flex-1 min-w-0 h-9 px-1.5 rounded-xl bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#26323A] text-center font-mono tabular-nums text-xs font-semibold text-[#0E1E24] dark:text-[#EDF2F4] placeholder:font-sans placeholder:font-medium placeholder:text-[11px] placeholder:text-[#8B979D] focus:outline-none focus:border-[#0D746C]"
            />

            <button
              type="button"
              onClick={handleAddDraftToList}
              disabled={!canAddDraft}
              className="h-9 px-3.5 rounded-xl bg-[#0D746C] hover:bg-[#0B5F58] disabled:bg-[#0D746C]/30 disabled:cursor-not-allowed text-white inline-flex items-center justify-center whitespace-nowrap shrink-0 transition-colors"
              aria-label="Добавить в список"
              title="Добавить в список"
            >
              <Check className="w-4 h-4 stroke-[2.75]" />
            </button>
          </div>
        </div>

        {/* Restock items (auto low/out-of-stock + manually sent via long-press) */}
        {restockEntries.map(({ product, manualNote }) => {
          const isOut = isOutOfStock(product);
          const isLow = isLowStock(product);
          const lastIncoming = lastIncomingByProductId.get(product.id) ?? 0;
          const { targetFull, suggestedQty } = getTargetAndSuggestedQty(
            product,
            lastIncoming
          );
          const edits = state.restockEdits[product.id];
          const qtyVal = edits?.qty ?? String(suggestedQty);
          const buyVal =
            edits?.buy ?? (product.purchasePrice > 0 ? String(product.purchasePrice) : "");
          const sellVal =
            edits?.sell ?? (product.salePrice > 0 ? String(product.salePrice) : "");
          const isBought = Boolean(state.boughtRestock[product.id]);
          const nameVal = restockNameDrafts[product.id] ?? product.name;
          const isEditingRestock = editingRestockId === product.id;
          const needsRestockAi = Boolean(product.imageDataUrl) && !nameVal.trim();
          const showRestockAi =
            isEditingRestock || needsRestockAi || aiLoadingRestockId === product.id;

          const isHighlighted = highlightedId === product.id;

          return (
            <div
              key={product.id}
              data-restock-product-id={product.id}
              onFocus={(e) => {
                if ((e.target as HTMLElement).closest("[data-edit-field='true']")) {
                  startEditingRestock(product);
                }
              }}
              onBlur={(e) => {
                const next = e.relatedTarget as HTMLElement | null;
                if (!next || !e.currentTarget.contains(next)) {
                  if (cancellingRestockIdRef.current !== product.id) {
                    delete restockEditBackupRef.current[product.id];
                    handleRestockNameBlur(product);
                  }
                  setEditingRestockId((prev) =>
                    prev === product.id ? null : prev
                  );
                }
              }}
              className={`relative p-3 rounded-2xl flex flex-col gap-2.5 transition-all scroll-mt-24 ${
                isHighlighted ? "ring-2 ring-[#0D746C] ring-offset-2 ring-offset-[#F4F7F8] dark:ring-offset-[#0E1317]" : ""
              } ${
                isEditingRestock
                  ? "border-2 border-dashed border-[#0D746C]/45 bg-[#F2F8F7] dark:bg-[#122624]/65"
                  : isBought
                  ? "border border-[#0D746C] bg-[#ECF7F6] dark:bg-[#122D2B] shadow-[0_1px_4px_rgba(13,116,108,0.14)]"
                  : "border border-[#DCE4E7] dark:border-[#26323A] bg-white dark:bg-[#161D22] shadow-[0_1px_2px_rgba(14,30,36,0.03)]"
              }`}
            >
              <input
                ref={(el) => {
                  restockPhotoInputRefs.current[product.id] = el;
                }}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  void handleRestockPhotoChange(product, file);
                }}
              />

              <div className="flex items-start gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (product.imageDataUrl) {
                      setPhotoPreview({
                        src: product.imageDataUrl,
                        alt: nameVal || product.name,
                        onReplace: () => restockPhotoInputRefs.current[product.id]?.click(),
                      });
                    } else {
                      restockPhotoInputRefs.current[product.id]?.click();
                    }
                  }}
                  className="relative w-12 h-12 rounded-xl overflow-hidden bg-[#EEF2F3] dark:bg-[#1F2930] shrink-0 flex items-center justify-center"
                  aria-label={product.imageDataUrl ? "Посмотреть или заменить фото" : "Добавить фото"}
                >
                  {product.imageDataUrl ? (
                    <img
                      src={product.imageDataUrl}
                      alt={product.name}
                      referrerPolicy="no-referrer"
                      className={`w-full h-full object-cover ${
                        isOut && !isBought ? "opacity-50" : ""
                      }`}
                    />
                  ) : (
                    <Camera className="w-4 h-4 text-[#0D746C] dark:text-[#4AD5C8]" />
                  )}
                  {isBought && (
                    <span className="absolute inset-0 bg-[#0D746C]/45 text-white flex items-center justify-center">
                      <Check className="w-5 h-5 stroke-[3]" />
                    </span>
                  )}
                </button>

                <div className="flex-1 min-w-0 flex items-start gap-0.5">
                  <div className="flex-1 min-w-0">
                    <AutoResizeTextarea
                      data-edit-field="true"
                      value={nameVal}
                      onFocus={(e) => keepVisible(e.currentTarget)}
                      onChange={(e) =>
                        setRestockNameDrafts((prev) => ({
                          ...prev,
                          [product.id]: e.target.value,
                        }))
                      }
                      placeholder="Название или описание..."
                      className="w-full pl-1.5 pr-0.5 py-0.5 -ml-1.5 rounded-lg bg-transparent hover:bg-[#F4F7F8] dark:hover:bg-[#1B2329] focus:bg-white dark:focus:bg-[#161D22] text-[13px] font-bold text-[#0E1E24] dark:text-[#EDF2F4] placeholder:text-[#8B979D] focus:outline-none focus:ring-2 focus:ring-[#0D746C]/20 leading-snug"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (adjustingStockProductId === product.id) {
                          setAdjustingStockProductId(null);
                        } else {
                          setAdjustingStockProductId(product.id);
                          setStockDraft(String(product.quantity));
                        }
                      }}
                      className={`text-[11px] font-bold mt-0.5 leading-tight text-left hover:underline underline-offset-2 decoration-current/60 cursor-pointer ${
                        isOut
                          ? "text-[#C23B2B] dark:text-[#FCA5A5]"
                          : isLow
                          ? "text-[#B47A0E] dark:text-[#FCD34D]"
                          : "text-[#0D746C] dark:text-[#4AD5C8]"
                      }`}
                      title="Нажмите, чтобы поправить остаток"
                    >
                      {isOut
                        ? `Нет · 0`
                        : isLow
                        ? `Мало · ${formatNumber(product.quantity)}`
                        : `Осталось ${formatNumber(product.quantity)}`}
                      {targetFull > product.quantity && (
                        <span className="font-normal text-[#6C7B82] dark:text-[#8FA0A8]">
                          {` · до ${formatNumber(targetFull)}`}
                        </span>
                      )}
                    </button>
                  </div>

                  {showRestockAi ? (
                    <div className="flex flex-col items-center gap-1 shrink-0 -mr-1 -mt-0.5">
                      {isEditingRestock && (
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => cancelEditingRestock(product)}
                          className="h-7 w-8 rounded-lg text-[#7D8B91] hover:text-[#0E1E24] dark:hover:text-[#EDF2F4] hover:bg-[#E2ECEB] dark:hover:bg-[#1B3330] inline-flex items-center justify-center transition-colors"
                          aria-label="Отменить изменения"
                          title="Отменить"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => void handleRestockAi(product)}
                        disabled={!product.imageDataUrl || aiLoadingRestockId === product.id}
                        className={`h-8 w-8 rounded-xl inline-flex items-center justify-center shrink-0 transition-colors ${
                          product.imageDataUrl
                            ? "bg-[#C8EAE6] dark:bg-[#133A37] text-[#0C5D58] dark:text-[#4AD5C8] hover:bg-[#B4E0DB]"
                            : "text-[#9AA7AE] dark:text-[#5B6B73] opacity-50 cursor-not-allowed"
                        }`}
                        aria-label="Описать по фото"
                        title="Описать по фото"
                      >
                        {aiLoadingRestockId === product.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Sparkles className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  ) : (
                    manualNote && (
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteNote(manualNote.id);
                          setState((prev) => {
                            const nextBought = { ...prev.boughtRestock };
                            delete nextBought[product.id];
                            return { ...prev, boughtRestock: nextBought };
                          });
                        }}
                        className="h-7 w-7 -mr-1.5 -mt-0.5 rounded-lg text-[#7D8B91] hover:text-[#0E1E24] dark:hover:text-[#EDF2F4] hover:bg-[#EEF2F3] dark:hover:bg-[#1F2930] inline-flex items-center justify-center shrink-0"
                        aria-label="Убрать из списка"
                        title="Убрать из списка"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )
                  )}
                </div>
              </div>

              {adjustingStockProductId === product.id && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[#F4F7F8] dark:bg-[#1B2329] border border-[#DCE4E7] dark:border-[#2C3A42]">
                  <span className="text-[11px] font-semibold text-[#5B6B73] dark:text-[#8FA0A8] whitespace-nowrap">
                    Остаток на полке
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={stockDraft}
                      onFocus={(e) => keepVisible(e.currentTarget)}
                      onChange={(e) => setStockDraft(e.target.value)}
                      className="w-16 h-8 px-2 rounded-lg bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#2C3A42] text-center font-mono tabular-nums text-xs font-extrabold text-[#0E1E24] dark:text-[#EDF2F4] focus:outline-none focus:border-[#0D746C]"
                    />
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        const parsed = Number(stockDraft.trim().replace(",", "."));
                        if (Number.isFinite(parsed) && parsed >= 0) {
                          onUpdateProduct?.(product.id, { quantity: roundQty(parsed) });
                        }
                        setAdjustingStockProductId(null);
                      }}
                      className="h-8 w-8 rounded-lg bg-[#0D746C] text-white inline-flex items-center justify-center"
                      aria-label="Сохранить остаток"
                    >
                      <Check className="w-4 h-4 stroke-[2.75]" />
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setAdjustingStockProductId(null)}
                      className="h-8 w-8 rounded-lg text-[#6C7B82] hover:bg-[#E2E8EA] dark:hover:bg-[#243038] inline-flex items-center justify-center"
                      aria-label="Отмена"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <input
                  data-edit-field="true"
                  type="text"
                  inputMode="decimal"
                  value={qtyVal}
                  onFocus={(e) => keepVisible(e.currentTarget)}
                  onChange={(e) => updateRestockEdit(product.id, { qty: e.target.value })}
                  placeholder="Кол-во"
                  aria-label="Количество"
                  title="Количество"
                  className="flex-1 min-w-0 h-9 px-1.5 rounded-xl bg-[#F4F7F8] dark:bg-[#1B2329] border border-[#DCE4E7] dark:border-[#2C3A42] text-center font-mono tabular-nums text-xs font-extrabold text-[#0E1E24] dark:text-[#EDF2F4] placeholder:font-sans placeholder:font-medium placeholder:text-[11px] placeholder:text-[#8B979D] focus:outline-none focus:border-[#0D746C]"
                />

                <input
                  data-edit-field="true"
                  type="text"
                  inputMode="decimal"
                  value={buyVal}
                  onFocus={(e) => keepVisible(e.currentTarget)}
                  onChange={(e) => updateRestockEdit(product.id, { buy: e.target.value })}
                  placeholder="Закуп"
                  aria-label="Закупочная цена"
                  title="Закупочная цена"
                  className="flex-1 min-w-0 h-9 px-1.5 rounded-xl bg-[#F4F7F8] dark:bg-[#1B2329] border border-[#DCE4E7] dark:border-[#2C3A42] text-center font-mono tabular-nums text-xs font-semibold text-[#0E1E24] dark:text-[#EDF2F4] placeholder:font-sans placeholder:font-medium placeholder:text-[11px] placeholder:text-[#8B979D] focus:outline-none focus:border-[#0D746C]"
                />

                <input
                  data-edit-field="true"
                  type="text"
                  inputMode="decimal"
                  value={sellVal}
                  onFocus={(e) => keepVisible(e.currentTarget)}
                  onChange={(e) => updateRestockEdit(product.id, { sell: e.target.value })}
                  placeholder="Продажа"
                  aria-label="Цена продажи"
                  title="Цена продажи"
                  className="flex-1 min-w-0 h-9 px-1.5 rounded-xl bg-[#F4F7F8] dark:bg-[#1B2329] border border-[#DCE4E7] dark:border-[#2C3A42] text-center font-mono tabular-nums text-xs font-semibold text-[#0E1E24] dark:text-[#EDF2F4] placeholder:font-sans placeholder:font-medium placeholder:text-[11px] placeholder:text-[#8B979D] focus:outline-none focus:border-[#0D746C]"
                />

                {isEditingRestock ? (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => finishEditingRestock(product)}
                    className="h-9 px-3.5 rounded-xl bg-[#0D746C] hover:bg-[#0B5F58] text-white inline-flex items-center justify-center whitespace-nowrap shrink-0 transition-colors"
                    aria-label="Сохранить"
                    title="Сохранить"
                  >
                    <Check className="w-4 h-4 stroke-[2.75]" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => toggleRestockBought(product.id)}
                    aria-pressed={isBought}
                    className={`h-9 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                      isBought
                        ? "bg-[#0D746C] hover:bg-[#0B5F58] text-white"
                        : "bg-[#EDF1F2] dark:bg-[#1F2930] hover:bg-[#DCE4E7] dark:hover:bg-[#29363E] text-[#0E1E24] dark:text-[#EDF2F4]"
                    }`}
                  >
                    {isBought ? (
                      <>
                        <Check className="w-3.5 h-3.5 stroke-[2.75]" />
                        Купил
                      </>
                    ) : (
                      "Купил?"
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {/* New item notes (not yet in store) — editable directly inline */}
        {newItemNotes.map((note) => {
          const fallbackQty = note.quantity && note.quantity > 0 ? note.quantity : 1;
          const edits = state.noteEdits[note.id];
          const qtyVal = edits?.qty ?? String(fallbackQty);
          const buyVal =
            edits?.buy ??
            (note.purchasePrice && note.purchasePrice > 0
              ? String(note.purchasePrice)
              : "");
          const sellVal =
            edits?.sell ??
            (note.salePrice && note.salePrice > 0 ? String(note.salePrice) : "");
          const isBought = Boolean(state.boughtNotes[note.id]);
          const textVal = noteTextDrafts[note.id] ?? note.name;
          const isEditingNote = editingNoteId === note.id;
          const needsAi = Boolean(note.imageDataUrl) && !textVal.trim();
          const showAiButton =
            isEditingNote || needsAi || aiLoadingNoteId === note.id;

          return (
            <div
              key={note.id}
              onFocus={(e) => {
                if ((e.target as HTMLElement).closest("[data-edit-field='true']")) {
                  startEditingNote(note);
                }
              }}
              onBlur={(e) => {
                const next = e.relatedTarget as HTMLElement | null;
                if (!next || !e.currentTarget.contains(next)) {
                  if (cancellingNoteIdRef.current !== note.id) {
                    delete noteEditBackupRef.current[note.id];
                    handleNoteTextBlur(note);
                  }
                  setEditingNoteId((prev) => (prev === note.id ? null : prev));
                }
              }}
              className={`p-3 rounded-2xl flex flex-col gap-2.5 transition-all ${
                isEditingNote
                  ? "border-2 border-dashed border-[#0D746C]/45 bg-[#F2F8F7] dark:bg-[#122624]/65"
                  : isBought
                  ? "border border-[#0D746C] bg-[#ECF7F6] dark:bg-[#122D2B] shadow-[0_1px_4px_rgba(13,116,108,0.14)]"
                  : "border border-[#DCE4E7] dark:border-[#26323A] bg-white dark:bg-[#161D22] shadow-[0_1px_2px_rgba(14,30,36,0.03)]"
              }`}
            >
              <input
                ref={(el) => {
                  notePhotoInputRefs.current[note.id] = el;
                }}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  void handleNotePhotoChange(note, file);
                }}
              />

              <div className="flex items-start gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (note.imageDataUrl) {
                      setPhotoPreview({
                        src: note.imageDataUrl,
                        alt: textVal || note.name,
                        onReplace: () => notePhotoInputRefs.current[note.id]?.click(),
                      });
                    } else {
                      notePhotoInputRefs.current[note.id]?.click();
                    }
                  }}
                  className="relative w-12 h-12 rounded-xl overflow-hidden bg-[#EEF2F3] dark:bg-[#1F2930] shrink-0 flex items-center justify-center"
                  aria-label={note.imageDataUrl ? "Посмотреть или заменить фото" : "Добавить фото"}
                >
                  {note.imageDataUrl ? (
                    <img
                      src={note.imageDataUrl}
                      alt={note.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Camera className="w-4 h-4 text-[#0D746C] dark:text-[#4AD5C8]" />
                  )}
                  {isBought && (
                    <span className="absolute inset-0 bg-[#0D746C]/45 text-white flex items-center justify-center">
                      <Check className="w-5 h-5 stroke-[3]" />
                    </span>
                  )}
                </button>

                <div className="flex-1 min-w-0 flex items-start gap-0.5">
                  <AutoResizeTextarea
                    data-edit-field="true"
                    value={textVal}
                    onFocus={(e) => keepVisible(e.currentTarget)}
                    onChange={(e) =>
                      setNoteTextDrafts((prev) => ({
                        ...prev,
                        [note.id]: e.target.value,
                      }))
                    }
                    placeholder="Название или описание..."
                    className="flex-1 min-w-0 pl-1.5 pr-0.5 py-0.5 -ml-1 rounded-lg bg-transparent hover:bg-[#F4F7F8] dark:hover:bg-[#1B2329] focus:bg-white dark:focus:bg-[#161D22] text-[13px] font-bold text-[#0E1E24] dark:text-[#EDF2F4] placeholder:text-[#8B979D] focus:outline-none focus:ring-2 focus:ring-[#0D746C]/20 leading-snug"
                  />

                  {showAiButton ? (
                    <div className="flex flex-col items-center gap-1 shrink-0 -mr-1 -mt-0.5">
                      {isEditingNote && (
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => cancelEditingNote(note)}
                          className="h-7 w-8 rounded-lg text-[#7D8B91] hover:text-[#0E1E24] dark:hover:text-[#EDF2F4] hover:bg-[#E2ECEB] dark:hover:bg-[#1B3330] inline-flex items-center justify-center transition-colors"
                          aria-label="Отменить изменения"
                          title="Отменить"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => void handleNoteAi(note)}
                        disabled={!note.imageDataUrl || aiLoadingNoteId === note.id}
                        className={`h-8 w-8 rounded-xl inline-flex items-center justify-center shrink-0 transition-colors ${
                          note.imageDataUrl
                            ? "bg-[#C8EAE6] dark:bg-[#133A37] text-[#0C5D58] dark:text-[#4AD5C8] hover:bg-[#B4E0DB]"
                            : "text-[#9AA7AE] dark:text-[#5B6B73] opacity-50 cursor-not-allowed"
                        }`}
                        aria-label="Описать по фото"
                        title="Описать по фото"
                      >
                        {aiLoadingNoteId === note.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Sparkles className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteNote(note.id);
                        setState((prev) => {
                          const nextBought = { ...prev.boughtNotes };
                          delete nextBought[note.id];
                          return { ...prev, boughtNotes: nextBought };
                        });
                      }}
                      className="h-7 w-7 -mr-1.5 -mt-0.5 rounded-lg text-[#7D8B91] hover:text-[#0E1E24] dark:hover:text-[#EDF2F4] hover:bg-[#EEF2F3] dark:hover:bg-[#1F2930] inline-flex items-center justify-center shrink-0"
                      aria-label="Убрать из списка"
                      title="Убрать из списка"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  data-edit-field="true"
                  type="text"
                  inputMode="decimal"
                  value={qtyVal}
                  onFocus={(e) => keepVisible(e.currentTarget)}
                  onChange={(e) => updateNoteEdit(note.id, { qty: e.target.value })}
                  placeholder="Кол-во"
                  aria-label="Количество"
                  title="Количество"
                  className="flex-1 min-w-0 h-9 px-1.5 rounded-xl bg-[#F4F7F8] dark:bg-[#1B2329] border border-[#DCE4E7] dark:border-[#2C3A42] text-center font-mono tabular-nums text-xs font-extrabold text-[#0E1E24] dark:text-[#EDF2F4] placeholder:font-sans placeholder:font-medium placeholder:text-[11px] placeholder:text-[#8B979D] focus:outline-none focus:border-[#0D746C]"
                />

                <input
                  data-edit-field="true"
                  type="text"
                  inputMode="decimal"
                  value={buyVal}
                  onFocus={(e) => keepVisible(e.currentTarget)}
                  onChange={(e) => updateNoteEdit(note.id, { buy: e.target.value })}
                  placeholder="Закуп"
                  aria-label="Закупочная цена"
                  title="Закупочная цена"
                  className="flex-1 min-w-0 h-9 px-1.5 rounded-xl bg-[#F4F7F8] dark:bg-[#1B2329] border border-[#DCE4E7] dark:border-[#2C3A42] text-center font-mono tabular-nums text-xs font-semibold text-[#0E1E24] dark:text-[#EDF2F4] placeholder:font-sans placeholder:font-medium placeholder:text-[11px] placeholder:text-[#8B979D] focus:outline-none focus:border-[#0D746C]"
                />

                <input
                  data-edit-field="true"
                  type="text"
                  inputMode="decimal"
                  value={sellVal}
                  onFocus={(e) => keepVisible(e.currentTarget)}
                  onChange={(e) => updateNoteEdit(note.id, { sell: e.target.value })}
                  placeholder="Продажа"
                  aria-label="Цена продажи"
                  title="Цена продажи"
                  className="flex-1 min-w-0 h-9 px-1.5 rounded-xl bg-[#F4F7F8] dark:bg-[#1B2329] border border-[#DCE4E7] dark:border-[#2C3A42] text-center font-mono tabular-nums text-xs font-semibold text-[#0E1E24] dark:text-[#EDF2F4] placeholder:font-sans placeholder:font-medium placeholder:text-[11px] placeholder:text-[#8B979D] focus:outline-none focus:border-[#0D746C]"
                />

                {isEditingNote ? (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => finishEditingNote(note)}
                    className="h-9 px-3.5 rounded-xl bg-[#0D746C] hover:bg-[#0B5F58] text-white inline-flex items-center justify-center whitespace-nowrap shrink-0 transition-colors"
                    aria-label="Сохранить"
                    title="Сохранить"
                  >
                    <Check className="w-4 h-4 stroke-[2.75]" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => toggleNoteBought(note.id)}
                    aria-pressed={isBought}
                    className={`h-9 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                      isBought
                        ? "bg-[#0D746C] hover:bg-[#0B5F58] text-white"
                        : "bg-[#EDF1F2] dark:bg-[#1F2930] hover:bg-[#DCE4E7] dark:hover:bg-[#29363E] text-[#0E1E24] dark:text-[#EDF2F4]"
                    }`}
                  >
                    {isBought ? (
                      <>
                        <Check className="w-3.5 h-3.5 stroke-[2.75]" />
                        Купил
                      </>
                    ) : (
                      "Купил?"
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {totalCount === 0 && (
        <p className="text-center text-xs text-[#6C7B82] dark:text-[#84959C] pt-2">
          Сюда автоматически попадут заканчивающиеся товары и всё, что вы отправите долгим тапом.
        </p>
      )}

      {/* Single bottom action bar to move all bought items onto the store shelf at once */}
      {boughtCount > 0 && (
        <div
          data-card-action="true"
          className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-30 w-[calc(100%-24px)] max-w-md bg-[#0D1E26] text-white rounded-full p-2 shadow-[0_12px_32px_rgba(13,30,38,0.32)] flex items-center justify-between gap-2"
        >
          <button
            type="button"
            onClick={handleClearAllChecks}
            className="h-10 w-10 rounded-full bg-white/12 hover:bg-white/22 active:scale-95 text-white inline-flex items-center justify-center transition-transform shrink-0"
            aria-label="Снять все отметки"
            title="Снять все отметки"
          >
            <X className="w-5 h-5 stroke-[2.25]" />
          </button>

          <div className="flex items-baseline justify-center gap-1.5 min-w-0 flex-1">
            <span className="font-mono tabular-nums text-base font-extrabold text-white whitespace-nowrap">
              {boughtCount}
            </span>
            <span className="text-xs sm:text-sm font-medium text-white/75 whitespace-nowrap">
              куплено
            </span>
          </div>

          <button
            type="button"
            onClick={handleCommitAll}
            className="h-10 px-4 sm:px-5 rounded-full bg-[#0D8A7E] hover:bg-[#0F766E] active:scale-95 text-white text-xs sm:text-sm font-bold transition-transform whitespace-nowrap shrink-0"
          >
            Добавить на склад
          </button>
        </div>
      )}

      {/* Minimal photo preview modal so tapping an existing image never force-opens the camera */}
      {photoPreview && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex flex-col items-center justify-center p-5 gap-4"
          onClick={() => setPhotoPreview(null)}
        >
          <button
            type="button"
            onClick={() => setPhotoPreview(null)}
            className="absolute top-4 right-4 h-10 w-10 rounded-full bg-white/15 hover:bg-white/25 text-white inline-flex items-center justify-center"
            aria-label="Закрыть"
          >
            <X className="w-5 h-5" />
          </button>

          <img
            src={photoPreview.src}
            alt={photoPreview.alt}
            referrerPolicy="no-referrer"
            className="max-w-full max-h-[70vh] rounded-2xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const replace = photoPreview.onReplace;
              setPhotoPreview(null);
              replace();
            }}
            className="h-11 px-5 rounded-full bg-white text-[#0E1E24] text-sm font-bold inline-flex items-center gap-2 shadow-lg active:scale-95 transition-transform"
          >
            <Camera className="w-4 h-4 text-[#0D746C]" />
            Заменить фото
          </button>
        </div>
      )}

      {matchPicker && (
        <MatchPickerScreen
          queryImage={matchPicker.queryImage}
          suggestedNewName={matchPicker.suggestedNewName}
          candidates={matchPicker.candidates}
          onSelectProduct={(product) => {
            applyMatchedProductToDraft(product);
            setMatchPicker(null);
          }}
          onAddAsNew={(suggestedName) => {
            setDraftMatchedProductId(null);
            if (suggestedName) setDraftText(suggestedName);
            setMatchPicker(null);
          }}
          onClose={() => setMatchPicker(null)}
        />
      )}
    </div>
  );
}
