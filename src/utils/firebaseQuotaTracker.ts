import { doc, getDoc } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  firestoreDb,
  getFirestorePersistenceStatus,
  type FirestorePersistenceStatus,
} from '../lib/firebase';
import { estimateJsonByteSize } from './dataMonitorLogic';

const TRACKER_STORAGE_KEY = 'cerdasexam_firebase_daily_quota_v1';

export interface FirebaseDailyClientUsage {
  dateKey: string;
  reads: number;
  writes: number;
  realtimeUpdates: number;
  lastSignalUpdatedAt: string | null;
  lastSignalUpdatedBy: string | null;
  signalDocBytes: number;
  firestoreConnected: boolean;
  firestoreError: string | null;
  persistenceStatus: FirestorePersistenceStatus;
  browserIndexedDbUsedBytes: number | null;
  browserIndexedDbQuotaBytes: number | null;
  projectId: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  consoleUsageUrl: string;
}

interface StoredDailyCounters {
  dateKey: string;
  reads: number;
  writes: number;
  realtimeUpdates: number;
}

function getTodayUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function readStoredCounters(): StoredDailyCounters {
  const today = getTodayUtcDateKey();
  if (typeof localStorage === 'undefined') {
    return { dateKey: today, reads: 0, writes: 0, realtimeUpdates: 0 };
  }
  try {
    const raw = localStorage.getItem(TRACKER_STORAGE_KEY);
    if (!raw) return { dateKey: today, reads: 0, writes: 0, realtimeUpdates: 0 };
    const parsed = JSON.parse(raw) as Partial<StoredDailyCounters>;
    if (parsed.dateKey !== today) {
      return { dateKey: today, reads: 0, writes: 0, realtimeUpdates: 0 };
    }
    return {
      dateKey: today,
      reads: Math.max(0, Math.round(Number(parsed.reads) || 0)),
      writes: Math.max(0, Math.round(Number(parsed.writes) || 0)),
      realtimeUpdates: Math.max(0, Math.round(Number(parsed.realtimeUpdates) || 0)),
    };
  } catch {
    return { dateKey: today, reads: 0, writes: 0, realtimeUpdates: 0 };
  }
}

function writeStoredCounters(data: StoredDailyCounters): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(TRACKER_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore restricted storage environments
  }
}

export function trackFirebaseOperation(
  kind: 'read' | 'write' | 'realtime',
  units = 1
): void {
  const count = Math.max(1, Math.round(units));
  const current = readStoredCounters();
  if (kind === 'read') current.reads += count;
  else if (kind === 'write') current.writes += count;
  else current.realtimeUpdates += count;
  writeStoredCounters(current);
}

export function resetFirebaseDailyClientCounters(): void {
  writeStoredCounters({
    dateKey: getTodayUtcDateKey(),
    reads: 0,
    writes: 0,
    realtimeUpdates: 0,
  });
}

export function getFirebaseConsoleUsageUrl(): string {
  const projectId = encodeURIComponent(firebaseConfig.projectId || '');
  const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
  return `https://console.firebase.google.com/project/${projectId}/firestore/databases/${dbId}/usage`;
}

/**
 * Performs a single lightweight on-demand probe of `/sync_signals/global` +
 * `navigator.storage.estimate()` when Super Admin opens or refreshes Pantau Data.
 */
export async function probeFirebaseClientUsage(): Promise<FirebaseDailyClientUsage> {
  const counters = readStoredCounters();
  let lastSignalUpdatedAt: string | null = null;
  let lastSignalUpdatedBy: string | null = null;
  let signalDocBytes = 0;
  let firestoreConnected = false;
  let firestoreError: string | null = null;

  try {
    const snap = await getDoc(doc(firestoreDb, 'sync_signals', 'global'));
    trackFirebaseOperation('read', 1);
    firestoreConnected = true;
    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      signalDocBytes = estimateJsonByteSize(data) + 64;
      const rawUpdated = data.last_updated as { toDate?: () => Date } | undefined;
      if (rawUpdated && typeof rawUpdated.toDate === 'function') {
        lastSignalUpdatedAt = rawUpdated.toDate().toISOString();
      }
      if (typeof data.updated_by === 'string') {
        lastSignalUpdatedBy = data.updated_by;
      }
    }
  } catch (err) {
    firestoreConnected = false;
    firestoreError =
      err instanceof Error ? err.message : 'Tidak dapat menjangkau Firestore saat ini.';
  }

  let browserIndexedDbUsedBytes: number | null = null;
  let browserIndexedDbQuotaBytes: number | null = null;
  if (
    typeof navigator !== 'undefined' &&
    navigator.storage &&
    typeof navigator.storage.estimate === 'function'
  ) {
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number') browserIndexedDbUsedBytes = est.usage;
      if (typeof est.quota === 'number') browserIndexedDbQuotaBytes = est.quota;
    } catch {
      // Ignore unsupported browser quota API
    }
  }

  const latestCounters = readStoredCounters();

  return {
    dateKey: latestCounters.dateKey || counters.dateKey,
    reads: latestCounters.reads,
    writes: latestCounters.writes,
    realtimeUpdates: latestCounters.realtimeUpdates,
    lastSignalUpdatedAt,
    lastSignalUpdatedBy,
    signalDocBytes,
    firestoreConnected,
    firestoreError,
    persistenceStatus: getFirestorePersistenceStatus(),
    browserIndexedDbUsedBytes,
    browserIndexedDbQuotaBytes,
    projectId: firebaseConfig.projectId || '',
    firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || '(default)',
    storageBucket: firebaseConfig.storageBucket || '',
    consoleUsageUrl: getFirebaseConsoleUsageUrl(),
  };
}
