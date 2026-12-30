import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classifyQuotaHealth,
  computeNextScheduledRunAt,
  computeUsagePercent,
  DEFAULT_DATA_MONITOR_LIMITS,
  formatBytes,
  isOlderThanRetentionDays,
  isScheduledCleanupDue,
  sanitizeCleanupCategoryList,
  sanitizeDataMonitorLimits,
  sanitizeDataRetentionPolicy,
} from './dataMonitorLogic.ts';
import {
  detectPrimaryPostgresProvider,
  formatPostgresErrorMessage,
  isPlaceholderDbValue,
  isPostgresConfigured,
  resolvePostgresEnv,
  resolveProviderPostgresEnv,
  stripWrappingQuotes,
  validateResolvedPostgresEnv,
} from '../db/postgresPool.ts';
import { PlatformRegistryStore } from './platformStore.ts';
import {
  collectPlatformDataMonitorSnapshot,
  executeSelectiveDataCleanup,
  runScheduledDataCleanupIfDue,
} from './dataMonitorServer.ts';

describe('Data Monitor Logic (Quota, Retention & Formatting)', () => {
  it('formats byte sizes cleanly across B, KB, MB, and GB', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(2048), '2.0 KB');
    assert.equal(formatBytes(5 * 1024 * 1024), '5.00 MB');
    assert.equal(formatBytes(2.5 * 1024 * 1024 * 1024), '2.50 GB');
  });

  it('computes usage percentage and classifies quota health accurately', () => {
    assert.equal(computeUsagePercent(256, 512), 50);
    assert.equal(computeUsagePercent(600, 512), 100);
    assert.equal(computeUsagePercent(0, 512), 0);

    assert.equal(classifyQuotaHealth(40, 75, 90), 'healthy');
    assert.equal(classifyQuotaHealth(75, 75, 90), 'warning');
    assert.equal(classifyQuotaHealth(89.9, 75, 90), 'warning');
    assert.equal(classifyQuotaHealth(90, 75, 90), 'critical');
  });

  it('sanitizes allowlisted cleanup categories and drops invalid entries', () => {
    const cleaned = sanitizeCleanupCategoryList([
      'audit_logs',
      'invalid_table_drop',
      'audit_logs',
      'hybrid_tombstones',
      '../etc/passwd',
    ]);
    assert.deepEqual(cleaned, ['audit_logs', 'hybrid_tombstones']);
  });

  it('sanitizes quota limits and retention policy bounds safely', () => {
    const limits = sanitizeDataMonitorLimits({
      firebaseStorageLimitMb: -50,
      neonStorageLimitMb: 1024,
      warningThresholdPercent: 80,
      criticalThresholdPercent: 70,
    });
    assert.equal(limits.firebaseStorageLimitMb, 64);
    assert.equal(limits.neonStorageLimitMb, 1024);
    assert.equal(limits.warningThresholdPercent, 80);
    assert.equal(limits.criticalThresholdPercent, 85);

    const nowMs = Date.parse('2026-12-05T12:00:00.000Z');
    const policy = sanitizeDataRetentionPolicy(
      {
        enabled: true,
        intervalDays: 14,
        retentionDays: 30,
        categories: ['audit_logs', 'violation_logs', 'bad_cat'],
      },
      nowMs
    );
    assert.equal(policy.enabled, true);
    assert.equal(policy.intervalDays, 14);
    assert.equal(policy.retentionDays, 30);
    assert.deepEqual(policy.categories, ['audit_logs', 'violation_logs']);
    assert.equal(policy.nextRunAt, computeNextScheduledRunAt(undefined, 14, nowMs));
  });

  it('detects when optional scheduled cleanup is due vs not due', () => {
    const nowMs = Date.parse('2026-12-05T12:00:00.000Z');
    assert.equal(
      isScheduledCleanupDue(
        {
          enabled: false,
          intervalDays: 7,
          retentionDays: 30,
          categories: ['audit_logs'],
          nextRunAt: '2026-12-01T00:00:00.000Z',
        },
        nowMs
      ),
      false
    );

    assert.equal(
      isScheduledCleanupDue(
        {
          enabled: true,
          intervalDays: 7,
          retentionDays: 30,
          categories: ['audit_logs'],
          nextRunAt: '2026-12-06T00:00:00.000Z',
        },
        nowMs
      ),
      false
    );

    assert.equal(
      isScheduledCleanupDue(
        {
          enabled: true,
          intervalDays: 7,
          retentionDays: 30,
          categories: ['audit_logs'],
          nextRunAt: '2026-12-05T11:59:59.000Z',
        },
        nowMs
      ),
      true
    );
  });

  it('evaluates record age against olderThanDays accurately', () => {
    const nowMs = Date.parse('2026-12-05T12:00:00.000Z');
    const oldTs = '2026-10-01T00:00:00.000Z';
    const freshTs = '2026-12-04T12:00:00.000Z';

    assert.equal(isOlderThanRetentionDays(freshTs, 0, nowMs), true);
    assert.equal(isOlderThanRetentionDays(oldTs, 30, nowMs), true);
    assert.equal(isOlderThanRetentionDays(freshTs, 30, nowMs), false);
    assert.equal(isOlderThanRetentionDays(undefined, 30, nowMs), false);
  });

  it('distinguishes Google Cloud SQL and Neon PostgreSQL env configurations', () => {
    const neonEnv = {
      NEON_DATABASE_URL: 'postgresql://user:pass@ep-cool-123.ap-southeast-1.aws.neon.tech/neondb?sslmode=require',
    } as unknown as NodeJS.ProcessEnv;
    const neonResolved = resolveProviderPostgresEnv('neon', neonEnv);
    assert.ok(neonResolved);
    assert.equal(neonResolved.provider, 'neon');
    assert.equal(neonResolved.database, 'neondb');
    assert.equal(detectPrimaryPostgresProvider(neonEnv), 'neon');
    assert.equal(resolveProviderPostgresEnv('google_cloud', neonEnv), null);

    const dualEnv = {
      DB_HOST: '34.101.10.20',
      DB_USER: 'postgres',
      DB_PASSWORD: 'secret',
      DB_NAME: 'cerdasexam',
      NEON_DATABASE_URL: 'postgresql://user:pass@ep-cool-123.aws.neon.tech/neondb',
    } as unknown as NodeJS.ProcessEnv;
    assert.equal(resolveProviderPostgresEnv('google_cloud', dualEnv)?.provider, 'google_cloud');
    assert.equal(resolveProviderPostgresEnv('neon', dualEnv)?.provider, 'neon');
    assert.equal(detectPrimaryPostgresProvider(dualEnv), 'google_cloud');
  });

  it('strips accidental wrapping quotes and flags literal placeholder env values', () => {
    assert.equal(stripWrappingQuotes('"neondb_owner"'), 'neondb_owner');
    assert.equal(stripWrappingQuotes(" 'neondb' "), 'neondb');
    assert.equal(stripWrappingQuotes('"my secret "', false), 'my secret ');
    assert.equal(stripWrappingQuotes('pa"ss', false), 'pa"ss');

    assert.equal(isPlaceholderDbValue('DB_USER'), true);
    assert.equal(isPlaceholderDbValue('"DB_NAME"'), true);
    assert.equal(isPlaceholderDbValue('DB_PASSWORD'), true);
    assert.equal(isPlaceholderDbValue('<user>'), true);
    assert.equal(isPlaceholderDbValue('${DB_USER}'), true);
    assert.equal(isPlaceholderDbValue('neondb_owner'), false);
    assert.equal(isPlaceholderDbValue('neondb'), false);
    assert.equal(isPlaceholderDbValue('postgres'), false);

    const placeholderNeonEnv = {
      DB_HOST: 'ep-sample-123.ap-southeast-1.aws.neon.tech',
      DB_USER: 'DB_USER',
      DB_PASSWORD: 'DB_PASSWORD',
      DB_NAME: 'DB_NAME',
    } as unknown as NodeJS.ProcessEnv;
    const resolvedPlaceholder = resolveProviderPostgresEnv('neon', placeholderNeonEnv);
    assert.ok(resolvedPlaceholder);
    const validationError = validateResolvedPostgresEnv(resolvedPlaceholder);
    assert.ok(validationError);
    assert.match(validationError, /DB_USER/);
    assert.match(validationError, /DB_NAME/);
    assert.match(validationError, /NEON_DATABASE_URL/);
    assert.equal(isPostgresConfigured(placeholderNeonEnv), false);

    // Valid NEON_DATABASE_URL with quotes must override placeholder discrete DB_* vars
    const mixedEnv = {
      ...placeholderNeonEnv,
      DB_HOST: 'DB_HOST',
      NEON_DATABASE_URL:
        '"postgresql://neondb_owner:real_secret@ep-sample-123.ap-southeast-1.aws.neon.tech/neondb?sslmode=require"',
    } as unknown as NodeJS.ProcessEnv;
    assert.equal(isPostgresConfigured(mixedEnv), true);
    assert.equal(resolvePostgresEnv(mixedEnv)?.provider, 'neon');
    assert.equal(resolvePostgresEnv(mixedEnv)?.user, 'neondb_owner');
    assert.equal(resolvePostgresEnv(mixedEnv)?.database, 'neondb');

    const authErrPlaceholder = formatPostgresErrorMessage(
      Object.assign(new Error("password authentication failed for user 'DB_USER'"), { code: '28P01' }),
      'neon',
      'DB_USER'
    );
    assert.match(authErrPlaceholder, /placeholder/i);
    assert.match(authErrPlaceholder, /NEON_DATABASE_URL/);

    const authErrRealUser = formatPostgresErrorMessage(
      Object.assign(new Error("password authentication failed for user 'neondb_owner'"), { code: '28P01' }),
      'neon',
      'neondb_owner'
    );
    assert.match(authErrRealUser, /neondb_owner/);
    assert.match(authErrRealUser, /NEON_DATABASE_URL/);
    assert.doesNotMatch(authErrRealUser, /real_secret/);
  });

  it('auto-detects Netlify Neon integration URLs and standard PG* vars with forced SSL', () => {
    const netlifyNeonEnv = {
      NEON_DATABASE_URL: 'postgresql://DB_USER:DB_PASSWORD@ep-placeholder.aws.neon.tech/DB_NAME',
      NETLIFY_DATABASE_URL:
        'postgresql://neondb_owner:real_tok@ep-netlify-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=disable',
      DB_USER: 'DB_USER',
      DB_NAME: 'DB_NAME',
    } as unknown as NodeJS.ProcessEnv;

    const resolvedNetlify = resolveProviderPostgresEnv('neon', netlifyNeonEnv);
    assert.ok(resolvedNetlify);
    assert.equal(resolvedNetlify.provider, 'neon');
    assert.equal(resolvedNetlify.user, 'neondb_owner');
    assert.equal(resolvedNetlify.database, 'neondb');
    assert.equal(resolvedNetlify.useSsl, true);
    assert.equal(isPostgresConfigured(netlifyNeonEnv), true);

    const pgEnv = {
      PGHOST: 'ep-direct-123.us-east-2.aws.neon.tech',
      PGUSER: 'neondb_owner',
      PGPASSWORD: 'real_pg_password',
      PGDATABASE: 'neondb',
      DB_SSL: 'false',
    } as unknown as NodeJS.ProcessEnv;

    const resolvedPg = resolveProviderPostgresEnv('neon', pgEnv);
    assert.ok(resolvedPg);
    assert.equal(resolvedPg.provider, 'neon');
    assert.equal(resolvedPg.host, 'ep-direct-123.us-east-2.aws.neon.tech');
    assert.equal(resolvedPg.useSsl, true);
    assert.equal(detectPrimaryPostgresProvider(pgEnv), 'neon');
  });
});

describe('Data Monitor Server: Snapshot, Selective Reset & Scheduled Auto-Cleanup', () => {
  it('collects real storage metrics, performs selective cleanup, and executes due scheduled cleanup', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cerdasexam-dm-'));
    const prevSchoolDir = process.env.SCHOOL_CBT_DATA_DIR;
    const prevLiveDir = process.env.LIVE_EVENTS_DATA_DIR;
    const prevHybridDir = process.env.HYBRID_SYNC_DATA_DIR;
    process.env.SCHOOL_CBT_DATA_DIR = path.join(tmpDir, 'school-cbt');
    process.env.LIVE_EVENTS_DATA_DIR = path.join(tmpDir, 'live-events');
    process.env.HYBRID_SYNC_DATA_DIR = path.join(tmpDir, 'hybrid-sync');

    try {
      const store = new PlatformRegistryStore({
        dataFilePath: path.join(tmpDir, 'registry.json'),
      });
      const defaultSchoolId = store.getSuperAdminOverview().schools[0].id;

      store.sendSchoolSupportMessage(defaultSchoolId, 'Pesan uji ruang penyimpanan #1', 'Admin Sekolah');
      store.sendSchoolSupportMessage(defaultSchoolId, 'Pesan uji ruang penyimpanan #2', 'Admin Sekolah');

      const beforeSnap = await collectPlatformDataMonitorSnapshot(store);
      assert.equal(beforeSnap.providers.firebase.provider, 'firebase');
      assert.equal(beforeSnap.providers.googleCloud.provider, 'google_cloud');
      assert.equal(beforeSnap.providers.neon.provider, 'neon');
      assert.equal(beforeSnap.limits.neonStorageLimitMb, DEFAULT_DATA_MONITOR_LIMITS.neonStorageLimitMb);

      const supportCatBefore = beforeSnap.categories.find((c) => c.id === 'support_messages');
      assert.ok(supportCatBefore);
      assert.equal(supportCatBefore.itemCount, 2);
      assert.ok(supportCatBefore.bytes > 0);

      const resetRes = await executeSelectiveDataCleanup(
        store,
        { categories: ['support_messages'], olderThanDays: 0, trigger: 'manual' },
        'Super Admin Test'
      );
      assert.equal(resetRes.breakdown.support_messages, 2);
      assert.ok(resetRes.freedBytes > 0);

      const supportCatAfter = resetRes.snapshot.categories.find((c) => c.id === 'support_messages');
      assert.equal(supportCatAfter?.itemCount, 0);

      store.updateDataMonitorConfig(
        {
          retentionPolicy: {
            enabled: true,
            intervalDays: 7,
            retentionDays: 0,
            categories: ['audit_logs'],
            nextRunAt: '2026-01-01T00:00:00.000Z',
          },
          limits: {
            neonStorageLimitMb: 1024,
          },
        },
        'Super Admin Test'
      );

      const scheduledSummary = await runScheduledDataCleanupIfDue(
        store,
        Date.parse('2026-12-05T12:00:00.000Z')
      );
      assert.ok(scheduledSummary);
      assert.equal(scheduledSummary.trigger, 'scheduled');
      assert.ok(scheduledSummary.totalDeletedItems >= 1);

      const secondRun = await runScheduledDataCleanupIfDue(
        store,
        Date.parse('2026-12-05T12:05:00.000Z')
      );
      assert.equal(secondRun, null);

      const finalConfig = store.getDataMonitorConfig();
      assert.equal(finalConfig.limits.neonStorageLimitMb, 1024);
      assert.ok(finalConfig.retentionPolicy.lastRunAt);
      assert.ok(finalConfig.retentionPolicy.nextRunAt);
    } finally {
      if (prevSchoolDir === undefined) delete process.env.SCHOOL_CBT_DATA_DIR;
      else process.env.SCHOOL_CBT_DATA_DIR = prevSchoolDir;
      if (prevLiveDir === undefined) delete process.env.LIVE_EVENTS_DATA_DIR;
      else process.env.LIVE_EVENTS_DATA_DIR = prevLiveDir;
      if (prevHybridDir === undefined) delete process.env.HYBRID_SYNC_DATA_DIR;
      else process.env.HYBRID_SYNC_DATA_DIR = prevHybridDir;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
