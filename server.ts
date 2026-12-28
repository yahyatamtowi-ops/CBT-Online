import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  forwardToAppsScript,
  validateStrictAppsScriptUrl,
  type AppsScriptAction,
} from './src/utils/appsScriptProxy.ts';
import {
  gradeEssaysWithGemini,
  type EssayGradeRequestItem,
} from './src/utils/essayGradingServer.ts';
import { DEFAULT_SCHOOL_ID } from './src/utils/multiSchool.ts';
import { PlatformRegistryStore, type VerifiedBearerSession } from './src/utils/platformStore.ts';
import { verifySuperAdminGoogleIdToken } from './src/utils/googleIdTokenVerifier.ts';
import {
  deleteSchoolCBTSnapshot,
  readSchoolCBTSnapshot,
  sanitizeSchoolCbtId,
  writeSchoolCBTSnapshot,
} from './src/utils/schoolCbtStore.ts';
import {
  applyLiveEventToHubState,
  createEmptyLiveHubState,
  getDeltaEventsSince,
  isValidLiveEventPayload,
  normalizeLiveSchoolId,
  PLATFORM_LIVE_CHANNEL_ID,
  toLiveHubSnapshot,
  type LiveHubEventPayload,
  type LiveHubPersistedState,
} from './src/utils/liveHubStore.ts';
import {
  deleteHybridRecords,
  isPostgresConfigured,
  readSchoolSnapshotFromPostgres,
  selectHybridRecords,
  upsertHybridRecords,
  writeSchoolSnapshotToPostgres,
} from './src/db/postgresPool.ts';
import {
  isValidHybridCollection,
  sanitizeHybridRecordId,
  sanitizeHybridSchoolId,
  type HybridCollectionName,
  type HybridMutationInput,
} from './src/utils/hybridSync.ts';
import {
  collectPlatformDataMonitorSnapshot,
  executeSelectiveDataCleanup,
  runScheduledDataCleanupIfDue,
} from './src/utils/dataMonitorServer.ts';
import { sanitizeCleanupCategoryList } from './src/utils/dataMonitorLogic.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const PORT = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.use(express.json({ limit: '15mb' }));
  app.use('/sw.js', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    next();
  });

  // Seamless local parity for Netlify Function relative paths (`/.netlify/functions/...`)
  // so frontend code calling `/.netlify/functions/...` works identically on Netlify AND localhost:3000.
  app.use((req, _res, next) => {
    if (req.url.startsWith('/.netlify/functions/platform-api')) {
      req.url = req.url.replace(/^\/\.netlify\/functions\/platform-api/, '/api/platform');
    } else if (req.url.startsWith('/.netlify/functions/school-cbt')) {
      req.url = req.url.replace(/^\/\.netlify\/functions\/school-cbt/, '/api/school-cbt');
    } else if (req.url.startsWith('/.netlify/functions/live-events')) {
      req.url = req.url.replace(/^\/\.netlify\/functions\/live-events/, '/api/live-events');
    } else if (req.url.startsWith('/.netlify/functions/spreadsheet-sync')) {
      req.url = req.url.replace(/^\/\.netlify\/functions\/spreadsheet-sync/, '/api/spreadsheet-sync');
    } else if (req.url.startsWith('/.netlify/functions/auto-sync-status')) {
      req.url = req.url.replace(/^\/\.netlify\/functions\/auto-sync-status/, '/api/auto-sync-status');
    } else if (req.url.startsWith('/.netlify/functions/grade-essay')) {
      req.url = req.url.replace(/^\/\.netlify\/functions\/grade-essay/, '/api/grade-essay');
    }
    next();
  });

  // ---------------------------------------------------------------------------
  // Real-Time Live Proctoring & Platform Event Hub (SSE + Delta Poll + Snapshot)
  // Isolated per schoolId; `__platform__` relays global platform/theme/Pro updates.
  // ---------------------------------------------------------------------------
  interface SchoolLiveHub {
    sseClients: Set<express.Response>;
    state: LiveHubPersistedState;
  }

  const schoolLiveHubs = new Map<string, SchoolLiveHub>();

  const getSchoolLiveHub = (rawSchoolId: unknown): SchoolLiveHub => {
    const schoolId = normalizeLiveSchoolId(rawSchoolId);
    let hub = schoolLiveHubs.get(schoolId);
    if (!hub) {
      hub = {
        sseClients: new Set<express.Response>(),
        state: createEmptyLiveHubState(schoolId),
      };
      schoolLiveHubs.set(schoolId, hub);
    }
    return hub;
  };

  const broadcastToSchoolHub = (hub: SchoolLiveHub, seq: number, event: LiveHubEventPayload) => {
    if (hub.sseClients.size === 0) return;
    const frame = `id: ${seq}\ndata: ${JSON.stringify({ type: 'live_event', seq, event })}\n\n`;
    for (const client of hub.sseClients) {
      try {
        client.write(frame);
      } catch {
        hub.sseClients.delete(client);
      }
    }
  };

  const emitPlatformLiveEvent = (platformChange: string) => {
    const hub = getSchoolLiveHub(PLATFORM_LIVE_CHANNEL_ID);
    const event: LiveHubEventPayload = {
      eventId: `plat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      senderId: 'server-platform',
      sentAt: new Date().toISOString(),
      schoolId: PLATFORM_LIVE_CHANNEL_ID,
      kind: platformChange === 'support_chat_updated' ? 'support_chat_updated' : 'platform_updated',
      platformChange,
    };
    const applied = applyLiveEventToHubState(hub.state, event);
    hub.state = applied.state;
    if (applied.accepted) {
      broadcastToSchoolHub(hub, applied.seq, applied.scopedEvent);
    }
  };

  // ---------------------------------------------------------------------------
  // Multi-School Platform Registry & Auth API (Super Admin Pusat + Admin Sekolah)
  // ---------------------------------------------------------------------------
  const platformStore = new PlatformRegistryStore({
    dataFilePath: path.resolve(__dirname, '.data', 'platform-registry.json'),
  });

  const requireSuperAdmin = (
    req: express.Request,
    res: express.Response
  ): VerifiedBearerSession | null => {
    const session = platformStore.verifyBearerToken(req.headers.authorization);
    if (!session || session.role !== 'super_admin') {
      res.setHeader('Cache-Control', 'no-store');
      res.status(401).json({
        ok: false,
        error: 'Sesi Super Admin Pusat tidak valid atau telah berakhir. Silakan masuk kembali.',
      });
      return null;
    }
    return session;
  };

  const requireSchoolAdmin = (
    req: express.Request,
    res: express.Response
  ): VerifiedBearerSession | null => {
    const session = platformStore.verifyBearerToken(req.headers.authorization);
    if (!session || session.role !== 'school_admin' || !session.schoolId) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(401).json({
        ok: false,
        error: 'Sesi Admin Sekolah tidak valid atau telah berakhir. Silakan masuk kembali.',
      });
      return null;
    }
    return session;
  };

  app.get('/api/platform/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, ...platformStore.getPublicStatus() });
  });

  app.get('/api/platform/schools/public', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, schools: platformStore.listPublicSchools() });
  });

  app.get('/api/platform/schools/lookup/:identifier', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const identifier = String(req.params.identifier || '').trim();
    const school = platformStore.findPublicSchoolBySlugOrNpsn(identifier);
    if (!school) {
      res.status(404).json({
        ok: false,
        error: 'Sekolah tidak ditemukan. Pastikan NPSN atau kode portal sekolah sudah benar.',
      });
      return;
    }
    res.json({ ok: true, school });
  });

  app.post('/api/platform/schools/register', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = platformStore.registerSchool(req.body || {});
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('school_registered');
    res.status(201).json({ ok: true, school: result.school });
  });

  app.post('/api/platform/bootstrap', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body || {}) as {
      username?: string;
      password?: string;
      displayName?: string;
    };
    const result = platformStore.bootstrapSuperAdmin({
      username: body.username || '',
      password: body.password || '',
      displayName: body.displayName,
    });
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.status(201).json({
      ok: true,
      session: {
        token: result.session.token,
        username: result.session.username,
        displayName: result.session.displayName,
        envManaged: false,
      },
    });
  });

  app.post('/api/platform/super-admin/login', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body || {}) as { username?: string; password?: string };
    const result = platformStore.loginSuperAdmin({
      username: body.username || '',
      password: body.password || '',
    });
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    const status = platformStore.getPublicStatus();
    res.json({
      ok: true,
      session: {
        token: result.session.token,
        username: result.session.username,
        displayName: result.session.displayName,
        authProvider: 'password',
        envManaged: status.superAdminEnvManaged,
      },
    });
  });

  app.post('/api/platform/super-admin/google-login', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body || {}) as { idToken?: unknown };
    const idToken = typeof body.idToken === 'string' ? body.idToken : '';
    const verified = await verifySuperAdminGoogleIdToken(idToken);
    if (!verified.ok) {
      res.status(verified.status).json({ ok: false, error: verified.error });
      return;
    }
    const result = platformStore.loginSuperAdminWithGoogle({
      email: verified.identity.email,
      displayName: verified.identity.displayName,
      photoUrl: verified.identity.photoUrl,
    });
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({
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
  });

  app.post('/api/platform/school-admin/login', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body || {}) as {
      schoolIdentifier?: string;
      username?: string;
      password?: string;
    };
    const result = platformStore.loginSchoolAdmin({
      schoolIdentifier: body.schoolIdentifier || '',
      username: body.username || '',
      password: body.password || '',
    });
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({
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
  });

  // Rate-limited self-service School Admin password recovery (Username + NPSN)
  const forgotPwdRateMap = new Map<string, { count: number; resetAt: number }>();
  app.post('/api/platform/school-admin/forgot-password', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ip = String(req.headers['x-forwarded-for'] || req.ip || 'local')
      .split(',')[0]
      .trim();
    const now = Date.now();
    const bucket = forgotPwdRateMap.get(ip);
    if (bucket && bucket.resetAt > now && bucket.count >= 8) {
      res.status(429).json({
        ok: false,
        error: 'Terlalu banyak percobaan pemulihan password. Silakan coba lagi dalam beberapa menit.',
      });
      return;
    }
    if (!bucket || bucket.resetAt <= now) {
      forgotPwdRateMap.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    } else {
      bucket.count += 1;
    }

    const body = (req.body || {}) as {
      username?: string;
      npsn?: string;
      newPassword?: string;
    };
    const result = platformStore.recoverSchoolAdminPassword({
      username: body.username || '',
      npsn: body.npsn || '',
      newPassword: body.newPassword || '',
    });
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('school_credentials_updated');
    res.json({
      ok: true,
      schoolName: result.schoolName,
      username: result.username,
      npsn: result.npsn,
    });
  });

  app.post('/api/platform/logout', (req, res) => {
    platformStore.revokeBearerToken(req.headers.authorization);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  // Protected School Admin credential update (syncs password/username changes to server scrypt store)
  app.patch('/api/platform/school-admin/credentials', (req, res) => {
    const session = requireSchoolAdmin(req, res);
    if (!session || !session.schoolId) return;
    const body = (req.body || {}) as {
      newUsername?: string;
      newPassword?: string;
      newDisplayName?: string;
    };
    const result = platformStore.resetSchoolAdminCredentials(
      session.schoolId,
      {
        newUsername: body.newUsername,
        newPassword: body.newPassword || '',
        newDisplayName: body.newDisplayName,
      },
      session.displayName,
      'school_admin'
    );
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, school: result.school });
  });

  // Protected School Admin Mode Pro overview & upgrade request submission
  app.get('/api/platform/school-admin/pro', (req, res) => {
    const session = requireSchoolAdmin(req, res);
    if (!session || !session.schoolId) return;
    const result = platformStore.getSchoolProOverview(session.schoolId);
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, data: result.payload });
  });

  app.post('/api/platform/school-admin/pro/request', (req, res) => {
    const session = requireSchoolAdmin(req, res);
    if (!session || !session.schoolId) return;
    const result = platformStore.submitProUpgradeRequest(
      session.schoolId,
      req.body || {},
      session.displayName
    );
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('pro_request_submitted');
    res.status(201).json({ ok: true, request: result.request, school: result.school });
  });

  // Protected School Admin realtime support chat ("Hubungi Developer")
  app.get('/api/platform/school-admin/support-chat', (req, res) => {
    const session = requireSchoolAdmin(req, res);
    if (!session || !session.schoolId) return;
    const result = platformStore.getSchoolSupportChat(session.schoolId);
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, data: result.payload });
  });

  app.post('/api/platform/school-admin/support-chat/messages', (req, res) => {
    const session = requireSchoolAdmin(req, res);
    if (!session || !session.schoolId) return;
    const bodyText = typeof req.body?.body === 'string' ? req.body.body : '';
    const result = platformStore.sendSchoolSupportMessage(
      session.schoolId,
      bodyText,
      session.displayName
    );
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('support_chat_updated');
    res.status(201).json({ ok: true, message: result.message, data: result.payload });
  });

  app.post('/api/platform/school-admin/support-chat/read', (req, res) => {
    const session = requireSchoolAdmin(req, res);
    if (!session || !session.schoolId) return;
    const result = platformStore.markSchoolSupportRead(session.schoolId);
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    if (result.changed) emitPlatformLiveEvent('support_chat_updated');
    res.json({ ok: true });
  });

  app.delete('/api/platform/school-admin/support-chat/messages/:messageId', (req, res) => {
    const session = requireSchoolAdmin(req, res);
    if (!session || !session.schoolId) return;
    const rawMode =
      typeof req.query.mode === 'string'
        ? req.query.mode
        : typeof req.body?.mode === 'string'
          ? req.body.mode
          : 'self';
    const mode = rawMode === 'everyone' ? 'everyone' : 'self';
    const result = platformStore.deleteSchoolSupportMessage(
      session.schoolId,
      req.params.messageId,
      mode
    );
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('support_chat_updated');
    res.json({ ok: true, data: result.payload });
  });

  app.delete('/api/platform/school-admin/support-chat/messages', (req, res) => {
    const session = requireSchoolAdmin(req, res);
    if (!session || !session.schoolId) return;
    const rawMode =
      typeof req.query.mode === 'string'
        ? req.query.mode
        : typeof req.body?.mode === 'string'
          ? req.body.mode
          : 'self';
    const mode = rawMode === 'sent' ? 'sent' : 'self';
    const result = platformStore.clearSchoolSupportMessages(session.schoolId, mode);
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    if (result.deletedCount > 0) emitPlatformLiveEvent('support_chat_updated');
    res.json({ ok: true, deletedCount: result.deletedCount, data: result.payload });
  });

  // Protected Super Admin Pusat (Master Admin) endpoints
  app.get('/api/platform/admin/overview', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, overview: platformStore.getSuperAdminOverview(session) });
  });

  app.patch('/api/platform/admin/pro-requests/:id', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const result = platformStore.reviewProUpgradeRequest(
      req.params.id,
      req.body || {},
      session.displayName
    );
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('pro_request_reviewed');
    if (result.supportMessage) {
      emitPlatformLiveEvent('support_chat_updated');
    }
    res.json({
      ok: true,
      request: result.request,
      school: result.school,
      supportMessage: result.supportMessage,
    });
  });

  app.delete('/api/platform/admin/pro-requests/:id', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const result = platformStore.deleteProUpgradeRequest(req.params.id, session.displayName);
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('pro_request_deleted');
    res.json({ ok: true });
  });

  app.get('/api/platform/admin/backup', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const backupJson = platformStore.exportRegistryBackup();
    const dateStamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="cerdasexam-platform-backup-${dateStamp}.json"`
    );
    res.send(backupJson);
  });

  app.post('/api/platform/admin/schools', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const result = platformStore.registerSchool(req.body || {}, {
      autoApproveBySuperAdmin: session.displayName,
    });
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('school_created');
    res.status(201).json({ ok: true, school: result.managedSchool });
  });

  app.patch('/api/platform/admin/schools/:id/status', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const body = (req.body || {}) as {
      status?: 'pending' | 'approved' | 'rejected' | 'suspended';
      rejectionReason?: string;
      notes?: string;
      maxStudents?: number;
    };
    const result = platformStore.updateSchoolStatus(
      req.params.id,
      body.status as 'pending' | 'approved' | 'rejected' | 'suspended',
      session.displayName,
      {
        rejectionReason: body.rejectionReason,
        notes: body.notes,
        maxStudents: body.maxStudents,
      }
    );
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('school_status_updated');
    res.json({ ok: true, school: result.school });
  });

  app.patch('/api/platform/admin/schools/:id', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const result = platformStore.updateSchoolDetails(
      req.params.id,
      req.body || {},
      session.displayName
    );
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('school_details_updated');
    res.json({ ok: true, school: result.school });
  });

  app.post('/api/platform/admin/schools/:id/reset-password', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const body = (req.body || {}) as {
      newUsername?: string;
      newPassword?: string;
      newDisplayName?: string;
    };
    const result = platformStore.resetSchoolAdminCredentials(
      req.params.id,
      {
        newUsername: body.newUsername,
        newPassword: body.newPassword || '',
        newDisplayName: body.newDisplayName,
      },
      session.displayName,
      'super_admin'
    );
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, school: result.school });
  });

  app.delete('/api/platform/admin/schools/:id', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const result = platformStore.deleteSchool(req.params.id, session.displayName);
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    try {
      deleteSchoolCBTSnapshot(req.params.id);
    } catch {
      // Non-fatal if snapshot file does not exist
    }
    emitPlatformLiveEvent('school_deleted');
    emitPlatformLiveEvent('support_chat_updated');
    res.json({ ok: true });
  });

  app.patch('/api/platform/admin/settings', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const result = platformStore.updateSettings(req.body || {}, session.displayName);
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('platform_settings_updated');
    res.json({ ok: true, settings: result.settings });
  });

  app.post('/api/platform/admin/change-password', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const body = (req.body || {}) as {
      currentPassword?: string;
      newUsername?: string;
      newPassword?: string;
      newDisplayName?: string;
    };
    const result = platformStore.changeSuperAdminPassword({
      currentPassword: body.currentPassword || '',
      newUsername: body.newUsername,
      newPassword: body.newPassword || '',
      newDisplayName: body.newDisplayName,
    });
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('super_admin_credentials_updated');
    res.json({ ok: true });
  });

  // Protected Super Admin realtime support chat ("Pengaduan Pelanggan")
  app.get('/api/platform/admin/support-chat', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, data: platformStore.getSuperAdminSupportInbox() });
  });

  app.post('/api/platform/admin/support-chat/:schoolId/messages', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const bodyText = typeof req.body?.body === 'string' ? req.body.body : '';
    const result = platformStore.sendSuperAdminSupportMessage(
      req.params.schoolId,
      bodyText,
      session.displayName
    );
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('support_chat_updated');
    res.status(201).json({ ok: true, message: result.message, data: result.inbox });
  });

  app.post('/api/platform/admin/support-chat/:schoolId/read', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const result = platformStore.markSuperAdminSupportRead(req.params.schoolId);
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    if (result.changed) emitPlatformLiveEvent('support_chat_updated');
    res.json({ ok: true });
  });

  app.delete('/api/platform/admin/support-chat/:schoolId/messages/:messageId', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const rawMode =
      typeof req.query.mode === 'string'
        ? req.query.mode
        : typeof req.body?.mode === 'string'
          ? req.body.mode
          : 'self';
    const mode = rawMode === 'everyone' ? 'everyone' : 'self';
    const result = platformStore.deleteSuperAdminSupportMessage(
      req.params.schoolId,
      req.params.messageId,
      mode
    );
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    emitPlatformLiveEvent('support_chat_updated');
    res.json({ ok: true, data: result.inbox });
  });

  app.delete('/api/platform/admin/support-chat/:schoolId/messages', (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    const rawMode =
      typeof req.query.mode === 'string'
        ? req.query.mode
        : typeof req.body?.mode === 'string'
          ? req.body.mode
          : 'self';
    const mode = rawMode === 'everyone' ? 'everyone' : rawMode === 'sent' ? 'sent' : 'self';
    const result = platformStore.clearSuperAdminSupportMessages(req.params.schoolId, mode);
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    if (result.deletedCount > 0) emitPlatformLiveEvent('support_chat_updated');
    res.json({ ok: true, deletedCount: result.deletedCount, data: result.inbox });
  });

  // ---------------------------------------------------------------------------
  // Pantau Data (Quota & Storage Monitor: Firebase, Google Cloud SQL, Neon)
  // + Reset Data Selektif + Pembersihan Berkala Otomatis (Super Admin Only)
  // ---------------------------------------------------------------------------
  app.get('/api/platform/admin/data-monitor', async (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    res.setHeader('Cache-Control', 'no-store');
    try {
      const autoRan = await runScheduledDataCleanupIfDue(platformStore);
      if (autoRan) {
        emitPlatformLiveEvent('data_monitor_cleaned');
      }
      const snapshot = await collectPlatformDataMonitorSnapshot(platformStore, autoRan);
      res.json({ ok: true, snapshot });
    } catch (err) {
      console.error('[data-monitor] GET error:', err instanceof Error ? err.message : err);
      res.status(500).json({
        ok: false,
        error: 'Gagal memuat statistik penggunaan kuota dan storage.',
      });
    }
  });

  app.post('/api/platform/admin/data-monitor/cleanup', async (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    res.setHeader('Cache-Control', 'no-store');
    const categories = sanitizeCleanupCategoryList(req.body?.categories);
    if (categories.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'Pilih minimal satu kategori data valid untuk dibersihkan.',
      });
      return;
    }
    const olderThanDays =
      typeof req.body?.olderThanDays === 'number' && Number.isFinite(req.body.olderThanDays)
        ? Math.max(0, Math.min(365, Math.round(req.body.olderThanDays)))
        : 0;
    try {
      const result = await executeSelectiveDataCleanup(
        platformStore,
        {
          categories,
          olderThanDays,
          trigger: 'manual',
        },
        session.displayName
      );
      // Keep in-memory live hub cache consistent after cleanup
      if (
        categories.includes('live_events_cache') ||
        categories.includes('violation_logs') ||
        categories.includes('toilet_requests')
      ) {
        for (const [hubId, hub] of schoolLiveHubs.entries()) {
          if (categories.includes('live_events_cache')) {
            hub.state.recentEvents = [];
            hub.state.deletedAttemptIds = [];
            hub.state.deletedAttemptKeys = {};
          }
          if (hubId !== PLATFORM_LIVE_CHANNEL_ID) {
            if (categories.includes('violation_logs') && olderThanDays <= 0) {
              hub.state.violations = [];
            }
            if (categories.includes('toilet_requests') && olderThanDays <= 0) {
              hub.state.toiletRequests = [];
            }
          }
          hub.state.updatedAt = Date.now();
        }
      }
      emitPlatformLiveEvent('data_monitor_cleaned');
      res.json({ ok: true, result });
    } catch (err) {
      console.error('[data-monitor] cleanup error:', err instanceof Error ? err.message : err);
      res.status(500).json({
        ok: false,
        error: 'Gagal menjalankan pembersihan data terpilih.',
      });
    }
  });

  app.put('/api/platform/admin/data-monitor/policy', async (req, res) => {
    const session = requireSuperAdmin(req, res);
    if (!session) return;
    res.setHeader('Cache-Control', 'no-store');
    try {
      const retentionPolicy =
        req.body?.retentionPolicy && typeof req.body.retentionPolicy === 'object'
          ? req.body.retentionPolicy
          : undefined;
      const limits =
        req.body?.limits && typeof req.body.limits === 'object'
          ? req.body.limits
          : undefined;
      if (!retentionPolicy && !limits) {
        res.status(400).json({
          ok: false,
          error: 'Tidak ada perubahan kebijakan atau batas kuota yang dikirim.',
        });
        return;
      }
      platformStore.updateDataMonitorConfig({ retentionPolicy, limits }, session.displayName);
      emitPlatformLiveEvent('platform_settings_updated');
      const snapshot = await collectPlatformDataMonitorSnapshot(platformStore);
      res.json({ ok: true, snapshot });
    } catch (err) {
      console.error('[data-monitor] policy update error:', err instanceof Error ? err.message : err);
      res.status(500).json({
        ok: false,
        error: 'Gagal menyimpan kebijakan pembersihan & batas kuota.',
      });
    }
  });

  app.get('/api/live-events', (req, res) => {
    const schoolId = normalizeLiveSchoolId(req.query.schoolId);
    const hub = getSchoolLiveHub(schoolId);
    const headerLastId = Number(req.headers['last-event-id'] || '0');
    const querySince = Number(req.query.sinceSeq || '0');
    const sinceSeq =
      Number.isFinite(headerLastId) && headerLastId > 0
        ? Math.floor(headerLastId)
        : Number.isFinite(querySince) && querySince > 0
          ? Math.floor(querySince)
          : 0;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(
      `data: ${JSON.stringify({
        type: 'connected',
        mode: 'persistent_sse',
        schoolId,
        seq: hub.state.seq,
        ts: Date.now(),
      })}\n\n`
    );

    if (sinceSeq > 0 && sinceSeq < hub.state.seq) {
      const missed = getDeltaEventsSince(hub.state, sinceSeq);
      for (const item of missed.events) {
        res.write(
          `id: ${item.seq}\ndata: ${JSON.stringify({
            type: 'live_event',
            seq: item.seq,
            event: item.event,
          })}\n\n`
        );
      }
    }

    hub.sseClients.add(res);

    const keepalive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepalive);
        hub.sseClients.delete(res);
      }
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepalive);
      hub.sseClients.delete(res);
    });
  });

  app.get('/api/live-events/snapshot', (req, res) => {
    const schoolId = normalizeLiveSchoolId(req.query.schoolId);
    const hub = getSchoolLiveHub(schoolId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      schoolId,
      seq: hub.state.seq,
      snapshot: toLiveHubSnapshot(hub.state),
    });
  });

  app.get('/api/live-events/poll', (req, res) => {
    const schoolId = normalizeLiveSchoolId(req.query.schoolId);
    const hub = getSchoolLiveHub(schoolId);
    const sinceRaw = Number(req.query.sinceSeq || '0');
    const sinceSeq = Number.isFinite(sinceRaw) && sinceRaw > 0 ? Math.floor(sinceRaw) : 0;
    const delta = getDeltaEventsSince(hub.state, sinceSeq);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      schoolId,
      seq: delta.seq,
      events: delta.events,
      resetRequired: delta.resetRequired,
      snapshot: delta.resetRequired ? toLiveHubSnapshot(hub.state) : undefined,
    });
  });

  app.post('/api/live-events', (req, res) => {
    const rawEvent = req.body;
    if (!isValidLiveEventPayload(rawEvent)) {
      res.status(400).json({ ok: false, error: 'Payload live event tidak valid.' });
      return;
    }

    const schoolId = normalizeLiveSchoolId(rawEvent.schoolId || req.query.schoolId);
    const hub = getSchoolLiveHub(schoolId);
    const applied = applyLiveEventToHubState(hub.state, { ...rawEvent, schoolId });
    hub.state = applied.state;

    if (applied.accepted) {
      broadcastToSchoolHub(hub, applied.seq, applied.scopedEvent);
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      schoolId,
      seq: applied.seq,
      accepted: applied.accepted,
      delivered: hub.sseClients.size,
    });
  });

  // ---------------------------------------------------------------------------
  // Hybrid Cloud SQL PostgreSQL Real-Time Sync Endpoint
  // Handles SELECT (full + ?since=<timestamp> delta), INSERT/UPSERT, UPDATE, DELETE
  // Mounted on both `/.netlify/functions/hybrid-sync` and `/api/hybrid-sync`.
  // ---------------------------------------------------------------------------
  const normalizeExpressUpserts = (body: Record<string, unknown>): HybridMutationInput[] => {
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
      out.push({ collection: obj.collection, recordId, payload });
    }
    return out;
  };

  const normalizeExpressDeletes = (
    body: Record<string, unknown> | null,
    query: express.Request['query'],
    allowSingleRecordBody: boolean
  ): Array<{ collection: HybridCollectionName; recordId: string }> => {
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
      const qCol = typeof query.collection === 'string' ? query.collection : '';
      const qId = typeof query.recordId === 'string' ? query.recordId : '';
      if (isValidHybridCollection(qCol)) {
        const recordId = sanitizeHybridRecordId(qId);
        if (recordId) out.push({ collection: qCol, recordId });
      }
    }
    return out;
  };

  const handleHybridSyncGet: express.RequestHandler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      const schoolId = sanitizeHybridSchoolId(req.query.schoolId || DEFAULT_SCHOOL_ID);
      if (!schoolId) {
        res.status(400).json({ ok: false, error: 'Parameter schoolId tidak valid.' });
        return;
      }
      const sinceParam = typeof req.query.since === 'string' ? req.query.since : null;
      const rawCollection = typeof req.query.collection === 'string' ? req.query.collection : null;
      const collectionFilter = isValidHybridCollection(rawCollection) ? rawCollection : null;

      const result = await selectHybridRecords(schoolId, sinceParam, collectionFilter);
      res.json({
        ok: true,
        storage: result.storage,
        mode: result.mode,
        schoolId,
        serverTime: result.serverTime,
        records: result.records,
        deletedRecords: result.deletedRecords,
      });
    } catch (err) {
      console.error('[hybrid-sync GET] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'Gagal memuat data sinkronisasi database.' });
    }
  };

  const handleHybridSyncWrite: express.RequestHandler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      const body =
        req.body && typeof req.body === 'object' && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : null;
      if (!body) {
        res.status(400).json({ ok: false, error: 'Body JSON tidak valid.' });
        return;
      }
      const schoolId = sanitizeHybridSchoolId(
        body.schoolId ?? req.query.schoolId ?? DEFAULT_SCHOOL_ID
      );
      if (!schoolId) {
        res.status(400).json({ ok: false, error: 'Parameter schoolId tidak valid.' });
        return;
      }
      const upserts = normalizeExpressUpserts(body);
      const deletes = normalizeExpressDeletes(body, req.query, false);
      if (upserts.length === 0 && deletes.length === 0) {
        res.status(400).json({ ok: false, error: 'Tidak ada data valid untuk disimpan.' });
        return;
      }

      let serverTime = new Date().toISOString();
      let storage: 'postgres' | 'local_fallback' = 'local_fallback';
      let upsertedCount = 0;
      let deletedCount = 0;

      if (upserts.length > 0) {
        const upRes = await upsertHybridRecords(schoolId, upserts);
        serverTime = upRes.serverTime;
        storage = upRes.storage;
        upsertedCount = upRes.upsertedCount;
      }
      if (deletes.length > 0) {
        const delRes = await deleteHybridRecords(schoolId, deletes);
        serverTime = delRes.serverTime;
        storage = delRes.storage;
        deletedCount = delRes.deletedCount;
      }

      res.json({
        ok: true,
        storage,
        schoolId,
        serverTime,
        upsertedCount,
        deletedCount,
      });
    } catch (err) {
      console.error('[hybrid-sync WRITE] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'Gagal menyimpan data ke database.' });
    }
  };

  const handleHybridSyncDelete: express.RequestHandler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      const body =
        req.body && typeof req.body === 'object' && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : null;
      const schoolId = sanitizeHybridSchoolId(
        body?.schoolId ?? req.query.schoolId ?? DEFAULT_SCHOOL_ID
      );
      if (!schoolId) {
        res.status(400).json({ ok: false, error: 'Parameter schoolId tidak valid.' });
        return;
      }
      const targets = normalizeExpressDeletes(body, req.query, true);
      if (targets.length === 0) {
        res.status(400).json({ ok: false, error: 'Target penghapusan tidak valid.' });
        return;
      }
      const delRes = await deleteHybridRecords(schoolId, targets);
      res.json({
        ok: true,
        storage: delRes.storage,
        schoolId,
        serverTime: delRes.serverTime,
        deletedCount: delRes.deletedCount,
      });
    } catch (err) {
      console.error('[hybrid-sync DELETE] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'Gagal menghapus data dari database.' });
    }
  };

  for (const hybridPath of ['/.netlify/functions/hybrid-sync', '/api/hybrid-sync']) {
    app.get(hybridPath, handleHybridSyncGet);
    app.post(hybridPath, handleHybridSyncWrite);
    app.put(hybridPath, handleHybridSyncWrite);
    app.patch(hybridPath, handleHybridSyncWrite);
    app.delete(hybridPath, handleHybridSyncDelete);
  }

  // ---------------------------------------------------------------------------
  // Tenant-Isolated School CBT Content & Progress Persistence (/api/school-cbt/:schoolId)
  // Guarantees teacher-authored packages & questions sync reliably across student devices.
  // ---------------------------------------------------------------------------
  app.get('/api/school-cbt/:schoolId', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const safeId = sanitizeSchoolCbtId(req.params.schoolId || '');
    if (!safeId) {
      res.status(400).json({ ok: false, error: 'ID sekolah tidak valid.' });
      return;
    }
    if (isPostgresConfigured()) {
      try {
        const pgSnap = await readSchoolSnapshotFromPostgres(safeId);
        if (pgSnap) {
          res.json({ ok: true, found: true, snapshot: pgSnap });
          return;
        }
      } catch (err) {
        console.error('[school-cbt GET] Cloud SQL error:', err instanceof Error ? err.message : err);
      }
    }
    const snapshot = readSchoolCBTSnapshot(safeId);
    if (!snapshot) {
      res.json({ ok: true, found: false, snapshot: null });
      return;
    }
    res.json({ ok: true, found: true, snapshot });
  });

  app.put('/api/school-cbt/:schoolId', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const safeId = sanitizeSchoolCbtId(req.params.schoolId || '');
    if (!safeId) {
      res.status(400).json({ ok: false, error: 'ID sekolah tidak valid.' });
      return;
    }
    const body = (req.body || {}) as {
      data?: Record<string, unknown>;
      forceOverwrite?: boolean;
      clientUpdatedAt?: number;
    };
    const payloadData =
      body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : null;
    if (!payloadData) {
      res.status(400).json({ ok: false, error: 'Payload data CBT sekolah tidak valid.' });
      return;
    }

    let saved = writeSchoolCBTSnapshot(safeId, payloadData, {
      forceOverwrite: Boolean(body.forceOverwrite),
      clientUpdatedAt: typeof body.clientUpdatedAt === 'number' ? body.clientUpdatedAt : undefined,
    });
    if (isPostgresConfigured()) {
      try {
        const pgSaved = await writeSchoolSnapshotToPostgres(safeId, payloadData);
        if (pgSaved) {
          saved = {
            schoolId: pgSaved.schoolId,
            updatedAt: pgSaved.updatedAt,
            version: pgSaved.version,
            data: payloadData,
          };
        }
      } catch (err) {
        console.error('[school-cbt PUT] Cloud SQL error:', err instanceof Error ? err.message : err);
      }
    }
    if (!saved) {
      res.status(500).json({ ok: false, error: 'Gagal menyimpan snapshot CBT sekolah.' });
      return;
    }

    // Notify connected SSE & delta-poll clients for this school so student browsers immediately pull new questions
    const hub = getSchoolLiveHub(safeId);
    const broadcastApplied = applyLiveEventToHubState(hub.state, {
      eventId: `cbt-sync-${saved.updatedAt}-${saved.version}`,
      senderId: 'server-cbt-store',
      sentAt: new Date(saved.updatedAt).toISOString(),
      schoolId: safeId,
      kind: 'cbt_content_updated',
    });
    hub.state = broadcastApplied.state;
    if (broadcastApplied.accepted) {
      broadcastToSchoolHub(hub, broadcastApplied.seq, broadcastApplied.scopedEvent);
    }

    res.json({
      ok: true,
      schoolId: saved.schoolId,
      updatedAt: saved.updatedAt,
      version: saved.version,
    });
  });

  // Reports whether server/Netlify environment variables are pre-configured for zero-touch sync.
  // Never exposes secret values.
  app.get('/api/auto-sync-status', (_req, res) => {
    const rawWebAppUrl = (
      process.env.APPS_SCRIPT_WEBAPP_URL ||
      process.env.VITE_APPS_SCRIPT_WEBAPP_URL ||
      ''
    ).trim();
    const rawSpreadsheetUrl = (
      process.env.SPREADSHEET_URL ||
      process.env.VITE_SPREADSHEET_URL ||
      ''
    ).trim();
    const rawSpreadsheetId = (
      process.env.SPREADSHEET_ID ||
      process.env.VITE_SPREADSHEET_ID ||
      ''
    ).trim();
    const hasSecret = Boolean(
      (process.env.APPS_SCRIPT_SYNC_SECRET || process.env.VITE_APPS_SCRIPT_SYNC_SECRET || '').trim()
    );
    const validUrl = rawWebAppUrl ? validateStrictAppsScriptUrl(rawWebAppUrl).ok : false;

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      serverConfigured: validUrl,
      hasWebAppUrl: validUrl,
      hasSecret,
      spreadsheetUrl: rawSpreadsheetUrl,
      spreadsheetId: rawSpreadsheetId,
    });
  });

  // Server-side semantic essay grading using Gemini (never exposes API key to client)
  app.post('/api/grade-essay', async (req, res) => {
    const body = req.body as { items?: EssayGradeRequestItem[] } | null;
    if (!body || !Array.isArray(body.items)) {
      res.status(400).json({ ok: false, error: 'Daftar soal esai tidak ditemukan.' });
      return;
    }

    const result = await gradeEssaysWithGemini(body.items);
    res.status(result.httpStatus).json({
      ok: result.ok,
      grades: result.grades,
      error: result.error,
    });
  });

  // Server-side proxy for Google Apps Script Web App sync.
  // Eliminates browser/iframe CORS & 302 redirect "Failed to fetch" issues
  // while strictly allowlisting Google Apps Script hosts and diagnosing HTML errors.
  app.post('/api/spreadsheet-sync', async (req, res) => {
    const body = req.body as {
      webAppUrl?: unknown;
      action?: unknown;
      secret?: unknown;
      database?: unknown;
    } | null;

    if (!body || typeof body !== 'object') {
      res.status(400).json({ ok: false, error: 'Permintaan tidak valid.' });
      return;
    }

    const envWebAppUrl = (
      process.env.APPS_SCRIPT_WEBAPP_URL ||
      process.env.VITE_APPS_SCRIPT_WEBAPP_URL ||
      ''
    ).trim();
    const envSecret = (
      process.env.APPS_SCRIPT_SYNC_SECRET ||
      process.env.VITE_APPS_SCRIPT_SYNC_SECRET ||
      ''
    ).trim();

    const webAppUrl =
      (typeof body.webAppUrl === 'string' ? body.webAppUrl.trim() : '') || envWebAppUrl;
    const action = body.action as AppsScriptAction;
    const secret =
      (typeof body.secret === 'string' ? body.secret.trim() : '') || envSecret;

    const result = await forwardToAppsScript({
      webAppUrl,
      action,
      secret,
      database: body.database,
    });

    res.status(result.httpStatus).json(result.body);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        watch: hmrDisabled
          ? null
          : {
              ignored: ['**/.data/**', '**/.playwright-cli/**'],
            },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Periodic background check (every 15 minutes) for optional scheduled data cleanup
  const cleanupTimer = setInterval(() => {
    void runScheduledDataCleanupIfDue(platformStore)
      .then((ran) => {
        if (ran) {
          console.log(
            `[data-monitor] Scheduled cleanup completed: ${ran.totalDeletedItems} items (${ran.freedBytes} bytes)`
          );
          emitPlatformLiveEvent('data_monitor_cleaned');
        }
      })
      .catch((err) => {
        console.error(
          '[data-monitor] Scheduled cleanup failed:',
          err instanceof Error ? err.message : err
        );
      });
  }, 15 * 60 * 1000);
  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`CerdasExam CBT server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
