import {rememberShop} from "./lastShop";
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

import {profile, identity, matchesOwner, savedOwner} from "./shopProfile";

export const DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive.file"];

const DRIVE_ENABLED_KEY = "dnevnik_drive_enabled_v1";
const DRIVE_EMAIL_KEY = "dnevnik_drive_email_v1";
const DRIVE_TOKEN_KEY = "dnevnik_drive_token_v1";
const DEFAULT_TOKEN_TTL_MS = 55 * 60 * 1000;

interface StoredDriveToken {
  token: string;
  expiresAt: number;
  email: string;
}

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const auth = getAuth(app);

let isSigningIn = false;
// Short-lived (55 min) drive.file token cached in memory + localStorage so
// page reloads / app switches stay connected without asking to sign in again.
let cachedAccessToken: string | null = null;
let cachedTokenEmail: string | null = null;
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

function clearStoredToken() {
  try {
    localStorage.removeItem(DRIVE_TOKEN_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function loadStoredToken(expectedEmail?: string | null): StoredDriveToken | null {
  try {
    const raw = localStorage.getItem(DRIVE_TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDriveToken>;
    if (
      !parsed ||
      typeof parsed.token !== "string" ||
      !parsed.token ||
      typeof parsed.expiresAt !== "number" ||
      typeof parsed.email !== "string" ||
      !parsed.email.trim()
    ) {
      clearStoredToken();
      return null;
    }
    if (Date.now() >= parsed.expiresAt) {
      clearStoredToken();
      return null;
    }
    const cleanExpected = expectedEmail?.trim().toLowerCase();
    if (cleanExpected && parsed.email.trim().toLowerCase() !== cleanExpected) {
      clearStoredToken();
      return null;
    }
    return {
      token: parsed.token,
      expiresAt: parsed.expiresAt,
      email: parsed.email.trim(),
    };
  } catch {
    clearStoredToken();
    return null;
  }
}

function saveStoredToken(token: string, expiresAt: number, email: string | null | undefined) {
  const cleanEmail = email?.trim();
  if (!cleanEmail) return;
  try {
    const payload: StoredDriveToken = { token, expiresAt, email: cleanEmail };
    localStorage.setItem(DRIVE_TOKEN_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota/privacy mode failures.
  }
}

function setMemoryToken(token: string, email?: string | null) {
  const expiresAt = Date.now() + DEFAULT_TOKEN_TTL_MS;
  cachedAccessToken = token;
  cachedTokenEmail = email?.trim() || null;
  tokenExpiresAt = expiresAt;
  saveStoredToken(token, expiresAt, email);
}

async function persistDriveSessionIntent(email: string | null | undefined) {
  if (!identity(email)) throw new Error("Google не вернул адрес аккаунта.");
  clearCachedAccessToken();
  localStorage.setItem(DRIVE_EMAIL_KEY, identity(email));
  localStorage.setItem(DRIVE_ENABLED_KEY, "1");
  await rememberShop(identity(email));
  void navigator.storage?.persist?.().catch(()=>false);
}

function clearDriveSessionIntent() {
  try {
    localStorage.setItem(DRIVE_ENABLED_KEY, "0");
    localStorage.removeItem(DRIVE_EMAIL_KEY);
    localStorage.removeItem(DRIVE_TOKEN_KEY);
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

// Hydrate token on module load so reloads within its ~55 min lifetime reconnect immediately.
if (isDriveSessionEnabled()) {
  const hydrated = loadStoredToken(getSavedDriveEmail());
  if (hydrated) {
    cachedAccessToken = hydrated.token;
    cachedTokenEmail = hydrated.email;
    tokenExpiresAt = hydrated.expiresAt;
  }
}

export function isAccessTokenExpired(): boolean {
  if (!cachedAccessToken) return true;
  if (Date.now() >= tokenExpiresAt) {
    cachedAccessToken = null;
    cachedTokenEmail = null;
    tokenExpiresAt = 0;
    clearStoredToken();
    return true;
  }
  return false;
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
    .then(async (result) => {
      if (!active || !result) return;
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        await persistDriveSessionIntent(result.user.email);
        setMemoryToken(credential.accessToken, result.user.email);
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
        onNeedsReconnect?.(matchesOwner(profile.account,user?.email) ? user : null, savedEmail);
      }
    });

  const unsubAuth = onAuthStateChanged(auth, (user: User | null) => {
    if (!active) return;

    const savedEmail = getSavedDriveEmail();

    if (user && cachedAccessToken && !isAccessTokenExpired()) {
      const targetEmail = (user.email || savedEmail || "").trim().toLowerCase();
      const tokenEmail = (cachedTokenEmail || "").trim().toLowerCase();
      if (matchesOwner(profile.account, targetEmail, tokenEmail, savedEmail, user.email) && isDriveSessionEnabled()) {
        onAuthSuccess(user, cachedAccessToken, user.email || savedEmail);
        return;
      }
      cachedAccessToken = null;
      cachedTokenEmail = null;
      tokenExpiresAt = 0;
      clearStoredToken();
    }

    if (user && isDriveSessionEnabled() && !matchesOwner(profile.account,user.email,savedEmail)) {
      if (handlingRedirect || isSigningIn) return;
      clearCachedAccessToken();
      onNeedsReconnect?.(null, savedEmail);
      return;
    }
    if (user && isDriveSessionEnabled()) {
      if (handlingRedirect || isSigningIn) return;
      onNeedsReconnect?.(user, savedEmail || user.email || null);
      return;
    }

    if (handlingRedirect || isSigningIn) return;

    if (isDriveSessionEnabled() && savedEmail) {
      onNeedsReconnect?.(null, savedEmail);
      return;
    }

    cachedAccessToken = null;
    cachedTokenEmail = null;
    tokenExpiresAt = 0;
    clearStoredToken();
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
  // Keep the current partition if the account picker is cancelled.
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
    await persistDriveSessionIntent(result.user.email);
    setMemoryToken(credential.accessToken, result.user.email);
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
  if (!matchesOwner(profile.account, savedOwner(), cachedTokenEmail, auth.currentUser?.email)) return null;
  if (cachedAccessToken && isAccessTokenExpired()) {
    return null;
  }
  return cachedAccessToken;
}

export function clearCachedAccessToken(): void {
  cachedAccessToken = null;
  cachedTokenEmail = null;
  tokenExpiresAt = 0;
  clearStoredToken();
}

export async function signOutGoogle(): Promise<void> {
  cachedAccessToken = null;
  cachedTokenEmail = null;
  tokenExpiresAt = 0;
  await rememberShop("");
  clearDriveSessionIntent();
  cachedTokenEmail = null;
  await auth.signOut();
}
