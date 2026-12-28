import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  CACHE_SIZE_UNLIMITED,
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
] as const;

export type FirestorePersistenceStatus =
  | 'pending'
  | 'enabled'
  | 'failed-precondition'
  | 'unimplemented'
  | 'unavailable';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

const canUseIndexedDb =
  typeof window !== 'undefined' && typeof indexedDB !== 'undefined';

let persistenceStatus: FirestorePersistenceStatus = canUseIndexedDb
  ? 'pending'
  : 'unavailable';

function createFirestoreInstance(): Firestore {
  if (canUseIndexedDb) {
    try {
      const db = initializeFirestore(
        app,
        {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
            cacheSizeBytes: CACHE_SIZE_UNLIMITED,
          }),
          experimentalAutoDetectLongPolling: true,
        },
        firebaseConfig.firestoreDatabaseId
      );
      persistenceStatus = 'enabled';
      return db;
    } catch {
      try {
        const db = initializeFirestore(
          app,
          {
            localCache: memoryLocalCache(),
            experimentalAutoDetectLongPolling: true,
          },
          firebaseConfig.firestoreDatabaseId
        );
        persistenceStatus = 'unimplemented';
        return db;
      } catch {
        persistenceStatus = 'unavailable';
        return getFirestore(app, firebaseConfig.firestoreDatabaseId);
      }
    }
  }

  try {
    const db = initializeFirestore(
      app,
      {
        localCache: memoryLocalCache(),
        experimentalAutoDetectLongPolling: true,
      },
      firebaseConfig.firestoreDatabaseId
    );
    persistenceStatus = 'unavailable';
    return db;
  } catch {
    persistenceStatus = 'unavailable';
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const firestoreDb = createFirestoreInstance();

export function getFirestorePersistenceStatus(): FirestorePersistenceStatus {
  return persistenceStatus;
}

/**
 * Resolves with the active Firestore cache persistence status.
 * Uses the modern `localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })`
 * API configured at initialization time (no deprecated `enableIndexedDbPersistence()` calls).
 */
export const firestorePersistenceReady: Promise<FirestorePersistenceStatus> =
  Promise.resolve(persistenceStatus);

export const firebaseAuth = getAuth(app);
if (typeof window !== 'undefined') {
  void setPersistence(firebaseAuth, browserLocalPersistence).catch(() => {
    // Fallback to default memory/session persistence in restricted browser modes
  });
}

export const googleAuthProvider = new GoogleAuthProvider();
WORKSPACE_SCOPES.forEach((scope) => {
  googleAuthProvider.addScope(scope);
});

// Minimal-scope Google Auth provider dedicated to Super Admin Pusat sign-in
// (requests only identity/email; does NOT ask for Google Drive or Sheets permissions)
export const superAdminGoogleProvider = new GoogleAuthProvider();
superAdminGoogleProvider.setCustomParameters({ prompt: 'select_account' });

// Strictly in-memory OAuth access token cache (never persisted in localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function isFirestoreQuotaError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code.includes('resource-exhausted') ||
    msg.includes('resource-exhausted') ||
    msg.includes('quota limit exceeded') ||
    msg.includes('quota exceeded')
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = firebaseAuth.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  if (isFirestoreQuotaError(error)) {
    console.warn('Firestore Quota Reached:', errInfo.path);
  } else {
    console.error('Firestore Error: ', JSON.stringify(errInfo));
  }
  throw new Error(JSON.stringify(errInfo));
}

export function initGoogleWorkspaceAuth(
  onAuthSuccess?: (user: User, token: string | null) => void,
  onAuthFailure?: () => void
) {
  return onAuthStateChanged(firebaseAuth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        // User has a Firebase session (can use Firestore), but OAuth token is in-memory only
        onAuthSuccess?.(user, null);
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function googleSignIn(): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(firebaseAuth, googleAuthProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Gagal mendapatkan token akses Google Sheets/Drive dari autentikasi Google.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'domain ini';
      throw new Error(
        `Domain "${host}" belum ditambahkan di Firebase Console (Authentication > Settings > Authorized domains). Koneksi otomatis ke Firebase Cloud & Apps Script tetap aktif tanpa perlu login Google.`
      );
    }
    if (code === 'auth/popup-blocked') {
      throw new Error(
        'Popup login Google diblokir oleh browser. Izinkan popup untuk situs ini jika ingin masuk dengan akun Google.'
      );
    }
    if (code === 'auth/popup-closed-by-user') {
      throw new Error('Jendela login Google ditutup sebelum selesai.');
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export async function signInSuperAdminWithGoogle(): Promise<{
  idToken: string;
  email: string;
  displayName: string;
  photoURL: string | null;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(firebaseAuth, superAdminGoogleProvider);
    const idToken = await result.user.getIdToken(true);
    return {
      idToken,
      email: result.user.email || '',
      displayName: result.user.displayName || 'Super Admin Pusat',
      photoURL: result.user.photoURL || null,
    };
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'domain ini';
      throw new Error(
        `Domain "${host}" belum terdaftar di Firebase Authentication (Authorized domains). Tambahkan domain ini di Firebase Console terlebih dahulu.`
      );
    }
    if (code === 'auth/popup-blocked') {
      throw new Error(
        'Popup login Google diblokir oleh browser. Izinkan popup untuk situs ini lalu klik tombol Masuk dengan Google kembali.'
      );
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Jendela pemilihan Akun Google ditutup sebelum proses login selesai.');
    }
    if (code === 'auth/network-request-failed') {
      throw new Error('Gagal terhubung ke layanan autentikasi Google. Periksa koneksi internet Anda.');
    }
    throw err instanceof Error
      ? err
      : new Error('Gagal masuk menggunakan Akun Google. Silakan coba lagi.');
  } finally {
    isSigningIn = false;
  }
}

export async function getGoogleAccessToken(): Promise<string | null> {
  return cachedAccessToken;
}

export async function googleSignOut(): Promise<void> {
  cachedAccessToken = null;
  await signOut(firebaseAuth);
}

// Startup Firestore connectivity validation (uses the allowed sync_signals/global path)
async function testConnection() {
  if (typeof window === 'undefined') return;
  await firestorePersistenceReady;
  try {
    await getDocFromServer(doc(firestoreDb, 'sync_signals', 'global'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();
