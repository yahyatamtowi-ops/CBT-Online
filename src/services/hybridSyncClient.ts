import {
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  firebaseAuth,
  firestoreDb,
  firestorePersistenceReady,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  buildHybridSyncUrl,
  getOrCreateDeviceSessionId,
  HYBRID_SYNC_ENDPOINT,
  shouldReactToSyncSignal,
  type HybridCollectionName,
  type HybridMutationInput,
  type HybridSyncGetResponse,
  type HybridSyncMutationResponse,
  type SyncSignalDocument,
} from '../utils/hybridSync';
import { trackFirebaseOperation } from '../utils/firebaseQuotaTracker';

export const GLOBAL_SYNC_SIGNAL_COLLECTION = 'sync_signals';
export const GLOBAL_SYNC_SIGNAL_DOC_ID = 'global';
export const GLOBAL_SYNC_SIGNAL_PATH = `${GLOBAL_SYNC_SIGNAL_COLLECTION}/${GLOBAL_SYNC_SIGNAL_DOC_ID}`;

/**
 * Updates the lightweight Firestore signal document (`sync_signals/global`)
 * with ONLY `last_updated` (Firestore serverTimestamp) and `updated_by` (unique device/session ID).
 * Must ONLY be called AFTER the primary Cloud SQL PostgreSQL mutation succeeds.
 */
export async function emitFirestoreSyncSignal(
  deviceId: string = getOrCreateDeviceSessionId()
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  // Security rules require an authenticated Firebase session to write sync_signals/global.
  // If this device has not signed in with Firebase Auth, skip quietly without failing the SQL save.
  if (!firebaseAuth.currentUser) {
    return false;
  }

  try {
    await firestorePersistenceReady;
    const signalRef = doc(firestoreDb, GLOBAL_SYNC_SIGNAL_COLLECTION, GLOBAL_SYNC_SIGNAL_DOC_ID);
    await setDoc(
      signalRef,
      {
        last_updated: serverTimestamp(),
        updated_by: deviceId,
      },
      { merge: false }
    );
    trackFirebaseOperation('write', 1);
    return true;
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    // Graceful degradation on permission-denied / quota / offline so Cloud SQL writes never break
    if (
      code === 'permission-denied' ||
      code === 'resource-exhausted' ||
      code === 'unavailable'
    ) {
      return false;
    }
    try {
      handleFirestoreError(error, OperationType.WRITE, GLOBAL_SYNC_SIGNAL_PATH);
    } catch {
      return false;
    }
    return false;
  }
}

export interface GlobalSyncSignalListenerOptions {
  localDeviceId?: string;
  onRemoteUpdate: (signal: SyncSignalDocument) => void;
  onConnected?: (signal: SyncSignalDocument | null) => void;
  onError?: (error: unknown) => void;
}

/**
 * Listens in real time to Firebase Firestore `sync_signals/global` via `onSnapshot`.
 * Whenever `last_updated` advances AND `updated_by !== localDeviceId`,
 * invokes `onRemoteUpdate` so the caller pulls incremental changes (`?since=<lastSyncTime>`)
 * from Cloud SQL PostgreSQL via `/.netlify/functions/hybrid-sync`.
 */
export function subscribeToGlobalSyncSignal(
  options: GlobalSyncSignalListenerOptions
): Unsubscribe {
  const localDeviceId = options.localDeviceId || getOrCreateDeviceSessionId();
  const signalRef = doc(firestoreDb, GLOBAL_SYNC_SIGNAL_COLLECTION, GLOBAL_SYNC_SIGNAL_DOC_ID);

  let disposed = false;
  let initialized = false;
  let lastProcessedSignalMs = 0;
  let innerUnsub: Unsubscribe | null = null;

  void firestorePersistenceReady.then(() => {
    if (disposed) return;
    innerUnsub = onSnapshot(
      signalRef,
      (snap) => {
        if (disposed) return;
        trackFirebaseOperation('realtime', 1);
        if (!snap.exists()) {
          if (!initialized) {
            initialized = true;
            options.onConnected?.(null);
          }
          return;
        }

        const data = snap.data() as {
          last_updated?: { toMillis?: () => number } | null;
          updated_by?: unknown;
        };
        const updatedBy = typeof data.updated_by === 'string' ? data.updated_by : '';
        const lastUpdatedMs =
          data.last_updated && typeof data.last_updated.toMillis === 'function'
            ? data.last_updated.toMillis()
            : 0;

        const parsed: SyncSignalDocument = {
          last_updated_ms: lastUpdatedMs,
          updated_by: updatedBy,
        };

        if (!initialized) {
          initialized = true;
          // Record baseline timestamp on initial attach (initial load already fetches full Cloud SQL data)
          if (lastUpdatedMs > 0) {
            lastProcessedSignalMs = lastUpdatedMs;
          }
          options.onConnected?.(parsed);
          return;
        }

        if (shouldReactToSyncSignal(parsed, localDeviceId, lastProcessedSignalMs)) {
          lastProcessedSignalMs = parsed.last_updated_ms;
          options.onRemoteUpdate(parsed);
        } else if (parsed.last_updated_ms > lastProcessedSignalMs) {
          // Still advance watermark for our own writes so we never replay them
          lastProcessedSignalMs = parsed.last_updated_ms;
        }
      },
      (error) => {
        if (disposed) return;
        const code =
          error && typeof error === 'object' && 'code' in error
            ? String((error as { code?: unknown }).code || '')
            : '';
        if (code === 'permission-denied') {
          options.onError?.(error);
          return;
        }
        try {
          handleFirestoreError(error, OperationType.GET, GLOBAL_SYNC_SIGNAL_PATH);
        } catch (wrapped) {
          options.onError?.(wrapped);
        }
      }
    );
  });

  return () => {
    disposed = true;
    innerUnsub?.();
  };
}

/**
 * Fetches all initial records for a school from Cloud SQL PostgreSQL
 * via the relative Netlify Function path `/.netlify/functions/hybrid-sync`.
 */
export async function fetchInitialHybridRecords(
  schoolId: string
): Promise<HybridSyncGetResponse | null> {
  try {
    const url = buildHybridSyncUrl(schoolId, null, HYBRID_SYNC_ENDPOINT);
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    const ct = resp.headers.get('content-type') || '';
    if (!resp.ok || !ct.includes('application/json')) return null;
    const json = (await resp.json()) as HybridSyncGetResponse;
    return json.ok ? json : null;
  } catch {
    return null;
  }
}

/**
 * Fetches ONLY rows changed or deleted since `sinceIso` from Cloud SQL PostgreSQL
 * via `GET /.netlify/functions/hybrid-sync?schoolId=...&since=<timestamp>`.
 */
export async function fetchDeltaHybridRecords(
  schoolId: string,
  sinceIso: string | null | undefined
): Promise<HybridSyncGetResponse | null> {
  try {
    const url = buildHybridSyncUrl(schoolId, sinceIso, HYBRID_SYNC_ENDPOINT);
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    const ct = resp.headers.get('content-type') || '';
    if (!resp.ok || !ct.includes('application/json')) return null;
    const json = (await resp.json()) as HybridSyncGetResponse;
    return json.ok ? json : null;
  } catch {
    return null;
  }
}

export interface MutateHybridRecordsParams {
  schoolId: string;
  method?: 'POST' | 'PUT' | 'DELETE';
  upserts?: HybridMutationInput[];
  deletes?: Array<{ collection: HybridCollectionName; recordId: string }>;
  emitSignal?: boolean;
}

/**
 * Sends INSERT / UPDATE / DELETE mutations to Cloud SQL PostgreSQL via
 * `/.netlify/functions/hybrid-sync`. ONLY AFTER the Cloud SQL API succeeds,
 * updates `sync_signals/global` in Firestore so other devices pull the delta immediately.
 */
export async function mutateHybridRecords(
  params: MutateHybridRecordsParams
): Promise<HybridSyncMutationResponse | null> {
  const upserts = params.upserts || [];
  const deletes = params.deletes || [];
  if (upserts.length === 0 && deletes.length === 0) return null;

  const method =
    params.method || (upserts.length === 0 && deletes.length > 0 ? 'DELETE' : 'POST');

  try {
    const resp = await fetch(HYBRID_SYNC_ENDPOINT, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        schoolId: params.schoolId,
        upserts,
        deletes,
      }),
    });

    const ct = resp.headers.get('content-type') || '';
    if (!resp.ok || !ct.includes('application/json')) return null;
    const json = (await resp.json()) as HybridSyncMutationResponse;
    if (!json.ok) return null;

    // Strictly AFTER Cloud SQL mutation succeeds, emit lightweight Firestore sync signal
    if (params.emitSignal !== false) {
      void emitFirestoreSyncSignal(getOrCreateDeviceSessionId());
    }

    return json;
  } catch {
    return null;
  }
}
