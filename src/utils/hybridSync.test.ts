import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createInitialSeedDatabase } from '../data/seedData.ts';
import {
  applyHybridDeltaToCBTDatabase,
  buildHybridSyncUrl,
  diffCBTDatabaseForHybridSync,
  getOrCreateDeviceSessionId,
  HYBRID_SYNC_ENDPOINT,
  shouldReactToSyncSignal,
  type HybridRecordRow,
} from './hybridSync.ts';
import {
  buildPostgresPoolConfig,
  deleteHybridRecords,
  resolvePostgresEnv,
  selectHybridRecords,
  upsertHybridRecords,
} from '../db/postgresPool.ts';

test('getOrCreateDeviceSessionId returns rules-compliant unique device session ID', () => {
  const id = getOrCreateDeviceSessionId();
  assert.match(id, /^[a-zA-Z0-9_-]{8,64}$/);
  assert.equal(getOrCreateDeviceSessionId(), id);
});

test('buildHybridSyncUrl constructs relative /.netlify/functions/hybrid-sync URL with optional ?since=', () => {
  const fullUrl = buildHybridSyncUrl('sman1kabun');
  assert.equal(fullUrl, `${HYBRID_SYNC_ENDPOINT}?schoolId=sman1kabun`);

  const sinceIso = '2026-12-05T10:00:00.000Z';
  const deltaUrl = buildHybridSyncUrl('sman1kabun', sinceIso);
  assert.equal(
    deltaUrl,
    `${HYBRID_SYNC_ENDPOINT}?schoolId=sman1kabun&since=2026-12-05T10%3A00%3A00.000Z`
  );

  // Invalid timestamps are safely omitted
  const badSinceUrl = buildHybridSyncUrl('sman1kabun', 'not-a-timestamp');
  assert.equal(badSinceUrl, `${HYBRID_SYNC_ENDPOINT}?schoolId=sman1kabun`);
});

test('shouldReactToSyncSignal suppresses self-echoes and stale signals while reacting to remote updates', () => {
  const localId = 'dev_local_12345678';
  const remoteId = 'dev_remote_87654321';

  // Ignore own device signal
  assert.equal(
    shouldReactToSyncSignal({ last_updated_ms: 2000, updated_by: localId }, localId, 1000),
    false
  );

  // Ignore older or equal timestamp from remote
  assert.equal(
    shouldReactToSyncSignal({ last_updated_ms: 1000, updated_by: remoteId }, localId, 1000),
    false
  );
  assert.equal(
    shouldReactToSyncSignal({ last_updated_ms: 900, updated_by: remoteId }, localId, 1000),
    false
  );

  // React to newer signal from another device
  assert.equal(
    shouldReactToSyncSignal({ last_updated_ms: 2500, updated_by: remoteId }, localId, 1000),
    true
  );
});

test('diffCBTDatabaseForHybridSync & applyHybridDeltaToCBTDatabase sync inserts, updates, and deletes incrementally', () => {
  const baseDb = createInitialSeedDatabase();
  const nextDb = structuredClone(baseDb);

  // Add a new student, modify school name, and delete an existing student if present
  const addedStudent = {
    id: 'stu-hybrid-new-1',
    nisn: '9988776655',
    name: 'Alya Putri Hybrid',
    className: 'XII-1',
    active: true,
  };
  nextDb.students = [addedStudent, ...nextDb.students.slice(1)];
  nextDb.school = { ...nextDb.school, schoolName: 'SMA Negeri 1 Kabun Hybrid' };

  const diff = diffCBTDatabaseForHybridSync('sman1kabun', baseDb, nextDb);
  assert.ok(diff.upserts.some((u) => u.collection === 'students' && u.recordId === 'stu-hybrid-new-1'));
  assert.ok(diff.upserts.some((u) => u.collection === 'school_config' && u.recordId === 'singleton'));

  const removedStudent = baseDb.students[0];
  if (removedStudent) {
    assert.ok(diff.deletes.some((d) => d.collection === 'students' && d.recordId === removedStudent.id));
  }

  // Simulate remote device receiving ONLY the delta rows + deleted tombstones
  const deltaRows: HybridRecordRow[] = diff.upserts.map((u) => ({
    schoolId: 'sman1kabun',
    collection: u.collection,
    recordId: u.recordId,
    payload: u.payload || {},
    deleted: false,
    updatedAt: new Date().toISOString(),
  }));

  const applied = applyHybridDeltaToCBTDatabase(baseDb, deltaRows, diff.deletes);
  assert.equal(applied.changed, true);
  assert.equal(applied.nextDb.school.schoolName, 'SMA Negeri 1 Kabun Hybrid');
  assert.ok(applied.nextDb.students.some((s) => s.id === 'stu-hybrid-new-1'));
  if (removedStudent) {
    assert.equal(
      applied.nextDb.students.some((s) => s.id === removedStudent.id),
      false
    );
  }
});

test('resolvePostgresEnv & buildPostgresPoolConfig configure Cloud SQL Pool with SSL rejectUnauthorized: false', () => {
  assert.equal(resolvePostgresEnv({}), null);

  const env = {
    DB_HOST: '34.101.100.20',
    DB_PORT: '5432',
    DB_USER: 'postgres',
    DB_PASSWORD: 'secret-test-value',
    DB_NAME: 'cerdasexam',
  } as unknown as NodeJS.ProcessEnv;

  const resolved = resolvePostgresEnv(env);
  assert.ok(resolved);
  assert.equal(resolved.host, '34.101.100.20');
  assert.equal(resolved.port, 5432);
  assert.equal(resolved.useSsl, true);

  const poolCfg = buildPostgresPoolConfig(resolved);
  assert.deepEqual(poolCfg.ssl, { rejectUnauthorized: false });
  assert.equal(poolCfg.max, 10);

  // Unix socket disables TCP SSL automatically
  const socketResolved = resolvePostgresEnv({
    ...env,
    DB_HOST: '/cloudsql/proj:asia-southeast1:inst',
  } as unknown as NodeJS.ProcessEnv);
  assert.ok(socketResolved);
  assert.equal(socketResolved.useSsl, false);
  assert.equal(buildPostgresPoolConfig(socketResolved).ssl, undefined);
});

test('hybrid record store supports full SELECT, incremental ?since= delta SELECT, UPSERT, and DELETE tombstones', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cerdasexam-hybrid-test-'));
  const prevDir = process.env.HYBRID_SYNC_DATA_DIR;
  const prevDbHost = process.env.DB_HOST;
  process.env.HYBRID_SYNC_DATA_DIR = tmpDir;
  delete process.env.DB_HOST;

  try {
    // 1. Insert 2 students
    const insertRes = await upsertHybridRecords('test_school', [
      {
        collection: 'students',
        recordId: 'stu-1',
        payload: { id: 'stu-1', nisn: '1001', name: 'Siswa Satu', className: 'X-1', active: true },
      },
      {
        collection: 'students',
        recordId: 'stu-2',
        payload: { id: 'stu-2', nisn: '1002', name: 'Siswa Dua', className: 'X-1', active: true },
      },
    ]);
    assert.equal(insertRes.upsertedCount, 2);

    // 2. Full SELECT returns both rows
    const fullRes = await selectHybridRecords('test_school');
    assert.equal(fullRes.mode, 'full');
    assert.equal(fullRes.records.length, 2);

    const checkpoint = fullRes.serverTime;
    // Wait 15ms so subsequent mutations have strictly greater timestamps
    await new Promise((r) => setTimeout(r, 15));

    // 3. Update stu-1 and delete stu-2
    await upsertHybridRecords('test_school', [
      {
        collection: 'students',
        recordId: 'stu-1',
        payload: { id: 'stu-1', nisn: '1001', name: 'Siswa Satu Diedit', className: 'X-1', active: true },
      },
    ]);
    await deleteHybridRecords('test_school', [{ collection: 'students', recordId: 'stu-2' }]);

    // 4. Incremental ?since= checkpoint returns ONLY the changed row + tombstone
    const deltaRes = await selectHybridRecords('test_school', checkpoint);
    assert.equal(deltaRes.mode, 'delta');
    assert.equal(deltaRes.records.length, 1);
    assert.equal(deltaRes.records[0].recordId, 'stu-1');
    assert.equal(deltaRes.records[0].payload.name, 'Siswa Satu Diedit');
    assert.equal(deltaRes.deletedRecords.length, 1);
    assert.equal(deltaRes.deletedRecords[0].recordId, 'stu-2');
  } finally {
    if (prevDir === undefined) delete process.env.HYBRID_SYNC_DATA_DIR;
    else process.env.HYBRID_SYNC_DATA_DIR = prevDir;
    if (prevDbHost !== undefined) process.env.DB_HOST = prevDbHost;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
