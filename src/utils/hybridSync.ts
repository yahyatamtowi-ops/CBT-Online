import type {
  AuditLogEntry,
  CBTDatabase,
  ExamAttempt,
  ExamPackage,
  GlobalSecurityConfig,
  ProctorAccount,
  Question,
  SchoolIdentity,
  SpreadsheetSyncConfig,
  StudentRecord,
  TeacherAccount,
  ThemeConfig,
  ToiletPermissionRequest,
  ViolationLog,
} from '../types/cbt';

export const HYBRID_SYNC_ENDPOINT = '/.netlify/functions/hybrid-sync';

export const HYBRID_COLLECTIONS = [
  'school_config',
  'classes',
  'theme',
  'security',
  'spreadsheet_sync',
  'students',
  'teachers',
  'proctors',
  'packages',
  'questions',
  'attempts',
  'violations',
  'toilet_requests',
  'audit_logs',
] as const;

export type HybridCollectionName = (typeof HYBRID_COLLECTIONS)[number];

const HYBRID_COLLECTION_SET = new Set<string>(HYBRID_COLLECTIONS);

export function isValidHybridCollection(value: unknown): value is HybridCollectionName {
  return typeof value === 'string' && HYBRID_COLLECTION_SET.has(value);
}

export interface HybridRecordRow {
  schoolId: string;
  collection: HybridCollectionName;
  recordId: string;
  payload: Record<string, unknown>;
  deleted: boolean;
  updatedAt: string;
}

export interface HybridMutationInput {
  collection: HybridCollectionName;
  recordId: string;
  payload?: Record<string, unknown>;
}

export interface HybridSyncGetResponse {
  ok: boolean;
  storage: 'postgres' | 'local_fallback';
  mode: 'full' | 'delta';
  schoolId: string;
  serverTime: string;
  records: HybridRecordRow[];
  deletedRecords: Array<{
    collection: HybridCollectionName;
    recordId: string;
    updatedAt: string;
  }>;
  error?: string;
}

export interface HybridSyncMutationResponse {
  ok: boolean;
  storage: 'postgres' | 'local_fallback';
  schoolId: string;
  serverTime: string;
  upsertedCount?: number;
  deletedCount?: number;
  error?: string;
}

export interface SyncSignalDocument {
  last_updated_ms: number;
  updated_by: string;
}

const DEVICE_SESSION_STORAGE_KEY = 'cerdasexam_hybrid_device_id_v1';
let inMemoryDeviceSessionId: string | null = null;

/**
 * Generates or retrieves a unique, rules-compliant device/session identifier
 * (`^[a-zA-Z0-9_-]{8,64}$`) used as `updated_by` in `sync_signals/global`.
 */
export function getOrCreateDeviceSessionId(): string {
  if (inMemoryDeviceSessionId) return inMemoryDeviceSessionId;

  if (typeof sessionStorage !== 'undefined') {
    try {
      const existing = sessionStorage.getItem(DEVICE_SESSION_STORAGE_KEY);
      if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
        inMemoryDeviceSessionId = existing;
        return existing;
      }
    } catch {
      // Ignore restricted storage environments
    }
  }

  const randPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;
  const timePart = Date.now().toString(36);
  const generated = `dev_${timePart}_${randPart}`.slice(0, 48);
  inMemoryDeviceSessionId = generated;

  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.setItem(DEVICE_SESSION_STORAGE_KEY, generated);
    } catch {
      // Ignore restricted storage environments
    }
  }

  return generated;
}

export function sanitizeHybridSchoolId(raw: unknown): string | null {
  const cleaned = String(raw || '').trim().toLowerCase();
  if (!cleaned || cleaned.length > 80) return null;
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(cleaned)) return null;
  return cleaned;
}

export function sanitizeHybridRecordId(raw: unknown): string | null {
  const cleaned = String(raw || '').trim();
  if (!cleaned || cleaned.length > 160) return null;
  if (!/^[a-zA-Z0-9_.:@-]+$/.test(cleaned)) return null;
  return cleaned;
}

export function buildHybridSyncUrl(
  schoolId: string,
  sinceIso?: string | null,
  basePath = HYBRID_SYNC_ENDPOINT
): string {
  const params = new URLSearchParams();
  params.set('schoolId', schoolId);
  if (sinceIso && sinceIso.trim()) {
    const parsed = Date.parse(sinceIso.trim());
    if (Number.isFinite(parsed)) {
      params.set('since', new Date(parsed).toISOString());
    }
  }
  return `${basePath}?${params.toString()}`;
}

/**
 * Determines whether the frontend should trigger a Cloud SQL delta fetch
 * in response to a Firestore `sync_signals/global` snapshot update.
 * Prevents echo loops when `updated_by === localDeviceId` or timestamp hasn't advanced.
 */
export function shouldReactToSyncSignal(
  signal: SyncSignalDocument | null | undefined,
  localDeviceId: string,
  lastProcessedSignalMs: number
): boolean {
  if (!signal) return false;
  if (!signal.updated_by || signal.updated_by === localDeviceId) return false;
  if (!Number.isFinite(signal.last_updated_ms) || signal.last_updated_ms <= 0) return false;
  return signal.last_updated_ms > lastProcessedSignalMs;
}

/**
 * Converts a full `CBTDatabase` into normalized entity rows suitable for
 * Cloud SQL PostgreSQL (`cbt_records` table) upsert.
 */
export function extractHybridRowsFromCBTDatabase(
  schoolId: string,
  db: CBTDatabase
): HybridMutationInput[] {
  const rows: HybridMutationInput[] = [];

  rows.push({
    collection: 'school_config',
    recordId: 'singleton',
    payload: { ...db.school } as unknown as Record<string, unknown>,
  });
  rows.push({
    collection: 'classes',
    recordId: 'singleton',
    payload: { items: Array.isArray(db.classes) ? db.classes : [] },
  });
  rows.push({
    collection: 'theme',
    recordId: 'singleton',
    payload: { ...db.theme } as unknown as Record<string, unknown>,
  });
  rows.push({
    collection: 'security',
    recordId: 'singleton',
    payload: { ...db.security } as unknown as Record<string, unknown>,
  });
  rows.push({
    collection: 'spreadsheet_sync',
    recordId: 'singleton',
    payload: { ...db.spreadsheetSync } as unknown as Record<string, unknown>,
  });

  const appendArray = <T extends { id: string }>(
    collection: HybridCollectionName,
    items: T[] | undefined,
    maxItems: number
  ) => {
    if (!Array.isArray(items)) return;
    const seen = new Set<string>();
    for (const item of items.slice(0, maxItems)) {
      if (!item || typeof item !== 'object') continue;
      const safeId = sanitizeHybridRecordId(item.id);
      if (!safeId || seen.has(safeId)) continue;
      seen.add(safeId);
      rows.push({
        collection,
        recordId: safeId,
        payload: { ...item } as unknown as Record<string, unknown>,
      });
    }
  };

  appendArray('students', db.students, 2000);
  appendArray('teachers', db.teachers, 300);
  appendArray('proctors', db.proctors, 300);
  appendArray('packages', db.packages, 500);
  appendArray('questions', db.questions, 5000);
  appendArray('attempts', db.attempts, 5000);
  appendArray('violations', db.violations, 2000);
  appendArray('toilet_requests', db.toiletRequests, 1000);
  appendArray('audit_logs', db.auditLogs, 200);

  void schoolId;
  return rows;
}

/**
 * Computes minimal row-level upserts & tombstones between `prevDb` and `nextDb`
 * so mutations push only changed/added/deleted rows to Cloud SQL PostgreSQL.
 */
export function diffCBTDatabaseForHybridSync(
  schoolId: string,
  prevDb: CBTDatabase | null,
  nextDb: CBTDatabase
): {
  upserts: HybridMutationInput[];
  deletes: Array<{ collection: HybridCollectionName; recordId: string }>;
} {
  const nextRows = extractHybridRowsFromCBTDatabase(schoolId, nextDb);
  if (!prevDb) {
    return { upserts: nextRows, deletes: [] };
  }

  const prevRows = extractHybridRowsFromCBTDatabase(schoolId, prevDb);
  const prevMap = new Map<string, string>();
  for (const row of prevRows) {
    prevMap.set(`${row.collection}::${row.recordId}`, JSON.stringify(row.payload || {}));
  }

  const nextKeySet = new Set<string>();
  const upserts: HybridMutationInput[] = [];
  for (const row of nextRows) {
    const key = `${row.collection}::${row.recordId}`;
    nextKeySet.add(key);
    const nextJson = JSON.stringify(row.payload || {});
    if (prevMap.get(key) !== nextJson) {
      upserts.push(row);
    }
  }

  const deletes: Array<{ collection: HybridCollectionName; recordId: string }> = [];
  for (const row of prevRows) {
    const key = `${row.collection}::${row.recordId}`;
    if (!nextKeySet.has(key)) {
      deletes.push({
        collection: row.collection,
        recordId: row.recordId,
      });
    }
  }

  return { upserts, deletes };
}

function mergeArrayById<T extends { id: string }>(
  existing: T[],
  incomingRows: HybridRecordRow[],
  deletedIds: Set<string>
): T[] {
  if (incomingRows.length === 0 && deletedIds.size === 0) return existing;

  const map = new Map<string, T>();
  for (const item of existing) {
    if (item && item.id && !deletedIds.has(item.id)) {
      map.set(item.id, item);
    }
  }

  for (const row of incomingRows) {
    if (row.deleted || deletedIds.has(row.recordId)) {
      map.delete(row.recordId);
      continue;
    }
    const obj = row.payload as unknown as T;
    if (obj && typeof obj === 'object') {
      const normalized = { ...obj, id: obj.id || row.recordId };
      map.set(normalized.id, normalized);
    }
  }

  return Array.from(map.values());
}

/**
 * Applies full or incremental (`?since=`) rows + tombstones fetched from Cloud SQL
 * into the current `CBTDatabase` React state without requiring a page reload.
 */
export function applyHybridDeltaToCBTDatabase(
  prevDb: CBTDatabase,
  records: HybridRecordRow[],
  deletedRecords: Array<{ collection: HybridCollectionName; recordId: string }> = []
): { nextDb: CBTDatabase; changed: boolean } {
  if (records.length === 0 && deletedRecords.length === 0) {
    return { nextDb: prevDb, changed: false };
  }

  const byCollection = new Map<HybridCollectionName, HybridRecordRow[]>();
  const deletedByCollection = new Map<HybridCollectionName, Set<string>>();

  for (const row of records) {
    if (row.deleted) {
      let delSet = deletedByCollection.get(row.collection);
      if (!delSet) {
        delSet = new Set<string>();
        deletedByCollection.set(row.collection, delSet);
      }
      delSet.add(row.recordId);
      continue;
    }
    let list = byCollection.get(row.collection);
    if (!list) {
      list = [];
      byCollection.set(row.collection, list);
    }
    list.push(row);
  }

  for (const del of deletedRecords) {
    let delSet = deletedByCollection.get(del.collection);
    if (!delSet) {
      delSet = new Set<string>();
      deletedByCollection.set(del.collection, delSet);
    }
    delSet.add(del.recordId);
  }

  const nextDb: CBTDatabase = { ...prevDb };

  const schoolRows = byCollection.get('school_config');
  if (schoolRows && schoolRows.length > 0) {
    const latest = schoolRows[schoolRows.length - 1];
    nextDb.school = {
      ...prevDb.school,
      ...(latest.payload as Partial<SchoolIdentity>),
    };
  }

  const classRows = byCollection.get('classes');
  if (classRows && classRows.length > 0) {
    const latest = classRows[classRows.length - 1];
    const items = (latest.payload as { items?: unknown }).items;
    if (Array.isArray(items)) {
      nextDb.classes = items.filter((c): c is string => typeof c === 'string' && c.trim().length > 0);
    }
  }

  const themeRows = byCollection.get('theme');
  if (themeRows && themeRows.length > 0) {
    const latest = themeRows[themeRows.length - 1];
    nextDb.theme = {
      ...prevDb.theme,
      ...(latest.payload as Partial<ThemeConfig>),
    };
  }

  const securityRows = byCollection.get('security');
  if (securityRows && securityRows.length > 0) {
    const latest = securityRows[securityRows.length - 1];
    nextDb.security = {
      ...prevDb.security,
      ...(latest.payload as Partial<GlobalSecurityConfig>),
    };
  }

  const syncRows = byCollection.get('spreadsheet_sync');
  if (syncRows && syncRows.length > 0) {
    const latest = syncRows[syncRows.length - 1];
    nextDb.spreadsheetSync = {
      ...prevDb.spreadsheetSync,
      ...(latest.payload as Partial<SpreadsheetSyncConfig>),
    };
  }

  nextDb.students = mergeArrayById<StudentRecord>(
    prevDb.students,
    byCollection.get('students') || [],
    deletedByCollection.get('students') || new Set()
  );
  nextDb.teachers = mergeArrayById<TeacherAccount>(
    prevDb.teachers,
    byCollection.get('teachers') || [],
    deletedByCollection.get('teachers') || new Set()
  );
  nextDb.proctors = mergeArrayById<ProctorAccount>(
    prevDb.proctors,
    byCollection.get('proctors') || [],
    deletedByCollection.get('proctors') || new Set()
  );
  nextDb.packages = mergeArrayById<ExamPackage>(
    prevDb.packages,
    byCollection.get('packages') || [],
    deletedByCollection.get('packages') || new Set()
  );
  nextDb.questions = mergeArrayById<Question>(
    prevDb.questions,
    byCollection.get('questions') || [],
    deletedByCollection.get('questions') || new Set()
  );
  nextDb.attempts = mergeArrayById<ExamAttempt>(
    prevDb.attempts,
    byCollection.get('attempts') || [],
    deletedByCollection.get('attempts') || new Set()
  );
  nextDb.violations = mergeArrayById<ViolationLog>(
    prevDb.violations,
    byCollection.get('violations') || [],
    deletedByCollection.get('violations') || new Set()
  );
  nextDb.toiletRequests = mergeArrayById<ToiletPermissionRequest>(
    prevDb.toiletRequests,
    byCollection.get('toilet_requests') || [],
    deletedByCollection.get('toilet_requests') || new Set()
  );
  nextDb.auditLogs = mergeArrayById<AuditLogEntry>(
    prevDb.auditLogs,
    byCollection.get('audit_logs') || [],
    deletedByCollection.get('audit_logs') || new Set()
  ).slice(0, 200);

  return { nextDb, changed: true };
}
