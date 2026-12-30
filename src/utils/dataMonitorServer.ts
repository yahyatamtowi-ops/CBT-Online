import fs from 'node:fs';
import path from 'node:path';
import type {
  DataCategoryUsageStat,
  DataCleanupCategoryId,
  DataCleanupRequestPayload,
  DataCleanupResultPayload,
  DataCleanupRunSummary,
  DataMonitorSnapshot,
  ProviderStorageSnapshot,
  QuotaHealthStatus,
} from '../types/platform.ts';
import {
  detectPrimaryPostgresProvider,
  inspectLocalHybridFallbackStats,
  inspectPostgresProviderStats,
  purgeHybridDataByCategories,
  writeSchoolSnapshotToPostgres,
} from '../db/postgresPool.ts';
import {
  classifyQuotaHealth,
  computeUsagePercent,
  DATA_CLEANUP_CATEGORIES,
  estimateJsonByteSize,
  formatBytes,
  isOlderThanRetentionDays,
  isScheduledCleanupDue,
  sanitizeCleanupCategoryList,
} from './dataMonitorLogic.ts';
import {
  listAllLiveHubStatesFromFiles,
  writeLiveHubStateToFile,
} from './liveHubStore.ts';
import type { PlatformRegistryStore } from './platformStore.ts';
import {
  listAllSchoolCBTSnapshots,
  writeSchoolCBTSnapshot,
} from './schoolCbtStore.ts';

interface FirebaseAppletConfigShape {
  projectId?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
}

function readFirebaseConfigSafe(): FirebaseAppletConfigShape {
  try {
    const fp = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(fp)) {
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as FirebaseAppletConfigShape;
      return parsed || {};
    }
  } catch {
    // Ignore when bundled without cwd config file
  }
  return {
    projectId: process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0435359898',
    firestoreDatabaseId:
      process.env.FIRESTORE_DATABASE_ID ||
      'ai-studio-cerdasexamcbtsma-161ffe87-8dac-43c0-a767-9a8fb6ac0aa6',
    storageBucket:
      process.env.FIREBASE_STORAGE_BUCKET || 'gen-lang-client-0435359898.firebasestorage.app',
  };
}

function maxHealth(statuses: QuotaHealthStatus[]): QuotaHealthStatus {
  if (statuses.includes('critical')) return 'critical';
  if (statuses.includes('warning')) return 'warning';
  return 'healthy';
}

export async function collectPlatformDataMonitorSnapshot(
  platformStore: PlatformRegistryStore,
  autoCleanupJustRan: DataCleanupRunSummary | null = null
): Promise<DataMonitorSnapshot> {
  const { retentionPolicy, limits } = platformStore.getDataMonitorConfig();
  const runtimeEnvironment: 'netlify' | 'local_server' =
    process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME ? 'netlify' : 'local_server';

  // 1. Inspect Registry + School CBT Snapshots + Live Events + Local Hybrid Fallback
  const registryFootprint = platformStore.inspectPlatformDataFootprint();
  const schoolSnapshots = listAllSchoolCBTSnapshots();
  const liveHubStates = listAllLiveHubStatesFromFiles();
  const localHybridStats = inspectLocalHybridFallbackStats();

  let schoolSnapshotsTotalBytes = 0;
  let schoolAuditCount = 0;
  let schoolAuditBytes = 0;
  let schoolViolationsCount = 0;
  let schoolViolationsBytes = 0;
  let schoolToiletCount = 0;
  let schoolToiletBytes = 0;
  let schoolCompletedAttemptsCount = 0;
  let schoolCompletedAttemptsBytes = 0;

  for (const snap of schoolSnapshots) {
    schoolSnapshotsTotalBytes += estimateJsonByteSize(snap);
    const data = snap.data || {};

    const audits = Array.isArray(data.auditLogs) ? data.auditLogs : [];
    schoolAuditCount += audits.length;
    schoolAuditBytes += estimateJsonByteSize(audits);

    const violations = Array.isArray(data.violations) ? data.violations : [];
    schoolViolationsCount += violations.length;
    schoolViolationsBytes += estimateJsonByteSize(violations);

    const toilets = Array.isArray(data.toiletRequests) ? data.toiletRequests : [];
    schoolToiletCount += toilets.length;
    schoolToiletBytes += estimateJsonByteSize(toilets);

    const attempts = Array.isArray(data.attempts) ? data.attempts : [];
    const completed = attempts.filter((a) => {
      const status = String((a as Record<string, unknown> | null)?.status || '');
      return status === 'submitted' || status === 'locked';
    });
    schoolCompletedAttemptsCount += completed.length;
    schoolCompletedAttemptsBytes += estimateJsonByteSize(completed);
  }

  let liveCacheCount = 0;
  let liveCacheBytes = 0;
  let liveViolationsCount = 0;
  let liveViolationsBytes = 0;
  let liveToiletsCount = 0;
  let liveToiletsBytes = 0;

  for (const hub of liveHubStates) {
    const cacheItems =
      (hub.recentEvents?.length || 0) +
      (hub.deletedAttemptIds?.length || 0) +
      Object.keys(hub.deletedAttemptKeys || {}).length;
    liveCacheCount += cacheItems;
    liveCacheBytes +=
      estimateJsonByteSize(hub.recentEvents || []) +
      estimateJsonByteSize(hub.deletedAttemptIds || []) +
      estimateJsonByteSize(hub.deletedAttemptKeys || {});

    liveViolationsCount += hub.violations?.length || 0;
    liveViolationsBytes += estimateJsonByteSize(hub.violations || []);

    liveToiletsCount += hub.toiletRequests?.length || 0;
    liveToiletsBytes += estimateJsonByteSize(hub.toiletRequests || []);
  }

  // 2. Inspect Real PostgreSQL Providers (Google Cloud SQL & Neon) in parallel
  const [cloudSqlStats, neonStats] = await Promise.all([
    inspectPostgresProviderStats('google_cloud'),
    inspectPostgresProviderStats('neon'),
  ]);

  const primaryPg = detectPrimaryPostgresProvider();
  const primaryStorageBackend: DataMonitorSnapshot['primaryStorageBackend'] =
    primaryPg === 'google_cloud'
      ? 'google_cloud_sql'
      : primaryPg === 'neon'
        ? 'neon_postgres'
        : 'local_or_blobs';

  const totalLocalManagedBytes =
    registryFootprint.totalRegistryBytes +
    schoolSnapshotsTotalBytes +
    localHybridStats.totalBytes +
    liveCacheBytes +
    liveViolationsBytes +
    liveToiletsBytes;

  // 3. Build Provider Snapshot: Firebase
  const fbCfg = readFirebaseConfigSafe();
  const fbLimitBytes = limits.firebaseStorageLimitMb * 1024 * 1024;
  const fbSignalEstimateBytes = 512;
  const fbUsagePercent = computeUsagePercent(fbSignalEstimateBytes, fbLimitBytes);
  const firebaseProvider: ProviderStorageSnapshot = {
    provider: 'firebase',
    displayName: 'Firebase (Firestore & Auth)',
    subtitle: 'Sinyal Sinkronisasi Realtime & Autentikasi Google',
    status: fbCfg.projectId ? 'connected_live' : 'not_configured',
    statusLabel: fbCfg.projectId ? 'Aktif (Mode Sinyal Ringan)' : 'Belum Dikonfigurasi',
    hostOrProjectLabel: fbCfg.projectId
      ? `${fbCfg.projectId} · ${fbCfg.firestoreDatabaseId || '(default)'}`
      : 'firebase-applet-config.json belum diatur',
    usedBytes: fbSignalEstimateBytes,
    limitBytes: fbLimitBytes,
    usagePercent: fbUsagePercent,
    health: classifyQuotaHealth(
      fbUsagePercent,
      limits.warningThresholdPercent,
      limits.criticalThresholdPercent
    ),
    details: [
      { label: 'Arsitektur', value: 'Sinyal sync_signals/global (Zero Data Berat)' },
      { label: 'Batas Baca Harian', value: `${limits.firebaseDailyReadLimit.toLocaleString('id-ID')} unit/hari` },
      { label: 'Batas Tulis Harian', value: `${limits.firebaseDailyWriteLimit.toLocaleString('id-ID')} unit/hari` },
      { label: 'Storage Bucket', value: fbCfg.storageBucket || '-' },
    ],
    consoleUrl: fbCfg.projectId
      ? `https://console.firebase.google.com/project/${encodeURIComponent(fbCfg.projectId)}/firestore/databases/${encodeURIComponent(fbCfg.firestoreDatabaseId || '(default)')}/usage`
      : undefined,
  };

  // 4. Build Provider Snapshot: Google Cloud (Cloud SQL & Storage)
  const gcpLimitBytes = limits.googleCloudStorageLimitMb * 1024 * 1024;
  const gcpUsedBytes = cloudSqlStats.connected
    ? cloudSqlStats.databaseBytes
    : primaryStorageBackend === 'local_or_blobs'
      ? totalLocalManagedBytes
      : 0;
  const gcpUsagePercent = computeUsagePercent(gcpUsedBytes, gcpLimitBytes);
  const googleCloudProvider: ProviderStorageSnapshot = {
    provider: 'google_cloud',
    displayName: 'Google Cloud (Cloud SQL)',
    subtitle: 'Database Utama PostgreSQL & Penyimpanan Data Ujian',
    status: cloudSqlStats.connected
      ? 'connected_live'
      : cloudSqlStats.configured
        ? 'error'
        : primaryStorageBackend === 'local_or_blobs'
          ? 'local_fallback'
          : 'not_configured',
    statusLabel: cloudSqlStats.connected
      ? 'Terhubung Langsung (Live SQL)'
      : cloudSqlStats.configured
        ? 'Gagal Terhubung'
        : primaryStorageBackend === 'local_or_blobs'
          ? runtimeEnvironment === 'netlify'
            ? 'Mode Netlify Blobs (Fallback)'
            : 'Mode Lokal / Preview'
          : 'Belum Dikonfigurasi',
    hostOrProjectLabel: cloudSqlStats.configured
      ? cloudSqlStats.hostLabel
      : `${fbCfg.projectId || 'gen-lang-client-0435359898'} (Env DB_HOST belum diset)`,
    usedBytes: gcpUsedBytes,
    limitBytes: gcpLimitBytes,
    usagePercent: gcpUsagePercent,
    health: classifyQuotaHealth(
      gcpUsagePercent,
      limits.warningThresholdPercent,
      limits.criticalThresholdPercent
    ),
    activeConnections: cloudSqlStats.connected ? cloudSqlStats.activeConnections : undefined,
    tables: cloudSqlStats.connected ? cloudSqlStats.tables : undefined,
    details: cloudSqlStats.connected
      ? [
          { label: 'Database', value: cloudSqlStats.databaseName },
          { label: 'Koneksi Aktif', value: `${cloudSqlStats.activeConnections} sesi` },
          { label: 'Baris Tombstone (Hapus)', value: `${cloudSqlStats.tombstoneRows.toLocaleString('id-ID')} baris` },
          { label: 'Snapshot Sekolah', value: `${schoolSnapshots.length} sekolah` },
        ]
      : [
          { label: 'Data Registry Pusat', value: formatBytes(registryFootprint.totalRegistryBytes) },
          { label: 'Snapshot CBT Sekolah', value: `${schoolSnapshots.length} file (${formatBytes(schoolSnapshotsTotalBytes)})` },
          { label: 'Buffer Hybrid Lokal', value: `${localHybridStats.totalRows} baris (${formatBytes(localHybridStats.totalBytes)})` },
          { label: 'Konfigurasi Env', value: 'DB_HOST / CLOUD_SQL_DATABASE_URL' },
        ],
    consoleUrl: fbCfg.projectId
      ? `https://console.cloud.google.com/sql/instances?project=${encodeURIComponent(fbCfg.projectId)}`
      : 'https://console.cloud.google.com/sql/instances',
    errorMessage: cloudSqlStats.errorMessage,
  };

  // 5. Build Provider Snapshot: Neon Serverless PostgreSQL
  const neonLimitBytes = limits.neonStorageLimitMb * 1024 * 1024;
  const neonUsedBytes = neonStats.connected ? neonStats.databaseBytes : 0;
  const neonUsagePercent = computeUsagePercent(neonUsedBytes, neonLimitBytes);
  const neonProvider: ProviderStorageSnapshot = {
    provider: 'neon',
    displayName: 'Neon (Serverless PostgreSQL)',
    subtitle: 'Penyimpanan PostgreSQL Serverless & Kuota Compute',
    status: neonStats.connected
      ? 'connected_live'
      : neonStats.configured
        ? 'error'
        : 'not_configured',
    statusLabel: neonStats.connected
      ? 'Terhubung Langsung (Live Neon)'
      : neonStats.configured
        ? 'Gagal Terhubung'
        : 'Belum Dikonfigurasi (Opsional)',
    hostOrProjectLabel: neonStats.hostLabel,
    usedBytes: neonUsedBytes,
    limitBytes: neonLimitBytes,
    usagePercent: neonUsagePercent,
    health: classifyQuotaHealth(
      neonUsagePercent,
      limits.warningThresholdPercent,
      limits.criticalThresholdPercent
    ),
    activeConnections: neonStats.connected ? neonStats.activeConnections : undefined,
    tables: neonStats.connected ? neonStats.tables : undefined,
    details: neonStats.connected
      ? [
          { label: 'Database', value: neonStats.databaseName },
          { label: 'Koneksi Aktif', value: `${neonStats.activeConnections} sesi` },
          { label: 'Batas Compute', value: `${limits.neonComputeHoursLimit} CU-jam / bulan` },
          { label: 'Baris Tombstone', value: `${neonStats.tombstoneRows.toLocaleString('id-ID')} baris` },
        ]
      : [
          { label: 'Kuota Storage Default', value: `${limits.neonStorageLimitMb} MB (Free Tier)` },
          { label: 'Kuota Compute Default', value: `${limits.neonComputeHoursLimit} CU-jam / bulan` },
          { label: 'Variabel Env Netlify', value: 'NEON_DATABASE_URL / NETLIFY_DATABASE_URL / DATABASE_URL' },
          { label: 'Status Koneksi', value: 'Siap otomatis saat env Neon diisi' },
        ],
    consoleUrl: 'https://console.neon.tech',
    errorMessage: neonStats.errorMessage,
  };

  // 6. Aggregate Selectable Cleanup Category Stats
  const totalTombstoneRows =
    cloudSqlStats.tombstoneRows + neonStats.tombstoneRows + localHybridStats.tombstoneRows;
  const totalTombstoneBytes =
    cloudSqlStats.tombstoneBytes + neonStats.tombstoneBytes + localHybridStats.tombstoneBytes;

  const statsMap: Record<DataCleanupCategoryId, { itemCount: number; bytes: number }> = {
    audit_logs: {
      itemCount:
        registryFootprint.auditLogsCount +
        schoolAuditCount +
        (localHybridStats.byCollection.audit_logs?.count || 0),
      bytes:
        registryFootprint.auditLogsBytes +
        schoolAuditBytes +
        (localHybridStats.byCollection.audit_logs?.bytes || 0),
    },
    violation_logs: {
      itemCount:
        schoolViolationsCount +
        liveViolationsCount +
        (localHybridStats.byCollection.violations?.count || 0),
      bytes:
        schoolViolationsBytes +
        liveViolationsBytes +
        (localHybridStats.byCollection.violations?.bytes || 0),
    },
    toilet_requests: {
      itemCount:
        schoolToiletCount +
        liveToiletsCount +
        (localHybridStats.byCollection.toilet_requests?.count || 0),
      bytes:
        schoolToiletBytes +
        liveToiletsBytes +
        (localHybridStats.byCollection.toilet_requests?.bytes || 0),
    },
    live_events_cache: {
      itemCount: liveCacheCount,
      bytes: liveCacheBytes,
    },
    hybrid_tombstones: {
      itemCount: totalTombstoneRows,
      bytes: totalTombstoneBytes,
    },
    inactive_sessions: {
      itemCount: registryFootprint.inactiveSessionsCount,
      bytes: registryFootprint.inactiveSessionsBytes,
    },
    support_messages: {
      itemCount: registryFootprint.supportMessagesCount,
      bytes: registryFootprint.supportMessagesBytes,
    },
    pro_payment_proofs: {
      itemCount: registryFootprint.completedProProofsCount,
      bytes: registryFootprint.completedProProofsBytes,
    },
    completed_attempts: {
      itemCount:
        schoolCompletedAttemptsCount +
        (localHybridStats.byCollection.attempts?.count || 0),
      bytes:
        schoolCompletedAttemptsBytes +
        (localHybridStats.byCollection.attempts?.bytes || 0),
    },
  };

  const categories: DataCategoryUsageStat[] = DATA_CLEANUP_CATEGORIES.map((def) => ({
    id: def.id,
    label: def.label,
    description: def.description,
    risk: def.risk,
    affectsProviders: def.affectsProviders,
    itemCount: statsMap[def.id].itemCount,
    bytes: statsMap[def.id].bytes,
  }));

  const overallHealth = maxHealth([
    firebaseProvider.health,
    googleCloudProvider.health,
    neonProvider.health,
  ]);

  const totalManagedBytes = Math.max(
    totalLocalManagedBytes,
    cloudSqlStats.databaseBytes + neonStats.databaseBytes
  );

  return {
    generatedAt: new Date().toISOString(),
    runtimeEnvironment,
    primaryStorageBackend,
    totalManagedBytes,
    totalSchoolsCount: registryFootprint.totalSchoolsCount,
    schoolSnapshotsCount: schoolSnapshots.length,
    overallHealth,
    providers: {
      firebase: firebaseProvider,
      googleCloud: googleCloudProvider,
      neon: neonProvider,
    },
    categories,
    limits,
    retentionPolicy,
    autoCleanupJustRan,
  };
}

export async function executeSelectiveDataCleanup(
  platformStore: PlatformRegistryStore,
  request: DataCleanupRequestPayload,
  actorName: string
): Promise<DataCleanupResultPayload> {
  const categories = sanitizeCleanupCategoryList(request.categories);
  const olderThanDays =
    typeof request.olderThanDays === 'number' && Number.isFinite(request.olderThanDays)
      ? Math.max(0, Math.min(365, Math.round(request.olderThanDays)))
      : 0;
  const trigger: 'manual' | 'scheduled' =
    request.trigger === 'scheduled' ? 'scheduled' : 'manual';
  const catSet = new Set<DataCleanupCategoryId>(categories);
  const nowMs = Date.now();

  const breakdown: Record<string, number> = {};
  let freedBytes = 0;

  const mergeBreakdown = (sub: Record<string, number>) => {
    for (const [k, v] of Object.entries(sub)) {
      if (v > 0) breakdown[k] = (breakdown[k] || 0) + v;
    }
  };

  // 1. Clean Platform Registry
  const regResult = platformStore.purgePlatformRegistryCategories(
    categories,
    olderThanDays,
    actorName,
    trigger
  );
  mergeBreakdown(regResult.deletedByCategory);
  freedBytes += regResult.freedBytes;

  // 2. Clean School CBT Snapshots
  const schoolSnapshots = listAllSchoolCBTSnapshots();
  for (const snap of schoolSnapshots) {
    const nextData: Record<string, unknown> = { ...(snap.data || {}) };
    let snapMutated = false;

    if (catSet.has('audit_logs') && Array.isArray(nextData.auditLogs)) {
      const kept: unknown[] = [];
      let removed = 0;
      for (const item of nextData.auditLogs) {
        const ts = (item as Record<string, unknown> | null)?.timestamp;
        if (isOlderThanRetentionDays(ts, olderThanDays, nowMs)) {
          removed += 1;
          freedBytes += estimateJsonByteSize(item);
        } else {
          kept.push(item);
        }
      }
      if (removed > 0) {
        nextData.auditLogs = kept;
        breakdown.audit_logs = (breakdown.audit_logs || 0) + removed;
        snapMutated = true;
      }
    }

    if (catSet.has('violation_logs') && Array.isArray(nextData.violations)) {
      const kept: unknown[] = [];
      let removed = 0;
      for (const item of nextData.violations) {
        const ts = (item as Record<string, unknown> | null)?.timestamp;
        if (isOlderThanRetentionDays(ts, olderThanDays, nowMs)) {
          removed += 1;
          freedBytes += estimateJsonByteSize(item);
        } else {
          kept.push(item);
        }
      }
      if (removed > 0) {
        nextData.violations = kept;
        breakdown.violation_logs = (breakdown.violation_logs || 0) + removed;
        snapMutated = true;
      }
    }

    if (catSet.has('toilet_requests') && Array.isArray(nextData.toiletRequests)) {
      const kept: unknown[] = [];
      let removed = 0;
      for (const item of nextData.toiletRequests) {
        const rec = item as Record<string, unknown> | null;
        const ts = rec?.returnedAt || rec?.confirmedAt || rec?.requestedAt;
        if (isOlderThanRetentionDays(ts, olderThanDays, nowMs)) {
          removed += 1;
          freedBytes += estimateJsonByteSize(item);
        } else {
          kept.push(item);
        }
      }
      if (removed > 0) {
        nextData.toiletRequests = kept;
        breakdown.toilet_requests = (breakdown.toilet_requests || 0) + removed;
        snapMutated = true;
      }
    }

    if (catSet.has('completed_attempts') && Array.isArray(nextData.attempts)) {
      const kept: unknown[] = [];
      let removed = 0;
      for (const item of nextData.attempts) {
        const rec = item as Record<string, unknown> | null;
        const status = String(rec?.status || '');
        const isCompleted = status === 'submitted' || status === 'locked';
        const ts = rec?.submittedAt || rec?.lastSavedAt || rec?.startedAt;
        if (isCompleted && isOlderThanRetentionDays(ts, olderThanDays, nowMs)) {
          removed += 1;
          freedBytes += estimateJsonByteSize(item);
        } else {
          kept.push(item);
        }
      }
      if (removed > 0) {
        nextData.attempts = kept;
        breakdown.completed_attempts = (breakdown.completed_attempts || 0) + removed;
        snapMutated = true;
      }
    }

    if (snapMutated) {
      writeSchoolCBTSnapshot(snap.schoolId, nextData, { forceOverwrite: true });
      try {
        await writeSchoolSnapshotToPostgres(snap.schoolId, nextData);
      } catch {
        // Non-blocking when Postgres is not configured
      }
    }
  }

  // 3. Clean Live Events Hub Cache
  const liveHubStates = listAllLiveHubStatesFromFiles();
  for (const hub of liveHubStates) {
    let hubMutated = false;

    if (catSet.has('live_events_cache')) {
      const cacheCount =
        (hub.recentEvents?.length || 0) +
        (hub.deletedAttemptIds?.length || 0) +
        Object.keys(hub.deletedAttemptKeys || {}).length;
      if (cacheCount > 0) {
        freedBytes +=
          estimateJsonByteSize(hub.recentEvents || []) +
          estimateJsonByteSize(hub.deletedAttemptIds || []) +
          estimateJsonByteSize(hub.deletedAttemptKeys || {});
        hub.recentEvents = [];
        hub.deletedAttemptIds = [];
        hub.deletedAttemptKeys = {};
        breakdown.live_events_cache = (breakdown.live_events_cache || 0) + cacheCount;
        hubMutated = true;
      }
    }

    if (catSet.has('violation_logs') && hub.violations.length > 0) {
      const kept = hub.violations.filter(
        (v) => !isOlderThanRetentionDays(v.timestamp, olderThanDays, nowMs)
      );
      const removed = hub.violations.length - kept.length;
      if (removed > 0) {
        freedBytes += estimateJsonByteSize(hub.violations) - estimateJsonByteSize(kept);
        hub.violations = kept;
        breakdown.violation_logs = (breakdown.violation_logs || 0) + removed;
        hubMutated = true;
      }
    }

    if (catSet.has('toilet_requests') && hub.toiletRequests.length > 0) {
      const kept = hub.toiletRequests.filter(
        (t) => !isOlderThanRetentionDays(t.returnedAt || t.confirmedAt || t.requestedAt, olderThanDays, nowMs)
      );
      const removed = hub.toiletRequests.length - kept.length;
      if (removed > 0) {
        freedBytes += estimateJsonByteSize(hub.toiletRequests) - estimateJsonByteSize(kept);
        hub.toiletRequests = kept;
        breakdown.toilet_requests = (breakdown.toilet_requests || 0) + removed;
        hubMutated = true;
      }
    }

    if (hubMutated) {
      hub.updatedAt = nowMs;
      writeLiveHubStateToFile(hub);
    }
  }

  // 4. Clean PostgreSQL (Cloud SQL & Neon) + Local Hybrid Sync Rows & Tombstones
  const hybridRes = await purgeHybridDataByCategories(categories, olderThanDays);
  mergeBreakdown(hybridRes.deletedByCategory);
  freedBytes += hybridRes.freedBytes;

  const totalDeletedItems = Object.values(breakdown).reduce((a, b) => a + b, 0);
  const executedAt = new Date().toISOString();
  const summary: DataCleanupRunSummary = {
    executedAt,
    trigger,
    totalDeletedItems,
    freedBytes: Math.max(0, Math.round(freedBytes)),
    breakdown,
  };

  platformStore.recordDataCleanupRun(summary, trigger === 'scheduled');
  const snapshot = await collectPlatformDataMonitorSnapshot(
    platformStore,
    trigger === 'scheduled' ? summary : null
  );

  return {
    executedAt,
    trigger,
    categoriesRequested: categories,
    olderThanDays,
    totalDeletedItems,
    freedBytes: summary.freedBytes,
    breakdown,
    snapshot,
  };
}

export async function runScheduledDataCleanupIfDue(
  platformStore: PlatformRegistryStore,
  nowMs: number = Date.now()
): Promise<DataCleanupRunSummary | null> {
  const { retentionPolicy } = platformStore.getDataMonitorConfig();
  if (!isScheduledCleanupDue(retentionPolicy, nowMs)) {
    return null;
  }

  const res = await executeSelectiveDataCleanup(
    platformStore,
    {
      categories: retentionPolicy.categories,
      olderThanDays: retentionPolicy.retentionDays,
      trigger: 'scheduled',
    },
    'Penjadwal Otomatis Sistem'
  );

  return {
    executedAt: res.executedAt,
    trigger: 'scheduled',
    totalDeletedItems: res.totalDeletedItems,
    freedBytes: res.freedBytes,
    breakdown: res.breakdown,
  };
}
