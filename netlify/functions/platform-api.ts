import { getStore } from '@netlify/blobs';
import {
  isPostgresConfigured,
  readPlatformRegistryFromPostgres,
  writePlatformRegistryToPostgres,
} from '../../src/db/postgresPool.ts';
import {
  PlatformRegistryStore,
  type PlatformRegistryFile,
  type VerifiedBearerSession,
} from '../../src/utils/platformStore.ts';
import { verifySuperAdminGoogleIdToken } from '../../src/utils/googleIdTokenVerifier.ts';
import {
  applyLiveEventToHubState,
  createEmptyLiveHubState,
  PLATFORM_LIVE_CHANNEL_ID,
  readLiveHubStateFromFile,
  sanitizeLiveHubState,
  writeLiveHubStateToFile,
} from '../../src/utils/liveHubStore.ts';
import {
  collectPlatformDataMonitorSnapshot,
  executeSelectiveDataCleanup,
  runScheduledDataCleanupIfDue,
} from '../../src/utils/dataMonitorServer.ts';
import { sanitizeCleanupCategoryList } from '../../src/utils/dataMonitorLogic.ts';

const PLATFORM_BLOB_STORE_NAME = 'cerdasexam-platform-registry-v1';
const PLATFORM_BLOB_KEY = 'registry_v1';
const LIVE_EVENTS_BLOB_STORE_NAME = 'cerdasexam-live-events-v1';

const store = new PlatformRegistryStore({
  dataFilePath: '/tmp/cerdasexam-platform-registry.json',
});

function getPlatformBlobStore() {
  try {
    return getStore({
      name: PLATFORM_BLOB_STORE_NAME,
      consistency: 'strong',
    });
  } catch {
    return null;
  }
}

function getLiveEventsBlobStore() {
  try {
    return getStore({
      name: LIVE_EVENTS_BLOB_STORE_NAME,
      consistency: 'strong',
    });
  } catch {
    return null;
  }
}

async function hydratePlatformStoreFromBlobs(): Promise<void> {
  if (isPostgresConfigured()) {
    try {
      const pgRaw = await readPlatformRegistryFromPostgres(PLATFORM_BLOB_KEY);
      if (pgRaw) {
        store.hydrateRegistryState(pgRaw);
        if (store.consumeNeedsPostHydratePersist()) {
          await persistPlatformStoreToBlobs();
        }
        return;
      }
    } catch (err) {
      console.error('[platform-api] Cloud SQL hydrate error:', err instanceof Error ? err.message : err);
    }
  }
  const blobStore = getPlatformBlobStore();
  if (!blobStore) return;
  try {
    const raw = await blobStore.get(PLATFORM_BLOB_KEY, { type: 'json' });
    if (raw) {
      store.hydrateRegistryState(raw);
      if (store.consumeNeedsPostHydratePersist()) {
        await persistPlatformStoreToBlobs();
      }
    }
  } catch {
    // Fallback to local /tmp file state when Blobs is unavailable
  }
}

async function persistPlatformStoreToBlobs(
  platformChange?: string
): Promise<void> {
  const snapshot: PlatformRegistryFile = store.exportRegistryState();
  if (isPostgresConfigured()) {
    try {
      await writePlatformRegistryToPostgres(snapshot, PLATFORM_BLOB_KEY);
    } catch (err) {
      console.error('[platform-api] Cloud SQL persist error:', err instanceof Error ? err.message : err);
    }
  }
  const blobStore = getPlatformBlobStore();
  if (blobStore) {
    try {
      await blobStore.setJSON(PLATFORM_BLOB_KEY, snapshot);
    } catch {
      // Fallback already persisted to /tmp by PlatformRegistryStore
    }
  }

  if (platformChange) {
    await emitPlatformLiveUpdate(platformChange);
  }
}

async function emitPlatformLiveUpdate(platformChange: string): Promise<void> {
  const event = {
    eventId: `plat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    senderId: 'server-platform',
    sentAt: new Date().toISOString(),
    schoolId: PLATFORM_LIVE_CHANNEL_ID,
    kind:
      platformChange === 'support_chat_updated'
        ? ('support_chat_updated' as const)
        : ('platform_updated' as const),
    platformChange,
  };

  const liveBlobStore = getLiveEventsBlobStore();
  if (liveBlobStore) {
    try {
      const key = `hub_${PLATFORM_LIVE_CHANNEL_ID}`;
      const existing = await liveBlobStore.get(key, { type: 'json' });
      const prevState = existing
        ? sanitizeLiveHubState(existing, PLATFORM_LIVE_CHANNEL_ID)
        : createEmptyLiveHubState(PLATFORM_LIVE_CHANNEL_ID);
      const applied = applyLiveEventToHubState(prevState, event);
      if (applied.accepted) {
        await liveBlobStore.setJSON(key, applied.state);
      }
      return;
    } catch {
      // Fall through to file store
    }
  }

  try {
    const prevState = readLiveHubStateFromFile(PLATFORM_LIVE_CHANNEL_ID);
    const applied = applyLiveEventToHubState(prevState, event);
    if (applied.accepted) {
      writeLiveHubStateToFile(applied.state);
    }
  } catch {
    // Non-blocking best-effort broadcast
  }
}

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      ...(extraHeaders || {}),
    },
  });
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = await req.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function getNormalizedSubpath(req: Request): string {
  const url = new URL(req.url);
  let pathname = url.pathname || '/';
  if (pathname.startsWith('/.netlify/functions/platform-api')) {
    pathname = pathname.slice('/.netlify/functions/platform-api'.length);
  } else if (pathname.startsWith('/api/platform')) {
    pathname = pathname.slice('/api/platform'.length);
  }
  if (!pathname.startsWith('/')) pathname = `/${pathname}`;
  return pathname.replace(/\/+$/, '') || '/';
}

function requireSuperAdmin(req: Request): VerifiedBearerSession | Response {
  const session = store.verifyBearerToken(req.headers.get('authorization') || undefined);
  if (!session || session.role !== 'super_admin') {
    return jsonResponse(
      {
        ok: false,
        error: 'Sesi Super Admin Pusat tidak valid atau telah berakhir. Silakan masuk kembali.',
      },
      401
    );
  }
  return session;
}

function requireSchoolAdmin(req: Request): VerifiedBearerSession | Response {
  const session = store.verifyBearerToken(req.headers.get('authorization') || undefined);
  if (!session || session.role !== 'school_admin' || !session.schoolId) {
    return jsonResponse(
      {
        ok: false,
        error: 'Sesi Admin Sekolah tidak valid atau telah berakhir. Silakan masuk kembali.',
      },
      401
    );
  }
  return session;
}

export default async function handler(req: Request): Promise<Response> {
  const method = req.method.toUpperCase();
  const subpath = getNormalizedSubpath(req);

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  // Always hydrate strongly-consistent registry state from Netlify Blobs before handling any route
  await hydratePlatformStoreFromBlobs();

  // Public platform routes
  if (method === 'GET' && subpath === '/status') {
    return jsonResponse({ ok: true, ...store.getPublicStatus() });
  }

  if (method === 'GET' && subpath === '/schools/public') {
    return jsonResponse({ ok: true, schools: store.listPublicSchools() });
  }

  const lookupMatch = subpath.match(/^\/schools\/lookup\/([^/]+)$/);
  if (method === 'GET' && lookupMatch) {
    const identifier = decodeURIComponent(lookupMatch[1] || '').trim();
    const school = store.findPublicSchoolBySlugOrNpsn(identifier);
    if (!school) {
      return jsonResponse(
        {
          ok: false,
          error: 'Sekolah tidak ditemukan. Pastikan NPSN atau kode portal sekolah sudah benar.',
        },
        404
      );
    }
    return jsonResponse({ ok: true, school });
  }

  if (method === 'POST' && subpath === '/schools/register') {
    const body = await readJsonBody(req);
    const result = store.registerSchool(body);
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('school_registered');
    return jsonResponse({ ok: true, school: result.school }, 201);
  }

  if (method === 'POST' && subpath === '/bootstrap') {
    const body = await readJsonBody(req);
    const result = store.bootstrapSuperAdmin({
      username: String(body.username || ''),
      password: String(body.password || ''),
      displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
    });
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('super_admin_bootstrapped');
    return jsonResponse(
      {
        ok: true,
        session: {
          token: result.session.token,
          username: result.session.username,
          displayName: result.session.displayName,
          envManaged: false,
        },
      },
      201
    );
  }

  if (method === 'POST' && subpath === '/super-admin/login') {
    const body = await readJsonBody(req);
    const result = store.loginSuperAdmin({
      username: String(body.username || ''),
      password: String(body.password || ''),
    });
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs();
    const status = store.getPublicStatus();
    return jsonResponse({
      ok: true,
      session: {
        token: result.session.token,
        username: result.session.username,
        displayName: result.session.displayName,
        authProvider: 'password',
        envManaged: status.superAdminEnvManaged,
      },
    });
  }

  if (method === 'POST' && subpath === '/super-admin/google-login') {
    const body = await readJsonBody(req);
    const idToken = typeof body.idToken === 'string' ? body.idToken : '';
    const verified = await verifySuperAdminGoogleIdToken(idToken);
    if (!verified.ok) {
      return jsonResponse({ ok: false, error: verified.error }, verified.status);
    }
    const result = store.loginSuperAdminWithGoogle({
      email: verified.identity.email,
      displayName: verified.identity.displayName,
      photoUrl: verified.identity.photoUrl,
    });
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs();
    return jsonResponse({
      ok: true,
      session: {
        token: result.session.token,
        username: result.session.username,
        displayName: result.session.displayName,
        email: result.session.email,
        photoUrl: result.session.photoUrl,
        authProvider: 'google',
        envManaged: false,
      },
    });
  }

  if (method === 'POST' && subpath === '/school-admin/login') {
    const body = await readJsonBody(req);
    const result = store.loginSchoolAdmin({
      schoolIdentifier: String(body.schoolIdentifier || ''),
      username: String(body.username || ''),
      password: String(body.password || ''),
    });
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs();
    return jsonResponse({
      ok: true,
      session: {
        token: result.session.token,
        schoolId: result.school.id,
        schoolSlug: result.school.slug,
        schoolName: result.school.schoolName,
        username: result.session.username,
        displayName: result.session.displayName,
      },
      school: result.school,
    });
  }

  if (method === 'POST' && subpath === '/school-admin/forgot-password') {
    const body = await readJsonBody(req);
    const result = store.recoverSchoolAdminPassword({
      username: String(body.username || ''),
      npsn: String(body.npsn || ''),
      newPassword: String(body.newPassword || ''),
    });
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('school_credentials_updated');
    return jsonResponse({
      ok: true,
      schoolName: result.schoolName,
      username: result.username,
      npsn: result.npsn,
    });
  }

  if (method === 'POST' && subpath === '/logout') {
    store.revokeBearerToken(req.headers.get('authorization') || undefined);
    await persistPlatformStoreToBlobs();
    return jsonResponse({ ok: true });
  }

  // School Admin protected routes
  if (method === 'PATCH' && subpath === '/school-admin/credentials') {
    const session = requireSchoolAdmin(req);
    if (session instanceof Response) return session;
    const body = await readJsonBody(req);
    const result = store.resetSchoolAdminCredentials(
      session.schoolId!,
      {
        newUsername: typeof body.newUsername === 'string' ? body.newUsername : undefined,
        newPassword: String(body.newPassword || ''),
        newDisplayName: typeof body.newDisplayName === 'string' ? body.newDisplayName : undefined,
      },
      session.displayName,
      'school_admin'
    );
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('school_credentials_updated');
    return jsonResponse({ ok: true, school: result.school });
  }

  if (method === 'GET' && subpath === '/school-admin/pro') {
    const session = requireSchoolAdmin(req);
    if (session instanceof Response) return session;
    const result = store.getSchoolProOverview(session.schoolId!);
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    return jsonResponse({ ok: true, data: result.payload });
  }

  if (method === 'POST' && subpath === '/school-admin/pro/request') {
    const session = requireSchoolAdmin(req);
    if (session instanceof Response) return session;
    const body = await readJsonBody(req);
    const result = store.submitProUpgradeRequest(session.schoolId!, body, session.displayName);
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('pro_request_submitted');
    return jsonResponse({ ok: true, request: result.request, school: result.school }, 201);
  }

  // School Admin realtime support chat ("Hubungi Developer")
  if (method === 'GET' && subpath === '/school-admin/support-chat') {
    const session = requireSchoolAdmin(req);
    if (session instanceof Response) return session;
    const result = store.getSchoolSupportChat(session.schoolId!);
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    return jsonResponse({ ok: true, data: result.payload });
  }

  if (method === 'POST' && subpath === '/school-admin/support-chat/messages') {
    const session = requireSchoolAdmin(req);
    if (session instanceof Response) return session;
    const body = await readJsonBody(req);
    const result = store.sendSchoolSupportMessage(
      session.schoolId!,
      typeof body.body === 'string' ? body.body : '',
      session.displayName
    );
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('support_chat_updated');
    return jsonResponse({ ok: true, message: result.message, data: result.payload }, 201);
  }

  if (method === 'POST' && subpath === '/school-admin/support-chat/read') {
    const session = requireSchoolAdmin(req);
    if (session instanceof Response) return session;
    const result = store.markSchoolSupportRead(session.schoolId!);
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    if (result.changed) {
      await persistPlatformStoreToBlobs('support_chat_updated');
    }
    return jsonResponse({ ok: true });
  }

  const schoolDelMsgMatch = subpath.match(/^\/school-admin\/support-chat\/messages\/([^/]+)$/);
  if (method === 'DELETE' && schoolDelMsgMatch) {
    const session = requireSchoolAdmin(req);
    if (session instanceof Response) return session;
    const url = new URL(req.url);
    const body = await readJsonBody(req);
    const rawMode = url.searchParams.get('mode') || (typeof body.mode === 'string' ? body.mode : 'self');
    const mode = rawMode === 'everyone' ? 'everyone' : 'self';
    const result = store.deleteSchoolSupportMessage(
      session.schoolId!,
      decodeURIComponent(schoolDelMsgMatch[1]),
      mode
    );
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('support_chat_updated');
    return jsonResponse({ ok: true, data: result.payload });
  }

  if (method === 'DELETE' && subpath === '/school-admin/support-chat/messages') {
    const session = requireSchoolAdmin(req);
    if (session instanceof Response) return session;
    const url = new URL(req.url);
    const body = await readJsonBody(req);
    const rawMode = url.searchParams.get('mode') || (typeof body.mode === 'string' ? body.mode : 'self');
    const mode = rawMode === 'sent' ? 'sent' : 'self';
    const result = store.clearSchoolSupportMessages(session.schoolId!, mode);
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    if (result.deletedCount > 0) {
      await persistPlatformStoreToBlobs('support_chat_updated');
    }
    return jsonResponse({ ok: true, deletedCount: result.deletedCount, data: result.payload });
  }

  // Super Admin protected routes
  if (method === 'GET' && subpath === '/admin/overview') {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    return jsonResponse({ ok: true, overview: store.getSuperAdminOverview(session) });
  }

  if (method === 'GET' && subpath === '/admin/backup') {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const dateStamp = new Date().toISOString().slice(0, 10);
    return new Response(store.exportRegistryBackup(), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="cerdasexam-platform-backup-${dateStamp}.json"`,
      },
    });
  }

  if (method === 'POST' && subpath === '/admin/schools') {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const body = await readJsonBody(req);
    const result = store.registerSchool(body, {
      autoApproveBySuperAdmin: session.displayName,
    });
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('school_created');
    return jsonResponse({ ok: true, school: result.managedSchool }, 201);
  }

  const schoolStatusMatch = subpath.match(/^\/admin\/schools\/([^/]+)\/status$/);
  if (method === 'PATCH' && schoolStatusMatch) {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const body = await readJsonBody(req);
    const result = store.updateSchoolStatus(
      decodeURIComponent(schoolStatusMatch[1]),
      body.status as 'pending' | 'approved' | 'rejected' | 'suspended',
      session.displayName,
      {
        rejectionReason: typeof body.rejectionReason === 'string' ? body.rejectionReason : undefined,
        notes: typeof body.notes === 'string' ? body.notes : undefined,
        maxStudents: typeof body.maxStudents === 'number' ? body.maxStudents : undefined,
      }
    );
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('school_status_updated');
    return jsonResponse({ ok: true, school: result.school });
  }

  const resetPwdMatch = subpath.match(/^\/admin\/schools\/([^/]+)\/reset-password$/);
  if (method === 'POST' && resetPwdMatch) {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const body = await readJsonBody(req);
    const result = store.resetSchoolAdminCredentials(
      decodeURIComponent(resetPwdMatch[1]),
      {
        newUsername: typeof body.newUsername === 'string' ? body.newUsername : undefined,
        newPassword: String(body.newPassword || ''),
        newDisplayName: typeof body.newDisplayName === 'string' ? body.newDisplayName : undefined,
      },
      session.displayName,
      'super_admin'
    );
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('school_credentials_updated');
    return jsonResponse({ ok: true, school: result.school });
  }

  const schoolIdMatch = subpath.match(/^\/admin\/schools\/([^/]+)$/);
  if (schoolIdMatch) {
    const schoolId = decodeURIComponent(schoolIdMatch[1]);
    if (method === 'PATCH') {
      const session = requireSuperAdmin(req);
      if (session instanceof Response) return session;
      const body = await readJsonBody(req);
      const result = store.updateSchoolDetails(schoolId, body, session.displayName);
      if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
      await persistPlatformStoreToBlobs('school_details_updated');
      return jsonResponse({ ok: true, school: result.school });
    }
    if (method === 'DELETE') {
      const session = requireSuperAdmin(req);
      if (session instanceof Response) return session;
      const result = store.deleteSchool(schoolId, session.displayName);
      if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
      await persistPlatformStoreToBlobs('school_deleted');
      await emitPlatformLiveUpdate('support_chat_updated');
      return jsonResponse({ ok: true });
    }
  }

  const proReviewMatch = subpath.match(/^\/admin\/pro-requests\/([^/]+)$/);
  if (method === 'PATCH' && proReviewMatch) {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const body = await readJsonBody(req);
    const result = store.reviewProUpgradeRequest(
      decodeURIComponent(proReviewMatch[1]),
      body as {
        status: 'approved' | 'rejected' | 'cancelled';
        rejectionReason?: string;
        cancelReason?: string;
        durationMonths?: number;
        maxStudents?: number;
      },
      session.displayName
    );
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('pro_request_reviewed');
    if (result.supportMessage) {
      await emitPlatformLiveUpdate('support_chat_updated');
    }
    return jsonResponse({
      ok: true,
      request: result.request,
      school: result.school,
      supportMessage: result.supportMessage,
    });
  }

  if (method === 'DELETE' && proReviewMatch) {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const result = store.deleteProUpgradeRequest(
      decodeURIComponent(proReviewMatch[1]),
      session.displayName
    );
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('pro_request_deleted');
    return jsonResponse({ ok: true });
  }

  if (method === 'GET' && subpath === '/admin/support-chat') {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    return jsonResponse({ ok: true, data: store.getSuperAdminSupportInbox() });
  }

  const supportMsgMatch = subpath.match(/^\/admin\/support-chat\/([^/]+)\/messages$/);
  if (method === 'POST' && supportMsgMatch) {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const body = await readJsonBody(req);
    const result = store.sendSuperAdminSupportMessage(
      decodeURIComponent(supportMsgMatch[1]),
      typeof body.body === 'string' ? body.body : '',
      session.displayName
    );
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('support_chat_updated');
    return jsonResponse({ ok: true, message: result.message, data: result.inbox }, 201);
  }

  if (method === 'DELETE' && supportMsgMatch) {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const url = new URL(req.url);
    const body = await readJsonBody(req);
    const rawMode = url.searchParams.get('mode') || (typeof body.mode === 'string' ? body.mode : 'self');
    const mode = rawMode === 'everyone' ? 'everyone' : rawMode === 'sent' ? 'sent' : 'self';
    const result = store.clearSuperAdminSupportMessages(
      decodeURIComponent(supportMsgMatch[1]),
      mode
    );
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    if (result.deletedCount > 0) {
      await persistPlatformStoreToBlobs('support_chat_updated');
    }
    return jsonResponse({ ok: true, deletedCount: result.deletedCount, data: result.inbox });
  }

  const supportSingleDelMatch = subpath.match(
    /^\/admin\/support-chat\/([^/]+)\/messages\/([^/]+)$/
  );
  if (method === 'DELETE' && supportSingleDelMatch) {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const url = new URL(req.url);
    const body = await readJsonBody(req);
    const rawMode = url.searchParams.get('mode') || (typeof body.mode === 'string' ? body.mode : 'self');
    const mode = rawMode === 'everyone' ? 'everyone' : 'self';
    const result = store.deleteSuperAdminSupportMessage(
      decodeURIComponent(supportSingleDelMatch[1]),
      decodeURIComponent(supportSingleDelMatch[2]),
      mode
    );
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('support_chat_updated');
    return jsonResponse({ ok: true, data: result.inbox });
  }

  const supportReadMatch = subpath.match(/^\/admin\/support-chat\/([^/]+)\/read$/);
  if (method === 'POST' && supportReadMatch) {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const result = store.markSuperAdminSupportRead(decodeURIComponent(supportReadMatch[1]));
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    if (result.changed) {
      await persistPlatformStoreToBlobs('support_chat_updated');
    }
    return jsonResponse({ ok: true });
  }

  if (method === 'GET' && subpath === '/admin/data-monitor') {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    try {
      const autoRan = await runScheduledDataCleanupIfDue(store);
      if (autoRan) {
        await persistPlatformStoreToBlobs('data_monitor_cleaned');
      }
      const snapshot = await collectPlatformDataMonitorSnapshot(store, autoRan);
      return jsonResponse({ ok: true, snapshot });
    } catch (err) {
      console.error('[platform-api] data-monitor GET error:', err instanceof Error ? err.message : err);
      return jsonResponse(
        { ok: false, error: 'Gagal memuat statistik penggunaan kuota dan storage.' },
        500
      );
    }
  }

  if (method === 'POST' && subpath === '/admin/data-monitor/cleanup') {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const body = await readJsonBody(req);
    const categories = sanitizeCleanupCategoryList(body.categories);
    if (categories.length === 0) {
      return jsonResponse(
        { ok: false, error: 'Pilih minimal satu kategori data valid untuk dibersihkan.' },
        400
      );
    }
    const olderThanDays =
      typeof body.olderThanDays === 'number' && Number.isFinite(body.olderThanDays)
        ? Math.max(0, Math.min(365, Math.round(body.olderThanDays)))
        : 0;
    try {
      const result = await executeSelectiveDataCleanup(
        store,
        {
          categories,
          olderThanDays,
          trigger: 'manual',
        },
        session.displayName
      );
      await persistPlatformStoreToBlobs('data_monitor_cleaned');
      return jsonResponse({ ok: true, result });
    } catch (err) {
      console.error('[platform-api] data-monitor cleanup error:', err instanceof Error ? err.message : err);
      return jsonResponse(
        { ok: false, error: 'Gagal menjalankan pembersihan data terpilih.' },
        500
      );
    }
  }

  if (method === 'PUT' && subpath === '/admin/data-monitor/policy') {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const body = await readJsonBody(req);
    const retentionPolicy =
      body.retentionPolicy && typeof body.retentionPolicy === 'object'
        ? (body.retentionPolicy as Record<string, unknown>)
        : undefined;
    const limits =
      body.limits && typeof body.limits === 'object'
        ? (body.limits as Record<string, unknown>)
        : undefined;
    if (!retentionPolicy && !limits) {
      return jsonResponse(
        { ok: false, error: 'Tidak ada perubahan kebijakan atau batas kuota yang dikirim.' },
        400
      );
    }
    try {
      store.updateDataMonitorConfig({ retentionPolicy, limits }, session.displayName);
      await persistPlatformStoreToBlobs('platform_settings_updated');
      const snapshot = await collectPlatformDataMonitorSnapshot(store);
      return jsonResponse({ ok: true, snapshot });
    } catch (err) {
      console.error('[platform-api] data-monitor policy error:', err instanceof Error ? err.message : err);
      return jsonResponse(
        { ok: false, error: 'Gagal menyimpan kebijakan pembersihan & batas kuota.' },
        500
      );
    }
  }

  if (method === 'PATCH' && subpath === '/admin/settings') {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const body = await readJsonBody(req);
    const result = store.updateSettings(body, session.displayName);
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('platform_settings_updated');
    return jsonResponse({ ok: true, settings: result.settings });
  }

  if (method === 'POST' && subpath === '/admin/change-password') {
    const session = requireSuperAdmin(req);
    if (session instanceof Response) return session;
    const body = await readJsonBody(req);
    const result = store.changeSuperAdminPassword({
      currentPassword: String(body.currentPassword || ''),
      newUsername: typeof body.newUsername === 'string' ? body.newUsername : undefined,
      newPassword: String(body.newPassword || ''),
      newDisplayName: typeof body.newDisplayName === 'string' ? body.newDisplayName : undefined,
    });
    if (!result.ok) return jsonResponse({ ok: false, error: result.error }, result.status);
    await persistPlatformStoreToBlobs('super_admin_credentials_updated');
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ ok: false, error: 'Endpoint platform tidak ditemukan.' }, 404);
}
