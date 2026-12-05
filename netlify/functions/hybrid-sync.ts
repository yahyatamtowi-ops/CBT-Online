import {
  deleteHybridRecords,
  selectHybridRecords,
  upsertHybridRecords,
} from '../../src/db/postgresPool.ts';
import {
  isValidHybridCollection,
  sanitizeHybridRecordId,
  sanitizeHybridSchoolId,
  type HybridCollectionName,
  type HybridMutationInput,
} from '../../src/utils/hybridSync.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
}

async function readJsonBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await req.json();
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function normalizeUpsertList(body: Record<string, unknown>): HybridMutationInput[] {
  const rawList = Array.isArray(body.upserts)
    ? body.upserts
    : Array.isArray(body.records)
      ? body.records
      : body.collection && body.recordId
        ? [body]
        : [];

  const out: HybridMutationInput[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (!isValidHybridCollection(obj.collection)) continue;
    const recordId = sanitizeHybridRecordId(obj.recordId);
    if (!recordId) continue;
    const payload =
      obj.payload && typeof obj.payload === 'object' && !Array.isArray(obj.payload)
        ? (obj.payload as Record<string, unknown>)
        : {};
    out.push({
      collection: obj.collection,
      recordId,
      payload,
    });
  }
  return out;
}

function normalizeDeleteList(
  body: Record<string, unknown> | null,
  url: URL,
  allowSingleRecordBody: boolean
): Array<{ collection: HybridCollectionName; recordId: string }> {
  const out: Array<{ collection: HybridCollectionName; recordId: string }> = [];

  const rawList =
    body && Array.isArray(body.deletes)
      ? body.deletes
      : body && Array.isArray(body.targets)
        ? body.targets
        : allowSingleRecordBody && body && body.collection && body.recordId
          ? [body]
          : [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (!isValidHybridCollection(obj.collection)) continue;
    const recordId = sanitizeHybridRecordId(obj.recordId);
    if (!recordId) continue;
    out.push({ collection: obj.collection, recordId });
  }

  if (allowSingleRecordBody && out.length === 0) {
    const qCol = url.searchParams.get('collection');
    const qId = url.searchParams.get('recordId');
    if (isValidHybridCollection(qCol)) {
      const recordId = sanitizeHybridRecordId(qId);
      if (recordId) {
        out.push({ collection: qCol, recordId });
      }
    }
  }

  return out;
}

export default async function handler(req: Request): Promise<Response> {
  const method = req.method.toUpperCase();
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  const url = new URL(req.url);

  try {
    if (method === 'GET') {
      const schoolId = sanitizeHybridSchoolId(url.searchParams.get('schoolId') || 'sman1kabun');
      if (!schoolId) {
        return jsonResponse({ ok: false, error: 'Parameter schoolId tidak valid.' }, 400);
      }
      const sinceParam = url.searchParams.get('since');
      const rawCollection = url.searchParams.get('collection');
      const collectionFilter = isValidHybridCollection(rawCollection) ? rawCollection : null;

      const result = await selectHybridRecords(schoolId, sinceParam, collectionFilter);
      return jsonResponse({
        ok: true,
        storage: result.storage,
        mode: result.mode,
        schoolId,
        serverTime: result.serverTime,
        records: result.records,
        deletedRecords: result.deletedRecords,
      });
    }

    if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
      const body = await readJsonBody(req);
      if (!body) {
        return jsonResponse({ ok: false, error: 'Body JSON tidak valid.' }, 400);
      }

      const schoolId = sanitizeHybridSchoolId(
        body.schoolId ?? url.searchParams.get('schoolId') ?? 'sman1kabun'
      );
      if (!schoolId) {
        return jsonResponse({ ok: false, error: 'Parameter schoolId tidak valid.' }, 400);
      }

      const upserts = normalizeUpsertList(body);
      const deletes = normalizeDeleteList(body, url, false);

      if (upserts.length === 0 && deletes.length === 0) {
        return jsonResponse(
          { ok: false, error: 'Tidak ada data valid untuk disimpan atau diperbarui.' },
          400
        );
      }

      let serverTime = new Date().toISOString();
      let storage: 'postgres' | 'local_fallback' = 'local_fallback';
      let upsertedCount = 0;
      let deletedCount = 0;

      if (upserts.length > 0) {
        const res = await upsertHybridRecords(schoolId, upserts);
        serverTime = res.serverTime;
        storage = res.storage;
        upsertedCount = res.upsertedCount;
      }

      if (deletes.length > 0) {
        const res = await deleteHybridRecords(schoolId, deletes);
        serverTime = res.serverTime;
        storage = res.storage;
        deletedCount = res.deletedCount;
      }

      return jsonResponse({
        ok: true,
        storage,
        schoolId,
        serverTime,
        upsertedCount,
        deletedCount,
      });
    }

    if (method === 'DELETE') {
      const body = await readJsonBody(req);
      const schoolId = sanitizeHybridSchoolId(
        body?.schoolId ?? url.searchParams.get('schoolId') ?? 'sman1kabun'
      );
      if (!schoolId) {
        return jsonResponse({ ok: false, error: 'Parameter schoolId tidak valid.' }, 400);
      }

      const targets = normalizeDeleteList(body, url, true);
      if (targets.length === 0) {
        return jsonResponse(
          { ok: false, error: 'Target penghapusan (collection & recordId) tidak valid.' },
          400
        );
      }

      const res = await deleteHybridRecords(schoolId, targets);
      return jsonResponse({
        ok: true,
        storage: res.storage,
        schoolId,
        serverTime: res.serverTime,
        deletedCount: res.deletedCount,
      });
    }

    return jsonResponse({ ok: false, error: 'Metode HTTP tidak didukung.' }, 405);
  } catch (err) {
    console.error('[hybrid-sync] Database operation error:', err instanceof Error ? err.message : err);
    return jsonResponse(
      { ok: false, error: 'Gagal memproses operasi sinkronisasi database.' },
      500
    );
  }
}
