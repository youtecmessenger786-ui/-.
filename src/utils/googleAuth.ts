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

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of DRIVE_SCOPES) {
  provider.addScope(scope);
}

let isSigningIn = false;
// Keep OAuth access token strictly in memory (never localStorage/sessionStorage).
let cachedAccessToken: string | null = null;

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

export function initGoogleAuth(
  onAuthSuccess: (user: User, token: string) => void,
  onAuthCleared: () => void
) {
  let active = true;
  let handlingRedirect = true;

  getRedirectResult(auth)
    .then((result) => {
      if (!active || !result) return;
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        cachedAccessToken = credential.accessToken;
        onAuthSuccess(result.user, cachedAccessToken);
      }
    })
    .catch(() => {
      // Ignore redirect errors when no redirect flow was active.
    })
    .finally(() => {
      handlingRedirect = false;
    });

  const unsubAuth = onAuthStateChanged(auth, (user: User | null) => {
    if (!active) return;
    if (user && cachedAccessToken) {
      onAuthSuccess(user, cachedAccessToken);
      return;
    }
    if (!user) {
      if (handlingRedirect) return;
      cachedAccessToken = null;
      onAuthCleared();
      return;
    }
    if (!isSigningIn && !handlingRedirect) {
      cachedAccessToken = null;
      onAuthCleared();
    }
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

export async function signInWithGoogleDrive(): Promise<SignInDriveResult> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error("Не удалось получить доступ к Google Drive.");
    }
    cachedAccessToken = credential.accessToken;
    return { status: "signed_in", user: result.user, accessToken: cachedAccessToken };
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
}

export async function signOutGoogle(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}
