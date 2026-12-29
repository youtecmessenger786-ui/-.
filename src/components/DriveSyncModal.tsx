import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Loader2,
  LogOut,
  RefreshCw,
  Share2,
  ShieldCheck,
  Smartphone,
  X,
} from "lucide-react";
import type { User } from "firebase/auth";
import {
  getSavedDriveEmail,
  initGoogleAuth,
  isInAppBrowser,
  signInWithGoogleDrive,
  signOutGoogle,
  type SignInDriveOptions,
} from "../utils/googleAuth";
import type { ConnectedDeviceInfo } from "../utils/multiDeviceSync";

interface DriveSyncModalProps {
  requiredLogin?: boolean;
  isOpen: boolean;
  isSynced: boolean;
  isSyncingNow?: boolean;
  authExpired?: boolean;
  isInviteFlow?: boolean;
  inviteNoShopFound?: boolean;
  connectedDevices?: ConnectedDeviceInfo[];
  lastSyncedAt?: string | null;
  onClose: () => void;
  onSyncNow?: () => Promise<void>;
  onConnectionChange?: (
    connected: boolean,
    email: string | null,
    needsReconnect?: boolean
  ) => void;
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

export function DriveSyncModal({
  requiredLogin = false,
  isOpen,
  isSynced,
  isSyncingNow = false,
  authExpired = false,
  isInviteFlow = false,
  inviteNoShopFound = false,
  connectedDevices = [],
  lastSyncedAt = null,
  onClose,
  onSyncNow,
  onConnectionChange,
}: DriveSyncModalProps) {
  const onConnectionChangeRef = useRef(onConnectionChange);
  useEffect(() => {
    onConnectionChangeRef.current = onConnectionChange;
  }, [onConnectionChange]);

  const [user, setUser] = useState<User | null>(null);
  const [savedEmail, setSavedEmail] = useState<string | null>(() => getSavedDriveEmail());
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);

  // Keep Firebase/Drive auth state active even while the modal is closed.
  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      (signedUser, token, email) => {
        const resolvedEmail = signedUser?.email || email || getSavedDriveEmail();
        setUser(signedUser);
        setSavedEmail(resolvedEmail);
        setAccessToken(token);
        setNeedsReauth(false);
        onConnectionChangeRef.current?.(true, resolvedEmail, false);
      },
      () => {
        setUser(null);
        setSavedEmail(null);
        setAccessToken(null);
        setNeedsReauth(false);
        onConnectionChangeRef.current?.(false, null, false);
      },
      (rememberedUser, email) => {
        const resolvedEmail = rememberedUser?.email || email || getSavedDriveEmail();
        setUser(rememberedUser);
        setSavedEmail(resolvedEmail);
        setAccessToken(null);
        setNeedsReauth(true);
        onConnectionChangeRef.current?.(false, resolvedEmail, true);
      },
      (message) => {
        setError(message);
        setIsSigningIn(false);
      }
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setInviteCopied(false);
      setError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSigningIn) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, isSigningIn, onClose]);

  if (!isOpen) return null;

  const accountEmail = user?.email || savedEmail || null;
  const isAuthenticated = Boolean(accessToken && (user || savedEmail));
  const hasRememberedAccount = Boolean(user || savedEmail);
  const showReauthPrompt = needsReauth || authExpired;

  async function handleInviteShare() {
    const email = accountEmail || "";
    const inviteUrl =
      typeof window !== "undefined" ? `${window.location.origin}/?invite=1` : "";
    const text = email
      ? `Подключись к нашей лавке «Дневник лавки»:\n1. Открой ссылку: ${inviteUrl}\n2. Войди через общий Gmail: ${email}\nДанные с Google Drive загрузятся автоматически.`
      : `Открой «Дневник лавки»: ${inviteUrl}\nВойди на всех устройствах через один и тот же Gmail.`;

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
    } catch {
      setError("Не удалось скопировать приглашение.");
    }
  }

  async function handleSignIn(options: SignInDriveOptions = {}) {
    let redirecting = false;
    setIsSigningIn(true);
    setError(null);
    try {
      const res = await signInWithGoogleDrive(options);
      if (res.status === "signed_in") {
        setUser(res.user);
        setSavedEmail(res.user.email || options.hintEmail || null);
        setAccessToken(res.accessToken);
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
    setError(null);
    setNeedsReauth(false);
    try {
      setIsSigningIn(true);
      await signOutGoogle();
    } finally {
      setIsSigningIn(false);
      setUser(null);
      setSavedEmail(null);
      setAccessToken(null);
      onConnectionChangeRef.current?.(false, null, false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={() => {
        if (!isSigningIn) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Подключить устройство"
    >
      <div
        className="w-full max-w-sm bg-white dark:bg-[#171A21] rounded-2xl shadow-2xl border border-[#E4E7EC] dark:border-[#2A2F3A] overflow-hidden max-h-[90vh] overflow-y-auto"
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
            <div className="min-w-0">
              <h2 className="text-base font-bold text-[#0E1E24] dark:text-[#EDF2F4] truncate leading-tight">
                {requiredLogin ? "Дневник лавки" : "Подключить устройство"}
              </h2>
              {isAuthenticated && (
                <p className="text-[11px] font-medium text-[#0D746C] dark:text-[#4AD5C8] leading-tight mt-0.5">
                  {isSyncingNow
                    ? "Синхронизация…"
                    : isSynced && lastSyncedAt
                    ? `Обновлено ${formatDriveDate(lastSyncedAt)}`
                    : "Автосинхронизация включена"}
                </p>
              )}
            </div>
          </div>
          {!requiredLogin && <button
            type="button"
            disabled={isSigningIn}
            onClick={onClose}
            className="h-8 w-8 rounded-lg text-[#6B7280] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6] hover:bg-[#F3F4F6] dark:hover:bg-[#232731] inline-flex items-center justify-center disabled:opacity-40"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>}
        </div>

        <div className="p-5 space-y-4">
          {!isAuthenticated && !hasRememberedAccount ? (
            <div className="space-y-4">
              <p className="text-sm text-[#4B5563] dark:text-[#C4CAD4] leading-relaxed">
                {isInviteFlow ? (
                  <>
                    Войдите в{" "}
                    <strong className="text-[#0E1E24] dark:text-[#EDF2F4]">
                      общий Gmail лавки
                    </strong>{" "}
                    — откроется лавка этого аккаунта в Google Drive.
                  </>
                ) : (
                  <>
                    Войдите через{" "}
                    <strong className="text-[#0E1E24] dark:text-[#EDF2F4]">
                      один и тот же Gmail
                    </strong>{" "}
                    на всех устройствах — всё будет синхронизироваться автоматически.
                  </>
                )}
              </p>

              <div className="flex items-start gap-2 rounded-xl bg-[#F6F7F9] dark:bg-[#232731] border border-[#E4E7EC] dark:border-[#2A2F3A] p-3 text-xs text-[#4B5563] dark:text-[#C4CAD4]">
                <ShieldCheck className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF] shrink-0 mt-0.5" />
                <span>У каждого Gmail своя лавка в Google Drive. После входа на устройстве сохранится копия для работы без интернета.</span>
              </div>
              <nav aria-label="Документы лавки" className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs leading-5 text-[#0D746C] dark:text-[#80DCD0] underline underline-offset-2">
              <a href="/privacy.html" target="_blank" rel="noopener">Политика конфиденциальности</a>
              <a href="/terms.html" target="_blank" rel="noopener">Пользовательское соглашение</a>
            </nav>

              {isInAppBrowser() && (
                <div className="rounded-xl bg-[#FFFBEB] dark:bg-[#2E2209] border border-[#FDE68A] dark:border-[#78520F] px-3.5 py-2.5 text-xs font-medium text-[#92400E] dark:text-[#FCD34D] leading-relaxed">
                  Откройте ссылку в обычном браузере (Chrome или Safari) — встроенные браузеры мессенджеров Google блокирует.
                </div>
              )}

              {error && (
                <div className="rounded-xl bg-[#FEF2F2] dark:bg-[#311416] border border-[#FECACA] dark:border-[#7F1D1D] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] dark:text-[#FCA5A5]">
                  {error}
                </div>
              )}

              <button
                type="button"
                disabled={isSigningIn}
                onClick={() => void handleSignIn({ selectAccount: true })}
                className="w-full h-11 px-4 rounded-xl bg-white dark:bg-[#232731] hover:bg-[#F9FAFB] dark:hover:bg-[#2D323E] active:scale-[0.99] border border-[#D1D5DB] dark:border-[#374151] text-[#1F2937] dark:text-[#F3F4F6] text-sm font-semibold shadow-sm inline-flex items-center justify-center gap-3 transition-all disabled:opacity-60"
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
                    Gmail лавки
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
                  Откройте ссылку в обычном браузере (Chrome или Safari) — встроенные браузеры мессенджеров Google блокирует.
                </div>
              )}

              {showReauthPrompt && !error && (
                <div className="rounded-xl bg-[#FFFBEB] dark:bg-[#2E2209] border border-[#FDE68A] dark:border-[#78520F] px-3.5 py-2.5 text-xs font-medium text-[#92400E] dark:text-[#FCD34D] leading-relaxed">
                  Срок доступа к Google Drive истёк — нажмите «Продолжить», чтобы возобновить синхронизацию.
                </div>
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
                  className="w-full h-11 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] active:scale-[0.99] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all disabled:opacity-60"
                >
                  {isSigningIn ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <RefreshCw className="w-4 h-4" />
                  )}
                  <span>Продолжить</span>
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
              <div className="flex items-center justify-between gap-3 rounded-xl bg-[#F6F7F9] dark:bg-[#232731] border border-[#E4E7EC] dark:border-[#2A2F3A] px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-[#6B7280] dark:text-[#8B93A1]">
                    Gmail лавки
                  </p>
                  <p className="text-sm font-bold text-[#111827] dark:text-[#F3F4F6] truncate">
                    {accountEmail || user?.displayName || "Google аккаунт"}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={() => void handleSignOut()}
                  className="h-8 px-2.5 rounded-lg text-xs font-semibold text-[#4B5563] dark:text-[#C4CAD4] hover:text-[#111827] dark:hover:text-[#F3F4F6] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] inline-flex items-center gap-1.5 shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Выйти
                </button>
              </div>

              <button type="button" disabled={isSigningIn}
                onClick={() => void handleSignIn({selectAccount:true})}
                className="w-full text-sm font-semibold text-[#0F766E] dark:text-[#80DCD0] py-2">
                {isSigningIn ? "Подключение…" : "Выбрать другой Gmail"}
              </button>
              <p className="text-xs text-[#53676D] dark:text-[#A6BEC4]">
                У каждого аккаунта своя лавка. После выхода незагруженные изменения останутся на этом устройстве до следующего входа в тот же Gmail.
              </p>
              {inviteNoShopFound && (
                <div className="rounded-xl bg-[#FFFBEB] dark:bg-[#2E2209] border border-[#FDE68A] dark:border-[#78520F] p-3 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-[#B45309] dark:text-[#FCD34D] shrink-0 mt-0.5" />
                  <p className="text-xs text-[#92400E] dark:text-[#FCD34D] leading-relaxed">
                    В аккаунте <strong>{accountEmail || "этого Google"}</strong> лавка не найдена. Проверьте, что вошли в тот же Gmail, что и на основном устройстве.
                  </p>
                </div>
              )}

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
                  <span>{inviteCopied ? "Ссылка скопирована" : "Пригласить в лавку"}</span>
                </button>

                {onSyncNow && (
                  <button
                    type="button"
                    disabled={isSyncingNow}
                    onClick={() => void onSyncNow()}
                    className="h-11 w-11 rounded-xl bg-[#F3F4F6] dark:bg-[#232731] hover:bg-[#E5E7EB] dark:hover:bg-[#2D323E] text-[#111827] dark:text-[#F3F4F6] inline-flex items-center justify-center transition-colors disabled:opacity-45"
                    aria-label="Обновить сейчас"
                    title="Обновить сейчас"
                  >
                    <RefreshCw className={`w-4 h-4 ${isSyncingNow ? "animate-spin" : ""}`} />
                  </button>
                )}
              </div>

              {connectedDevices.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280] dark:text-[#8B93A1]">
                    Устройства ({connectedDevices.length})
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
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
