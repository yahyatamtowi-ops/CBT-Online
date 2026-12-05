import { getStore } from '@netlify/blobs';
import {
  isPostgresConfigured,
  readSchoolSnapshotFromPostgres,
  writeSchoolSnapshotToPostgres,
} from '../../src/db/postgresPool.ts';
import {
  readSchoolCBTSnapshot,
  sanitizeSchoolCbtId,
  writeSchoolCBTSnapshot,
  type SchoolCBTServerSnapshot,
} from '../../src/utils/schoolCbtStore.ts';
import {
  applyLiveEventToHubState,
  createEmptyLiveHubState,
  normalizeLiveSchoolId,
  sanitizeLiveHubState,
} from '../../src/utils/liveHubStore.ts';

const CBT_BLOB_STORE = 'cerdasexam-school-cbt-v1';
const LIVE_BLOB_STORE = 'cerdasexam-live-events-v1';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function extractSchoolIdFromUrl(urlStr: string): string {
  const url = new URL(urlStr);
  const path = url.pathname || '';
  const match =
    path.match(/\/api\/school-cbt\/([^/]+)/i) ||
    path.match(/\/\.netlify\/functions\/school-cbt\/([^/]+)/i);
  if (match && match[1]) {
    return decodeURIComponent(match[1]);
  }
  return url.searchParams.get('schoolId') || '';
}

function getCbtBlobStore() {
  try {
    return getStore({ name: CBT_BLOB_STORE, consistency: 'strong' });
  } catch {
    return null;
  }
}

async function readSnapshotDurable(safeId: string): Promise<SchoolCBTServerSnapshot | null> {
  if (isPostgresConfigured()) {
    try {
      const pgSnap = await readSchoolSnapshotFromPostgres(safeId);
      if (pgSnap) return pgSnap;
    } catch (err) {
      console.error('[school-cbt] Cloud SQL read error:', err instanceof Error ? err.message : err);
    }
  }
  const store = getCbtBlobStore();
  if (store) {
    try {
      const parsed = (await store.get(`cbt_${safeId}`, {
        type: 'json',
      })) as SchoolCBTServerSnapshot | null;
      if (parsed && typeof parsed === 'object' && parsed.data && typeof parsed.data === 'object') {
        return parsed;
      }
    } catch {
      // Fall through to local/tmp fallback
    }
  }
  return readSchoolCBTSnapshot(safeId);
}

async function broadcastCbtContentUpdated(safeId: string, updatedAt: number, version: number): Promise<void> {
  try {
    const liveStore = getStore({ name: LIVE_BLOB_STORE, consistency: 'strong' });
    const normId = normalizeLiveSchoolId(safeId);
    const existingRaw = await liveStore.get(`hub_${normId}`, { type: 'json' });
    const current = existingRaw
      ? sanitizeLiveHubState(existingRaw, normId)
      : createEmptyLiveHubState(normId);
    const applied = applyLiveEventToHubState(current, {
      eventId: `cbt-sync-${updatedAt}-${version}`,
      senderId: 'netlify-cbt-store',
      sentAt: new Date(updatedAt).toISOString(),
      schoolId: normId,
      kind: 'cbt_content_updated',
    });
    if (applied.accepted) {
      await liveStore.setJSON(`hub_${normId}`, applied.state);
    }
  } catch {
    // Non-critical live broadcast notification
  }
}

export default async function handler(req: Request): Promise<Response> {
  const method = req.method.toUpperCase();
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  const rawSchoolId = extractSchoolIdFromUrl(req.url);
  const safeId = sanitizeSchoolCbtId(rawSchoolId);
  if (!safeId) {
    return jsonResponse({ ok: false, error: 'ID sekolah tidak valid.' }, 400);
  }

  if (method === 'GET') {
    const snapshot = await readSnapshotDurable(safeId);
    if (!snapshot) {
      return jsonResponse({ ok: true, found: false, snapshot: null });
    }
    return jsonResponse({ ok: true, found: true, snapshot });
  }

  if (method === 'PUT' || method === 'POST') {
    let body: {
      data?: Record<string, unknown>;
      forceOverwrite?: boolean;
      clientUpdatedAt?: number;
    };
    try {
      body = (await req.json()) as {
        data?: Record<string, unknown>;
        forceOverwrite?: boolean;
        clientUpdatedAt?: number;
      };
    } catch {
      return jsonResponse({ ok: false, error: 'Body JSON tidak valid.' }, 400);
    }

    const payloadData =
      body && typeof body.data === 'object' && body.data && !Array.isArray(body.data)
        ? body.data
        : null;
    if (!payloadData) {
      return jsonResponse({ ok: false, error: 'Payload data CBT sekolah tidak valid.' }, 400);
    }

    const existing = await readSnapshotDurable(safeId);
    let dataToStore: Record<string, unknown> = { ...payloadData };
    if (!body.forceOverwrite && existing?.data) {
      const existingQuestions = Array.isArray(existing.data.questions) ? existing.data.questions : [];
      const incomingQuestions = Array.isArray(payloadData.questions) ? payloadData.questions : [];
      const incomingClientTs = typeof body.clientUpdatedAt === 'number' ? body.clientUpdatedAt : 0;
      if (
        existingQuestions.length > 0 &&
        incomingQuestions.length === 0 &&
        incomingClientTs < existing.updatedAt
      ) {
        dataToStore = {
          ...dataToStore,
          questions: existingQuestions,
          packages:
            Array.isArray(payloadData.packages) && payloadData.packages.length > 0
              ? payloadData.packages
              : existing.data.packages,
        };
      }
    }

    const now = Date.now();
    let saved: SchoolCBTServerSnapshot = {
      schoolId: safeId,
      updatedAt: Math.max(now, (existing?.updatedAt || 0) + 1),
      version: (existing?.version || 0) + 1,
      data: dataToStore,
    };

    let savedToPostgres = false;
    if (isPostgresConfigured()) {
      try {
        const pgSaved = await writeSchoolSnapshotToPostgres(safeId, dataToStore);
        if (pgSaved) {
          saved = {
            schoolId: pgSaved.schoolId,
            updatedAt: pgSaved.updatedAt,
            version: pgSaved.version,
            data: dataToStore,
          };
          savedToPostgres = true;
        }
      } catch (err) {
        console.error('[school-cbt] Cloud SQL write error:', err instanceof Error ? err.message : err);
      }
    }

    if (!savedToPostgres) {
      const store = getCbtBlobStore();
      if (store) {
        try {
          await store.setJSON(`cbt_${safeId}`, saved);
        } catch {
          writeSchoolCBTSnapshot(safeId, dataToStore, {
            forceOverwrite: Boolean(body.forceOverwrite),
            clientUpdatedAt: typeof body.clientUpdatedAt === 'number' ? body.clientUpdatedAt : undefined,
          });
        }
      } else {
        const localSaved = writeSchoolCBTSnapshot(safeId, dataToStore, {
          forceOverwrite: Boolean(body.forceOverwrite),
          clientUpdatedAt: typeof body.clientUpdatedAt === 'number' ? body.clientUpdatedAt : undefined,
        });
        if (!localSaved) {
          return jsonResponse({ ok: false, error: 'Gagal menyimpan snapshot CBT sekolah.' }, 500);
        }
      }
    }

    await broadcastCbtContentUpdated(safeId, saved.updatedAt, saved.version);

    return jsonResponse({
      ok: true,
      schoolId: saved.schoolId,
      updatedAt: saved.updatedAt,
      version: saved.version,
    });
  }

  return jsonResponse({ ok: false, error: 'Metode HTTP tidak didukung.' }, 405);
}
