import { initializeApp, getApps } from "firebase/app";
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  type User,
} from "firebase/auth";
import firebaseConfig from "../../firebase-applet-config.json";

export const DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive.file"];

const DRIVE_ENABLED_KEY = "dnevnik_drive_enabled_v1";
const DRIVE_EMAIL_KEY = "dnevnik_drive_email_v1";
const DEFAULT_TOKEN_TTL_MS = 55 * 60 * 1000;

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const auth = getAuth(app);

let isSigningIn = false;
// Keep OAuth access token strictly in memory (never localStorage/sessionStorage).
let cachedAccessToken: string | null = null;
let tokenExpiresAt = 0;

interface SignInProviderOptions {
  loginHint?: string | null;
  selectAccount?: boolean;
}

function createGoogleProvider(options: SignInProviderOptions = {}): GoogleAuthProvider {
  const next = new GoogleAuthProvider();
  for (const scope of DRIVE_SCOPES) {
    next.addScope(scope);
  }
  const cleanHint = options.loginHint?.trim() || "";
  if (options.selectAccount || !cleanHint) {
    // Always let users with multiple Gmail accounts pick explicitly instead of
    // silently jumping to the phone's default/blocked account.
    next.setCustomParameters({ prompt: "select_account" });
  } else {
    next.setCustomParameters({ login_hint: cleanHint });
  }
  return next;
}

export function isInAppBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /Telegram|WhatsApp|FBAN|FBAV|Instagram|Line\/|MicroMessenger|\bwv\b/i.test(ua);
}

function setMemoryToken(token: string) {
  cachedAccessToken = token;
  tokenExpiresAt = Date.now() + DEFAULT_TOKEN_TTL_MS;
}

function persistDriveSessionIntent(email: string | null | undefined) {
  try {
    localStorage.setItem(DRIVE_ENABLED_KEY, "1");
    if (email && email.trim()) {
      localStorage.setItem(DRIVE_EMAIL_KEY, email.trim());
    }
  } catch {
    // Ignore storage quota/privacy mode failures.
  }
}

function clearDriveSessionIntent() {
  try {
    localStorage.removeItem(DRIVE_ENABLED_KEY);
    localStorage.removeItem(DRIVE_EMAIL_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function isDriveSessionEnabled(): boolean {
  try {
    return localStorage.getItem(DRIVE_ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}

export function getSavedDriveEmail(): string | null {
  try {
    const value = localStorage.getItem(DRIVE_EMAIL_KEY);
    return value && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

export function isAccessTokenExpired(): boolean {
  if (!cachedAccessToken) return true;
  return Date.now() >= tokenExpiresAt;
}

function getFirebaseErrorCode(err: unknown): string {
  if (err && typeof err === "object" && "code" in err && typeof err.code === "string") {
    return err.code;
  }
  return "";
}

function formatAuthError(err: unknown): string {
  const code = getFirebaseErrorCode(err);
  if (code === "auth/network-request-failed") {
    return "Нет связи с интернетом. Проверьте подключение и попробуйте снова.";
  }
  if (code === "auth/unauthorized-domain") {
    return "Этот адрес сайта ещё не разрешён в настройках входа Google.";
  }
  if (code === "auth/popup-blocked") {
    return "Браузер заблокировал окно входа Google. Разрешите всплывающие окна для этого сайта и нажмите снова.";
  }
  if (code === "auth/user-disabled") {
    return "Этот Google-аккаунт отключён. Выберите другой Gmail.";
  }
  if (code === "auth/account-exists-with-different-credential") {
    return "Этот Gmail уже привязан другим способом входа. Попробуйте выбрать другой аккаунт.";
  }
  if (code === "auth/operation-not-allowed") {
    return "Вход через Google временно отключён в настройках проекта.";
  }
  if (err instanceof Error && err.message && !err.message.startsWith("Firebase:")) {
    return err.message;
  }
  return "Не удалось войти через Google. Если видите «Доступ заблокирован», выберите другой Gmail или откройте сайт в обычном браузере (Chrome / Safari).";
}

export function initGoogleAuth(
  onAuthSuccess: (user: User | null, token: string, email: string | null) => void,
  onAuthCleared: () => void,
  onNeedsReconnect?: (user: User | null, email: string | null) => void,
  onAuthError?: (message: string) => void
) {
  let active = true;
  let handlingRedirect = true;

  // Never open any popup or redirect automatically on page load.
  // Only handle a redirect result that the user themselves initiated earlier.
  getRedirectResult(auth)
    .then((result) => {
      if (!active || !result) return;
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        setMemoryToken(credential.accessToken);
        persistDriveSessionIntent(result.user.email);
        onAuthSuccess(result.user, credential.accessToken, result.user.email);
      }
    })
    .catch((err) => {
      if (!active) return;
      const code = getFirebaseErrorCode(err);
      if (code && code !== "auth/no-auth-event" && code !== "auth/popup-closed-by-user") {
        onAuthError?.(formatAuthError(err));
      }
    })
    .finally(() => {
      handlingRedirect = false;
      if (!active || isSigningIn || (cachedAccessToken && !isAccessTokenExpired())) return;
      const user = auth.currentUser;
      const savedEmail = getSavedDriveEmail() || user?.email || null;
      if (isDriveSessionEnabled() && savedEmail) {
        onNeedsReconnect?.(user, savedEmail);
      }
    });

  const unsubAuth = onAuthStateChanged(auth, (user: User | null) => {
    if (!active) return;

    const savedEmail = getSavedDriveEmail();

    if (user && cachedAccessToken && !isAccessTokenExpired()) {
      onAuthSuccess(user, cachedAccessToken, user.email || savedEmail);
      return;
    }

    if (user && isDriveSessionEnabled()) {
      if (handlingRedirect || isSigningIn) return;
      onNeedsReconnect?.(user, savedEmail || user.email || null);
      return;
    }

    if (handlingRedirect || isSigningIn) return;

    if (isDriveSessionEnabled() && savedEmail) {
      if (cachedAccessToken && !isAccessTokenExpired()) {
        onAuthSuccess(null, cachedAccessToken, savedEmail);
      } else {
        onNeedsReconnect?.(null, savedEmail);
      }
      return;
    }

    cachedAccessToken = null;
    tokenExpiresAt = 0;
    onAuthCleared();
  });

  return () => {
    active = false;
    unsubAuth();
  };
}

export type SignInDriveResult =
  | { status: "signed_in"; user: User; accessToken: string }
  | { status: "redirecting" }
  | { status: "cancelled" };

export interface SignInDriveOptions {
  hintEmail?: string | null;
  selectAccount?: boolean;
  clearPrevious?: boolean;
}

export async function signInWithGoogleDrive(
  options: SignInDriveOptions = {}
): Promise<SignInDriveResult> {
  if (options.clearPrevious) {
    // Clear synchronously so popup gesture is preserved on mobile browsers.
    cachedAccessToken = null;
    tokenExpiresAt = 0;
    clearDriveSessionIntent();
  }
  const selectAccount = options.selectAccount ?? !options.hintEmail;
  const provider = createGoogleProvider({
    loginHint: selectAccount ? null : options.hintEmail,
    selectAccount,
  });

  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error("Не удалось получить доступ к Google Drive.");
    }
    setMemoryToken(credential.accessToken);
    persistDriveSessionIntent(result.user.email);
    return { status: "signed_in", user: result.user, accessToken: credential.accessToken };
  } catch (err) {
    const code = getFirebaseErrorCode(err);
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
      return { status: "cancelled" };
    }
    if (code === "auth/popup-blocked") {
      try {
        await signInWithRedirect(auth, provider);
        return { status: "redirecting" };
      } catch {
        throw new Error(formatAuthError(err));
      }
    }
    throw new Error(formatAuthError(err));
  } finally {
    isSigningIn = false;
  }
}

export function getCachedAccessToken(): string | null {
  if (cachedAccessToken && isAccessTokenExpired()) {
    return null;
  }
  return cachedAccessToken;
}

export function clearCachedAccessToken(): void {
  cachedAccessToken = null;
  tokenExpiresAt = 0;
}

export async function signOutGoogle(): Promise<void> {
  cachedAccessToken = null;
  tokenExpiresAt = 0;
  clearDriveSessionIntent();
  await auth.signOut();
}
