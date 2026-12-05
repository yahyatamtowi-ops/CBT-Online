import type {
  ExamAttempt,
  Role,
  ToiletPermissionRequest,
  ViolationLog,
} from '../types/cbt';
import {
  getAttemptCompositeKey,
  isAttemptSupersededByReset,
  isAttemptViolationLocked,
  mergeExamAttempts,
} from './cbtLogic';

export const PLATFORM_LIVE_CHANNEL_ID = '__platform__';

export type LiveExamEventKind =
  | 'violation_recorded'
  | 'toilet_request'
  | 'toilet_updated'
  | 'attempt_updated'
  | 'attempt_reset'
  | 'attempts_cleared'
  | 'cbt_content_updated'
  | 'platform_updated'
  | 'support_chat_updated';

export interface LiveExamEvent {
  eventId: string;
  senderId: string;
  sentAt: string;
  schoolId?: string;
  kind: LiveExamEventKind;
  violation?: ViolationLog;
  toiletRequest?: ToiletPermissionRequest;
  attempt?: ExamAttempt;
  deletedAttemptId?: string;
  deletedAttemptKey?: string;
  clearedAt?: string;
  platformChange?: string;
}

export interface LiveSnapshotPayload {
  violations: ViolationLog[];
  toiletRequests: ToiletPermissionRequest[];
  attempts: ExamAttempt[];
  deletedAttemptIds: string[];
  deletedAttemptKeys?: Record<string, string>;
  clearedAt?: string | null;
}

const LIVE_CHANNEL_BASE = 'cerdasexam_live_events_v1';

function getLiveChannelName(schoolId?: string): string {
  const clean = typeof schoolId === 'string' ? schoolId.trim() : '';
  return clean ? `${LIVE_CHANNEL_BASE}__${clean}` : LIVE_CHANNEL_BASE;
}

const CLIENT_SENDER_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `cli-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function getLiveClientSenderId(): string {
  return CLIENT_SENDER_ID;
}

/**
 * Pure merge helper: prepends/deduplicates live ViolationLog entries sorted newest-first.
 */
export function mergeLiveViolations(
  local: ViolationLog[],
  incoming: ViolationLog[],
  maxItems = 300
): ViolationLog[] {
  if (incoming.length === 0) return local;
  const byId = new Map<string, ViolationLog>();
  for (const v of local) {
    byId.set(v.id, v);
  }
  let changed = false;
  for (const v of incoming) {
    if (!v || !v.id) continue;
    if (!byId.has(v.id)) {
      byId.set(v.id, v);
      changed = true;
    }
  }
  if (!changed) return local;
  return Array.from(byId.values())
    .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))
    .slice(0, maxItems);
}

const TOILET_STATUS_RANK: Record<ToiletPermissionRequest['status'], number> = {
  pending: 1,
  confirmed: 2,
  returned: 3,
};

/**
 * Pure merge helper: merges live ToiletPermissionRequest updates by preserving the most advanced lifecycle state
 * (pending -> confirmed -> returned) and newest timestamps.
 */
export function mergeLiveToiletRequests(
  local: ToiletPermissionRequest[],
  incoming: ToiletPermissionRequest[],
  maxItems = 150
): ToiletPermissionRequest[] {
  if (incoming.length === 0) return local;
  const byId = new Map<string, ToiletPermissionRequest>();
  for (const r of local) {
    byId.set(r.id, r);
  }
  let changed = false;
  for (const inc of incoming) {
    if (!inc || !inc.id) continue;
    const prev = byId.get(inc.id);
    if (!prev) {
      byId.set(inc.id, inc);
      changed = true;
      continue;
    }
    const prevRank = TOILET_STATUS_RANK[prev.status] ?? 0;
    const incRank = TOILET_STATUS_RANK[inc.status] ?? 0;
    if (
      incRank > prevRank ||
      (incRank === prevRank &&
        (inc.confirmedAt !== prev.confirmedAt || inc.returnedAt !== prev.returnedAt))
    ) {
      byId.set(inc.id, { ...prev, ...inc });
      changed = true;
    }
  }
  if (!changed) return local;
  return Array.from(byId.values())
    .sort(
      (a, b) =>
        (Date.parse(b.requestedAt) || 0) - (Date.parse(a.requestedAt) || 0)
    )
    .slice(0, maxItems);
}

function getAttemptLatestTimestampMs(a: ExamAttempt): number {
  const candidates = [a.updatedAt, a.unlockedAt, a.submittedAt, a.startedAt];
  let best = 0;
  for (const iso of candidates) {
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (Number.isFinite(ms) && ms > best) best = ms;
  }
  return best;
}

/**
 * Pure merge helper: merges incoming live ExamAttempt deltas into local attempts,
 * respecting unlocks, violation locks, composite-key resets, and admin bulk clears.
 */
export function mergeLiveAttempts(
  local: ExamAttempt[],
  incoming: ExamAttempt[],
  maxViolationTolerance: number,
  deletedAttemptIds: string[] = [],
  deletedAttemptKeys?: Record<string, string>,
  clearedAt?: string | null
): ExamAttempt[] {
  let next = local;
  const clearedMs = clearedAt ? Date.parse(clearedAt) : NaN;

  if (
    deletedAttemptIds.length > 0 ||
    (deletedAttemptKeys && Object.keys(deletedAttemptKeys).length > 0) ||
    Number.isFinite(clearedMs)
  ) {
    const delSet = new Set(deletedAttemptIds);
    const filtered = next.filter((a) => {
      if (delSet.has(a.id)) return false;
      if (deletedAttemptKeys && isAttemptSupersededByReset(a, deletedAttemptKeys)) {
        return false;
      }
      if (Number.isFinite(clearedMs) && getAttemptLatestTimestampMs(a) <= clearedMs) {
        return false;
      }
      return true;
    });
    if (filtered.length !== next.length) {
      next = filtered;
    }
  }

  const validIncoming = incoming.filter((a) => {
    if (!a) return false;
    if (deletedAttemptKeys && isAttemptSupersededByReset(a, deletedAttemptKeys)) {
      return false;
    }
    if (Number.isFinite(clearedMs) && getAttemptLatestTimestampMs(a) <= clearedMs) {
      return false;
    }
    return true;
  });

  if (validIncoming.length === 0) return next;
  return mergeExamAttempts(next, validIncoming, maxViolationTolerance, deletedAttemptKeys);
}

/**
 * Applies a single LiveExamEvent or snapshot delta cleanly to the core live slices.
 */
export function applyLiveEventToSlices(
  current: {
    violations: ViolationLog[];
    toiletRequests: ToiletPermissionRequest[];
    attempts: ExamAttempt[];
  },
  event: LiveExamEvent,
  maxViolationTolerance: number
): {
  changed: boolean;
  violations: ViolationLog[];
  toiletRequests: ToiletPermissionRequest[];
  attempts: ExamAttempt[];
} {
  if (event.kind === 'attempts_cleared') {
    const clearIso = event.clearedAt || event.sentAt;
    const nextAttempts = mergeLiveAttempts(
      current.attempts,
      [],
      maxViolationTolerance,
      [],
      undefined,
      clearIso
    );
    return {
      changed: nextAttempts !== current.attempts,
      violations: current.violations,
      toiletRequests: current.toiletRequests,
      attempts: nextAttempts,
    };
  }

  const nextViolations = event.violation
    ? mergeLiveViolations(current.violations, [event.violation])
    : current.violations;
  const nextToilets = event.toiletRequest
    ? mergeLiveToiletRequests(current.toiletRequests, [event.toiletRequest])
    : current.toiletRequests;
  const resetKeys =
    event.kind === 'attempt_reset' && event.deletedAttemptKey
      ? { [event.deletedAttemptKey]: event.sentAt }
      : event.kind === 'attempt_reset' && event.attempt
        ? { [getAttemptCompositeKey(event.attempt)]: event.sentAt }
        : undefined;
  const nextAttempts = mergeLiveAttempts(
    current.attempts,
    event.attempt ? [event.attempt] : [],
    maxViolationTolerance,
    event.deletedAttemptId ? [event.deletedAttemptId] : [],
    resetKeys
  );

  const changed =
    nextViolations !== current.violations ||
    nextToilets !== current.toiletRequests ||
    nextAttempts !== current.attempts;

  return {
    changed,
    violations: nextViolations,
    toiletRequests: nextToilets,
    attempts: nextAttempts,
  };
}

function normalizeScopeToken(val: unknown): string {
  return String(val ?? '').trim().toLowerCase();
}

/**
 * Pure scope filter returning currently violation-locked attempts visible to a given staff role.
 */
export function filterScopedLockedAttempts(params: {
  attempts: ExamAttempt[];
  maxViolationTolerance: number;
  role: Role;
  allowedPackageIds?: string[];
  allowedClasses?: string[];
}): ExamAttempt[] {
  const pkgSet =
    params.allowedPackageIds && params.allowedPackageIds.length > 0
      ? new Set(params.allowedPackageIds.map(normalizeScopeToken).filter(Boolean))
      : params.role === 'admin'
        ? null
        : new Set<string>();
  const classSet =
    params.allowedClasses && params.allowedClasses.length > 0
      ? new Set(params.allowedClasses.map(normalizeScopeToken).filter(Boolean))
      : null;

  return params.attempts
    .filter((a) => {
      if (!isAttemptViolationLocked(a, params.maxViolationTolerance)) return false;
      if (params.role === 'admin') return true;
      if (pkgSet && !pkgSet.has(normalizeScopeToken(a.packageId))) return false;
      if (classSet && !classSet.has(normalizeScopeToken(a.className))) return false;
      return true;
    })
    .sort((a, b) => {
      const ta = Date.parse(a.updatedAt || a.submittedAt || a.startedAt) || 0;
      const tb = Date.parse(b.updatedAt || b.submittedAt || b.startedAt) || 0;
      return tb - ta;
    });
}

/**
 * Pure scope filter returning violations visible to a given staff role (admin, teacher, proctor).
 */
export function filterScopedViolations(params: {
  violations: ViolationLog[];
  role: Role;
  allowedPackageIds?: string[];
  allowedClasses?: string[];
}): ViolationLog[] {
  const pkgSet =
    params.allowedPackageIds && params.allowedPackageIds.length > 0
      ? new Set(params.allowedPackageIds.map(normalizeScopeToken).filter(Boolean))
      : params.role === 'admin'
        ? null
        : new Set<string>();
  const classSet =
    params.allowedClasses && params.allowedClasses.length > 0
      ? new Set(params.allowedClasses.map(normalizeScopeToken).filter(Boolean))
      : null;

  return params.violations
    .filter((v) => {
      if (params.role === 'admin') return true;
      if (pkgSet && !pkgSet.has(normalizeScopeToken(v.packageId))) return false;
      if (classSet && !classSet.has(normalizeScopeToken(v.className))) return false;
      return true;
    })
    .sort(
      (a, b) =>
        (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0)
    );
}

async function postLiveEventWithRetry(event: LiveExamEvent): Promise<void> {
  if (typeof fetch !== 'function') return;
  const delays = [0, 450, 1200];
  for (let attempt = 0; attempt < delays.length; attempt += 1) {
    if (delays[attempt] > 0) {
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
    try {
      const resp = await fetch('/api/live-events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(event),
        keepalive: true,
      });
      if (resp.ok) {
        const ct = resp.headers.get('content-type') || '';
        if (ct.includes('application/json')) return;
      }
      if (resp.status >= 400 && resp.status < 500) {
        return; // Don't retry client validation errors
      }
    } catch {
      // Transient offline / cold-start failure -> retry
    }
  }
}

/**
 * Publishes a live exam event across:
 * 1. Same-browser BroadcastChannel (instant cross-tab delivery)
 * 2. Express / Netlify Blobs live-events hub POST /api/live-events (instant cross-device delivery with retry)
 */
export function publishLiveExamEvent(
  payload: Omit<LiveExamEvent, 'eventId' | 'senderId' | 'sentAt'>
): LiveExamEvent {
  const event: LiveExamEvent = {
    eventId: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    senderId: CLIENT_SENDER_ID,
    sentAt: new Date().toISOString(),
    ...payload,
  };

  // 1. Same-browser BroadcastChannel (works completely offline & across tabs)
  if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
    try {
      const bc = new BroadcastChannel(getLiveChannelName(event.schoolId));
      bc.postMessage(event);
      bc.close();
    } catch {
      // Ignore unsupported BroadcastChannel contexts
    }
  }

  // 2. Server / Netlify Blobs live hub broadcast (non-blocking with retry)
  void postLiveEventWithRetry(event);

  return event;
}

/**
 * Fetches the latest buffered live snapshot (violations, toilet requests, attempts) on demand.
 */
export async function fetchLiveExamSnapshotOnce(
  schoolId?: string
): Promise<{ seq: number; snapshot: LiveSnapshotPayload } | null> {
  if (typeof fetch !== 'function') return null;
  const targetSchoolId = typeof schoolId === 'string' ? schoolId.trim() : '';
  const querySuffix = targetSchoolId
    ? `?schoolId=${encodeURIComponent(targetSchoolId)}`
    : '';
  try {
    const resp = await fetch(`/api/live-events/snapshot${querySuffix}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    const data = (await resp.json()) as {
      ok?: boolean;
      seq?: number;
      snapshot?: LiveSnapshotPayload;
    };
    if (data.ok && data.snapshot) {
      return {
        seq: typeof data.seq === 'number' && Number.isFinite(data.seq) ? data.seq : 0,
        snapshot: data.snapshot,
      };
    }
  } catch {
    // Silent when offline
  }
  return null;
}

/**
 * Subscribes to live exam events across:
 * 1. Same-browser BroadcastChannel (0ms cross-tab)
 * 2. Server-Sent Events (`/api/live-events` — persistent on Express, streaming on Netlify Functions)
 * 3. Adaptive cursor delta polling (`/api/live-events/poll?sinceSeq=...`) for bulletproof real-time
 *    delivery on Netlify serverless infrastructure even across Lambda cold starts or proxy buffering.
 */
export function subscribeToLiveExamEvents(handlers: {
  schoolId?: string;
  onEvent: (event: LiveExamEvent) => void;
  onSnapshot?: (snapshot: LiveSnapshotPayload) => void;
}): () => void {
  const seenEventIds = new Set<string>();
  const targetSchoolId = typeof handlers.schoolId === 'string' ? handlers.schoolId.trim() : '';
  const baseQuery = targetSchoolId
    ? `schoolId=${encodeURIComponent(targetSchoolId)}`
    : '';
  const querySuffix = baseQuery ? `?${baseQuery}` : '';

  let cancelled = false;
  let lastSeq = 0;
  let sseMode: 'unknown' | 'persistent' | 'netlify_stream' | 'failed' = 'unknown';
  let lastSseActivityAt = 0;
  let pollInFlight = false;
  let pollTimer: number | null = null;

  const advanceSeq = (seq: unknown) => {
    if (typeof seq === 'number' && Number.isFinite(seq) && seq > lastSeq) {
      lastSeq = Math.floor(seq);
    }
  };

  const dispatch = (raw: unknown, seq?: unknown) => {
    advanceSeq(seq);
    if (!raw || typeof raw !== 'object') return;
    const evt = raw as Partial<LiveExamEvent>;
    if (!evt.eventId || !evt.kind) return;
    if (evt.senderId === CLIENT_SENDER_ID) return;
    if (targetSchoolId && evt.schoolId && evt.schoolId !== targetSchoolId) return;
    if (seenEventIds.has(evt.eventId)) return;
    seenEventIds.add(evt.eventId);
    if (seenEventIds.size > 400) {
      const first = seenEventIds.values().next().value;
      if (first) seenEventIds.delete(first);
    }
    handlers.onEvent(evt as LiveExamEvent);
  };

  const pollDeltaOnce = async (force = false) => {
    if (cancelled || pollInFlight || typeof fetch !== 'function') return;
    // Skip redundant frequent polling when Express persistent SSE is healthy and open
    if (
      !force &&
      sseMode === 'persistent' &&
      es &&
      es.readyState === EventSource.OPEN &&
      Date.now() - lastSseActivityAt < 25_000
    ) {
      return;
    }
    pollInFlight = true;
    try {
      const qs = baseQuery
        ? `?${baseQuery}&sinceSeq=${lastSeq}`
        : `?sinceSeq=${lastSeq}`;
      const resp = await fetch(`/api/live-events/poll${qs}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!resp.ok || cancelled) return;
      const ct = resp.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return;
      const data = (await resp.json()) as {
        ok?: boolean;
        seq?: number;
        events?: Array<{ seq?: number; event?: LiveExamEvent }>;
        resetRequired?: boolean;
        snapshot?: LiveSnapshotPayload;
      };
      if (!data.ok || cancelled) return;
      if (data.resetRequired && data.snapshot && handlers.onSnapshot) {
        handlers.onSnapshot(data.snapshot);
      }
      if (Array.isArray(data.events)) {
        for (const entry of data.events) {
          if (entry && entry.event) {
            dispatch(entry.event, entry.seq);
          }
        }
      }
      advanceSeq(data.seq);
    } catch {
      // Silent when offline
    } finally {
      pollInFlight = false;
    }
  };

  const scheduleNextPoll = () => {
    if (cancelled || typeof window === 'undefined') return;
    if (pollTimer !== null) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
    const isHidden =
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const intervalMs =
      sseMode === 'persistent'
        ? isHidden
          ? 30_000
          : 15_000
        : isHidden
          ? 5_000
          : 1_500;

    pollTimer = window.setTimeout(() => {
      void pollDeltaOnce(false).finally(() => {
        if (!cancelled) scheduleNextPoll();
      });
    }, intervalMs);
  };

  let bc: BroadcastChannel | null = null;
  if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(getLiveChannelName(targetSchoolId || undefined));
      bc.onmessage = (msg) => {
        dispatch(msg.data);
      };
    } catch {
      bc = null;
    }
  }

  let es: EventSource | null = null;
  if (typeof window !== 'undefined' && typeof EventSource !== 'undefined') {
    try {
      es = new EventSource(`/api/live-events${querySuffix}`);
      es.onmessage = (msg) => {
        lastSseActivityAt = Date.now();
        try {
          const parsed = JSON.parse(msg.data) as {
            type?: string;
            mode?: string;
            seq?: number;
            event?: LiveExamEvent;
          };
          if (parsed && parsed.type === 'connected') {
            if (parsed.mode === 'persistent_sse') {
              sseMode = 'persistent';
            } else if (parsed.mode === 'netlify_stream') {
              sseMode = 'netlify_stream';
            }
            // Only advance seq if we already hydrated snapshot, otherwise snapshot will capture state
            if (lastSeq > 0) {
              advanceSeq(parsed.seq);
            }
            return;
          }
          if (parsed && parsed.type === 'live_event' && parsed.event) {
            dispatch(parsed.event, parsed.seq);
          }
        } catch {
          // Ignore keepalive or malformed frame
        }
      };
      es.onerror = () => {
        // On Netlify serverless functions or proxies where SSE rotates/closes,
        // immediately pull any missed delta events via cursor poll so nothing is delayed.
        if (sseMode === 'unknown') {
          sseMode = 'failed';
        }
        void pollDeltaOnce(true);
      };
    } catch {
      es = null;
      sseMode = 'failed';
    }
  } else {
    sseMode = 'failed';
  }

  // Hydrate buffered live events from server on initial connect, then start adaptive poll loop
  void fetchLiveExamSnapshotOnce(targetSchoolId || undefined).then((hydrated) => {
    if (cancelled) return;
    if (hydrated) {
      advanceSeq(hydrated.seq);
      handlers.onSnapshot?.(hydrated.snapshot);
    }
    scheduleNextPoll();
  });

  // Immediately sync on focus / visibility return / network reconnect
  const handleImmediateSync = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    void pollDeltaOnce(true);
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleImmediateSync);
    window.addEventListener('online', handleImmediateSync);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleImmediateSync);
  }

  return () => {
    cancelled = true;
    if (pollTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', handleImmediateSync);
      window.removeEventListener('online', handleImmediateSync);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleImmediateSync);
    }
    if (bc) {
      try {
        bc.close();
      } catch {
        // ignore
      }
    }
    if (es) {
      try {
        es.close();
      } catch {
        // ignore
      }
    }
  };
}
