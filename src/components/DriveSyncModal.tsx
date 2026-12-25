import { useCallback, useEffect, useRef, useState } from "react";
import {
  Cloud,
  Download,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import type { User } from "firebase/auth";
import type { Product, StockMovement } from "../types";
import {
  clearCachedAccessToken,
  initGoogleAuth,
  signInWithGoogleDrive,
  signOutGoogle,
} from "../utils/googleAuth";
import {
  DRIVE_BACKUP_FILE_NAME,
  DriveAuthError,
  downloadDriveBackup,
  findDriveBackup,
  uploadDriveBackup,
  type DriveBackupMeta,
} from "../utils/driveSync";
import { formatNumber } from "../utils/format";

interface DriveSyncModalProps {
  isOpen: boolean;
  isSynced: boolean;
  products: Product[];
  movements: StockMovement[];
  onClose: () => void;
  onRestoreData: (products: Product[], movements: StockMovement[]) => Promise<void>;
  onConnectionChange?: (connected: boolean) => void;
  onSyncComplete?: () => void;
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

type ConfirmAction = "upload" | "download" | null;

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
    <svg
      className="w-5 h-5 shrink-0"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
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

export function DriveSyncModal({
  isOpen,
  isSynced,
  products,
  movements,
  onClose,
  onRestoreData,
  onConnectionChange,
  onSyncComplete,
}: DriveSyncModalProps) {
  const onConnectionChangeRef = useRef(onConnectionChange);
  const onSyncCompleteRef = useRef(onSyncComplete);
  useEffect(() => {
    onConnectionChangeRef.current = onConnectionChange;
  }, [onConnectionChange]);
  useEffect(() => {
    onSyncCompleteRef.current = onSyncComplete;
  }, [onSyncComplete]);
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);

  const [checking, setChecking] = useState(false);
  const [busyAction, setBusyAction] = useState<"upload" | "download" | null>(null);
  const [backupMeta, setBackupMeta] = useState<DriveBackupMeta | null>(null);
  const [hasChecked, setHasChecked] = useState(false);

  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);

  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      (signedUser, token) => {
        setUser(signedUser);
        setAccessToken(token);
        setNeedsReauth(false);
        onConnectionChangeRef.current?.(true);
      },
      () => {
        setUser(null);
        setAccessToken(null);
        setBackupMeta(null);
        setHasChecked(false);
        onConnectionChangeRef.current?.(false);
      }
    );
    return unsubscribe;
  }, []);

  const checkBackup = useCallback(async (token: string) => {
    setChecking(true);
    setError(null);
    try {
      const meta = await findDriveBackup(token);
      setBackupMeta(meta);
      setHasChecked(true);
      setNeedsReauth(false);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setAccessToken(null);
        setNeedsReauth(true);
        onConnectionChangeRef.current?.(false);
        setError(err.message);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Не удалось проверить Google Drive."
        );
      }
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setConfirmAction(null);
      setSuccessMsg(null);
      return;
    }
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

  async function handleSignIn() {
    let redirecting = false;
    setIsSigningIn(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await signInWithGoogleDrive();
      if (res.status === "signed_in") {
        setUser(res.user);
        setAccessToken(res.accessToken);
        setNeedsReauth(false);
        onConnectionChangeRef.current?.(true);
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
    setError(null);
    setSuccessMsg(null);
    setNeedsReauth(false);
    try {
      await signOutGoogle();
    } finally {
      setUser(null);
      setAccessToken(null);
      setBackupMeta(null);
      setHasChecked(false);
      onConnectionChangeRef.current?.(false);
    }
  }

  async function handleConfirmUpload() {
    if (!accessToken) return;
    setBusyAction("upload");
    setError(null);
    setSuccessMsg(null);
    setConfirmAction(null);
    try {
      const saved = await uploadDriveBackup(
        accessToken,
        {
          version: 1,
          updatedAt: new Date().toISOString(),
          products,
          movements,
        },
        backupMeta?.fileId
      );
      setBackupMeta(saved);
      setHasChecked(true);
      onSyncCompleteRef.current?.();
      setSuccessMsg("Копия сохранена в ваш Google Drive.");
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setAccessToken(null);
        setNeedsReauth(true);
        onConnectionChangeRef.current?.(false);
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

  async function handleConfirmDownload() {
    if (!accessToken || !backupMeta) return;
    setBusyAction("download");
    setError(null);
    setSuccessMsg(null);
    setConfirmAction(null);
    try {
      const data = await downloadDriveBackup(accessToken, backupMeta.fileId);
      await onRestoreData(data.products, data.movements);
      onSyncCompleteRef.current?.();
      setSuccessMsg("Товары загружены из Google Drive.");
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setAccessToken(null);
        setNeedsReauth(true);
        onConnectionChangeRef.current?.(false);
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

  const isBusy = checking || busyAction !== null || isSigningIn;
  const isAuthenticated = Boolean(user && accessToken);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={() => {
        if (!busyAction) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Синхронизация через Google Drive"
    >
      <div
        className="w-full max-w-md bg-white dark:bg-[#171A21] rounded-2xl shadow-2xl border border-[#E4E7EC] dark:border-[#2A2F3A] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E4E7EC] dark:border-[#2A2F3A] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#F0FDFA] dark:bg-[#0D2926] text-[#0F766E] dark:text-[#2DD4BF] flex items-center justify-center shrink-0">
              {isAuthenticated && isSynced ? (
                <CloudSyncedIcon className="w-5 h-5" />
              ) : (
                <Cloud className="w-5 h-5" />
              )}
            </div>
            <h2 className="text-base font-bold text-[#111827] dark:text-[#F3F4F6] truncate">
              Google Drive
            </h2>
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
          {!isAuthenticated ? (
            <div className="space-y-4">
              <div className="space-y-2 text-sm text-[#4B5563] dark:text-[#C4CAD4] leading-relaxed">
                <p>
                  Переносите товары, фото и историю продаж между телефоном и
                  компьютером напрямую через ваш собственный Google Drive.
                </p>
                <div className="flex items-start gap-2 rounded-xl bg-[#F6F7F9] dark:bg-[#232731] border border-[#E4E7EC] dark:border-[#2A2F3A] p-3 text-xs text-[#4B5563] dark:text-[#C4CAD4]">
                  <ShieldCheck className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF] shrink-0 mt-0.5" />
                  <span>
                    Без общих баз и чужих серверов: приложение видит только свой
                    файл резервной копии на вашем диске.
                  </span>
                </div>
              </div>

              {error && (
                <div className="rounded-xl bg-[#FEF2F2] dark:bg-[#311416] border border-[#FECACA] dark:border-[#7F1D1D] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] dark:text-[#FCA5A5]">
                  {error}
                </div>
              )}

              <button
                type="button"
                disabled={isSigningIn}
                onClick={() => void handleSignIn()}
                className="w-full h-11 px-4 rounded-xl bg-white dark:bg-[#232731] hover:bg-[#F9FAFB] dark:hover:bg-[#2D323E] active:scale-[0.99] border border-[#D1D5DB] dark:border-[#374151] text-[#1F2937] dark:text-[#F3F4F6] text-sm font-semibold shadow-sm inline-flex items-center justify-center gap-3 transition-all disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isSigningIn ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#4B5563] dark:text-[#C4CAD4]" />
                ) : (
                  <GoogleLogoMark />
                )}
                <span>
                  {needsReauth ? "Войти снова через Google" : "Войти через Google"}
                </span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Account row */}
              <div className="flex items-center justify-between gap-3 rounded-xl bg-[#F6F7F9] dark:bg-[#232731] border border-[#E4E7EC] dark:border-[#2A2F3A] px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] truncate">
                    {user?.displayName || user?.email || "Google аккаунт"}
                  </p>
                  {user?.displayName && user?.email && (
                    <p className="text-xs text-[#6B7280] dark:text-[#8B93A1] truncate">
                      {user.email}
                    </p>
                  )}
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

              {/* Local vs Drive comparison */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-[#E4E7EC] dark:border-[#2A2F3A] bg-white dark:bg-[#232731]/60 p-3">
                  <p className="text-[11px] font-medium text-[#6B7280] dark:text-[#8B93A1]">
                    На устройстве
                  </p>
                  <p className="mt-1 text-sm font-bold text-[#111827] dark:text-[#F3F4F6] tabular-nums">
                    {formatProductCount(products.length)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#6B7280] dark:text-[#8B93A1] tabular-nums">
                    {formatNumber(movements.length)} записей истории
                  </p>
                </div>

                <div className="rounded-xl border border-[#E4E7EC] dark:border-[#2A2F3A] bg-white dark:bg-[#232731]/60 p-3 relative">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] font-medium text-[#6B7280] dark:text-[#8B93A1]">
                      В Google Drive
                    </p>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => accessToken && void checkBackup(accessToken)}
                      className="text-[#6B7280] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6] disabled:opacity-40"
                      aria-label="Обновить статус"
                      title="Проверить снова"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`}
                      />
                    </button>
                  </div>

                  {checking && !hasChecked ? (
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs text-[#6B7280] dark:text-[#8B93A1]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Проверка…
                    </div>
                  ) : backupMeta ? (
                    <>
                      <p className="mt-1 text-sm font-bold text-[#0F766E] dark:text-[#2DD4BF]">
                        Копия найдена
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#6B7280] dark:text-[#8B93A1] truncate">
                        {formatDriveDate(backupMeta.modifiedTime)}
                        {backupMeta.sizeBytes > 0
                          ? ` · ${formatFileSize(backupMeta.sizeBytes)}`
                          : ""}
                      </p>
                    </>
                  ) : !hasChecked ? (
                    <p className="mt-1 text-xs font-medium text-[#B91C1C] dark:text-[#FCA5A5]">
                      Ошибка проверки
                    </p>
                  ) : (
                    <p className="mt-1 text-xs font-medium text-[#6B7280] dark:text-[#8B93A1]">
                      Копии пока нет
                    </p>
                  )}
                </div>
              </div>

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

              {/* Explicit inline confirmation step before overwriting Drive or local DB */}
              {confirmAction ? (
                <div className="rounded-xl bg-[#FFFBEB] dark:bg-[#2E2209] border border-[#FDE68A] dark:border-[#78520F] p-3.5 space-y-3">
                  <p className="text-xs font-medium text-[#92400E] dark:text-[#FCD34D] leading-relaxed">
                    {confirmAction === "upload"
                      ? backupMeta
                        ? `Перезаписать файл ${DRIVE_BACKUP_FILE_NAME} в вашем Google Drive (${formatProductCount(
                            products.length
                          )})?`
                        : `Сохранить ${formatProductCount(
                            products.length
                          )} и историю в ваш Google Drive?`
                      : "Заменить текущие товары и историю на этом устройстве копией с Google Drive?"}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmAction(null)}
                      className="flex-1 h-9 rounded-lg bg-white dark:bg-[#232731] border border-[#D1D5DB] dark:border-[#374151] text-xs font-semibold text-[#374151] dark:text-[#F3F4F6] hover:bg-[#F9FAFB] dark:hover:bg-[#2D323E]"
                    >
                      Отмена
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void (confirmAction === "upload"
                          ? handleConfirmUpload()
                          : handleConfirmDownload())
                      }
                      className={`flex-1 h-9 rounded-lg text-xs font-bold text-white ${
                        confirmAction === "upload"
                          ? "bg-[#0F766E] hover:bg-[#115E59]"
                          : "bg-[#111827] dark:bg-[#F3F4F6] dark:text-[#111827] hover:bg-[#1F2937] dark:hover:bg-white"
                      }`}
                    >
                      {confirmAction === "upload"
                        ? "Да, сохранить"
                        : "Да, загрузить"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setSuccessMsg(null);
                      setError(null);
                      setConfirmAction("upload");
                    }}
                    className="h-11 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {busyAction === "upload" ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Upload className="w-4 h-4" />
                    )}
                    <span>Сохранить в Drive</span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy || !backupMeta}
                    onClick={() => {
                      setSuccessMsg(null);
                      setError(null);
                      setConfirmAction("download");
                    }}
                    className="h-11 px-4 rounded-xl bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {busyAction === "download" ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    <span>Загрузить с Drive</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
