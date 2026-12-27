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
const DEFAULT_TOKEN_TTL_MS = 55 * 60 * 1000; // 55 min safe default
const TOKEN_EXPIRY_BUFFER_MS = 2 * 60 * 1000; // Refresh 2 min before actual expiry
const SILENT_REFRESH_TIMEOUT_MS = 9_000;
const GSI_SCRIPT_SRC = "https://accounts.google.com/gsi/client";

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

interface GisErrorResponse {
  type?: string;
  message?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: {
    prompt?: "" | "none" | "consent" | "select_account";
    hint?: string;
  }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            hint?: string;
            prompt?: "" | "none" | "consent" | "select_account";
            callback: (response: GisTokenResponse) => void;
            error_callback?: (error: GisErrorResponse) => void;
          }) => GisTokenClient;
        };
      };
    };
  }
}

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const auth = getAuth(app);

let isSigningIn = false;
// Keep OAuth access token strictly in memory (never localStorage/sessionStorage).
let cachedAccessToken: string | null = null;
let tokenExpiresAt = 0;
let gsiLoadPromise: Promise<boolean> | null = null;
let inFlightSilentRefresh: Promise<string | null> | null = null;

type AuthListener = (user: User | null, token: string, email: string | null) => void;
const tokenListeners = new Set<AuthListener>();

function createGoogleProvider(loginHint?: string | null): GoogleAuthProvider {
  const next = new GoogleAuthProvider();
  for (const scope of DRIVE_SCOPES) {
    next.addScope(scope);
  }
  const cleanHint = loginHint?.trim();
  if (cleanHint) {
    next.setCustomParameters({ login_hint: cleanHint });
  }
  return next;
}

function setMemoryToken(token: string, expiresInSec?: number | string) {
  const parsedSec =
    typeof expiresInSec === "number"
      ? expiresInSec
      : typeof expiresInSec === "string"
      ? Number(expiresInSec)
      : NaN;
  const ttlMs =
    Number.isFinite(parsedSec) && parsedSec > 60
      ? Math.max(60_000, parsedSec * 1000 - TOKEN_EXPIRY_BUFFER_MS)
      : DEFAULT_TOKEN_TTL_MS;
  cachedAccessToken = token;
  tokenExpiresAt = Date.now() + ttlMs;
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
    return "Этот адрес сайта ещё не разрешён для входа через Google.";
  }
  if (code === "auth/popup-blocked") {
    return "Браузер заблокировал окно входа Google. Разрешите всплывающие окна для этого сайта и нажмите снова.";
  }
  if (err instanceof Error && err.message && !err.message.startsWith("Firebase:")) {
    return err.message;
  }
  return "Не удалось войти через Google. Попробуйте ещё раз.";
}

function loadGsiScript(): Promise<boolean> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(false);
  }
  if (window.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve(true);
  }
  if (gsiLoadPromise) {
    return gsiLoadPromise;
  }
  gsiLoadPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GSI_SCRIPT_SRC}"]`
    );
    const finish = (ok: boolean) => {
      if (!ok) {
        gsiLoadPromise = null;
      }
      resolve(ok);
    };

    if (existing) {
      if (window.google?.accounts?.oauth2?.initTokenClient) {
        finish(true);
        return;
      }
      const timeout = window.setTimeout(() => finish(false), 6000);
      existing.addEventListener(
        "load",
        () => {
          window.clearTimeout(timeout);
          finish(Boolean(window.google?.accounts?.oauth2?.initTokenClient));
        },
        { once: true }
      );
      existing.addEventListener(
        "error",
        () => {
          window.clearTimeout(timeout);
          finish(false);
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement("script");
    script.src = GSI_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    const timeout = window.setTimeout(() => finish(false), 6000);
    script.onload = () => {
      window.clearTimeout(timeout);
      finish(Boolean(window.google?.accounts?.oauth2?.initTokenClient));
    };
    script.onerror = () => {
      window.clearTimeout(timeout);
      finish(false);
    };
    document.head.appendChild(script);
  });
  return gsiLoadPromise;
}

function notifyTokenListeners(user: User | null, token: string, email: string | null) {
  for (const listener of tokenListeners) {
    try {
      listener(user, token, email);
    } catch {
      // Ignore individual listener errors.
    }
  }
}

/**
 * Attempts to silently obtain/renew a Google Drive OAuth access token via
 * Google Identity Services (`prompt: "none"`) without showing a popup.
 * Returns null if offline, unconfigured, or if the browser requires a user tap.
 */
export async function refreshDriveTokenSilently(
  hintEmail?: string | null
): Promise<string | null> {
  if (typeof window === "undefined") return null;
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;

  const clientId = firebaseConfig.oAuthClientId;
  if (!clientId) return null;

  if (inFlightSilentRefresh) {
    return inFlightSilentRefresh;
  }

  const resolvedHint = (
    hintEmail ||
    auth.currentUser?.email ||
    getSavedDriveEmail() ||
    ""
  ).trim();

  inFlightSilentRefresh = (async () => {
    const loaded = await loadGsiScript();
    if (!loaded || !window.google?.accounts?.oauth2?.initTokenClient) {
      return null;
    }

    return new Promise<string | null>((resolve) => {
      let settled = false;
      const done = (token: string | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        if (token) {
          notifyTokenListeners(
            auth.currentUser,
            token,
            auth.currentUser?.email || resolvedHint || getSavedDriveEmail()
          );
        }
        resolve(token);
      };

      const timer = window.setTimeout(() => done(null), SILENT_REFRESH_TIMEOUT_MS);

      try {
        const tokenClient = window.google!.accounts!.oauth2!.initTokenClient({
          client_id: clientId,
          scope: DRIVE_SCOPES.join(" "),
          hint: resolvedHint || undefined,
          prompt: "none",
          callback: (response) => {
            if (response?.access_token && !response.error) {
              setMemoryToken(response.access_token, response.expires_in);
              persistDriveSessionIntent(
                auth.currentUser?.email || resolvedHint || getSavedDriveEmail()
              );
              done(response.access_token);
            } else {
              done(null);
            }
          },
          error_callback: () => {
            done(null);
          },
        });
        tokenClient.requestAccessToken({
          prompt: "none",
          hint: resolvedHint || undefined,
        });
      } catch {
        done(null);
      }
    });
  })().finally(() => {
    inFlightSilentRefresh = null;
  });

  return inFlightSilentRefresh;
}

export async function getValidAccessToken(
  hintEmail?: string | null
): Promise<string | null> {
  if (cachedAccessToken && !isAccessTokenExpired()) {
    return cachedAccessToken;
  }
  return refreshDriveTokenSilently(hintEmail);
}

export function initGoogleAuth(
  onAuthSuccess: (user: User | null, token: string, email: string | null) => void,
  onAuthCleared: () => void,
  onNeedsReconnect?: (user: User | null, email: string | null, checkingSilent: boolean) => void
) {
  let active = true;
  let handlingRedirect = true;
  let silentAttemptStarted = false;

  const listener: AuthListener = (user, token, email) => {
    if (!active) return;
    onAuthSuccess(user, token, email);
  };
  tokenListeners.add(listener);

  const runSilentRecovery = (user: User | null, email: string | null) => {
    if (!active || silentAttemptStarted) return;
    silentAttemptStarted = true;
    onNeedsReconnect?.(user, email, true);
    void refreshDriveTokenSilently(email).then((token) => {
      if (!active) return;
      if (token) {
        onAuthSuccess(auth.currentUser || user, token, auth.currentUser?.email || email);
      } else {
        onNeedsReconnect?.(auth.currentUser || user, email, false);
      }
    });
  };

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
    .catch(() => {
      // Ignore redirect errors when no redirect flow was active.
    })
    .finally(() => {
      handlingRedirect = false;
      if (!active || isSigningIn || cachedAccessToken) return;
      const user = auth.currentUser;
      const savedEmail = user?.email || getSavedDriveEmail();
      if (user || isDriveSessionEnabled()) {
        runSilentRecovery(user, savedEmail);
      }
    });

  const unsubAuth = onAuthStateChanged(auth, (user: User | null) => {
    if (!active) return;

    if (user && cachedAccessToken && !isAccessTokenExpired()) {
      persistDriveSessionIntent(user.email);
      onAuthSuccess(user, cachedAccessToken, user.email);
      return;
    }

    if (user) {
      persistDriveSessionIntent(user.email);
      if (handlingRedirect || isSigningIn) return;
      runSilentRecovery(user, user.email || getSavedDriveEmail());
      return;
    }

    // No Firebase user right now.
    if (handlingRedirect || isSigningIn) return;

    if (isDriveSessionEnabled()) {
      const savedEmail = getSavedDriveEmail();
      if (cachedAccessToken && !isAccessTokenExpired()) {
        onAuthSuccess(null, cachedAccessToken, savedEmail);
      } else {
        runSilentRecovery(null, savedEmail);
      }
      return;
    }

    cachedAccessToken = null;
    tokenExpiresAt = 0;
    onAuthCleared();
  });

  return () => {
    active = false;
    tokenListeners.delete(listener);
    unsubAuth();
  };
}

export type SignInDriveResult =
  | { status: "signed_in"; user: User; accessToken: string }
  | { status: "redirecting" }
  | { status: "cancelled" };

export async function signInWithGoogleDrive(
  hintEmail?: string | null
): Promise<SignInDriveResult> {
  isSigningIn = true;
  const provider = createGoogleProvider(hintEmail || getSavedDriveEmail());
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error("Не удалось получить доступ к Google Drive.");
    }
    setMemoryToken(credential.accessToken);
    persistDriveSessionIntent(result.user.email);
    notifyTokenListeners(result.user, credential.accessToken, result.user.email);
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
