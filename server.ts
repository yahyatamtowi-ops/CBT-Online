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
  readSchoolCBTSnapshot,
  sanitizeSchoolCbtId,
  writeSchoolCBTSnapshot,
} from './src/utils/schoolCbtStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const PORT = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.use(express.json({ limit: '15mb' }));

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
    res.status(201).json({ ok: true, request: result.request, school: result.school });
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
    res.json({ ok: true, request: result.request, school: result.school });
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
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Real-Time Live Proctoring Event Hub (SSE + Buffered Snapshot)
  // Isolated per schoolId so multi-school exam monitoring never leaks across tenants.
  // ---------------------------------------------------------------------------
  interface LiveHubEvent {
    eventId: string;
    senderId: string;
    sentAt: string;
    schoolId?: string;
    kind: string;
    violation?: Record<string, unknown> & { id?: string };
    toiletRequest?: Record<string, unknown> & { id?: string };
    attempt?: Record<string, unknown> & { id?: string };
    deletedAttemptId?: string;
    deletedAttemptKey?: string;
    clearedAt?: string;
  }

  interface SchoolLiveHub {
    sseClients: Set<express.Response>;
    liveViolations: Map<string, Record<string, unknown>>;
    liveToiletRequests: Map<string, Record<string, unknown>>;
    liveAttempts: Map<string, Record<string, unknown>>;
    liveDeletedAttemptIds: Set<string>;
    liveDeletedAttemptKeys: Map<string, string>;
    liveAttemptsClearedAt: string | null;
  }

  const schoolLiveHubs = new Map<string, SchoolLiveHub>();

  const normalizeHubSchoolId = (raw: unknown): string => {
    const clean = typeof raw === 'string' ? raw.trim() : '';
    return clean && clean.length <= 120 ? clean : DEFAULT_SCHOOL_ID;
  };

  const getSchoolLiveHub = (schoolId: string): SchoolLiveHub => {
    let hub = schoolLiveHubs.get(schoolId);
    if (!hub) {
      hub = {
        sseClients: new Set<express.Response>(),
        liveViolations: new Map<string, Record<string, unknown>>(),
        liveToiletRequests: new Map<string, Record<string, unknown>>(),
        liveAttempts: new Map<string, Record<string, unknown>>(),
        liveDeletedAttemptIds: new Set<string>(),
        liveDeletedAttemptKeys: new Map<string, string>(),
        liveAttemptsClearedAt: null,
      };
      schoolLiveHubs.set(schoolId, hub);
    }
    return hub;
  };

  const getRawAttemptKey = (attempt: Record<string, unknown>): string => {
    const pkgId = String(attempt.packageId || '');
    const nisn = String(attempt.studentNisn || '').trim();
    const stuId = String(attempt.studentId || '');
    return `${pkgId}::${nisn || stuId}`;
  };

  const getRawAttemptTs = (attempt: Record<string, unknown>): number => {
    const fields = [attempt.updatedAt, attempt.unlockedAt, attempt.submittedAt, attempt.startedAt];
    let best = 0;
    for (const val of fields) {
      if (typeof val !== 'string' || !val) continue;
      const ms = Date.parse(val);
      if (Number.isFinite(ms) && ms > best) best = ms;
    }
    return best;
  };

  const trimMap = (map: Map<string, Record<string, unknown>>, maxSize: number) => {
    while (map.size > maxSize) {
      const oldestKey = map.keys().next().value;
      if (!oldestKey) break;
      map.delete(oldestKey);
    }
  };

  app.get('/api/live-events', (req, res) => {
    const schoolId = normalizeHubSchoolId(req.query.schoolId);
    const hub = getSchoolLiveHub(schoolId);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(`data: ${JSON.stringify({ type: 'connected', schoolId, ts: Date.now() })}\n\n`);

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
    const schoolId = normalizeHubSchoolId(req.query.schoolId);
    const hub = getSchoolLiveHub(schoolId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      schoolId,
      snapshot: {
        violations: Array.from(hub.liveViolations.values()),
        toiletRequests: Array.from(hub.liveToiletRequests.values()),
        attempts: Array.from(hub.liveAttempts.values()),
        deletedAttemptIds: Array.from(hub.liveDeletedAttemptIds),
        deletedAttemptKeys: Object.fromEntries(hub.liveDeletedAttemptKeys.entries()),
        clearedAt: hub.liveAttemptsClearedAt,
      },
    });
  });

  app.post('/api/live-events', (req, res) => {
    const event = req.body as LiveHubEvent | null;
    if (!event || typeof event !== 'object' || !event.eventId || !event.kind) {
      res.status(400).json({ ok: false, error: 'Payload live event tidak valid.' });
      return;
    }

    const schoolId = normalizeHubSchoolId(event.schoolId || req.query.schoolId);
    const hub = getSchoolLiveHub(schoolId);
    const scopedEvent: LiveHubEvent = { ...event, schoolId };

    if (scopedEvent.kind === 'attempts_cleared') {
      const clearIso =
        typeof scopedEvent.clearedAt === 'string' && Number.isFinite(Date.parse(scopedEvent.clearedAt))
          ? scopedEvent.clearedAt
          : scopedEvent.sentAt || new Date().toISOString();
      hub.liveAttemptsClearedAt = clearIso;
      hub.liveAttempts.clear();
      hub.liveToiletRequests.clear();
      hub.liveDeletedAttemptIds.clear();
      hub.liveDeletedAttemptKeys.clear();
    }

    if (scopedEvent.violation && typeof scopedEvent.violation.id === 'string') {
      hub.liveViolations.set(scopedEvent.violation.id, scopedEvent.violation);
      trimMap(hub.liveViolations, 150);
    }
    if (scopedEvent.toiletRequest && typeof scopedEvent.toiletRequest.id === 'string') {
      hub.liveToiletRequests.set(scopedEvent.toiletRequest.id, scopedEvent.toiletRequest);
      trimMap(hub.liveToiletRequests, 100);
    }
    if (scopedEvent.attempt && typeof scopedEvent.attempt.id === 'string') {
      const attemptKey = getRawAttemptKey(scopedEvent.attempt);
      const attemptTs = getRawAttemptTs(scopedEvent.attempt);
      const existingResetIso = hub.liveDeletedAttemptKeys.get(attemptKey);
      const existingResetMs = existingResetIso ? Date.parse(existingResetIso) : NaN;
      const clearedMs = hub.liveAttemptsClearedAt ? Date.parse(hub.liveAttemptsClearedAt) : NaN;
      const supersededByReset =
        (Number.isFinite(existingResetMs) && attemptTs > 0 && attemptTs <= existingResetMs) ||
        (Number.isFinite(clearedMs) && attemptTs > 0 && attemptTs <= clearedMs);

      if (!supersededByReset) {
        hub.liveDeletedAttemptIds.delete(scopedEvent.attempt.id);
        for (const [id, existing] of hub.liveAttempts.entries()) {
          if (id !== scopedEvent.attempt.id && getRawAttemptKey(existing) === attemptKey) {
            hub.liveAttempts.delete(id);
          }
        }
        hub.liveAttempts.set(scopedEvent.attempt.id, scopedEvent.attempt);
        trimMap(hub.liveAttempts, 200);
      }
    }
    if (typeof scopedEvent.deletedAttemptId === 'string' && scopedEvent.deletedAttemptId) {
      const existingById = hub.liveAttempts.get(scopedEvent.deletedAttemptId);
      hub.liveAttempts.delete(scopedEvent.deletedAttemptId);
      hub.liveDeletedAttemptIds.add(scopedEvent.deletedAttemptId);
      if (existingById) {
        const key = getRawAttemptKey(existingById);
        hub.liveDeletedAttemptKeys.set(key, scopedEvent.sentAt || new Date().toISOString());
      }
    }
    if (typeof scopedEvent.deletedAttemptKey === 'string' && scopedEvent.deletedAttemptKey) {
      const resetIso = scopedEvent.sentAt || new Date().toISOString();
      hub.liveDeletedAttemptKeys.set(scopedEvent.deletedAttemptKey, resetIso);
      for (const [id, existing] of hub.liveAttempts.entries()) {
        if (getRawAttemptKey(existing) === scopedEvent.deletedAttemptKey) {
          hub.liveAttempts.delete(id);
          hub.liveDeletedAttemptIds.add(id);
        }
      }
    }

    const frame = `data: ${JSON.stringify({ type: 'live_event', event: scopedEvent })}\n\n`;
    for (const client of hub.sseClients) {
      try {
        client.write(frame);
      } catch {
        hub.sseClients.delete(client);
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, delivered: hub.sseClients.size });
  });

  // ---------------------------------------------------------------------------
  // Tenant-Isolated School CBT Content & Progress Persistence (/api/school-cbt/:schoolId)
  // Guarantees teacher-authored packages & questions sync reliably across student devices.
  // ---------------------------------------------------------------------------
  app.get('/api/school-cbt/:schoolId', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const safeId = sanitizeSchoolCbtId(req.params.schoolId || '');
    if (!safeId) {
      res.status(400).json({ ok: false, error: 'ID sekolah tidak valid.' });
      return;
    }
    const snapshot = readSchoolCBTSnapshot(safeId);
    if (!snapshot) {
      res.json({ ok: true, found: false, snapshot: null });
      return;
    }
    res.json({ ok: true, found: true, snapshot });
  });

  app.put('/api/school-cbt/:schoolId', (req, res) => {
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
    const saved = writeSchoolCBTSnapshot(safeId, payloadData, {
      forceOverwrite: Boolean(body.forceOverwrite),
      clientUpdatedAt: typeof body.clientUpdatedAt === 'number' ? body.clientUpdatedAt : undefined,
    });
    if (!saved) {
      res.status(500).json({ ok: false, error: 'Gagal menyimpan snapshot CBT sekolah.' });
      return;
    }

    // Notify connected SSE clients for this school so student browsers immediately pull new questions
    const hub = getSchoolLiveHub(safeId);
    if (hub.sseClients.size > 0) {
      const broadcastEvent: LiveHubEvent = {
        eventId: `cbt-sync-${saved.updatedAt}-${saved.version}`,
        senderId: 'server-cbt-store',
        sentAt: new Date(saved.updatedAt).toISOString(),
        schoolId: safeId,
        kind: 'cbt_content_updated',
      };
      const frame = `data: ${JSON.stringify({ type: 'live_event', event: broadcastEvent })}\n\n`;
      for (const client of hub.sseClients) {
        try {
          client.write(frame);
        } catch {
          hub.sseClients.delete(client);
        }
      }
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
        watch: hmrDisabled ? null : undefined,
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

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`CerdasExam CBT server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
