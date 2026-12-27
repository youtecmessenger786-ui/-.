import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Cloud,
  Download,
  FileDown,
  FileUp,
  Loader2,
  LogOut,
  RefreshCw,
  Share2,
  ShieldCheck,
  Smartphone,
  Upload,
  X,
} from "lucide-react";
import type { User } from "firebase/auth";
import type { Product, ShoppingNote, StockMovement } from "../types";
import {
  clearCachedAccessToken,
  getSavedDriveEmail,
  initGoogleAuth,
  isInAppBrowser,
  refreshDriveTokenSilently,
  signInWithGoogleDrive,
  signOutGoogle,
  type SignInDriveOptions,
} from "../utils/googleAuth";
import {
  DRIVE_BACKUP_FILE_NAME,
  DriveAuthError,
  type DriveBackupMeta,
  type DriveBackupPayload,
  downloadDriveBackup,
  findDriveBackup,
  uploadDriveBackup,
} from "../utils/driveSync";
import {
  type ConnectedDeviceInfo,
  getDeviceName,
  setDeviceName as persistDeviceName,
} from "../utils/multiDeviceSync";
import { formatNumber } from "../utils/format";

interface DriveSyncModalProps {
  isOpen: boolean;
  isSynced: boolean;
  isSyncingNow?: boolean;
  authExpired?: boolean;
  connectedDevices?: ConnectedDeviceInfo[];
  lastSyncedAt?: string | null;
  products: Product[];
  movements: StockMovement[];
  shoppingNotes?: ShoppingNote[];
  onClose: () => void;
  onSyncNow?: () => Promise<void>;
  onDeviceNameChange?: (name: string) => void;
  onRestoreData: (
    products: Product[],
    movements: StockMovement[],
    shoppingNotes?: ShoppingNote[]
  ) => Promise<void>;
  onConnectionChange?: (
    connected: boolean,
    email: string | null,
    needsReconnect?: boolean
  ) => void;
  onSyncComplete?: () => void;
  onBackupMetaChange?: (fileId: string | null, modifiedTime: string | null) => void;
}

export function CloudSyncedIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
      <path d="M8.75 13.4l2.1 2.1 4.4-4.4" strokeWidth={2.15} />
    </svg>
  );
}

type ConfirmAction = "upload" | "download" | "importFile" | null;

function formatProductCount(count: number): string {
  const n = Math.abs(Math.floor(count));
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${formatNumber(count)} товар`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${formatNumber(count)} товара`;
  }
  return `${formatNumber(count)} товаров`;
}

function formatDriveDate(iso: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffSec = Math.round((Date.now() - date.getTime()) / 1000);
  if (diffSec < 45 && diffSec >= 0) return "только что";
  if (diffSec < 3600 && diffSec >= 0) {
    return `${Math.max(1, Math.floor(diffSec / 60))} мин назад`;
  }
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} Б`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0).replace(".", ",")} КБ`;
  const mb = kb / 1024;
  return `${mb.toFixed(1).replace(".", ",")} МБ`;
}

function GoogleLogoMark() {
  return (
    <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

const NAME_PRESETS = ["Лавка", "Закупки", "Планшет", "Касса"];

export function DriveSyncModal({
  isOpen,
  isSynced,
  isSyncingNow = false,
  authExpired = false,
  connectedDevices = [],
  lastSyncedAt = null,
  products,
  movements,
  shoppingNotes = [],
  onClose,
  onSyncNow,
  onDeviceNameChange,
  onRestoreData,
  onConnectionChange,
  onSyncComplete,
  onBackupMetaChange,
}: DriveSyncModalProps) {
  const onConnectionChangeRef = useRef(onConnectionChange);
  const onSyncCompleteRef = useRef(onSyncComplete);
  const onBackupMetaChangeRef = useRef(onBackupMetaChange);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    onConnectionChangeRef.current = onConnectionChange;
  }, [onConnectionChange]);
  useEffect(() => {
    onSyncCompleteRef.current = onSyncComplete;
  }, [onSyncComplete]);
  useEffect(() => {
    onBackupMetaChangeRef.current = onBackupMetaChange;
  }, [onBackupMetaChange]);

  const [user, setUser] = useState<User | null>(null);
  const [savedEmail, setSavedEmail] = useState<string | null>(() => getSavedDriveEmail());
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [checkingSilent, setCheckingSilent] = useState(false);

  const [deviceNameInput, setDeviceNameInput] = useState(() => getDeviceName());
  const [inviteCopied, setInviteCopied] = useState(false);

  const [checking, setChecking] = useState(false);
  const [busyAction, setBusyAction] = useState<"upload" | "download" | "importFile" | null>(null);
  const [backupMeta, setBackupMeta] = useState<DriveBackupMeta | null>(null);
  const [hasChecked, setHasChecked] = useState(false);

  const [pendingImport, setPendingImport] = useState<DriveBackupPayload | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [showFullBackup, setShowFullBackup] = useState(false);

  const localBackupSizeBytes = useMemo(() => {
    if (!isOpen || !showFullBackup) return 0;
    try {
      const json = JSON.stringify({
        version: 1,
        updatedAt: "",
        products,
        movements,
        shoppingNotes,
      });
      return new Blob([json]).size;
    } catch {
      return 0;
    }
  }, [isOpen, showFullBackup, products, movements, shoppingNotes]);

  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      (signedUser, token, email) => {
        const resolvedEmail = signedUser?.email || email || getSavedDriveEmail();
        setUser(signedUser);
        setSavedEmail(resolvedEmail);
        setAccessToken(token);
        setCheckingSilent(false);
        setNeedsReauth(false);
        onConnectionChangeRef.current?.(true, resolvedEmail, false);
      },
      () => {
        setUser(null);
        setSavedEmail(null);
        setAccessToken(null);
        setCheckingSilent(false);
        setBackupMeta(null);
        setHasChecked(false);
        setNeedsReauth(false);
        onConnectionChangeRef.current?.(false, null, false);
      },
      (rememberedUser, email, isChecking) => {
        const resolvedEmail = rememberedUser?.email || email || getSavedDriveEmail();
        setUser(rememberedUser);
        setSavedEmail(resolvedEmail);
        setAccessToken(null);
        setCheckingSilent(isChecking);
        setNeedsReauth(!isChecking);
        onConnectionChangeRef.current?.(false, resolvedEmail, !isChecking);
      },
      (message) => {
        setError(message);
        setIsSigningIn(false);
      }
    );
    return unsubscribe;
  }, []);

  const checkBackup = useCallback(
    async (token: string, allowSilentRetry = true) => {
      setChecking(true);
      setError(null);
      try {
        const meta = await findDriveBackup(token);
        setBackupMeta(meta);
        onBackupMetaChangeRef.current?.(meta?.fileId ?? null, meta?.modifiedTime ?? null);
        setHasChecked(true);
        setNeedsReauth(false);
      } catch (err) {
        if (err instanceof DriveAuthError) {
          clearCachedAccessToken();
          if (allowSilentRetry) {
            const renewed = await refreshDriveTokenSilently(user?.email || savedEmail);
            if (renewed) {
              setAccessToken(renewed);
              setNeedsReauth(false);
              onConnectionChangeRef.current?.(true, user?.email || savedEmail, false);
              await checkBackup(renewed, false);
              return;
            }
          }
          setAccessToken(null);
          setNeedsReauth(true);
          onConnectionChangeRef.current?.(false, user?.email || savedEmail, true);
          setError(err.message);
        } else {
          setError(
            err instanceof Error ? err.message : "Не удалось проверить Google Drive."
          );
        }
      } finally {
        setChecking(false);
      }
    },
    [savedEmail, user?.email]
  );

  useEffect(() => {
    if (!isOpen) {
      setConfirmAction(null);
      setPendingImport(null);
      setSuccessMsg(null);
      setInviteCopied(false);
      return;
    }
    setDeviceNameInput(getDeviceName());
    if (accessToken) {
      void checkBackup(accessToken);
    }
  }, [isOpen, accessToken, checkBackup]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busyAction) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, busyAction, onClose]);

  if (!isOpen) return null;

  function saveDeviceName(nextName: string) {
    const cleaned = persistDeviceName(nextName);
    setDeviceNameInput(cleaned);
    onDeviceNameChange?.(cleaned);
  }

  async function handleInviteShare() {
    const email = user?.email || savedEmail || "";
    const appUrl = typeof window !== "undefined" ? window.location.origin : "";
    const text = email
      ? `Подключись к нашей лавке «Дневник лавки»:\n1. Открой: ${appUrl}\n2. В меню нажми «Подключить устройство»\n3. Войди через общий Gmail: ${email}`
      : `Открой «Дневник лавки»: ${appUrl}\nЧтобы связать устройства, войди на всех через один и тот же Gmail.`;

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Подключение к Дневнику лавки", text });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
      }
    }

    try {
      await navigator.clipboard.writeText(text);
      setInviteCopied(true);
      window.setTimeout(() => setInviteCopied(false), 2500);
      setSuccessMsg("Приглашение скопировано — отправьте его в WhatsApp или Telegram.");
    } catch {
      setError("Не удалось скопировать текст приглашения.");
    }
  }

  async function handleSignIn(options: SignInDriveOptions = {}) {
    let redirecting = false;
    setIsSigningIn(true);
    setError(null);
    setSuccessMsg(null);
    if (options.clearPrevious) {
      setUser(null);
      setSavedEmail(null);
      setAccessToken(null);
      setBackupMeta(null);
      setHasChecked(false);
      setNeedsReauth(false);
      onConnectionChangeRef.current?.(false, null, false);
    }
    try {
      const res = await signInWithGoogleDrive(options);
      if (res.status === "signed_in") {
        setUser(res.user);
        setSavedEmail(res.user.email || options.hintEmail || null);
        setAccessToken(res.accessToken);
        setCheckingSilent(false);
        setNeedsReauth(false);
        onConnectionChangeRef.current?.(true, res.user.email || null, false);
      } else if (res.status === "redirecting") {
        redirecting = true;
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Не удалось войти через Google. Попробуйте ещё раз."
      );
    } finally {
      if (!redirecting) {
        setIsSigningIn(false);
      }
    }
  }

  async function handleSignOut() {
    setConfirmAction(null);
    setPendingImport(null);
    setError(null);
    setSuccessMsg(null);
    setNeedsReauth(false);
    setCheckingSilent(false);
    try {
      await signOutGoogle();
    } finally {
      setUser(null);
      setSavedEmail(null);
      setAccessToken(null);
      setBackupMeta(null);
      onBackupMetaChangeRef.current?.(null, null);
      setHasChecked(false);
      onConnectionChangeRef.current?.(false, null, false);
    }
  }

  async function handleConfirmUpload(allowSilentRetry = true, overrideToken?: string) {
    const token = overrideToken ?? accessToken;
    if (!token) return;
    setBusyAction("upload");
    setError(null);
    setSuccessMsg(null);
    setConfirmAction(null);
    try {
      const saved = await uploadDriveBackup(
        token,
        {
          version: 1,
          updatedAt: new Date().toISOString(),
          products,
          movements,
          shoppingNotes,
        },
        backupMeta?.fileId
      );
      setBackupMeta(saved);
      onBackupMetaChangeRef.current?.(saved.fileId, saved.modifiedTime);
      setHasChecked(true);
      onSyncCompleteRef.current?.();
      setSuccessMsg("Полная копия сохранена в ваш Google Drive.");
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        if (allowSilentRetry) {
          const renewed = await refreshDriveTokenSilently(user?.email || savedEmail);
          if (renewed) {
            setAccessToken(renewed);
            onConnectionChangeRef.current?.(true, user?.email || savedEmail, false);
            await handleConfirmUpload(false, renewed);
            return;
          }
        }
        setAccessToken(null);
        setNeedsReauth(true);
        onConnectionChangeRef.current?.(false, user?.email || savedEmail, true);
        setError(err.message);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Не удалось сохранить копию в Google Drive."
        );
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleConfirmDownload(allowSilentRetry = true, overrideToken?: string) {
    const token = overrideToken ?? accessToken;
    if (!token || !backupMeta) return;
    setBusyAction("download");
    setError(null);
    setSuccessMsg(null);
    setConfirmAction(null);
    try {
      const data = await downloadDriveBackup(token, backupMeta.fileId);
      await onRestoreData(data.products, data.movements, data.shoppingNotes || []);
      onBackupMetaChangeRef.current?.(backupMeta.fileId, backupMeta.modifiedTime);
      onSyncCompleteRef.current?.();
      setSuccessMsg("Товары загружены из Google Drive.");
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        if (allowSilentRetry) {
          const renewed = await refreshDriveTokenSilently(user?.email || savedEmail);
          if (renewed) {
            setAccessToken(renewed);
            onConnectionChangeRef.current?.(true, user?.email || savedEmail, false);
            await handleConfirmDownload(false, renewed);
            return;
          }
        }
        setAccessToken(null);
        setNeedsReauth(true);
        onConnectionChangeRef.current?.(false, user?.email || savedEmail, true);
        setError(err.message);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Не удалось загрузить копию из Google Drive."
        );
      }
    } finally {
      setBusyAction(null);
    }
  }

  function handleExportLocalJson() {
    setError(null);
    setSuccessMsg(null);
    try {
      const payload: DriveBackupPayload = {
        version: 1,
        updatedAt: new Date().toISOString(),
        products,
        movements,
        shoppingNotes,
      };
      const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const dateTag = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.download = `dnevnik_lavki_${dateTag}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setSuccessMsg("Файл резервной копии скачан на устройство.");
    } catch {
      setError("Не удалось создать файл резервной копии.");
    }
  }

  async function handleSelectImportFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setSuccessMsg(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<DriveBackupPayload>;
      if (!parsed || !Array.isArray(parsed.products)) {
        setError("Неверный формат файла: выберите копию из «Дневника лавки».");
        return;
      }
      setPendingImport({
        version: 1,
        updatedAt:
          typeof parsed.updatedAt === "string"
            ? parsed.updatedAt
            : new Date().toISOString(),
        products: parsed.products,
        movements: Array.isArray(parsed.movements) ? parsed.movements : [],
        shoppingNotes: Array.isArray(parsed.shoppingNotes) ? parsed.shoppingNotes : [],
      });
      setConfirmAction("importFile");
    } catch {
      setError("Не удалось прочитать JSON-файл. Проверьте, что файл не повреждён.");
    }
  }

  async function handleConfirmImportFile() {
    if (!pendingImport) return;
    setBusyAction("importFile");
    setError(null);
    setSuccessMsg(null);
    setConfirmAction(null);
    try {
      await onRestoreData(
        pendingImport.products,
        pendingImport.movements,
        pendingImport.shoppingNotes || []
      );
      setPendingImport(null);
      setSuccessMsg("Данные восстановлены из файла.");
    } catch {
      setError("Не удалось восстановить данные из файла.");
    } finally {
      setBusyAction(null);
    }
  }

  const accountEmail = user?.email || savedEmail || null;
  const isBusy = checking || busyAction !== null || isSigningIn || isSyncingNow || checkingSilent;
  const isAuthenticated = Boolean(accessToken && (user || savedEmail));
  const hasRememberedAccount = Boolean(user || savedEmail);
  const showReauthPrompt = needsReauth || authExpired;
  const otherDevices = connectedDevices.filter((d) => !d.isCurrentDevice);
  const shopNotFoundOnDrive =
    isAuthenticated && hasChecked && !checking && !backupMeta && otherDevices.length === 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={() => {
        if (!busyAction) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Подключить устройство"
    >
      <div
        className="w-full max-w-md bg-white dark:bg-[#171A21] rounded-2xl shadow-2xl border border-[#E4E7EC] dark:border-[#2A2F3A] overflow-hidden max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E4E7EC] dark:border-[#2A2F3A] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#E2EFEF] dark:bg-[#133230] text-[#0D746C] dark:text-[#4AD5C8] flex items-center justify-center shrink-0">
              {isAuthenticated ? (
                <CloudSyncedIcon className="w-5 h-5" />
              ) : (
                <Smartphone className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0E1E24] dark:text-[#EDF2F4] truncate leading-tight">
                Подключить устройство
              </h2>
              {isAuthenticated && (
                <p className="text-[11px] font-medium text-[#0D746C] dark:text-[#4AD5C8] leading-tight mt-0.5">
                  {isSyncingNow
                    ? "Обновляем данные…"
                    : isSynced && lastSyncedAt
                    ? `Обновлено ${formatDriveDate(lastSyncedAt)}`
                    : "Автообмен каждые 20 сек"}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onClose}
            className="h-8 w-8 rounded-lg text-[#6B7280] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6] hover:bg-[#F3F4F6] dark:hover:bg-[#232731] inline-flex items-center justify-center disabled:opacity-40"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!isAuthenticated && !hasRememberedAccount ? (
            <div className="space-y-4">
              <div className="space-y-2.5 text-sm text-[#4B5563] dark:text-[#C4CAD4] leading-relaxed">
                <p>
                  Чтобы связать телефон в лавке, планшет и телефон для закупок, войдите на{" "}
                  <strong className="text-[#0E1E24] dark:text-[#EDF2F4]">всех устройствах</strong>{" "}
                  в{" "}
                  <strong className="text-[#0E1E24] dark:text-[#EDF2F4]">
                    один и тот же Google-аккаунт
                  </strong>{" "}
                  (например, общий Gmail магазина).
                </p>
                <div className="flex items-start gap-2 rounded-xl bg-[#F6F7F9] dark:bg-[#232731] border border-[#E4E7EC] dark:border-[#2A2F3A] p-3 text-xs text-[#4B5563] dark:text-[#C4CAD4]">
                  <ShieldCheck className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF] shrink-0 mt-0.5" />
                  <span>
                    Без чужих баз и платных серверов: продажи и список покупок объединяются напрямую через ваш личный Google Drive.
                  </span>
                </div>
              </div>

              {isInAppBrowser() && (
                <div className="rounded-xl bg-[#FFFBEB] dark:bg-[#2E2209] border border-[#FDE68A] dark:border-[#78520F] px-3.5 py-2.5 text-xs font-medium text-[#92400E] dark:text-[#FCD34D] leading-relaxed">
                  Вы открыли сайт внутри мессенджера. Google блокирует вход в таких окнах — откройте ссылку в обычном браузере (Chrome или Safari).
                </div>
              )}

              {error && (
                <div className="rounded-xl bg-[#FEF2F2] dark:bg-[#311416] border border-[#FECACA] dark:border-[#7F1D1D] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] dark:text-[#FCA5A5]">
                  {error}
                </div>
              )}

              {successMsg && (
                <div className="rounded-xl bg-[#F0FDFA] dark:bg-[#0D2926] border border-[#99F6E4] dark:border-[#115E59] px-3.5 py-2.5 text-xs font-medium text-[#0F766E] dark:text-[#2DD4BF]">
                  {successMsg}
                </div>
              )}

              <button
                type="button"
                disabled={isSigningIn}
                onClick={() => void handleSignIn({ selectAccount: true })}
                className="w-full h-11 px-4 rounded-xl bg-white dark:bg-[#232731] hover:bg-[#F9FAFB] dark:hover:bg-[#2D323E] active:scale-[0.99] border border-[#D1D5DB] dark:border-[#374151] text-[#1F2937] dark:text-[#F3F4F6] text-sm font-semibold shadow-sm inline-flex items-center justify-center gap-3 transition-all disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isSigningIn ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#4B5563] dark:text-[#C4CAD4]" />
                ) : (
                  <GoogleLogoMark />
                )}
                <span>Войти через Google</span>
              </button>
            </div>
          ) : !isAuthenticated && hasRememberedAccount ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 rounded-xl bg-[#F6F7F9] dark:bg-[#232731] border border-[#E4E7EC] dark:border-[#2A2F3A] px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-[#6B7280] dark:text-[#8B93A1]">
                    Запомненный Gmail лавки
                  </p>
                  <p className="text-sm font-bold text-[#111827] dark:text-[#F3F4F6] truncate">
                    {accountEmail || user?.displayName || "Google аккаунт"}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={() => void handleSignOut()}
                  className="h-8 px-2.5 rounded-lg text-xs font-semibold text-[#4B5563] dark:text-[#C4CAD4] hover:text-[#111827] dark:hover:text-[#F3F4F6] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-40"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Выйти
                </button>
              </div>

              {isInAppBrowser() && (
                <div className="rounded-xl bg-[#FFFBEB] dark:bg-[#2E2209] border border-[#FDE68A] dark:border-[#78520F] px-3.5 py-2.5 text-xs font-medium text-[#92400E] dark:text-[#FCD34D] leading-relaxed">
                  Вы открыли сайт внутри мессенджера. Google блокирует вход в таких окнах — откройте ссылку в обычном браузере (Chrome или Safari).
                </div>
              )}

              {checkingSilent ? (
                <div className="rounded-xl bg-[#F0FDFA] dark:bg-[#0D2926] border border-[#99F6E4] dark:border-[#115E59] px-3.5 py-3 text-xs font-medium text-[#0F766E] dark:text-[#2DD4BF] flex items-center gap-2.5">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Автоматически восстанавливаем доступ к Google Drive…</span>
                </div>
              ) : (
                showReauthPrompt &&
                !error && (
                  <div className="rounded-xl bg-[#FFFBEB] dark:bg-[#2E2209] border border-[#FDE68A] dark:border-[#78520F] px-3.5 py-2.5 text-xs font-medium text-[#92400E] dark:text-[#FCD34D] leading-relaxed">
                    Аккаунт сохранён, но браузер попросил подтвердить доступ к Google Drive одним нажатием.
                  </div>
                )
              )}

              {error && (
                <div className="rounded-xl bg-[#FEF2F2] dark:bg-[#311416] border border-[#FECACA] dark:border-[#7F1D1D] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] dark:text-[#FCA5A5]">
                  {error}
                </div>
              )}

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={() =>
                    void handleSignIn({ hintEmail: accountEmail, selectAccount: false })
                  }
                  className="w-full h-11 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] active:scale-[0.99] text-white text-sm font-semibold shadow-sm inline-flex items-center justify-center gap-2.5 transition-all disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {isSigningIn ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <RefreshCw className="w-4 h-4" />
                  )}
                  <span>Продолжить синхронизацию</span>
                </button>
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={() =>
                    void handleSignIn({ selectAccount: true, clearPrevious: true })
                  }
                  className="w-full h-10 px-4 rounded-xl bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  <GoogleLogoMark />
                  <span>Выбрать другой Gmail</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Account row showing exact Gmail prominently */}
              <div className="flex items-center justify-between gap-3 rounded-xl bg-[#F6F7F9] dark:bg-[#232731] border border-[#E4E7EC] dark:border-[#2A2F3A] px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-[#6B7280] dark:text-[#8B93A1]">
                    Общий Gmail лавки
                  </p>
                  <p className="text-sm font-bold text-[#111827] dark:text-[#F3F4F6] truncate">
                    {accountEmail || user?.displayName || "Google аккаунт"}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleSignOut()}
                  className="h-8 px-2.5 rounded-lg text-xs font-semibold text-[#4B5563] dark:text-[#C4CAD4] hover:text-[#111827] dark:hover:text-[#F3F4F6] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-40"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Выйти
                </button>
              </div>

              {/* Wrong Gmail warning when no backup or other device found */}
              {shopNotFoundOnDrive && (
                <div className="rounded-xl bg-[#FFFBEB] dark:bg-[#2E2209] border border-[#FDE68A] dark:border-[#78520F] p-3 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-[#B45309] dark:text-[#FCD34D] shrink-0 mt-0.5" />
                  <p className="text-xs text-[#92400E] dark:text-[#FCD34D] leading-relaxed">
                    В аккаунте <strong>{user?.email || "этого Google"}</strong> копия лавки пока не найдена. Если вы подключаете второй телефон к уже работающему магазину — проверьте, что вошли в тот же Gmail, что и на первом.
                  </p>
                </div>
              )}

              {/* Primary invite action + instant sync */}
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <button
                  type="button"
                  onClick={() => void handleInviteShare()}
                  className="h-11 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] active:scale-[0.99] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all"
                >
                  {inviteCopied ? (
                    <Check className="w-4 h-4 shrink-0" />
                  ) : (
                    <Share2 className="w-4 h-4 shrink-0" />
                  )}
                  <span>{inviteCopied ? "Скопировано" : "Пригласить в лавку"}</span>
                </button>

                {onSyncNow && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setError(null);
                      setSuccessMsg(null);
                      void onSyncNow();
                    }}
                    className="h-11 w-11 rounded-xl bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] inline-flex items-center justify-center transition-colors disabled:opacity-45"
                    aria-label="Синхронизировать сейчас"
                    title="Обновить сейчас"
                  >
                    <RefreshCw className={`w-4 h-4 ${isSyncingNow ? "animate-spin" : ""}`} />
                  </button>
                )}
              </div>

              {/* This device name */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280] dark:text-[#8B93A1]">
                  Имя этого устройства
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={deviceNameInput}
                    maxLength={32}
                    onChange={(e) => setDeviceNameInput(e.target.value)}
                    onBlur={() => saveDeviceName(deviceNameInput)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.currentTarget.blur();
                      }
                    }}
                    placeholder="Например: Лавка"
                    className="flex-1 h-9 px-3 rounded-lg bg-[#F6F7F9] dark:bg-[#232731] border border-[#E4E7EC] dark:border-[#2A2F3A] text-sm font-medium text-[#111827] dark:text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {NAME_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => saveDeviceName(preset)}
                      className={`h-7 px-2.5 rounded-lg text-xs font-medium transition-colors ${
                        deviceNameInput === preset
                          ? "bg-[#C8EAE6] dark:bg-[#133A37] text-[#0C5D58] dark:text-[#4AD5C8]"
                          : "bg-[#F3F4F6] dark:bg-[#232731] text-[#4B5563] dark:text-[#C4CAD4] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E]"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Connected devices list */}
              {connectedDevices.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280] dark:text-[#8B93A1]">
                    Устройства в этом Google Drive ({connectedDevices.length})
                  </p>
                  <div className="rounded-xl border border-[#E4E7EC] dark:border-[#2A2F3A] divide-y divide-[#E4E7EC] dark:divide-[#2A2F3A] overflow-hidden">
                    {connectedDevices.map((dev) => (
                      <div
                        key={dev.deviceId}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-sm bg-white dark:bg-[#232731]/50"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Smartphone className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF] shrink-0" />
                          <span className="font-semibold text-[#111827] dark:text-[#F3F4F6] truncate">
                            {dev.deviceName}
                          </span>
                          {dev.isCurrentDevice && (
                            <span className="text-[11px] text-[#6B7280] dark:text-[#8B93A1] shrink-0">
                              (это)
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-[#6B7280] dark:text-[#8B93A1] shrink-0">
                          {formatDriveDate(dev.updatedAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-xl bg-[#FEF2F2] dark:bg-[#311416] border border-[#FECACA] dark:border-[#7F1D1D] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] dark:text-[#FCA5A5]">
                  {error}
                </div>
              )}

              {successMsg && (
                <div className="rounded-xl bg-[#F0FDFA] dark:bg-[#0D2926] border border-[#99F6E4] dark:border-[#115E59] px-3.5 py-2.5 text-xs font-medium text-[#0F766E] dark:text-[#2DD4BF]">
                  {successMsg}
                </div>
              )}

              {/* Collapsible full snapshot backup section */}
              <div className="pt-2 border-t border-[#E4E7EC] dark:border-[#2A2F3A] space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowFullBackup((v) => !v)}
                  className="w-full flex items-center justify-between text-left text-xs font-semibold text-[#4B5563] dark:text-[#C4CAD4] hover:text-[#111827] dark:hover:text-[#F3F4F6]"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Cloud className="w-3.5 h-3.5" />
                    Полная резервная копия на Drive
                  </span>
                  <span className="text-[#6B7280] dark:text-[#8B93A1]">
                    {backupMeta ? formatDriveDate(backupMeta.modifiedTime) : "—"}
                  </span>
                </button>

                {showFullBackup && confirmAction !== "upload" && confirmAction !== "download" && (
                  <div className="space-y-2">
                    <p className="text-[11px] text-[#6B7280] dark:text-[#8B93A1] leading-snug">
                      На устройстве: {formatProductCount(products.length)}, {formatNumber(movements.length)} записей
                      {localBackupSizeBytes > 0 ? ` · ${formatFileSize(localBackupSizeBytes)}` : ""}
                      {backupMeta && backupMeta.sizeBytes > 0
                        ? ` · На Drive: ${formatFileSize(backupMeta.sizeBytes)}`
                        : ""}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setSuccessMsg(null);
                          setError(null);
                          setConfirmAction("upload");
                        }}
                        className="h-9 px-3 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
                      >
                        {busyAction === "upload" ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        Сохранить снимок
                      </button>

                      <button
                        type="button"
                        disabled={isBusy || !backupMeta}
                        onClick={() => {
                          setSuccessMsg(null);
                          setError(null);
                          setConfirmAction("download");
                        }}
                        className="h-9 px-3 rounded-xl bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
                      >
                        {busyAction === "download" ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        Загрузить снимок
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Explicit inline confirmation step before overwriting Drive or local DB */}
          {confirmAction && (
            <div className="rounded-xl bg-[#FFFBEB] dark:bg-[#2E2209] border border-[#FDE68A] dark:border-[#78520F] p-3.5 space-y-3">
              <p className="text-xs font-medium text-[#92400E] dark:text-[#FCD34D] leading-relaxed">
                {confirmAction === "upload"
                  ? backupMeta
                    ? `Перезаписать полную копию ${DRIVE_BACKUP_FILE_NAME} (${formatProductCount(
                        products.length
                      )})?`
                    : `Сохранить полную копию (${formatProductCount(
                        products.length
                      )}) в ваш Google Drive?`
                  : confirmAction === "download"
                  ? "Заменить текущие товары и историю на этом устройстве снимком с Google Drive?"
                  : `Заменить текущие данные содержимым файла (${formatProductCount(
                      pendingImport?.products.length ?? 0
                    )}, ${formatNumber(pendingImport?.movements.length ?? 0)} записей)?`}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmAction(null);
                    setPendingImport(null);
                  }}
                  className="flex-1 h-9 rounded-lg bg-white dark:bg-[#232731] border border-[#D1D5DB] dark:border-[#374151] text-xs font-semibold text-[#374151] dark:text-[#F3F4F6] hover:bg-[#F9FAFB] dark:hover:bg-[#2D323E]"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void (confirmAction === "upload"
                      ? handleConfirmUpload()
                      : confirmAction === "download"
                      ? handleConfirmDownload()
                      : handleConfirmImportFile())
                  }
                  className={`flex-1 h-9 rounded-lg text-xs font-bold text-white ${
                    confirmAction === "upload"
                      ? "bg-[#0F766E] hover:bg-[#115E59]"
                      : "bg-[#111827] dark:bg-[#F3F4F6] dark:text-[#111827] hover:bg-[#1F2937] dark:hover:bg-white"
                  }`}
                >
                  {confirmAction === "upload"
                    ? "Да, сохранить"
                    : confirmAction === "download"
                    ? "Да, загрузить"
                    : "Да, восстановить"}
                </button>
              </div>
            </div>
          )}

          {/* Offline local JSON export/import fallback */}
          <div className="pt-3 border-t border-[#E4E7EC] dark:border-[#2A2F3A] space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280] dark:text-[#8B93A1]">
              Файл на устройстве (без Google)
            </p>
            <input
              ref={importFileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                void handleSelectImportFile(file);
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleExportLocalJson}
                className="h-9 px-3 rounded-xl bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45"
              >
                <FileDown className="w-3.5 h-3.5" />
                Скачать копию
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => importFileInputRef.current?.click()}
                className="h-9 px-3 rounded-xl bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45"
              >
                <FileUp className="w-3.5 h-3.5" />
                Из файла
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
