import {
  readSchoolCBTSnapshot,
  sanitizeSchoolCbtId,
  writeSchoolCBTSnapshot,
} from '../../src/utils/schoolCbtStore.ts';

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
    const snapshot = readSchoolCBTSnapshot(safeId);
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

    const saved = writeSchoolCBTSnapshot(safeId, payloadData, {
      forceOverwrite: Boolean(body.forceOverwrite),
      clientUpdatedAt: typeof body.clientUpdatedAt === 'number' ? body.clientUpdatedAt : undefined,
    });
    if (!saved) {
      return jsonResponse({ ok: false, error: 'Gagal menyimpan snapshot CBT sekolah.' }, 500);
    }

    return jsonResponse({
      ok: true,
      schoolId: saved.schoolId,
      updatedAt: saved.updatedAt,
      version: saved.version,
    });
  }

  return jsonResponse({ ok: false, error: 'Metode HTTP tidak didukung.' }, 405);
}
