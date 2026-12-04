import { getStore } from '@netlify/blobs';
import {
  applyLiveEventToHubState,
  createEmptyLiveHubState,
  getDeltaEventsSince,
  isValidLiveEventPayload,
  normalizeLiveSchoolId,
  readLiveHubStateFromFile,
  sanitizeLiveHubState,
  toLiveHubSnapshot,
  writeLiveHubStateToFile,
  type LiveHubPersistedState,
} from '../../src/utils/liveHubStore.ts';

const BLOB_STORE_NAME = 'cerdasexam-live-events-v1';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
}

function getNormalizedSubpath(urlStr: string): string {
  const url = new URL(urlStr);
  let pathname = url.pathname || '/';
  if (pathname.startsWith('/.netlify/functions/live-events')) {
    pathname = pathname.slice('/.netlify/functions/live-events'.length);
  } else if (pathname.startsWith('/api/live-events')) {
    pathname = pathname.slice('/api/live-events'.length);
  }
  if (!pathname.startsWith('/')) pathname = `/${pathname}`;
  return pathname.replace(/\/+$/, '') || '/';
}

function getLiveBlobStore() {
  try {
    return getStore({
      name: BLOB_STORE_NAME,
      consistency: 'strong',
    });
  } catch {
    return null;
  }
}

async function readLiveHubState(schoolId: string): Promise<{
  state: LiveHubPersistedState;
  storage: 'netlify_blobs' | 'file';
}> {
  const safeId = normalizeLiveSchoolId(schoolId);
  const store = getLiveBlobStore();
  if (store) {
    try {
      const data = await store.get(`hub_${safeId}`, { type: 'json' });
      if (data) {
        return {
          state: sanitizeLiveHubState(data, safeId),
          storage: 'netlify_blobs',
        };
      }
      return {
        state: createEmptyLiveHubState(safeId),
        storage: 'netlify_blobs',
      };
    } catch {
      // Fall through to file store if Blobs context is unavailable locally
    }
  }
  return {
    state: readLiveHubStateFromFile(safeId),
    storage: 'file',
  };
}

async function writeLiveHubState(state: LiveHubPersistedState): Promise<'netlify_blobs' | 'file'> {
  const store = getLiveBlobStore();
  if (store) {
    try {
      await store.setJSON(`hub_${state.schoolId}`, state);
      return 'netlify_blobs';
    } catch {
      // Fall back to file store
    }
  }
  writeLiveHubStateToFile(state);
  return 'file';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export default async function handler(req: Request): Promise<Response> {
  const method = req.method.toUpperCase();
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  const url = new URL(req.url);
  const subpath = getNormalizedSubpath(req.url);

  // 1. POST /api/live-events -> Record & persist live violation / toilet / attempt event
  if (method === 'POST' && (subpath === '/' || subpath === '')) {
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Payload live event JSON tidak valid.' }, 400);
    }

    if (!isValidLiveEventPayload(rawBody)) {
      return jsonResponse({ ok: false, error: 'Payload live event tidak valid.' }, 400);
    }

    const schoolId = normalizeLiveSchoolId(
      rawBody.schoolId || url.searchParams.get('schoolId')
    );

    const { state: current } = await readLiveHubState(schoolId);
    const applied = applyLiveEventToHubState(current, { ...rawBody, schoolId });

    let storage: 'netlify_blobs' | 'file' = 'file';
    if (applied.accepted) {
      storage = await writeLiveHubState(applied.state);
    }

    return jsonResponse({
      ok: true,
      schoolId,
      seq: applied.seq,
      accepted: applied.accepted,
      eventId: applied.scopedEvent.eventId,
      storage,
    });
  }

  // 2. GET /api/live-events/snapshot -> Full hydrated snapshot of live violations, toilet requests & attempts
  if (method === 'GET' && subpath === '/snapshot') {
    const schoolId = normalizeLiveSchoolId(url.searchParams.get('schoolId'));
    const { state, storage } = await readLiveHubState(schoolId);
    return jsonResponse({
      ok: true,
      schoolId,
      seq: state.seq,
      storage,
      snapshot: toLiveHubSnapshot(state),
    });
  }

  // 3. GET /api/live-events/poll?schoolId=...&sinceSeq=N -> Ultra-fast delta poll for Netlify real-time sync
  if (method === 'GET' && subpath === '/poll') {
    const schoolId = normalizeLiveSchoolId(url.searchParams.get('schoolId'));
    const sinceSeqRaw = Number(url.searchParams.get('sinceSeq') || '0');
    const sinceSeq = Number.isFinite(sinceSeqRaw) && sinceSeqRaw > 0 ? Math.floor(sinceSeqRaw) : 0;

    const { state, storage } = await readLiveHubState(schoolId);
    const delta = getDeltaEventsSince(state, sinceSeq);

    return jsonResponse({
      ok: true,
      schoolId,
      seq: delta.seq,
      storage,
      events: delta.events,
      resetRequired: delta.resetRequired,
      snapshot: delta.resetRequired ? toLiveHubSnapshot(state) : undefined,
    });
  }

  // 4. GET /api/live-events?schoolId=...&sinceSeq=N -> Streaming SSE backed by Netlify Blobs
  if (method === 'GET' && (subpath === '/' || subpath === '')) {
    const schoolId = normalizeLiveSchoolId(url.searchParams.get('schoolId'));
    const headerLastId = Number(req.headers.get('last-event-id') || '0');
    const querySince = Number(url.searchParams.get('sinceSeq') || '0');
    let cursorSeq =
      Number.isFinite(headerLastId) && headerLastId > 0
        ? Math.floor(headerLastId)
        : Number.isFinite(querySince) && querySince > 0
          ? Math.floor(querySince)
          : 0;

    const encoder = new TextEncoder();
    let closed = false;

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const enqueue = (chunk: string) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            closed = true;
          }
        };

        try {
          const initial = await readLiveHubState(schoolId);
          if (cursorSeq === 0) {
            cursorSeq = initial.state.seq;
          }

          enqueue(`retry: 800\n`);
          enqueue(
            `data: ${JSON.stringify({
              type: 'connected',
              mode: 'netlify_stream',
              schoolId,
              seq: initial.state.seq,
              storage: initial.storage,
              ts: Date.now(),
            })}\n\n`
          );

          // If caller passed a valid cursorSeq behind current state, immediately flush missed events
          if (cursorSeq < initial.state.seq) {
            const missed = getDeltaEventsSince(initial.state, cursorSeq);
            for (const item of missed.events) {
              enqueue(
                `id: ${item.seq}\ndata: ${JSON.stringify({
                  type: 'live_event',
                  seq: item.seq,
                  event: item.event,
                })}\n\n`
              );
              cursorSeq = Math.max(cursorSeq, item.seq);
            }
          }

          // Stream live changes for up to 7.2s (safely within Netlify's 10s free-tier function timeout)
          const deadline = Date.now() + 7200;
          while (!closed && Date.now() < deadline && !req.signal?.aborted) {
            await sleep(650);
            if (closed || req.signal?.aborted) break;

            const latest = await readLiveHubState(schoolId);
            if (latest.state.seq > cursorSeq) {
              const delta = getDeltaEventsSince(latest.state, cursorSeq);
              for (const item of delta.events) {
                enqueue(
                  `id: ${item.seq}\ndata: ${JSON.stringify({
                    type: 'live_event',
                    seq: item.seq,
                    event: item.event,
                  })}\n\n`
                );
                cursorSeq = Math.max(cursorSeq, item.seq);
              }
            } else {
              enqueue(': keepalive\n\n');
            }
          }
        } catch {
          // Graceful close on disconnect or transient error; EventSource automatically reconnects
        } finally {
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {
              // ignore already closed
            }
          }
        }
      },
      cancel() {
        closed = true;
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  }

  return jsonResponse({ ok: false, error: 'Endpoint live-events tidak ditemukan.' }, 404);
}
