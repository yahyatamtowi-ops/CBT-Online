import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_SCHOOL_ID } from './multiSchool.ts';

export const PLATFORM_LIVE_CHANNEL_ID = '__platform__';

export type LiveHubEventKind =
  | 'violation_recorded'
  | 'toilet_request'
  | 'toilet_updated'
  | 'attempt_updated'
  | 'attempt_reset'
  | 'attempts_cleared'
  | 'cbt_content_updated'
  | 'platform_updated'
  | 'support_chat_updated';

export interface LiveHubRawRecord {
  id?: string;
  [key: string]: unknown;
}

export interface LiveHubEventPayload {
  eventId: string;
  senderId?: string;
  sentAt?: string;
  schoolId?: string;
  kind: LiveHubEventKind;
  violation?: LiveHubRawRecord;
  toiletRequest?: LiveHubRawRecord;
  attempt?: LiveHubRawRecord;
  deletedAttemptId?: string;
  deletedAttemptKey?: string;
  clearedAt?: string;
  platformChange?: string;
}

export interface LiveHubSequencedEvent {
  seq: number;
  event: LiveHubEventPayload;
}

export interface LiveHubPersistedState {
  schoolId: string;
  seq: number;
  updatedAt: number;
  violations: LiveHubRawRecord[];
  toiletRequests: LiveHubRawRecord[];
  attempts: LiveHubRawRecord[];
  deletedAttemptIds: string[];
  deletedAttemptKeys: Record<string, string>;
  clearedAt: string | null;
  recentEvents: LiveHubSequencedEvent[];
}

export interface LiveHubSnapshotPayload {
  violations: LiveHubRawRecord[];
  toiletRequests: LiveHubRawRecord[];
  attempts: LiveHubRawRecord[];
  deletedAttemptIds: string[];
  deletedAttemptKeys: Record<string, string>;
  clearedAt: string | null;
}

const ALLOWED_EVENT_KINDS = new Set<LiveHubEventKind>([
  'violation_recorded',
  'toilet_request',
  'toilet_updated',
  'attempt_updated',
  'attempt_reset',
  'attempts_cleared',
  'cbt_content_updated',
  'platform_updated',
  'support_chat_updated',
]);

const TOILET_STATUS_RANK: Record<string, number> = {
  pending: 1,
  confirmed: 2,
  returned: 3,
};

const MAX_VIOLATIONS = 150;
const MAX_TOILETS = 100;
const MAX_ATTEMPTS = 200;
const MAX_DELETED_IDS = 300;
const MAX_RECENT_EVENTS = 200;

export function normalizeLiveSchoolId(raw: unknown): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 80);
  return cleaned || DEFAULT_SCHOOL_ID;
}

export function isValidLiveEventPayload(raw: unknown): raw is LiveHubEventPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const candidate = raw as Partial<LiveHubEventPayload>;
  if (typeof candidate.eventId !== 'string' || candidate.eventId.trim().length < 2 || candidate.eventId.length > 160) {
    return false;
  }
  if (typeof candidate.kind !== 'string' || !ALLOWED_EVENT_KINDS.has(candidate.kind as LiveHubEventKind)) {
    return false;
  }
  return true;
}

export function createEmptyLiveHubState(schoolId: string): LiveHubPersistedState {
  return {
    schoolId: normalizeLiveSchoolId(schoolId),
    seq: 0,
    updatedAt: 0,
    violations: [],
    toiletRequests: [],
    attempts: [],
    deletedAttemptIds: [],
    deletedAttemptKeys: {},
    clearedAt: null,
    recentEvents: [],
  };
}

export function sanitizeLiveHubState(
  raw: unknown,
  fallbackSchoolId: string
): LiveHubPersistedState {
  const safeId = normalizeLiveSchoolId(fallbackSchoolId);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createEmptyLiveHubState(safeId);
  }
  const obj = raw as Partial<LiveHubPersistedState>;
  return {
    schoolId: normalizeLiveSchoolId(obj.schoolId || safeId),
    seq: typeof obj.seq === 'number' && Number.isFinite(obj.seq) && obj.seq >= 0 ? Math.floor(obj.seq) : 0,
    updatedAt:
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0,
    violations: Array.isArray(obj.violations) ? obj.violations.slice(0, MAX_VIOLATIONS) : [],
    toiletRequests: Array.isArray(obj.toiletRequests)
      ? obj.toiletRequests.slice(0, MAX_TOILETS)
      : [],
    attempts: Array.isArray(obj.attempts) ? obj.attempts.slice(0, MAX_ATTEMPTS) : [],
    deletedAttemptIds: Array.isArray(obj.deletedAttemptIds)
      ? obj.deletedAttemptIds.filter((x): x is string => typeof x === 'string').slice(-MAX_DELETED_IDS)
      : [],
    deletedAttemptKeys:
      obj.deletedAttemptKeys &&
      typeof obj.deletedAttemptKeys === 'object' &&
      !Array.isArray(obj.deletedAttemptKeys)
        ? (obj.deletedAttemptKeys as Record<string, string>)
        : {},
    clearedAt: typeof obj.clearedAt === 'string' ? obj.clearedAt : null,
    recentEvents: Array.isArray(obj.recentEvents)
      ? obj.recentEvents
          .filter(
            (item): item is LiveHubSequencedEvent =>
              Boolean(item) &&
              typeof item.seq === 'number' &&
              isValidLiveEventPayload(item.event)
          )
          .slice(-MAX_RECENT_EVENTS)
      : [],
  };
}

function getRawAttemptKey(a: LiveHubRawRecord): string {
  const pkgId = String(a.packageId || '').trim();
  const nisn = String(a.studentNisn || '').trim();
  const studentId = String(a.studentId || '').trim();
  return `${pkgId}::${nisn || studentId}`;
}

function getRawAttemptTs(a: LiveHubRawRecord): number {
  const fields = [a.updatedAt, a.unlockedAt, a.submittedAt, a.startedAt];
  let best = 0;
  for (const raw of fields) {
    if (typeof raw !== 'string' || !raw) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && ms > best) best = ms;
  }
  return best;
}

/**
 * Pure, idempotent reducer applying a LiveHubEventPayload onto a school's LiveHubPersistedState.
 * Used identically by Express (`server.ts`) and Netlify Functions (`netlify/functions/live-events.ts`).
 */
export function applyLiveEventToHubState(
  prev: LiveHubPersistedState,
  rawEvent: LiveHubEventPayload,
  nowMs = Date.now()
): {
  state: LiveHubPersistedState;
  accepted: boolean;
  seq: number;
  scopedEvent: LiveHubEventPayload;
} {
  const schoolId = normalizeLiveSchoolId(rawEvent.schoolId || prev.schoolId);
  const sentAt =
    typeof rawEvent.sentAt === 'string' && Number.isFinite(Date.parse(rawEvent.sentAt))
      ? rawEvent.sentAt
      : new Date(nowMs).toISOString();
  const scopedEvent: LiveHubEventPayload = {
    ...rawEvent,
    schoolId,
    sentAt,
  };

  // Idempotent guard: ignore duplicate eventId already in recentEvents
  const existingEntry = prev.recentEvents.find((item) => item.event.eventId === scopedEvent.eventId);
  if (existingEntry) {
    return {
      state: prev,
      accepted: false,
      seq: existingEntry.seq,
      scopedEvent: existingEntry.event,
    };
  }

  let violations = [...prev.violations];
  let toiletRequests = [...prev.toiletRequests];
  let attempts = [...prev.attempts];
  const deletedIdsSet = new Set(prev.deletedAttemptIds);
  let deletedKeys: Record<string, string> = { ...prev.deletedAttemptKeys };
  let clearedAt = prev.clearedAt;

  if (scopedEvent.kind === 'attempts_cleared') {
    const clearIso =
      typeof scopedEvent.clearedAt === 'string' &&
      Number.isFinite(Date.parse(scopedEvent.clearedAt))
        ? scopedEvent.clearedAt
        : sentAt;
    clearedAt = clearIso;
    attempts = [];
    toiletRequests = [];
    deletedIdsSet.clear();
    deletedKeys = {};
  }

  // Merge ViolationLog (newest-first, deduplicated by id)
  if (scopedEvent.violation && typeof scopedEvent.violation.id === 'string' && scopedEvent.violation.id) {
    const vId = scopedEvent.violation.id;
    const idx = violations.findIndex((v) => v.id === vId);
    if (idx >= 0) {
      violations[idx] = { ...violations[idx], ...scopedEvent.violation };
    } else {
      violations = [scopedEvent.violation, ...violations];
    }
    violations.sort(
      (a, b) =>
        (Date.parse(String(b.timestamp || '')) || 0) -
        (Date.parse(String(a.timestamp || '')) || 0)
    );
    if (violations.length > MAX_VIOLATIONS) {
      violations = violations.slice(0, MAX_VIOLATIONS);
    }
  }

  // Merge ToiletPermissionRequest (monotonic lifecycle: pending -> confirmed -> returned)
  if (
    scopedEvent.toiletRequest &&
    typeof scopedEvent.toiletRequest.id === 'string' &&
    scopedEvent.toiletRequest.id
  ) {
    const tId = scopedEvent.toiletRequest.id;
    const idx = toiletRequests.findIndex((r) => r.id === tId);
    if (idx >= 0) {
      const existing = toiletRequests[idx];
      const prevRank = TOILET_STATUS_RANK[String(existing.status || '')] ?? 0;
      const incRank = TOILET_STATUS_RANK[String(scopedEvent.toiletRequest.status || '')] ?? 0;
      if (incRank >= prevRank) {
        toiletRequests[idx] = { ...existing, ...scopedEvent.toiletRequest };
      }
    } else {
      toiletRequests = [scopedEvent.toiletRequest, ...toiletRequests];
    }
    toiletRequests.sort(
      (a, b) =>
        (Date.parse(String(b.requestedAt || '')) || 0) -
        (Date.parse(String(a.requestedAt || '')) || 0)
    );
    if (toiletRequests.length > MAX_TOILETS) {
      toiletRequests = toiletRequests.slice(0, MAX_TOILETS);
    }
  }

  // Merge ExamAttempt (respecting resets & bulk clears)
  if (scopedEvent.attempt && typeof scopedEvent.attempt.id === 'string' && scopedEvent.attempt.id) {
    const attemptKey = getRawAttemptKey(scopedEvent.attempt);
    const attemptTs = getRawAttemptTs(scopedEvent.attempt);
    const existingResetIso = deletedKeys[attemptKey];
    const existingResetMs = existingResetIso ? Date.parse(existingResetIso) : NaN;
    const clearedMs = clearedAt ? Date.parse(clearedAt) : NaN;
    const supersededByReset =
      (Number.isFinite(existingResetMs) && attemptTs > 0 && attemptTs <= existingResetMs) ||
      (Number.isFinite(clearedMs) && attemptTs > 0 && attemptTs <= clearedMs);

    if (!supersededByReset) {
      deletedIdsSet.delete(scopedEvent.attempt.id);
      attempts = attempts.filter(
        (existing) =>
          existing.id !== scopedEvent.attempt!.id &&
          getRawAttemptKey(existing) !== attemptKey
      );
      attempts = [scopedEvent.attempt, ...attempts].slice(0, MAX_ATTEMPTS);
    }
  }

  // Handle deletedAttemptId
  if (typeof scopedEvent.deletedAttemptId === 'string' && scopedEvent.deletedAttemptId) {
    const targetId = scopedEvent.deletedAttemptId;
    const existingById = attempts.find((a) => a.id === targetId);
    attempts = attempts.filter((a) => a.id !== targetId);
    deletedIdsSet.add(targetId);
    if (existingById) {
      deletedKeys[getRawAttemptKey(existingById)] = sentAt;
    }
  }

  // Handle deletedAttemptKey
  if (typeof scopedEvent.deletedAttemptKey === 'string' && scopedEvent.deletedAttemptKey) {
    const targetKey = scopedEvent.deletedAttemptKey;
    deletedKeys[targetKey] = sentAt;
    const removedIds = attempts
      .filter((a) => getRawAttemptKey(a) === targetKey && typeof a.id === 'string')
      .map((a) => String(a.id));
    for (const id of removedIds) deletedIdsSet.add(id);
    attempts = attempts.filter((a) => getRawAttemptKey(a) !== targetKey);
  }

  const nextSeq = prev.seq + 1;
  const nextRecent = [...prev.recentEvents, { seq: nextSeq, event: scopedEvent }].slice(
    -MAX_RECENT_EVENTS
  );

  const nextState: LiveHubPersistedState = {
    schoolId,
    seq: nextSeq,
    updatedAt: Math.max(nowMs, prev.updatedAt + 1),
    violations,
    toiletRequests,
    attempts,
    deletedAttemptIds: Array.from(deletedIdsSet).slice(-MAX_DELETED_IDS),
    deletedAttemptKeys: deletedKeys,
    clearedAt,
    recentEvents: nextRecent,
  };

  return {
    state: nextState,
    accepted: true,
    seq: nextSeq,
    scopedEvent,
  };
}

export function toLiveHubSnapshot(state: LiveHubPersistedState): LiveHubSnapshotPayload {
  return {
    violations: state.violations,
    toiletRequests: state.toiletRequests,
    attempts: state.attempts,
    deletedAttemptIds: state.deletedAttemptIds,
    deletedAttemptKeys: state.deletedAttemptKeys,
    clearedAt: state.clearedAt,
  };
}

/**
 * Returns sequenced delta events newer than `sinceSeq`.
 * If the caller's cursor is behind the oldest buffered event (buffer rotated),
 * sets `resetRequired: true` so the caller hydrates a fresh snapshot.
 */
export function getDeltaEventsSince(
  state: LiveHubPersistedState,
  sinceSeq: number
): {
  seq: number;
  events: LiveHubSequencedEvent[];
  resetRequired: boolean;
} {
  const safeSince = Number.isFinite(sinceSeq) && sinceSeq > 0 ? Math.floor(sinceSeq) : 0;
  if (state.seq <= safeSince) {
    return { seq: state.seq, events: [], resetRequired: false };
  }

  const oldestBufferedSeq =
    state.recentEvents.length > 0 ? state.recentEvents[0].seq : state.seq + 1;

  if (safeSince === 0) {
    return {
      seq: state.seq,
      events: state.recentEvents,
      resetRequired: state.violations.length > 0 || state.toiletRequests.length > 0 || state.attempts.length > 0,
    };
  }

  if (safeSince < oldestBufferedSeq - 1) {
    return {
      seq: state.seq,
      events: state.recentEvents.filter((item) => item.seq > safeSince),
      resetRequired: true,
    };
  }

  return {
    seq: state.seq,
    events: state.recentEvents.filter((item) => item.seq > safeSince),
    resetRequired: false,
  };
}

// ---------------------------------------------------------------------------
// File-backed fallback store (used by local Express / non-Blobs runtimes)
// ---------------------------------------------------------------------------
function getLiveEventsDir(): string {
  const custom = process.env.LIVE_EVENTS_DATA_DIR;
  if (custom && custom.trim()) return path.resolve(custom.trim());
  if (process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return path.resolve('/tmp', 'cerdasexam-live-events');
  }
  return path.resolve(process.cwd(), '.data', 'live-events');
}

function getLiveHubFilePath(schoolId: string): string {
  const safeId = normalizeLiveSchoolId(schoolId);
  return path.join(getLiveEventsDir(), `${safeId}.json`);
}

export function readLiveHubStateFromFile(schoolId: string): LiveHubPersistedState {
  const safeId = normalizeLiveSchoolId(schoolId);
  try {
    const fp = getLiveHubFilePath(safeId);
    if (fs.existsSync(fp)) {
      const raw = fs.readFileSync(fp, 'utf-8');
      return sanitizeLiveHubState(JSON.parse(raw), safeId);
    }
  } catch {
    // Ignore corrupted/missing cache file
  }
  return createEmptyLiveHubState(safeId);
}

export function writeLiveHubStateToFile(state: LiveHubPersistedState): boolean {
  try {
    const dir = getLiveEventsDir();
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const fp = getLiveHubFilePath(state.schoolId);
    const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), 'utf-8');
    fs.renameSync(tmp, fp);
    return true;
  } catch {
    return false;
  }
}

export function listAllLiveHubStatesFromFiles(): LiveHubPersistedState[] {
  const out: LiveHubPersistedState[] = [];
  try {
    const dir = getLiveEventsDir();
    if (!fs.existsSync(dir)) return out;
    const files = fs.readdirSync(dir);
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const schoolId = file.slice(0, -5);
      out.push(readLiveHubStateFromFile(schoolId));
    }
  } catch {
    // Ignore unreadable cache dir
  }
  return out;
}
