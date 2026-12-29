import {profile, savedOwner, matchesOwner} from "./utils/shopProfile";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BarChart3,
  Camera,
  Cloud,
  EyeOff,
  HelpCircle,
  Info,
  Loader2,
  MoreVertical,
  RotateCcw,
  Search,
  Share2,
  ShoppingBag,
  Package, FileText, ShieldCheck,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import type { AppView, Product, ShoppingNote, StockMovement } from "./types";
import {
  loadAllData,
  commitBatch, type Batch, readDeletes, getSeedProducts,
  replaceAllData,

  setDbErrorHandler,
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
import { HelpView } from "./components/HelpView";
import {
  type MatchCandidate,
  MatchPickerScreen,
} from "./components/MatchPickerScreen";
import {
  ShoppingListView,
  type BoughtNewNoteItem,
  type BoughtRestockItem,
} from "./components/ShoppingListView";
import { PWAInstallButton } from "./components/PWAInstallButton";
import { OfflineIndicator } from "./components/OfflineIndicator";
import { DriveSyncModal, CloudSyncedIcon } from "./components/DriveSyncModal";
import {
  clearCachedAccessToken,
  getCachedAccessToken,
  getSavedDriveEmail,
} from "./utils/googleAuth";
import { compressImageFile } from "./utils/image";
import { identifyPhotoWithCatalog } from "./utils/identifyPhoto";
import {
  DriveAuthError,
  downloadDriveBackup,
  downloadDriveTextFile,
  findDeviceSyncFiles,
  findDriveBackup,
  findDriveFileByName,
  uploadDriveTextFile,
} from "./utils/driveSync";
import {
  type ConnectedDeviceInfo,
  DEVICE_SYNC_PREFIX,
  type DeviceSyncPayload,
  buildDeviceSyncPayload,
  computePhotoHash,
  getDeviceId,
  getDeviceName,
  getPhotoFileName,
  isStaticImageRef,
  isUntouchedSeedCatalog,
  loadTombstones,
  mergeSyncState,
  stockBalance, stockFields,
} from "./utils/multiDeviceSync";

import {readDevice,saveDevice,orphanBackups,recoverLegacy} from "./utils/checkpoint";

interface ToastState {
  message: string;
  undo?: () => void;
}

export default function App() {
  const [products, setProducts] = useState<Product[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [shoppingNotes, setShoppingNotes] = useState<ShoppingNote[]>([]);
  const [loading, setLoading] = useState(true);

  const [view, setView] = useState<AppView>("sale");
  const [search, setSearch] = useState("");
  const [minusModeOpen, setMinusModeOpen] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [aboutModalOpen, setAboutModalOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [deleteSelectedConfirmOpen, setDeleteSelectedConfirmOpen] = useState(false);
  const [highlightedProductId, setHighlightedProductId] = useState<string | null>(null);
  const [shoppingFocusProductId, setShoppingFocusProductId] = useState<string | null>(
    null
  );
  const [shoppingClearSignal, setShoppingClearSignal] = useState(0);
  const [shoppingDraftPrefill, setShoppingDraftPrefill] = useState<{
    name: string;
    imageDataUrl: string;
    nonce: number;
  } | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  const searchPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const photoSearchReqIdRef = useRef(0);
  const [photoMatchState, setPhotoMatchState] = useState<{
    queryImage: string;
    loading: boolean;
    suggestedNewName: string;
    candidates: MatchCandidate[];
  } | null>(null);
  const [driveModalOpen, setDriveModalOpen] = useState(false);
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveEmail, setDriveEmail] = useState<string | null>(() => getSavedDriveEmail());
  const [driveSynced, setDriveSynced] = useState(false);
  const [driveSyncing, setDriveSyncing] = useState(false);
  const [driveAuthExpired, setDriveAuthExpired] = useState(false);
  const [isInviteFlow, setIsInviteFlow] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem("dnevnik_pending_invite_v1") === "1";
    } catch {
      return false;
    }
  });
  const [inviteNoShopFound, setInviteNoShopFound] = useState(false);
  const [connectedDevices, setConnectedDevices] = useState<ConnectedDeviceInfo[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const driveEmailRef = useRef<string | null>(driveEmail);
  useEffect(() => {
    driveEmailRef.current = driveEmail;
  }, [driveEmail]);
  const pendingInviteSyncRef = useRef<boolean>(isInviteFlow);
  const deviceIdRef = useRef<string>(getDeviceId());
  const deviceNameRef = useRef<string>(getDeviceName());
  const ownSyncFileIdRef = useRef<string | null>(null);
  const dataVersionRef = useRef(0);
  const localDirtyRef = useRef<boolean>((() => {
    try {
      return localStorage.getItem(profile.dirty) === "1";
    } catch {
      return false;
    }
  })());
  const peerModifiedTimesRef = useRef<Map<string, string>>(new Map());
  const peerDeviceInfoRef = useRef<Map<string, ConnectedDeviceInfo>>(new Map());
  const lastOwnUpdatedAtRef = useRef<string>("");
  const uploadedPhotoHashesRef = useRef<Set<string>>(new Set());

  const pendingSnapshotCleanupRef = useRef(false);
  const tombstonesRef = useRef(loadTombstones());
  const autoSyncTimerRef = useRef<number | null>(null);
  const autoSyncRetryTimerRef = useRef<number | null>(null);
  const autoSyncRunningRef = useRef(false);
  const pendingAutoSyncRef = useRef(false);
  const pendingSyncModeRef = useRef<"full" | "push" | "poll" | null>(null);
  const syncFailureCountRef = useRef(0);
  const showToastRef = useRef<(next: ToastState) => void>(() => {});

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [frozenOrderIds, setFrozenOrderIds] = useState<string[] | null>(null);
  const [minusSessionSales, setMinusSessionSales] = useState<
    Record<string, StockMovement[]>
  >({});
  const minusSessionSalesRef = useRef<Record<string, StockMovement[]>>({});
  const productsRef = useRef<Product[]>(products);
  const movementsRef = useRef<StockMovement[]>(movements);
  const shoppingNotesRef = useRef<ShoppingNote[]>(shoppingNotes);
  const changingShop = useRef(false);
  const [switching, setSwitching] = useState(false);
  function reopenShop() {
    if (changingShop.current) return;
    changingShop.current = true;
    setSwitching(true);
    setDriveConnected(false);
    // Let the last local transaction finish before replacing this page.
    void pendingWrite.current.then(() => window.location.reload(), () => {
      setFatal("Последняя запись не сохранена. Проверьте свободное место и откройте прежний аккаунт.");
    });
  }
  useEffect(() => {
    const check = () => { if (savedOwner() !== profile.account) reopenShop(); };
    window.addEventListener("storage", check);
    return () => window.removeEventListener("storage", check);
  }, []);
  const pendingWrite = useRef<Promise<void>>(Promise.resolve());
  const failed = useRef(false);
  const [legacyWarning, setLegacyWarning] = useState(false);
  const [fatal, setFatal] = useState("");
  function persist(batch: Batch) {
    const deletes = tombstonesRef.current;
    const task = pendingWrite.current.then(() => commitBatch(batch, deletes));
    pendingWrite.current = task;
    return task;
  }
  function adjust(rows: Product[]): StockMovement[] {
    const changes: StockMovement[] = [];
    for (const row of rows) {
      const prev = productsRef.current.find(p => p.id === row.id);
      if (!prev) continue;
      const delta = roundQty(stockBalance(row) - stockBalance(prev));
      if (!delta) continue;
      changes.push({id:generateId(), productId:row.id, productName:row.name,
        type:delta>0?"incoming":"sale", delta, price:0, source:"edit", adjustment:true,
        createdAt:row.updatedAt, deviceId:deviceIdRef.current, deviceName:deviceNameRef.current});
    }
    if (changes.length) {
      movementsRef.current = [...changes, ...movementsRef.current];
      setMovements(movementsRef.current);
    }
    return changes;
  }
  useEffect(() => {
    minusSessionSalesRef.current = minusSessionSales;
  }, [minusSessionSales]);

  // Clear highlight timer on unmount.
  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Close header overflow menu on outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  // Exit multi-select mode on Escape (closing delete confirm first if open).
  useEffect(() => {
    if (!selectMode && !deleteSelectedConfirmOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (deleteSelectedConfirmOpen) {
          setDeleteSelectedConfirmOpen(false);
        } else {
          setSelectMode(false);
          setSelectedIds(new Set());
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectMode, deleteSelectedConfirmOpen]);

  const markDataDirty = useCallback(() => {
    dataVersionRef.current += 1;
    localDirtyRef.current = true;
    try {
      localStorage.setItem(profile.dirty, "1");
    } catch {
      // ignore storage errors
    }
    setDriveSynced(false);
    pendingAutoSyncRef.current = true;
    setDataVersion((v) => v + 1);
  }, []);

  const clearAutoSyncRetry = useCallback(() => {
    if (autoSyncRetryTimerRef.current !== null) {
      window.clearTimeout(autoSyncRetryTimerRef.current);
      autoSyncRetryTimerRef.current = null;
    }
  }, []);

  const recordTombstone = useCallback(
    (kind: "products" | "notes" | "movements", ids: string[]) => {
      if (ids.length === 0) return;
      const ts = new Date().toISOString();
      const next = {
        products: { ...tombstonesRef.current.products },
        notes: { ...tombstonesRef.current.notes },
        movements: { ...tombstonesRef.current.movements },
      };
      for (const id of ids) {
        if (id) next[kind][id] = ts;
      }
      tombstonesRef.current = next;
      pendingSnapshotCleanupRef.current = true;
    },
    []
  );

  const runAutoSync = useCallback(
    async (mode: "full" | "push" | "poll" = "full") => {
      if (!driveConnected || loading || failed.current || changingShop.current) return;
      const token = getCachedAccessToken();
      if (!token) {
        setDriveConnected(false);
        setDriveSynced(false);
        if (driveEmailRef.current) {
          setDriveAuthExpired(true);
        }
        return;
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      if (autoSyncRunningRef.current) {
        pendingAutoSyncRef.current = true;
        // Escalate queued mode so a push/full request is never downgraded to poll.
        const prev = pendingSyncModeRef.current;
        if (mode === "full" || prev === "full") {
          pendingSyncModeRef.current = "full";
        } else if (mode === "push" || prev === "push") {
          pendingSyncModeRef.current = "push";
        } else {
          pendingSyncModeRef.current = "poll";
        }
        return;
      }

      clearAutoSyncRetry();
      autoSyncRunningRef.current = true;
      const isQuietPoll = mode === "poll" && !localDirtyRef.current && !pendingInviteSyncRef.current;
      let spinnerShown = false;
      if (!isQuietPoll) {
        setDriveSyncing(true);
        spinnerShown = true;
      }
      pendingAutoSyncRef.current = false;
      pendingSyncModeRef.current = null;
      let hadError = false;
      let stopRetries = false;
      try {
        const assertSession = () => {
          if (changingShop.current || failed.current || token !== getCachedAccessToken()) throw new Error("Сеанс изменился");
        };
        const account = profile.account;
        if (!matchesOwner(account, driveEmailRef.current, savedOwner())) return;
        const ownId = deviceIdRef.current;
        if (ownId === "localdevice") throw new Error("Нет идентификатора устройства");
        const ownFileName = `${DEVICE_SYNC_PREFIX}${ownId}.json`;
        const syncFiles = await findDeviceSyncFiles(token, DEVICE_SYNC_PREFIX);
        assertSession();
        if (mode === "full" || pendingInviteSyncRef.current || !syncFiles.length) {
          const backups = await findDeviceSyncFiles(token,"dnevnik_backup_");
          const fallback = orphanBackups(syncFiles,backups);
          if (fallback.length) {
            syncFiles.push(...fallback);
            showToastRef.current({message:"Для части устройств найдены только резервные копии. Проверьте последние продажи."});
          }
        }
        const ownFileMeta = syncFiles.find((f) => f.name === ownFileName) || null;
        if (ownFileMeta) {
          ownSyncFileIdRef.current = ownFileMeta.fileId;
          if (!lastOwnUpdatedAtRef.current) {
            lastOwnUpdatedAtRef.current = ownFileMeta.modifiedTime;
          }
        }

        ownSyncFileIdRef.current = ownFileMeta?.fileId ?? null;
        const otherFiles = syncFiles.filter(f => f.fileId !== ownFileMeta?.fileId || mode === "full" || pendingInviteSyncRef.current);
        const activePeerIds = new Set(otherFiles.map((f) => f.fileId));
        for (const cachedId of Array.from(peerModifiedTimesRef.current.keys())) {
          if (!activePeerIds.has(cachedId)) {
            peerModifiedTimesRef.current.delete(cachedId);
            peerDeviceInfoRef.current.delete(cachedId);
          }
        }

        // Only download peer files whose Drive server modifiedTime actually changed (or on manual full refresh).
        const isInviteJoin = pendingInviteSyncRef.current;
        const changedOtherFiles = otherFiles.filter((f) => {
          if (mode === "full" || isInviteJoin) return true;
          return peerModifiedTimesRef.current.get(f.fileId) !== f.modifiedTime;
        });

        const hasLocalChangesToPush =
          localDirtyRef.current || pendingSnapshotCleanupRef.current || !ownFileMeta;

        // Quiet fast-path: nothing changed locally and no peer file changed on Google Drive!
        if (
          mode === "poll" &&
          changedOtherFiles.length === 0 && !productsRef.current.some(p=>p.pendingPhotoHash) &&
          !hasLocalChangesToPush &&
          !isInviteJoin
        ) {
          const quietList: ConnectedDeviceInfo[] = [
            {
              deviceId: ownId,
              deviceName: deviceNameRef.current,
              updatedAt: lastOwnUpdatedAtRef.current || ownFileMeta?.modifiedTime || "",
              fileId: ownSyncFileIdRef.current || "",
              isCurrentDevice: true,
            },
            ...Array.from(peerDeviceInfoRef.current.values()),
          ];
          quietList.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          setConnectedDevices(quietList);
          syncFailureCountRef.current = 0;
          if (!pendingAutoSyncRef.current) {
            setDriveSynced(true);
          }
          return;
        }

        if (!spinnerShown) {
          setDriveSyncing(true);
          spinnerShown = true;
        }

        const remotePayloads: DeviceSyncPayload[] = [];
        const downloadedMetaByFileId = new Map<string, string>();

        await Promise.all(
          changedOtherFiles.map(async (file) => {
            try {
              const payload = await readDevice(
                token,
                file.fileId
              );
              if (payload && payload.deviceId && Array.isArray(payload.products)) {
                remotePayloads.push(payload);
                downloadedMetaByFileId.set(file.fileId, file.modifiedTime);
                if (payload.deviceId !== ownId) peerDeviceInfoRef.current.set(file.fileId, {
                  deviceId: payload.deviceId,
                  deviceName: payload.deviceName || "Устройство",
                  updatedAt: payload.updatedAt || file.modifiedTime,
                  fileId: file.fileId,
                  isCurrentDevice: payload.deviceId === ownId,
                });
              }
            } catch (error) { throw error; }
          })
        );
        if (remotePayloads.length !== changedOtherFiles.length ||
            remotePayloads.some(p=>p.version !== 1 || !Array.isArray(p.movements) ||
              p.products.some(item=>!item.id || !Number.isFinite(item.quantity) || typeof item.updatedAt!=="string") ||
              !Array.isArray(p.shoppingNotes) || p.movements.some(m=>!m.id || !Number.isFinite(m.delta)))) {
          throw new Error("Повреждён файл устройства");
        }
        await pendingWrite.current;
        assertSession();
        if (recoverLegacy(remotePayloads,movementsRef.current)) {
          setLegacyWarning(true);
        }
        const readVersion = dataVersionRef.current;
        let joining = false;
        let missingPhoto = false;
        let workingProducts = productsRef.current;
        let workingMovements = movementsRef.current;
        let workingNotes = shoppingNotesRef.current;
        let workingTombstones = tombstonesRef.current;
        let shouldPersist = false;
        let didAnyDataChange = false;
        const virgin = !localDirtyRef.current && !Object.values(workingTombstones).some(map=>Object.keys(map).length)
          && isUntouchedSeedCatalog(workingProducts, workingMovements, workingNotes)
          && (workingProducts.length === 0 || (workingProducts.length === getSeedProducts().length &&
            getSeedProducts().every(seed=>workingProducts.some(p=>p.id===seed.id && p.name===seed.name && p.quantity===seed.quantity && p.imageDataUrl===seed.imageDataUrl))));
        if (isInviteJoin && !virgin) {
          pendingInviteSyncRef.current = false;
          sessionStorage.removeItem("dnevnik_pending_invite_v1");
          setIsInviteFlow(false);
        }
        let isSeedOnly = virgin;
        if (virgin) {
          const legacy = remotePayloads.length ? null : await findDriveBackup(token);
          if (isInviteJoin && !legacy && !remotePayloads.length) {
            setInviteNoShopFound(true);
            return;
          }
          if (legacy || remotePayloads.length) {
            const snapshot = legacy ? await downloadDriveBackup(token,legacy.fileId) : null;
            workingProducts = snapshot?.products ?? [];
            workingMovements = snapshot?.movements ?? [];
            workingNotes = snapshot?.shoppingNotes ?? [];
            joining = isInviteJoin;
            shouldPersist = didAnyDataChange = true;
            isSeedOnly = false;
          }
        }

        assertSession();
        // Merge changed remote delta payloads into local state without losing simultaneous sales.
        if (remotePayloads.length > 0 || workingProducts.some(p=>p.pendingPhotoHash)) {
          const merged = mergeSyncState({
            localProducts: workingProducts,
            localMovements: workingMovements,
            localNotes: workingNotes,
            localTombstones: workingTombstones,
            remotePayloads,
          });
          workingProducts = merged.products;
          workingMovements = merged.movements;
          workingNotes = merged.shoppingNotes;
          workingTombstones = merged.tombstones;
          if (merged.changed) {
            shouldPersist = true;
            didAnyDataChange = true;
          }

          // Download any missing/changed photos lazily once per hash.
          if (merged.missingPhotos.length > 0) {
            const fetchedByProductId = new Map<string, string>();
            await Promise.all(
              merged.missingPhotos.map(async ({ productId, hash }) => {
                const fileName = getPhotoFileName(productId, hash);
                const meta = await findDriveFileByName(token, fileName);
                if (!meta) { missingPhoto = true; return; }
                try {
                  const text = await downloadDriveTextFile(token, meta.fileId);
                  if (text && text.startsWith("data:image/") && computePhotoHash(text) === hash) {
                    fetchedByProductId.set(productId, text);
                    uploadedPhotoHashesRef.current.add(`${productId}:${hash}`);
                  } else missingPhoto = true;
                } catch (error) {
                  if (error instanceof DriveAuthError) throw error;
                  missingPhoto = true;
                }
              })
            );
            if (fetchedByProductId.size > 0) {
              workingProducts = workingProducts.map((p) => {
                const img = fetchedByProductId.get(p.id);
                return img ? { ...p, imageDataUrl: img, pendingPhotoHash:undefined } : p;
              });
              shouldPersist = true;
              didAnyDataChange = true;
            }
          }

          if (merged.newRemoteMovementsCount > 0) {
            showToastRef.current({
              message: `Обновлено с другого устройства: +${merged.newRemoteMovementsCount} оп.`,
            });
          }
        }

        assertSession();
        if (readVersion !== dataVersionRef.current) {
          pendingAutoSyncRef.current = true;
          pendingSyncModeRef.current = "full";
          return;
        }
        if (shouldPersist) {
          const prevDeletedProductCount = Object.keys(tombstonesRef.current.products).length;
          const saving = replaceAllData(
            workingProducts,
            workingMovements,
            workingNotes, workingTombstones
          );
          pendingWrite.current = saving.then(()=>undefined);
          void pendingWrite.current.catch(()=>{});
          // Publish synchronously so any tap during IndexedDB commit builds on the merged state.
          const savedLocal = {products:workingProducts,movements:workingMovements,shoppingNotes:workingNotes};
          productsRef.current = savedLocal.products;
          movementsRef.current = savedLocal.movements;
          shoppingNotesRef.current = savedLocal.shoppingNotes;
          tombstonesRef.current = workingTombstones;
          if (Object.keys(workingTombstones.products).length > prevDeletedProductCount) {
            pendingSnapshotCleanupRef.current = true;
          }
          setProducts(savedLocal.products);
          setMovements(savedLocal.movements);
          setShoppingNotes(savedLocal.shoppingNotes);
          await saving;
          if (joining) {
            pendingInviteSyncRef.current = false;
            sessionStorage.removeItem("dnevnik_pending_invite_v1");
            setIsInviteFlow(false);
            setInviteNoShopFound(false);
          }
        }

        // Record each peer file's server modifiedTime ONLY after successful merge + persist.
        for (const [fileId, modifiedTime] of downloadedMetaByFileId.entries()) {
          if (!missingPhoto) peerModifiedTimesRef.current.set(fileId, modifiedTime);
          else peerModifiedTimesRef.current.delete(fileId);
        }

        if (missingPhoto) setDriveSynced(false);
        if (missingPhoto) showToastRef.current({message:"Не все фотографии доступны. Учёт сохранён."});
        const nowIso = new Date().toISOString();
        const shouldUploadOwn =
          !isSeedOnly &&
          (localDirtyRef.current ||
            pendingSnapshotCleanupRef.current ||
            !ownFileMeta ||
            (mode === "full" && didAnyDataChange));

        if (shouldUploadOwn) {
          await pendingWrite.current;
          assertSession();
          const uploadSeq = dataVersionRef.current;
          const rows = productsRef.current;
          const ownPayload = buildDeviceSyncPayload({
            deviceId: ownId, deviceName: deviceNameRef.current,
            products: rows, movements: movementsRef.current,
            shoppingNotes: shoppingNotesRef.current, tombstones: tombstonesRef.current,
          });
          // A previous snapshot may still reference an older photo.
          for (const p of rows) {
            if (!p.imageDataUrl || isStaticImageRef(p.imageDataUrl)) continue;
            const hash = computePhotoHash(p.imageDataUrl);
            const key = p.id + ":" + hash;
            if (uploadedPhotoHashesRef.current.has(key)) continue;
            const name = getPhotoFileName(p.id,hash);
            if (!await findDriveFileByName(token,name)) await uploadDriveTextFile(token,name,p.imageDataUrl);
            uploadedPhotoHashesRef.current.add(key);
          }
          assertSession();
          const savedOwn = await saveDevice(
            token,
            ownFileName,
            ownPayload,
            ownSyncFileIdRef.current
          );
          assertSession();
          pendingSnapshotCleanupRef.current = false;
          ownSyncFileIdRef.current = savedOwn.fileId;
          lastOwnUpdatedAtRef.current = ownPayload.updatedAt;
          didAnyDataChange = true;

          // Clear dirty flag ONLY if no newer local edit happened while uploading!
          if (!failed.current && dataVersionRef.current === uploadSeq) {
            localDirtyRef.current = false;
            try {
              localStorage.removeItem(profile.dirty);
            } catch {
              // ignore storage errors
            }
          } else {
            pendingAutoSyncRef.current = true;
            pendingSyncModeRef.current = "push";
          }
        }

        const deviceList: ConnectedDeviceInfo[] = [
          {
            deviceId: ownId,
            deviceName: deviceNameRef.current,
            updatedAt: lastOwnUpdatedAtRef.current || ownFileMeta?.modifiedTime || nowIso,
            fileId: ownSyncFileIdRef.current || "",
            isCurrentDevice: true,
          },
          ...Array.from(peerDeviceInfoRef.current.values()),
        ];
        deviceList.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        setConnectedDevices(deviceList);
        if (didAnyDataChange || mode === "full") {
          setLastSyncedAt(nowIso);
        }
        syncFailureCountRef.current = 0;
        if (!missingPhoto && !pendingAutoSyncRef.current && !localDirtyRef.current) {
          setDriveSynced(true);
        }
      } catch (err) {
        if (changingShop.current || token !== getCachedAccessToken()) {
          stopRetries = true;
          return;
        }
        if (err instanceof DriveAuthError) {
          clearCachedAccessToken();
          ownSyncFileIdRef.current = null;
          syncFailureCountRef.current = 0;
          pendingAutoSyncRef.current = false;
          pendingSyncModeRef.current = null;
          stopRetries = true;
          setDriveConnected(false);
          setDriveSynced(false);
          setDriveAuthExpired(true);
        } else {
          setDriveSynced(false);
          if (!syncFailureCountRef.current) showToastRef.current({message:"Не удалось завершить синхронизацию. Повторим автоматически."});
          hadError = true;
          syncFailureCountRef.current += 1;
          pendingAutoSyncRef.current = true;
          pendingSyncModeRef.current = localDirtyRef.current ? "push" : "poll";
        }
      } finally {
        autoSyncRunningRef.current = false;
        if (spinnerShown) {
          setDriveSyncing(false);
        }
        if (
          !stopRetries &&
          pendingAutoSyncRef.current &&
          driveConnected &&
          (typeof navigator === "undefined" || navigator.onLine)
        ) {
          const nextMode =
            pendingSyncModeRef.current || (localDirtyRef.current ? "push" : "poll");
          const delayMs = hadError
            ? Math.min(30_000, 5_000 * 2 ** Math.max(0, syncFailureCountRef.current - 1))
            : 1_500;
          clearAutoSyncRetry();
          autoSyncRetryTimerRef.current = window.setTimeout(() => {
            autoSyncRetryTimerRef.current = null;
            void runAutoSync(nextMode);
          }, delayMs);
        }
      }
    },
    [clearAutoSyncRetry, driveConnected, loading]
  );

  // Run an initial full sync once when user connects Google Drive.
  useEffect(() => {
    if (!driveConnected) return;
    void runAutoSync("full");
  }, [driveConnected, runAutoSync]);

  // Debounced delta upload 3s after any real local change.
  useEffect(() => {
    if (!driveConnected || dataVersion === 0) return;
    if (autoSyncTimerRef.current !== null) {
      window.clearTimeout(autoSyncTimerRef.current);
    }
    autoSyncTimerRef.current = window.setTimeout(() => {
      autoSyncTimerRef.current = null;
      void runAutoSync("push");
    }, 3000);
    return () => {
      if (autoSyncTimerRef.current !== null) {
        window.clearTimeout(autoSyncTimerRef.current);
      }
    };
  }, [driveConnected, dataVersion, runAutoSync]);

  // Quiet timestamp-only peer check every 30s while visible (downloads only changed peers, never re-uploads unchanged local data).
  useEffect(() => {
    if (!driveConnected) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void runAutoSync("poll");
      }
    }, 30_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void runAutoSync("poll");
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [driveConnected, runAutoSync]);

  // Clean up retry timer on unmount or disconnect.
  useEffect(() => {
    if (!driveConnected) {
      clearAutoSyncRetry();
    }
    return () => clearAutoSyncRetry();
  }, [clearAutoSyncRetry, driveConnected]);

  // Detect invite link (?invite=1), remember it across login/reload, and open the connect sheet.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("invite") === "1") {
      pendingInviteSyncRef.current = true;
      setIsInviteFlow(true);
      setInviteNoShopFound(false);
      try {
        sessionStorage.setItem("dnevnik_pending_invite_v1", "1");
      } catch {
        // ignore storage errors
      }
      params.delete("invite");
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
      window.history.replaceState({}, "", nextUrl);
      setDriveModalOpen(true);
    }
  }, []);

  // Retry queued auto-sync when internet returns.
  useEffect(() => {
    if (!driveConnected) return;
    const onOnline = () => {
      void runAutoSync(localDirtyRef.current ? "push" : "poll");
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [driveConnected, runAutoSync]);

  // Surface IndexedDB write failures as a visible toast.
  useEffect(() => {
    setDbErrorHandler((message) => {
      failed.current = true;
      setFatal(message + " Синхронизация остановлена. Перезагрузите страницу и проверьте последнюю операцию.");
    });
    return () => setDbErrorHandler(null);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([loadAllData(),readDeletes()])
      .then(([data,deletes]) => {
        if (!active) return;
        if (deletes) tombstonesRef.current = deletes;
        productsRef.current = data.products;
        movementsRef.current = data.movements;
        shoppingNotesRef.current = data.shoppingNotes;
        setProducts(data.products);
        setMovements(data.movements);
        setShoppingNotes(data.shoppingNotes);
      })
      .catch(() => { failed.current = true; setFatal("Не удалось открыть локальные данные. Не очищайте хранилище браузера."); })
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

  const shoppingTotalCount = useMemo(() => {
    const productIds = new Set(products.map((p) => p.id));
    const restockIds = new Set<string>();
    let newNoteCount = 0;

    for (const p of products) {
      if (isOutOfStock(p) || isLowStock(p)) {
        restockIds.add(p.id);
      }
    }
    for (const note of shoppingNotes) {
      if (note.productId && productIds.has(note.productId)) {
        restockIds.add(note.productId);
      } else {
        newNoteCount += 1;
      }
    }
    return restockIds.size + newNoteCount;
  }, [products, shoppingNotes]);

  function setMinusMode(open: boolean) {
    if (open) {
      setFrozenOrderIds(sortedProducts.map((p) => p.id));
      minusSessionSalesRef.current = {};
      setMinusSessionSales({});
      setMenuOpen(false);
      setSelectMode(false);
      setSelectedIds(new Set());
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
  showToastRef.current = showToast;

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
    const current = productsRef.current.find(p => p.id === product.id);
    if (!current) return;
    const now = new Date().toISOString();
    const actualDelta = roundQty(Math.max(-current.quantity, delta));
    const balance = stockFields(stockBalance(current) + actualDelta);
    const nextQty = balance.quantity;
    if (actualDelta === 0) return;

    const prevMax = getMaxQuantity(current);
    const updatedProduct: Product = {
      ...current,
      ...balance,
      maxQuantity: Math.max(prevMax, nextQty),
      updatedAt: now,
    };

    const movement: StockMovement = {
      id: generateId(),
      productId: current.id,
      productName: current.name,
      type: actualDelta < 0 ? "sale" : "incoming",
      delta: actualDelta, deviceId:deviceIdRef.current, deviceName:deviceNameRef.current,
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
    movementsRef.current = [movement, ...movementsRef.current];
    markDataDirty();

    if (source === "tap" && minusModeOpen) {
      const nextSession = {
        ...minusSessionSalesRef.current,
        [current.id]: [...(minusSessionSalesRef.current[current.id] ?? []), movement],
      };
      minusSessionSalesRef.current = nextSession;
      setMinusSessionSales(nextSession);
    }

    await persist({products:[updatedProduct],movements:[movement]});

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
    if (!movementsRef.current.some(m=>m.id===movement.id)) return;
    const target = productsRef.current.find(p=>p.id===movement.productId);
    setMovements((prev) => prev.filter((m) => m.id !== movement.id));
    movementsRef.current = movementsRef.current.filter((m) => m.id !== movement.id);
    recordTombstone("movements", [movement.id]);
    markDataDirty();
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


    if (target) {
      const balance = stockFields(stockBalance(target) - movement.delta);
      const revertedQty = balance.quantity;
      const revertedMax =
        movement.delta > 0 && typeof movement.prevMaxQuantity === "number"
          ? Math.max(revertedQty, movement.prevMaxQuantity)
          : Math.max(revertedQty, getMaxQuantity(target));
      const updated: Product = {
        ...target,
        ...balance,
        maxQuantity: revertedMax,
        updatedAt: new Date().toISOString(),
      };
      productsRef.current = productsRef.current.map((p) =>
        p.id === target.id ? updated : p
      );
      setProducts((prev) => prev.map((p) => (p.id === target.id ? updated : p)));
      await persist({products:[updated],removeMovements:[movement.id]});
      if (movement.source !== "tap") {
        showToast({
          message: `Отменено: ${target.name} (сейчас ${formatNumber(revertedQty)})`,
        });
      }
    } else {
      await persist({removeMovements:[movement.id]});
      showToast({message:"Запись удалена из истории."});
    }
  }

  function handleUndoCardTap(productId: string) {
    const list = minusSessionSalesRef.current[productId];
    if (!list || list.length === 0) return;
    const lastMovement = list[list.length - 1];
    void handleUndoMovement(lastMovement);
  }

  async function handleCancelSellSession() {
    const allMovements = Object.values(minusSessionSalesRef.current).flat().filter(m=>movementsRef.current.some(row=>row.id===m.id));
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
      const balance = stockFields(stockBalance(p) - totalDelta);
      const revertedQty = balance.quantity;
      const updated: Product = {
        ...p,
        ...balance,
        maxQuantity: Math.max(revertedQty, getMaxQuantity(p)),
        updatedAt: now,
      };
      updatedProducts.push(updated);
      return updated;
    });

    productsRef.current = nextProducts;
    setProducts(nextProducts);
    setMovements((prev) => prev.filter((m) => !idsToRemove.has(m.id)));
    movementsRef.current = movementsRef.current.filter((m) => !idsToRemove.has(m.id));
    recordTombstone("movements", Array.from(idsToRemove));
    markDataDirty();
    setMinusMode(false);

    await persist({products:updatedProducts,removeMovements:[...idsToRemove]});

    showToast({ message: "Продажа отменена — остатки возвращены." });
  }

  async function openProductInShoppingList(product: Product) {
    setMinusMode(false);
    setSelectMode(false);
    setSelectedIds(new Set());

    const alreadyAutoListed = isOutOfStock(product) || isLowStock(product);
    const hasManualNote = shoppingNotesRef.current.some(
      (n) => n.productId === product.id
    );

    if (!alreadyAutoListed && !hasManualNote) {
      const note: ShoppingNote = {
        id: generateId(),
        productId: product.id,
        name: product.name,
        imageDataUrl: product.imageDataUrl || undefined,
        createdAt: new Date().toISOString(),
      };
      shoppingNotesRef.current = [note, ...shoppingNotesRef.current];
      setShoppingNotes((list) => [note, ...list]);
      markDataDirty();
      await persist({notes:[note]});
    }

    setShoppingFocusProductId(product.id);
    setView("shopping");
  }

  async function handleDeleteShoppingNote(noteId: string) {
    shoppingNotesRef.current = shoppingNotesRef.current.filter((n) => n.id !== noteId);
    setShoppingNotes((list) => list.filter((n) => n.id !== noteId));
    recordTombstone("notes", [noteId]);
    markDataDirty();
    await persist({removeNotes:[noteId]});
  }

  async function handleSaveInlineNote(input: {
    id?: string;
    productId?: string;
    name: string;
    imageDataUrl?: string;
    quantity?: number;
    purchasePrice?: number;
    salePrice?: number;
  }) {
    const trimmedName = input.name.trim();
    if (!trimmedName) return;

    if (input.id) {
      const prev = shoppingNotesRef.current.find((n) => n.id === input.id);
      if (!prev) return;
      const updated: ShoppingNote = {
        ...prev, createdAt:new Date().toISOString(),
        name: trimmedName,
        imageDataUrl:
          input.imageDataUrl !== undefined
            ? input.imageDataUrl || undefined
            : prev.imageDataUrl,
        quantity:
          typeof input.quantity === "number" && input.quantity > 0
            ? roundQty(input.quantity)
            : prev.quantity,
        purchasePrice:
          input.purchasePrice !== undefined
            ? roundMoney(Math.max(0, input.purchasePrice))
            : prev.purchasePrice,
        salePrice:
          input.salePrice !== undefined
            ? roundMoney(Math.max(0, input.salePrice))
            : prev.salePrice,
      };
      shoppingNotesRef.current = shoppingNotesRef.current.map((n) =>
        n.id === input.id ? updated : n
      );
      setShoppingNotes((list) =>
        list.map((n) => (n.id === input.id ? updated : n))
      );
      markDataDirty();
      await persist({notes:[updated]});
      return;
    }

    if (
      input.productId &&
      shoppingNotesRef.current.some((n) => n.productId === input.productId)
    ) {
      showToast({ message: `Обновлено в списке: ${trimmedName}` });
      return;
    }

    const created: ShoppingNote = {
      id: generateId(),
      productId: input.productId,
      name: trimmedName,
      imageDataUrl: input.imageDataUrl || undefined,
      quantity:
        typeof input.quantity === "number" && input.quantity > 0
          ? roundQty(input.quantity)
          : 1,
      purchasePrice:
        input.purchasePrice !== undefined
          ? roundMoney(Math.max(0, input.purchasePrice))
          : undefined,
      salePrice:
        input.salePrice !== undefined
          ? roundMoney(Math.max(0, input.salePrice))
          : undefined,
      createdAt: new Date().toISOString(),
    };
    shoppingNotesRef.current = [created, ...shoppingNotesRef.current];
    setShoppingNotes((list) => [created, ...list]);
    markDataDirty();
    await persist({notes:[created]});
    showToast({ message: `В списке: ${created.name}` });
  }

  async function handleUpdateProductInline(
    productId: string,
    patch: { name?: string; imageDataUrl?: string; quantity?: number }
  ) {
    const prev = productsRef.current.find((p) => p.id === productId);
    if (!prev) return;
    const nextName =
      patch.name !== undefined && patch.name.trim() ? patch.name.trim() : prev.name;
    const nextImage =
      patch.imageDataUrl !== undefined ? patch.imageDataUrl : prev.imageDataUrl;
    const nextQty =
      typeof patch.quantity === "number" && Number.isFinite(patch.quantity)
        ? roundQty(Math.max(0, patch.quantity))
        : prev.quantity;
    if (
      nextName === prev.name &&
      nextImage === prev.imageDataUrl &&
      nextQty === prev.quantity
    ) {
      return;
    }

    const updated: Product = {
      ...prev,
      name: nextName,
      imageDataUrl: nextImage,
      pendingPhotoHash: nextImage === prev.imageDataUrl ? prev.pendingPhotoHash : undefined,
      quantity: nextQty, deficit: patch.quantity === undefined ? prev.deficit : 0,
      maxQuantity: Math.max(getMaxQuantity(prev), nextQty),
      updatedAt: new Date().toISOString(),
    };
    const corrections = adjust([updated]);
    productsRef.current = productsRef.current.map((p) =>
      p.id === productId ? updated : p
    );
    setProducts((list) => list.map((p) => (p.id === productId ? updated : p)));
    markDataDirty();
    await persist({products:[updated],movements:corrections});
    if (nextQty === 0 && prev.quantity > 0) {
      showToast({ message: `Снят с витрины: ${updated.name}` });
    } else if (nextQty !== prev.quantity) {
      showToast({
        message: `Остаток: ${updated.name} — ${formatNumber(nextQty)}`,
      });
    }
  }

  async function handleSearchPhotoSelect(file: File | undefined) {
    if (!file || !file.type.startsWith("image/")) return;
    const reqId = ++photoSearchReqIdRef.current;

    try {
      const compressed = await compressImageFile(file, 560, 0.8);
      if (photoSearchReqIdRef.current !== reqId) return;

      setPhotoMatchState({
        queryImage: compressed.dataUrl,
        loading: true,
        suggestedNewName: "",
        candidates: [],
      });

      const { text, candidates } = await identifyPhotoWithCatalog(
        compressed.dataUrl,
        "",
        productsRef.current
      );
      if (photoSearchReqIdRef.current !== reqId) return;

      setPhotoMatchState({
        queryImage: compressed.dataUrl,
        loading: false,
        suggestedNewName: text,
        candidates,
      });
    } catch {
      if (photoSearchReqIdRef.current !== reqId) return;
      setPhotoMatchState(null);
      showToast({ message: "Не удалось обработать фотографию." });
    }
  }

  function handleFocusProduct(product: Product) {
    setView("sale");
    setSearch("");
    setMinusMode(false);
    setSelectMode(false);
    setSelectedIds(new Set());
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    window.setTimeout(() => {
      const target = Array.from(
        document.querySelectorAll<HTMLElement>("[data-product-id]")
      ).find((el) => el.dataset.productId === product.id);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      setHighlightedProductId(product.id);
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedProductId(null);
        highlightTimerRef.current = null;
      }, 2200);
    }, 80);
  }

  function handleStartSelect(product: Product) {
    setMinusMode(false);
    setMenuOpen(false);
    setSelectMode(true);
    setSelectedIds(new Set([product.id]));
  }

  function handleToggleSelect(productId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }
      if (next.size === 0) {
        setSelectMode(false);
      }
      return next;
    });
  }

  function handleCancelSelect() {
    setDeleteSelectedConfirmOpen(false);
    setSelectMode(false);
    setSelectedIds(new Set());
  }

  async function handleHideSelected() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    const now = new Date().toISOString();
    const prevSnapshots: Array<{ id: string; quantity: number; updatedAt: string }> = [];
    const updatedList: Product[] = [];
    const idSet = new Set(ids);

    const nextProducts = productsRef.current.map((p) => {
      if (!idSet.has(p.id) || p.quantity === 0) return p;
      prevSnapshots.push({ id: p.id, quantity: p.quantity, updatedAt: p.updatedAt });
      const updated: Product = { ...p, quantity: 0, updatedAt: now };
      updatedList.push(updated);
      return updated;
    });

    handleCancelSelect();

    if (updatedList.length === 0) {
      showToast({
        message: ids.length === 1 ? "Товар уже снят (0)." : "Выбранные товары уже сняты (0).",
      });
      return;
    }

    const corrections = adjust(updatedList);
    productsRef.current = nextProducts;
    setProducts(nextProducts);
    markDataDirty();
    await persist({products:updatedList,movements:corrections});

    showToast({
      message:
        updatedList.length === 1
          ? `Снят с витрины: ${updatedList[0].name}`
          : `Снято с витрины: ${updatedList.length}`,
      undo: () => {
        const snapMap = new Map(prevSnapshots.map((s) => [s.id, s]));
        const restoredList: Product[] = [];
        const restoredAll = productsRef.current.map((p) => {
          const snap = snapMap.get(p.id);
          if (!snap) return p;
          const restored: Product = {
            ...p,
            ...stockFields(stockBalance(p)+snap.quantity),
            updatedAt: new Date().toISOString(),
          };
          restoredList.push(restored);
          return restored;
        });
        const changes = adjust(restoredList);
        productsRef.current = restoredAll;
        setProducts(restoredAll);
        markDataDirty();
        void persist({products:restoredList,movements:changes});
        showToast({ message: "Остатки возвращены." });
      },
    });
  }

  async function handleShareSelected() {
    const selectedProducts = productsRef.current.filter((p) => selectedIds.has(p.id));
    if (selectedProducts.length === 0) return;

    const lines = selectedProducts.map((p) => {
      const pricePart = p.salePrice > 0 ? ` — ${formatNumber(p.salePrice)}` : "";
      const qtyPart =
        p.quantity === 0 ? " (нет)" : ` (ост. ${formatNumber(p.quantity)})`;
      return `• ${p.name}${pricePart}${qtyPart}`;
    });
    const text = lines.join("\n");

    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({
          title: "Дневник лавки",
          text,
        });
        handleCancelSelect();
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
    }

    try {
      await navigator.clipboard.writeText(text);
      showToast({ message: "Скопировано для отправки." });
      handleCancelSelect();
    } catch {
      showToast({ message: "Не удалось поделиться на этом устройстве." });
    }
  }

  async function handleDeleteSelectedConfirmed() {
    const ids = Array.from(selectedIds);
    setDeleteSelectedConfirmOpen(false);
    if (ids.length === 0) {
      handleCancelSelect();
      return;
    }

    const idSet = new Set(ids);
    const removedCount = productsRef.current.filter((p) => idSet.has(p.id)).length;
    const singleName =
      removedCount === 1
        ? productsRef.current.find((p) => idSet.has(p.id))?.name
        : undefined;
    const relatedNoteIds = shoppingNotesRef.current
      .filter((n) => n.productId && idSet.has(n.productId))
      .map((n) => n.id);

    productsRef.current = productsRef.current.filter((p) => !idSet.has(p.id));
    shoppingNotesRef.current = shoppingNotesRef.current.filter(
      (n) => !n.productId || !idSet.has(n.productId)
    );
    setProducts((list) => list.filter((p) => !idSet.has(p.id)));
    setShoppingNotes((list) =>
      list.filter((n) => !n.productId || !idSet.has(n.productId))
    );
    recordTombstone("products", ids);
    recordTombstone("notes", relatedNoteIds);
    markDataDirty();
    handleCancelSelect();

    await persist({removeProducts:ids,removeNotes:relatedNoteIds});

    showToast({
      message: singleName
        ? `Удалён: ${singleName}`
        : `Удалено товаров: ${removedCount}`,
    });
  }

  async function handleSendSelectedToList() {
    if (selectedIds.size === 0) {
      handleCancelSelect();
      return;
    }

    const existingProductNoteIds = new Set(
      shoppingNotesRef.current
        .map((n) => n.productId)
        .filter((id): id is string => Boolean(id))
    );
    const now = new Date().toISOString();
    const toAdd: ShoppingNote[] = [];

    for (const id of selectedIds) {
      if (existingProductNoteIds.has(id)) continue;
      const product = productsRef.current.find((p) => p.id === id);
      if (!product) continue;
      toAdd.push({
        id: generateId(),
        productId: product.id,
        name: product.name,
        imageDataUrl: product.imageDataUrl || undefined,
        createdAt: now,
      });
    }

    const sentCount = selectedIds.size;
    handleCancelSelect();

    if (toAdd.length > 0) {
      shoppingNotesRef.current = [...toAdd, ...shoppingNotesRef.current];
      setShoppingNotes((list) => [...toAdd, ...list]);
      markDataDirty();
      await persist({notes:toAdd});
      showToast({
        message: `В список отправлено: ${toAdd.length}`,
      });
    } else {
      showToast({
        message:
          sentCount === 1
            ? "Этот товар уже есть в списке."
            : "Эти товары уже есть в списке.",
      });
    }
  }

  async function handleCommitBoughtItems(
    restockItems: BoughtRestockItem[],
    newNoteItems: BoughtNewNoteItem[]
  ) {
    if (restockItems.length === 0 && newNoteItems.length === 0) return;

    const now = new Date().toISOString();
    const updatedProductsMap = new Map<string, Product>();
    const createdProducts: Product[] = [];
    const createdMovements: StockMovement[] = [];
    const noteIdsToRemove = new Set<string>();

    // 1. Apply incoming stock for existing products marked Купил.
    for (const { product, qty, purchasePrice, salePrice } of restockItems) {
      const current =
        updatedProductsMap.get(product.id) ??
        productsRef.current.find((p) => p.id === product.id) ??
        product;
      const safeQty = roundQty(Math.max(0, qty));
      if (safeQty <= 0) continue;

      const nextPurchasePrice =
        typeof purchasePrice === "number" && Number.isFinite(purchasePrice)
          ? roundMoney(Math.max(0, purchasePrice))
          : current.purchasePrice;
      const nextSalePrice =
        typeof salePrice === "number" && Number.isFinite(salePrice)
          ? roundMoney(Math.max(0, salePrice))
          : current.salePrice;

      const prevMax = getMaxQuantity(current);
      const nextQty = stockFields(stockBalance(current)+safeQty).quantity;
      const updated: Product = {
        ...current,
        name: product.name || current.name,
        imageDataUrl: product.imageDataUrl ?? current.imageDataUrl,
        pendingPhotoHash: product.imageDataUrl && product.imageDataUrl !== current.imageDataUrl ? undefined : current.pendingPhotoHash,
        ...stockFields(stockBalance(current)+safeQty),
        maxQuantity: Math.max(prevMax, nextQty),
        purchasePrice: nextPurchasePrice,
        salePrice: nextSalePrice,
        updatedAt: now,
      };
      updatedProductsMap.set(updated.id, updated);

      createdMovements.push({
        id: generateId(),
        productId: current.id,
        productName: updated.name,
        type: "incoming",
        delta:safeQty,deviceId:deviceIdRef.current,deviceName:deviceNameRef.current,
        price: nextSalePrice,
        purchasePrice: nextPurchasePrice,
        prevMaxQuantity: prevMax,
        source: "checker",
        createdAt: now,
      });

      for (const note of shoppingNotesRef.current) {
        if (note.productId === current.id) {
          noteIdsToRemove.add(note.id);
        }
      }
    }

    // 2. Convert new-item notes marked Купил straight into products on the shelf.
    for (const { note, qty, purchasePrice, salePrice } of newNoteItems) {
      const safeQty = roundQty(Math.max(0, qty));
      const nextPurchasePrice =
        typeof purchasePrice === "number" && Number.isFinite(purchasePrice)
          ? roundMoney(Math.max(0, purchasePrice))
          : note.purchasePrice ?? 0;
      const nextSalePrice =
        typeof salePrice === "number" && Number.isFinite(salePrice)
          ? roundMoney(Math.max(0, salePrice))
          : note.salePrice ?? 0;

      const created: Product = {
        id: generateId(),
        name: note.name,
        aiDescription: note.note || "",
        imageDataUrl: note.imageDataUrl || "",
        quantity: safeQty,
        maxQuantity: safeQty,
        salePrice: nextSalePrice,
        purchasePrice: nextPurchasePrice,
        updatedAt: now,
      };
      createdProducts.push(created);

      if (safeQty > 0) {
        createdMovements.push({
          id: generateId(),
          productId: created.id,
          productName: created.name,
          type: "incoming",
          delta:safeQty,deviceId:deviceIdRef.current,deviceName:deviceNameRef.current,
          price: nextSalePrice,
          purchasePrice: nextPurchasePrice,
          source: "edit",
          createdAt: now,
        });
      }

      noteIdsToRemove.add(note.id);
    }

    const nextProducts = [
      ...createdProducts,
      ...productsRef.current.map((p) => updatedProductsMap.get(p.id) ?? p),
    ];
    const nextMovements = [...createdMovements, ...movementsRef.current];
    const nextNotes = shoppingNotesRef.current.filter(
      (n) => !noteIdsToRemove.has(n.id)
    );

    productsRef.current = nextProducts;
    movementsRef.current = nextMovements;
    shoppingNotesRef.current = nextNotes;
    setProducts(nextProducts);
    setMovements(nextMovements);
    setShoppingNotes(nextNotes);
    recordTombstone("notes", Array.from(noteIdsToRemove));
    markDataDirty();

    await persist({products:[...updatedProductsMap.values(),...createdProducts],movements:createdMovements,removeNotes:[...noteIdsToRemove]});

    const totalCommitted = updatedProductsMap.size + createdProducts.length;
    showToast({
      message: `На склад добавлено: ${totalCommitted}`,
    });
  }

  async function resetCatalog(demo: boolean) {
    if (!window.confirm("Удалить текущие товары, историю и список покупок на всех подключённых устройствах после синхронизации?")) return;
    const removeProducts = productsRef.current.map(p=>p.id);
    const removeMovements = movementsRef.current.map(m=>m.id);
    const removeNotes = shoppingNotesRef.current.map(n=>n.id);
    recordTombstone("products",removeProducts);
    recordTombstone("movements",removeMovements);
    recordTombstone("notes",removeNotes);
    const rows = demo ? getSeedProducts().map(p=>({...p,id:generateId()})) : [];
    productsRef.current=rows; movementsRef.current=[]; shoppingNotesRef.current=[];
    setProducts(rows); setMovements([]); setShoppingNotes([]);
    setSearch(""); setResetModalOpen(false); setMinusMode(false);
    markDataDirty();
    await persist({products:rows,removeProducts,removeMovements,removeNotes});
    showToast({message:demo?"Загружен пример товаров.":"Все товары и история очищены."});
  }
  const handleResetAll = () => resetCatalog(false);
  const handleResetDemo = () => resetCatalog(true);

  async function handleClearManualShoppingNotes() {
    const ids = shoppingNotesRef.current.map((n) => n.id);
    if (ids.length === 0) {
      showToast({ message: "Ручных позиций нет." });
      return;
    }
    shoppingNotesRef.current = [];
    setShoppingNotes([]);
    recordTombstone("notes", ids);
    markDataDirty();
    await persist({removeNotes:ids});
    showToast({ message: "Ручные позиции убраны из списка." });
  }

  if (fatal) return <main role="alert" className="p-6">{fatal}</main>;
  if (switching) return <main className="p-6">Переключаем лавку…</main>;
  if (loading) return <main className="p-6">Открываем лавку…</main>;
  return (
    <div className="min-h-screen bg-[#F4F7F8] dark:bg-[#0E1317] text-[#0E1E24] dark:text-[#EDF2F4] flex flex-col">
      {legacyWarning && <div role="alert" className="bg-amber-100 text-amber-950 p-3">
        Старая версия сохраняла только 1 500 операций. Сверьте остатки с исходным устройством перед продажами.
      </div>}
      {products.some(p=>p.deficit) && <div role="alert" className="bg-red-100 text-red-900 p-3">
        Продано сверх остатка. Проверьте склад. {products.filter(p=>p.deficit).map(p=>p.name+" −"+formatNumber(p.deficit!)).join(", ")}
      </div>}
      <header
        className={`sticky top-0 z-30 backdrop-blur-md transition-colors ${
          view === "sale" && selectMode
            ? "bg-[#E7F4F2]/95 dark:bg-[#132B29]/95 border-b border-[#0D746C]/20"
            : "bg-[#F4F7F8]/95 dark:bg-[#0E1317]/95"
        }`}
      >
        {view === "sale" && selectMode ? (
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 h-[68px] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={handleCancelSelect}
                className="h-10 w-10 -ml-1 rounded-2xl text-[#0E1E24] dark:text-[#EDF2F4] hover:bg-black/5 dark:hover:bg-white/10 inline-flex items-center justify-center shrink-0"
                aria-label="Отменить выбор"
                title="Отменить"
              >
                <X className="w-5 h-5" />
              </button>
              <span className="font-mono tabular-nums text-lg font-extrabold text-[#0E1E24] dark:text-[#EDF2F4]">
                {selectedIds.size}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => void handleShareSelected()}
                className="h-10 w-10 rounded-2xl text-[#0C5D58] dark:text-[#7CE5DB] hover:bg-[#0D746C]/12 dark:hover:bg-[#4AD5C8]/15 inline-flex items-center justify-center transition-colors"
                aria-label="Поделиться"
                title="Поделиться"
              >
                <Share2 className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => void handleHideSelected()}
                className="h-10 w-10 rounded-2xl text-[#0E1E24] dark:text-[#EDF2F4] hover:bg-black/5 dark:hover:bg-white/10 inline-flex items-center justify-center transition-colors"
                aria-label="Снять с витрины (0)"
                title="Снять с витрины (0)"
              >
                <EyeOff className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => setDeleteSelectedConfirmOpen(true)}
                className="h-10 w-10 rounded-2xl text-[#C23B2B] dark:text-[#FCA5A5] hover:bg-[#C23B2B]/12 inline-flex items-center justify-center transition-colors"
                aria-label="Удалить навсегда"
                title="Удалить"
              >
                <Trash2 className="w-5 h-5" />
              </button>
            </div>
          </div>
        ) : (
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 pt-3.5 pb-2 flex items-center justify-between gap-2">
          {/* Left slot */}
          <div className="flex items-center shrink-0 min-w-[52px]">
            {view === "sale" ? (
              <button
                type="button"
                disabled={minusModeOpen || selectMode}
                onClick={() => {
                  if (minusModeOpen || selectMode) return;
                  setMenuOpen(false);
                  setView("stats");
                }}
                className="h-[46px] px-2.5 min-w-[50px] rounded-2xl text-[10px] font-semibold flex flex-col items-center justify-center gap-0.5 transition-colors shrink-0 bg-[#E8EDEF] dark:bg-[#1B2329] hover:bg-[#DCE4E7] dark:hover:bg-[#232D34] text-[#14242B] dark:text-[#EDF2F4] disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="Открыть отчёт"
              >
                <BarChart3 className="w-[18px] h-[18px] shrink-0" />
                <span className="leading-none">Отчёт</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setView("sale");
                }}
                className="inline-flex items-center gap-2 text-base font-extrabold text-[#0E1E24] dark:text-[#EDF2F4] hover:text-[#0F766E] dark:hover:text-[#4AD5C8] transition-colors whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
                <span>
                  {view === "shopping"
                    ? "Список"
                    : view === "help"
                    ? "Как пользоваться"
                    : "Отчёт"}
                </span>
                {view === "shopping" && shoppingTotalCount > 0 && (
                  <span className="h-5 min-w-[20px] px-1.5 rounded-full bg-[#C8EAE6] dark:bg-[#133A37] text-[#0C5D58] dark:text-[#4AD5C8] text-[11px] font-extrabold font-mono tabular-nums inline-flex items-center justify-center">
                    {shoppingTotalCount}
                  </span>
                )}
              </button>
            )}
          </div>

          {/* Center stylized two-line brand title on main screen */}
          {view === "sale" && (
            <div className="flex-1 min-w-0 flex flex-col items-center justify-center text-center select-none px-1">
              <span className="font-['Cormorant_Garamond',Georgia,serif] text-[26px] sm:text-[31px] font-bold italic leading-[0.9] tracking-[0.01em] text-[#0E1E24] dark:text-[#EDF2F4]">
                Дневник
              </span>
              <span className="mt-0.5 text-[9.5px] sm:text-[10.5px] font-bold uppercase tracking-[0.34em] pl-[0.34em] leading-none text-[#0D746C] dark:text-[#4AD5C8]">
                лавки
              </span>
            </div>
          )}

          {/* Right slot */}
          <div className="flex items-center justify-end gap-1.5 shrink-0 min-w-[52px]">
            {view === "sale" && (
              <PWAInstallButton disabled={minusModeOpen || selectMode} />
            )}

            <div className="relative" ref={menuRef}>
              <button
                type="button"
                disabled={view === "sale" && (minusModeOpen || selectMode)}
                onClick={() => {
                  if (view === "sale" && (minusModeOpen || selectMode)) return;
                  setMenuOpen((prev) => !prev);
                }}
                className="relative h-[46px] w-10 rounded-2xl bg-[#E8EDEF] dark:bg-[#1B2329] hover:bg-[#DCE4E7] dark:hover:bg-[#232D34] text-[#14242B] dark:text-[#EDF2F4] inline-flex items-center justify-center transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="Меню"
                aria-expanded={menuOpen}
              >
                <MoreVertical className="w-5 h-5" />
                {driveAuthExpired && view !== "shopping" && (
                  <span
                    className="absolute top-2 right-2 h-2 w-2 rounded-full bg-[#D97706] ring-2 ring-[#E8EDEF] dark:ring-[#1B2329]"
                    aria-hidden="true"
                  />
                )}
              </button>

              {menuOpen && view === "shopping" && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-[min(19rem,calc(100vw-2rem))] bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#26323A] rounded-2xl shadow-xl py-1.5 z-50 max-h-[calc(100dvh-6rem)] overflow-y-auto"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setShoppingClearSignal((n) => n + 1);
                      showToast({ message: "Отметки «Купил» сняты." });
                    }}
                    className="w-full px-4 py-2.5 text-left text-sm font-medium text-[#0E1E24] dark:text-[#EDF2F4] hover:bg-[#F4F7F8] dark:hover:bg-[#1F2930] flex items-center gap-2.5"
                  >
                    <RotateCcw className="w-4 h-4 text-[#0D746C] dark:text-[#4AD5C8]" />
                    Снять все отметки
                  </button>

                  {shoppingNotes.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        void handleClearManualShoppingNotes();
                      }}
                      className="w-full px-4 py-2.5 text-left text-sm font-medium text-[#C23B2B] dark:text-[#FCA5A5] hover:bg-[#FEF2F2] dark:hover:bg-[#311416] flex items-center gap-2.5"
                    >
                      <X className="w-4 h-4" />
                      Убрать ручные позиции
                    </button>
                  )}
                <div className="mt-1 border-t border-[#E2EBEA] dark:border-[#304047] pt-1">
                  {([["/privacy.html","Политика конфиденциальности",ShieldCheck],["/terms.html","Пользовательское соглашение",FileText]] as const).map(([url,label,Icon])=>(
                    <a key={url} role="menuitem" href={url} target="_blank" rel="noopener" onClick={()=>setMenuOpen(false)}
                      className="flex items-center gap-3 px-4 py-3 text-[13px] leading-5 text-[#48605F] dark:text-[#BAD0CE] hover:bg-[#EDF6F4] dark:hover:bg-[#233431]">
                      <Icon className="size-4 shrink-0" aria-hidden />{label}
                    </a>
                  ))}
                </div>
                </div>
              )}

              {menuOpen && view !== "shopping" && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-[min(19rem,calc(100vw-2rem))] bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#26323A] rounded-2xl shadow-xl py-1.5 z-50 max-h-[calc(100dvh-6rem)] overflow-y-auto"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setDriveModalOpen(true);
                    }}
                    className="w-full px-4 py-2.5 text-left text-sm font-medium text-[#0E1E24] dark:text-[#EDF2F4] hover:bg-[#F4F7F8] dark:hover:bg-[#1F2930] flex items-center justify-between gap-2"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      {driveSyncing ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#0D746C] dark:text-[#4AD5C8]" />
                      ) : driveConnected ? (
                        <CloudSyncedIcon className="w-4 h-4 text-[#0D746C] dark:text-[#4AD5C8]" />
                      ) : (
                        <Cloud className="w-4 h-4 text-[#6C7B82]" />
                      )}
                      Подключить устройство
                    </span>
                    <span
                      className={`text-xs font-semibold ${
                        driveAuthExpired
                          ? "text-[#B45309] dark:text-[#FCD34D]"
                          : driveConnected
                          ? "text-[#0D746C] dark:text-[#4AD5C8]"
                          : "text-[#7D8B91]"
                      }`}
                    >
                      {driveAuthExpired
                        ? "Войти"
                        : driveSyncing
                        ? "..."
                        : driveConnected
                        ? connectedDevices.length > 1
                          ? `${connectedDevices.length}`
                          : "Вкл"
                        : ""}
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setView("help");
                      window.scrollTo({ top: 0, behavior: "instant" });
                    }}
                    className="w-full px-4 py-2.5 text-left text-sm font-medium text-[#0E1E24] dark:text-[#EDF2F4] hover:bg-[#F4F7F8] dark:hover:bg-[#1F2930] flex items-center gap-2.5"
                  >
                    <HelpCircle className="w-4 h-4 text-[#6C7B82]" />
                    Как пользоваться
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setAboutModalOpen(true);
                    }}
                    className="w-full px-4 py-2.5 text-left text-sm font-medium text-[#0E1E24] dark:text-[#EDF2F4] hover:bg-[#F4F7F8] dark:hover:bg-[#1F2930] flex items-center gap-2.5"
                  >
                    <Info className="w-4 h-4 text-[#6C7B82]" />
                    О приложении
                  </button>

                  <div className="my-1 border-t border-[#E6ECEE] dark:border-[#26323A]" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setResetModalOpen(true);
                    }}
                    className="w-full px-4 py-2.5 text-left text-sm font-semibold text-[#C23B2B] dark:text-[#FCA5A5] hover:bg-[#FEF2F2] dark:hover:bg-[#311416] flex items-center gap-2.5"
                  >
                    <Trash2 className="w-4 h-4" />
                    Полный сброс
                  </button>
                <div className="mt-1 border-t border-[#E2EBEA] dark:border-[#304047] pt-1">
                  {([["/privacy.html","Политика конфиденциальности",ShieldCheck],["/terms.html","Пользовательское соглашение",FileText]] as const).map(([url,label,Icon])=>(
                    <a key={url} role="menuitem" href={url} target="_blank" rel="noopener" onClick={()=>setMenuOpen(false)}
                      className="flex items-center gap-3 px-4 py-3 text-[13px] leading-5 text-[#48605F] dark:text-[#BAD0CE] hover:bg-[#EDF6F4] dark:hover:bg-[#233431]">
                      <Icon className="size-4 shrink-0" aria-hidden />{label}
                    </a>
                  ))}
                </div>
                </div>
              )}
            </div>
          </div>
        </div>
        )}
        <OfflineIndicator />
      </header>

      {view === "sale" && !minusModeOpen && !selectMode && (
        <div className="px-4 py-1 text-center text-xs text-[#53676D] dark:text-[#A6BEC4] break-all">
          {profile.account ? "Лавка · " + profile.account : "На этом устройстве · без аккаунта"}
        </div>
      )}
      <main
        className={`flex-1 w-full max-w-[1360px] mx-auto ${
          view === "sale"
            ? "pb-[calc(6rem+env(safe-area-inset-bottom))]"
            : "px-3 sm:px-6 pt-4 sm:pt-5 pb-[calc(6rem+env(safe-area-inset-bottom))] space-y-4"
        }`}
      >
        {view === "sale" && (
          <>
            {/* Airy white search pill with mint По фото button */}
            <div className="px-2 sm:px-4 pt-1.5 pb-2 sm:pb-3">
              <div className="relative w-full">
                <Search className="w-[18px] h-[18px] text-[#7D8B91] dark:text-[#84959C] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Найти товар..."
                  className="w-full h-12 pl-11 pr-32 bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#26323A] rounded-2xl shadow-[0_1px_2px_rgba(14,30,36,0.04)] text-[15px] text-[#0E1E24] dark:text-[#EDF2F4] placeholder:text-[#8B979D] dark:placeholder:text-[#6E7F87] focus:outline-none focus:ring-2 focus:ring-[#0D746C]/20 focus:border-[#0D746C]"
                />
                <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch("")}
                      className="h-9 w-9 text-[#7D8B91] dark:text-[#84959C] hover:text-[#0E1E24] dark:hover:text-[#EDF2F4] rounded-xl inline-flex items-center justify-center"
                      aria-label="Очистить поиск"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  <input
                    ref={searchPhotoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      void handleSearchPhotoSelect(file);
                    }}
                  />
                  <button
                    type="button"
                    disabled={minusModeOpen || selectMode}
                    onClick={() => {
                      if (minusModeOpen || selectMode) return;
                      searchPhotoInputRef.current?.click();
                    }}
                    className="h-9 px-3 bg-[#C8EAE6] dark:bg-[#133A37] hover:bg-[#B4E0DB] dark:hover:bg-[#194A46] text-[#0C5D58] dark:text-[#4AD5C8] rounded-xl inline-flex items-center gap-1.5 text-[13px] font-bold whitespace-nowrap transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    aria-label="Найти товар по фото"
                  >
                    <Camera className="w-4 h-4 shrink-0" />
                    <span>По фото</span>
                  </button>
                </div>
              </div>
            </div>

            {loading ? (
              <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-1 sm:gap-2 px-1 sm:px-4">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="aspect-[4/5] rounded-[4px] sm:rounded-xl bg-[#E4EAEB] dark:bg-[#1B2329] animate-pulse"
                  />
                ))}
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="px-2 sm:px-4">
                <div className="bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#26323A] rounded-2xl p-10 text-center">
                  <p className="text-base font-bold text-[#0E1E24] dark:text-[#EDF2F4]">
                    {products.length === 0 ? "Товаров пока нет" : "Ничего не найдено"}
                  </p>
                  <p className="mt-1.5 text-sm text-[#6C7B82] dark:text-[#84959C]">
                    {products.length === 0
                      ? "Откройте «Список закупок» внизу, чтобы добавить первый товар."
                      : "Попробуйте другое название или найдите по фото."}
                  </p>
                </div>
              </div>
            ) : (
              <section className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-1 sm:gap-2 px-1 sm:px-4">
                {filteredProducts.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    isMinusOpen={minusModeOpen}
                    isSelectMode={selectMode}
                    isSelected={selectedIds.has(product.id)}
                    isHighlighted={highlightedProductId === product.id}
                    sessionCount={minusSessionSales[product.id]?.length ?? 0}
                    onToggleMinus={handleToggleMinus}
                    onSellOne={(p) => void applyQuantityDelta(p, -1, "tap")}
                    onUndoTap={handleUndoCardTap}
                    onEdit={(p) => void openProductInShoppingList(p)}
                    onLongPress={handleStartSelect}
                    onToggleSelect={handleToggleSelect}
                  />
                ))}
              </section>
            )}
          </>
        )}

        {view === "stats" && (
          <StatsView
            products={products}
            movements={movements.filter(m=>!m.adjustment)}
            onUndoMovement={(m) => void handleUndoMovement(m)}
          />
        )}

        {view === "shopping" && (
          <ShoppingListView
            products={products}
            movements={movements.filter(m=>!m.adjustment)}
            shoppingNotes={shoppingNotes}
            focusProductId={shoppingFocusProductId}
            onFocusHandled={() => setShoppingFocusProductId(null)}
            draftPrefill={shoppingDraftPrefill}
            onDraftPrefillHandled={() => setShoppingDraftPrefill(null)}
            clearChecksSignal={shoppingClearSignal}
            onCommitBoughtItems={(restockItems, newNoteItems) =>
              void handleCommitBoughtItems(restockItems, newNoteItems)
            }
            onSaveNote={(note) => void handleSaveInlineNote(note)}
            onUpdateProduct={(productId, patch) =>
              void handleUpdateProductInline(productId, patch)
            }
            onDeleteNote={(noteId) => void handleDeleteShoppingNote(noteId)}
          />
        )}

        {view === "help" && <HelpView />}




      </main>


      {view === "sale" && minusModeOpen ? (
        <div
          data-card-action="true"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-30 w-[calc(100%-24px)] max-w-md bg-[#0D1E26] text-white rounded-full p-2 shadow-[0_12px_32px_rgba(13,30,38,0.32)] flex items-center justify-between gap-2.5"
        >
          <button
            type="button"
            onClick={() => void handleCancelSellSession()}
            className="h-10 w-10 rounded-full bg-white/12 hover:bg-white/22 active:scale-95 text-white inline-flex items-center justify-center transition-transform shrink-0"
            aria-label="Отменить продажу"
            title="Отменить всю продажу"
          >
            <X className="w-5 h-5 stroke-[2.25]" />
          </button>

          <div className="flex items-baseline justify-center gap-2 min-w-0 flex-1">
            <span className="font-mono tabular-nums text-base sm:text-lg font-extrabold text-white whitespace-nowrap">
              {formatNumber(sessionTotals.qty)}
            </span>
            {sessionTotals.sum > 0 ? (
              <>
                <span className="text-white/45" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-base sm:text-lg font-extrabold text-white truncate">
                  {formatMoney(sessionTotals.sum)}
                </span>
              </>
            ) : (
              <span className="text-xs sm:text-sm font-medium text-white/75 whitespace-nowrap">
                выбрано
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMinusMode(false)}
            className="h-10 px-6 rounded-full bg-[#0D8A7E] hover:bg-[#0F766E] active:scale-95 text-white text-sm font-bold transition-transform whitespace-nowrap shrink-0"
          >
            {sessionTotals.qty > 0 ? "Продано" : "Готово"}
          </button>
        </div>
      ) : view === "sale" && selectMode ? (
        <div
          data-card-action="true"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-30 w-[calc(100%-24px)] max-w-md bg-[#0D1E26] text-white rounded-full p-2 shadow-[0_12px_32px_rgba(13,30,38,0.32)] flex items-center justify-between gap-2.5"
        >
          <button
            type="button"
            onClick={handleCancelSelect}
            className="h-10 w-10 rounded-full bg-white/12 hover:bg-white/22 active:scale-95 text-white inline-flex items-center justify-center transition-transform shrink-0"
            aria-label="Отменить выбор"
            title="Отменить выбор"
          >
            <X className="w-5 h-5 stroke-[2.25]" />
          </button>

          <div className="flex items-baseline justify-center gap-2 min-w-0 flex-1">
            <span className="font-mono tabular-nums text-base sm:text-lg font-extrabold text-white whitespace-nowrap">
              {selectedIds.size}
            </span>
            <span className="text-xs sm:text-sm font-medium text-white/75 whitespace-nowrap">
              выбрано
            </span>
          </div>

          <button
            type="button"
            onClick={() => void handleSendSelectedToList()}
            className="h-10 px-6 rounded-full bg-[#0D8A7E] hover:bg-[#0F766E] active:scale-95 text-white text-sm font-bold transition-transform whitespace-nowrap shrink-0"
          >
            В список
          </button>
        </div>
      ) : (
        (view === "sale" || view === "shopping") && (
          <nav aria-label="Разделы лавки" className="fixed inset-x-0 bottom-0 z-30 border-t border-[#DEEAE7] bg-white/95 dark:bg-[#151F23]/95 dark:border-[#293D40] backdrop-blur-md pb-[env(safe-area-inset-bottom)]">
            <div className="grid grid-cols-2 max-w-lg mx-auto py-1.5">
              {([["sale","Товары",Package],["shopping","Список закупок",ShoppingBag]] as const).map(([tab,label,Icon])=>{
                const active = tab === view;
                return <button key={tab} type="button" aria-current={active ? "page" : undefined}
                  onClick={()=>{setMenuOpen(false); setView(tab); window.scrollTo({top:0,behavior:"instant"});}}
                  className={`flex flex-col items-center gap-0.5 text-xs font-semibold transition-colors ${active ? "text-[#096B61] dark:text-[#80E2D4]" : "text-[#607274] dark:text-[#ABC1C4]"}`}>
                  <span className={`relative grid place-items-center w-16 h-8 rounded-full transition-colors ${active ? "bg-[#DCF2EC] dark:bg-[#20433F]" : ""}`}>
                    <Icon className="size-5" aria-hidden />
                    {tab === "shopping" && shoppingTotalCount > 0 && <span className="absolute top-0 left-[62%] rounded-full bg-[#0D746C] text-white px-1 min-w-4 text-[10px] leading-4 tabular-nums">{shoppingTotalCount}</span>}
                  </span>
                  {label}
                </button>;
              })}
            </div>
          </nav>
        )
      )}


      {toast && (
        <div
          className={`fixed left-1/2 -translate-x-1/2 z-40 w-[calc(100%-24px)] max-w-md bg-[#111827] text-white rounded-xl px-4 py-3 shadow-lg flex items-center justify-between gap-3 ${
            view === "sale" || view === "shopping" ? "bottom-[calc(5rem+env(safe-area-inset-bottom))]" : "bottom-5"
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

      {photoMatchState && (
        <MatchPickerScreen
          queryImage={photoMatchState.queryImage}
          suggestedNewName={photoMatchState.suggestedNewName}
          candidates={photoMatchState.candidates}
          loading={photoMatchState.loading}
          onRetake={() => searchPhotoInputRef.current?.click()}
          onSelectProduct={(product) => {
            photoSearchReqIdRef.current += 1;
            setPhotoMatchState(null);
            handleFocusProduct(product);
          }}
          onAddAsNew={(suggestedName) => {
            const img = photoMatchState.queryImage;
            photoSearchReqIdRef.current += 1;
            setPhotoMatchState(null);
            setMinusMode(false);
            setSelectMode(false);
            setSelectedIds(new Set());
            setShoppingDraftPrefill({
              name: suggestedName,
              imageDataUrl: img,
              nonce: Date.now(),
            });
            setView("shopping");
          }}
          onClose={() => {
            photoSearchReqIdRef.current += 1;
            setPhotoMatchState(null);
          }}
        />
      )}

      <DriveSyncModal
        isOpen={driveModalOpen}
        isSynced={driveSynced}
        isSyncingNow={driveSyncing}
        authExpired={driveAuthExpired}
        isInviteFlow={isInviteFlow}
        inviteNoShopFound={inviteNoShopFound}
        connectedDevices={connectedDevices}
        lastSyncedAt={lastSyncedAt}
        onClose={() => setDriveModalOpen(false)}
        onSyncNow={() => runAutoSync("full")}
        onConnectionChange={(connected, email, needsReconnect) => {
          if (changingShop.current) return;
          if (savedOwner() !== profile.account) {
            reopenShop();
            return;
          }
          if (connected && (!matchesOwner(profile.account,email) || !getCachedAccessToken())) {
            setDriveConnected(false);
            setDriveSynced(false);
            setDriveAuthExpired(true);
            return;
          }
          setDriveConnected(connected);
          if (email !== undefined) {
            setDriveEmail(email);
          }
          if (connected) {
            setDriveAuthExpired(false);
          } else if (needsReconnect) {
            setDriveAuthExpired(true);
            setDriveSynced(false);
          } else if (!email) {
            setDriveAuthExpired(false);
            setDriveSynced(false);
            setInviteNoShopFound(false);
            setConnectedDevices([]);
            setLastSyncedAt(null);
            ownSyncFileIdRef.current = null;
            lastOwnUpdatedAtRef.current = "";
            peerModifiedTimesRef.current.clear();
            peerDeviceInfoRef.current.clear();
            pendingSyncModeRef.current = null;
            syncFailureCountRef.current = 0;
          } else {
            setDriveSynced(false);
          }
        }}
      />

      {/* Full Reset modal */}
      {resetModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setResetModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Полный сброс"
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#26323A] rounded-3xl p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <h2 className="text-lg font-extrabold text-[#0E1E24] dark:text-[#EDF2F4]">
                Полный сброс
              </h2>
              <p className="text-sm text-[#5B6B73] dark:text-[#8FA0A8] leading-relaxed">
                Удалить все товары и историю продаж только на этом устройстве? Если подключён общий Google Drive, при следующем обмене данные снова подтянутся с других устройств.
              </p>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => void handleResetAll()}
                className="w-full h-11 rounded-2xl bg-[#C23B2B] hover:bg-[#A83123] text-white text-sm font-bold transition-colors"
              >
                Стереть всё
              </button>
              <button
                type="button"
                onClick={() => void handleResetDemo()}
                className="w-full h-11 rounded-2xl bg-[#EDF1F2] dark:bg-[#1F2930] hover:bg-[#E1E7E9] dark:hover:bg-[#27343D] text-[#0E1E24] dark:text-[#EDF2F4] text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                Загрузить пример товаров
              </button>
              <button
                type="button"
                onClick={() => setResetModalOpen(false)}
                className="w-full h-10 rounded-2xl text-[#5B6B73] dark:text-[#8FA0A8] hover:text-[#0E1E24] dark:hover:text-[#EDF2F4] text-sm font-semibold"
              >
                Отмена
              </button>
            </div>
          </div>
        </div>
      )}

      {/* About app modal */}
      {aboutModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setAboutModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="О приложении"
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#26323A] max-h-[90vh] overflow-y-auto rounded-3xl p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-extrabold text-[#0E1E24] dark:text-[#EDF2F4]">
                Дневник лавки
              </h2>
              <button
                type="button"
                onClick={() => setAboutModalOpen(false)}
                className="h-8 w-8 rounded-full hover:bg-[#EEF2F3] dark:hover:bg-[#1F2930] inline-flex items-center justify-center text-[#5B6B73]"
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-[#35464E] dark:text-[#C8D4DA] leading-relaxed">
              Простой учёт товаров и продаж с фото. Работает прямо на вашем устройстве — в том числе без интернета.
            </p>
            <p className="text-xs text-[#6C7B82] dark:text-[#84959C] leading-relaxed">
              Учёт хранится на устройстве. Для синхронизации используется Google Диск. При распознавании фото и название товара могут передаваться через сервер в Google Gemini.
            </p>
            <nav aria-label="Документы лавки" className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs leading-5 text-[#0D746C] dark:text-[#80DCD0] underline underline-offset-2">
              <a href="/privacy.html" target="_blank" rel="noopener">Политика конфиденциальности</a>
              <a href="/terms.html" target="_blank" rel="noopener">Пользовательское соглашение</a>
            </nav>
            <p className="text-xs text-[#6C7B82] dark:text-[#84959C] leading-relaxed">
              Для ручного учёта фото не нужны. Не отправляйте для распознавания документы и личные сведения.
            </p>
            <button
              type="button"
              onClick={() => setAboutModalOpen(false)}
              className="w-full h-11 rounded-2xl bg-[#EDF1F2] dark:bg-[#1F2930] hover:bg-[#E1E7E9] dark:hover:bg-[#27343D] text-[#0E1E24] dark:text-[#EDF2F4] text-sm font-bold"
            >
              Закрыть
            </button>
          </div>
        </div>
      )}
      {/* Delete selected products confirmation modal */}
      {deleteSelectedConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setDeleteSelectedConfirmOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Удалить выбранные товары"
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#161D22] border border-[#DCE4E7] dark:border-[#26323A] rounded-3xl p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <h2 className="text-lg font-extrabold text-[#0E1E24] dark:text-[#EDF2F4]">
                {selectedIds.size === 1
                  ? "Удалить товар?"
                  : `Удалить товары (${selectedIds.size})?`}
              </h2>
              <p className="text-sm text-[#5B6B73] dark:text-[#8FA0A8] leading-relaxed">
                {selectedIds.size === 1
                  ? "Товар будет удалён со склада навсегда."
                  : "Выбранные товары будут удалены со склада навсегда."}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDeleteSelectedConfirmOpen(false)}
                className="flex-1 h-11 rounded-2xl bg-[#EDF1F2] dark:bg-[#1F2930] hover:bg-[#E1E7E9] dark:hover:bg-[#27343D] text-[#0E1E24] dark:text-[#EDF2F4] text-sm font-semibold"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteSelectedConfirmed()}
                className="flex-1 h-11 rounded-2xl bg-[#C23B2B] hover:bg-[#A83123] text-white text-sm font-bold"
              >
                Удалить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
