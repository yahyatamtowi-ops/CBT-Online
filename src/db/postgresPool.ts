import fs from 'node:fs';
import path from 'node:path';
import { Pool, type PoolConfig } from 'pg';
import {
  isValidHybridCollection,
  sanitizeHybridRecordId,
  sanitizeHybridSchoolId,
  type HybridCollectionName,
  type HybridMutationInput,
  type HybridRecordRow,
} from '../utils/hybridSync.ts';

/**
 * Server-only PostgreSQL (Cloud SQL) Connection Pool + Auto-Schema Initializer.
 * NEVER import this module from frontend/browser code.
 */

interface ResolvedDbEnv {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  useSsl: boolean;
}

export function resolvePostgresEnv(env: NodeJS.ProcessEnv = process.env): ResolvedDbEnv | null {
  const host = (env.DB_HOST || env.SQL_HOST || '').trim();
  const user = (env.DB_USER || env.SQL_USER || '').trim();
  const password = env.DB_PASSWORD ?? env.SQL_PASSWORD ?? '';
  const database = (env.DB_NAME || env.SQL_DB_NAME || '').trim();
  const portRaw = Number(env.DB_PORT || env.SQL_PORT || '5432');
  const port = Number.isFinite(portRaw) && portRaw > 0 && portRaw <= 65535 ? Math.floor(portRaw) : 5432;

  if (!host || !user || !database) {
    return null;
  }

  const sslRaw = String(env.DB_SSL ?? 'true').trim().toLowerCase();
  const isUnixSocket = host.startsWith('/');
  const useSsl = !isUnixSocket && sslRaw !== 'false' && sslRaw !== '0';

  return { host, port, user, password, database, useSsl };
}

export function buildPostgresPoolConfig(resolved: ResolvedDbEnv): PoolConfig {
  const config: PoolConfig = {
    host: resolved.host,
    port: resolved.port,
    user: resolved.user,
    password: resolved.password,
    database: resolved.database,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  };

  if (resolved.useSsl) {
    config.ssl = {
      rejectUnauthorized: false,
    };
  }

  return config;
}

export function isPostgresConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolvePostgresEnv(env) !== null;
}

const globalForPg = globalThis as unknown as {
  __cerdasExamPgPool?: Pool;
  __cerdasExamPgSchemaReady?: Promise<void>;
};

export function getPostgresPool(): Pool | null {
  const resolved = resolvePostgresEnv();
  if (!resolved) return null;

  if (!globalForPg.__cerdasExamPgPool) {
    const pool = new Pool(buildPostgresPoolConfig(resolved));
    pool.on('error', (err) => {
      console.error('[Cloud SQL Pool] Unexpected idle client error:', err.message);
    });
    globalForPg.__cerdasExamPgPool = pool;
  }

  return globalForPg.__cerdasExamPgPool;
}

const AUTO_INIT_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cbt_records (
  school_id TEXT NOT NULL,
  collection_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  deleted BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, collection_name, record_id)
);

CREATE INDEX IF NOT EXISTS idx_cbt_records_school_updated
  ON cbt_records (school_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS cbt_school_snapshots (
  school_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS platform_registry_state (
  registry_key TEXT PRIMARY KEY,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

/**
 * Lazily and idempotently initializes all required Cloud SQL PostgreSQL tables
 * on first request. Never runs eagerly at module import time.
 */
export async function ensureHybridTablesInitialized(): Promise<Pool | null> {
  const pool = getPostgresPool();
  if (!pool) return null;

  if (!globalForPg.__cerdasExamPgSchemaReady) {
    globalForPg.__cerdasExamPgSchemaReady = pool
      .query(AUTO_INIT_SCHEMA_SQL)
      .then(() => undefined)
      .catch((err) => {
        // Clear memoized promise so next request can retry if transient startup hiccup occurred
        globalForPg.__cerdasExamPgSchemaReady = undefined;
        throw err;
      });
  }

  await globalForPg.__cerdasExamPgSchemaReady;
  return pool;
}

// =============================================================================
// Local Fallback Store (used automatically when DB_HOST is unset in preview/dev)
// Preserves exact row-level `?since=` incremental delta & tombstone semantics.
// =============================================================================

interface FallbackSchoolFile {
  records: Record<string, HybridRecordRow>;
}

const fallbackMemoryStore = new Map<string, FallbackSchoolFile>();

function getFallbackDir(): string {
  const customDir = process.env.HYBRID_SYNC_DATA_DIR;
  if (customDir && customDir.trim()) {
    return path.resolve(customDir.trim());
  }
  if (process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return path.resolve('/tmp', 'cerdasexam-hybrid-sync');
  }
  return path.resolve(process.cwd(), '.data', 'hybrid-sync');
}

function readFallbackSchool(schoolId: string): FallbackSchoolFile {
  const cached = fallbackMemoryStore.get(schoolId);
  const filePath = path.join(getFallbackDir(), `${schoolId}.json`);
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as FallbackSchoolFile;
      if (parsed && typeof parsed === 'object' && parsed.records && typeof parsed.records === 'object') {
        fallbackMemoryStore.set(schoolId, parsed);
        return parsed;
      }
    }
  } catch {
    // Fall back to memory copy
  }
  if (cached) return cached;
  const fresh: FallbackSchoolFile = { records: {} };
  fallbackMemoryStore.set(schoolId, fresh);
  return fresh;
}

function writeFallbackSchool(schoolId: string, data: FallbackSchoolFile): void {
  fallbackMemoryStore.set(schoolId, data);
  try {
    const dir = getFallbackDir();
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const filePath = path.join(dir, `${schoolId}.json`);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    // Memory fallback already updated
  }
}

// =============================================================================
// Hybrid Record CRUD Operations (Cloud SQL PostgreSQL primary, local fallback)
// =============================================================================

export interface SelectHybridRecordsResult {
  storage: 'postgres' | 'local_fallback';
  mode: 'full' | 'delta';
  serverTime: string;
  records: HybridRecordRow[];
  deletedRecords: Array<{
    collection: HybridCollectionName;
    recordId: string;
    updatedAt: string;
  }>;
}

export async function selectHybridRecords(
  rawSchoolId: string,
  sinceIso?: string | null,
  collectionFilter?: HybridCollectionName | null
): Promise<SelectHybridRecordsResult> {
  const schoolId = sanitizeHybridSchoolId(rawSchoolId);
  if (!schoolId) {
    throw new Error('ID sekolah tidak valid.');
  }

  const parsedSinceMs = sinceIso ? Date.parse(sinceIso) : Number.NaN;
  const hasSince = Number.isFinite(parsedSinceMs);
  const sinceDate = hasSince ? new Date(parsedSinceMs) : null;
  const mode: 'full' | 'delta' = hasSince ? 'delta' : 'full';

  const pool = await ensureHybridTablesInitialized();
  if (pool) {
    const params: unknown[] = [schoolId];
    const clauses: string[] = ['school_id = $1'];

    if (collectionFilter && isValidHybridCollection(collectionFilter)) {
      params.push(collectionFilter);
      clauses.push(`collection_name = $${params.length}`);
    }

    if (sinceDate) {
      params.push(sinceDate.toISOString());
      clauses.push(`updated_at > $${params.length}::timestamptz`);
    } else {
      // On full initial load, skip already-deleted tombstones
      clauses.push('deleted = FALSE');
    }

    const sql = `
      SELECT school_id, collection_name, record_id, payload, deleted, updated_at, NOW() AS server_now
      FROM cbt_records
      WHERE ${clauses.join(' AND ')}
      ORDER BY updated_at ASC
      LIMIT 15000
    `;
    const result = await pool.query(sql, params);

    let serverTime = new Date().toISOString();
    if (result.rows.length > 0 && result.rows[0].server_now) {
      serverTime = new Date(result.rows[0].server_now).toISOString();
    } else {
      const nowRes = await pool.query('SELECT NOW() AS server_now');
      if (nowRes.rows[0]?.server_now) {
        serverTime = new Date(nowRes.rows[0].server_now).toISOString();
      }
    }

    const records: HybridRecordRow[] = [];
    const deletedRecords: Array<{
      collection: HybridCollectionName;
      recordId: string;
      updatedAt: string;
    }> = [];

    for (const r of result.rows) {
      if (!isValidHybridCollection(r.collection_name)) continue;
      const updatedAt = new Date(r.updated_at).toISOString();
      if (r.deleted) {
        deletedRecords.push({
          collection: r.collection_name,
          recordId: String(r.record_id),
          updatedAt,
        });
      } else {
        records.push({
          schoolId: String(r.school_id),
          collection: r.collection_name,
          recordId: String(r.record_id),
          payload:
            r.payload && typeof r.payload === 'object'
              ? (r.payload as Record<string, unknown>)
              : {},
          deleted: false,
          updatedAt,
        });
      }
    }

    return {
      storage: 'postgres',
      mode,
      serverTime,
      records,
      deletedRecords,
    };
  }

  // Fallback local row store (identical ?since= semantics for preview)
  const store = readFallbackSchool(schoolId);
  const serverTime = new Date().toISOString();
  const records: HybridRecordRow[] = [];
  const deletedRecords: Array<{
    collection: HybridCollectionName;
    recordId: string;
    updatedAt: string;
  }> = [];

  for (const row of Object.values(store.records)) {
    if (collectionFilter && row.collection !== collectionFilter) continue;
    const rowMs = Date.parse(row.updatedAt);
    if (sinceDate) {
      if (!Number.isFinite(rowMs) || rowMs <= sinceDate.getTime()) continue;
    } else if (row.deleted) {
      continue;
    }

    if (row.deleted) {
      deletedRecords.push({
        collection: row.collection,
        recordId: row.recordId,
        updatedAt: row.updatedAt,
      });
    } else {
      records.push(row);
    }
  }

  records.sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));

  return {
    storage: 'local_fallback',
    mode,
    serverTime,
    records,
    deletedRecords,
  };
}

export async function upsertHybridRecords(
  rawSchoolId: string,
  items: HybridMutationInput[]
): Promise<{
  storage: 'postgres' | 'local_fallback';
  serverTime: string;
  upsertedCount: number;
}> {
  const schoolId = sanitizeHybridSchoolId(rawSchoolId);
  if (!schoolId) {
    throw new Error('ID sekolah tidak valid.');
  }

  const validItems: Array<{
    collection: HybridCollectionName;
    recordId: string;
    payload: Record<string, unknown>;
  }> = [];

  for (const item of items.slice(0, 8000)) {
    if (!item || typeof item !== 'object') continue;
    if (!isValidHybridCollection(item.collection)) continue;
    const recordId = sanitizeHybridRecordId(item.recordId);
    if (!recordId) continue;
    const payload =
      item.payload && typeof item.payload === 'object' && !Array.isArray(item.payload)
        ? item.payload
        : {};
    validItems.push({ collection: item.collection, recordId, payload });
  }

  const pool = await ensureHybridTablesInitialized();
  if (pool) {
    if (validItems.length === 0) {
      const nowRes = await pool.query('SELECT NOW() AS server_now');
      return {
        storage: 'postgres',
        serverTime: new Date(nowRes.rows[0]?.server_now || Date.now()).toISOString(),
        upsertedCount: 0,
      };
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let serverTime = new Date().toISOString();

      // Batch in chunks of 250 parameterized rows to stay fast & well under PostgreSQL parameter limits
      const CHUNK_SIZE = 250;
      for (let i = 0; i < validItems.length; i += CHUNK_SIZE) {
        const chunk = validItems.slice(i, i + CHUNK_SIZE);
        const valuesClauses: string[] = [];
        const params: unknown[] = [];

        chunk.forEach((row, idx) => {
          const offset = idx * 4;
          valuesClauses.push(
            `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}::jsonb, FALSE, NOW())`
          );
          params.push(schoolId, row.collection, row.recordId, JSON.stringify(row.payload));
        });

        const sql = `
          INSERT INTO cbt_records (school_id, collection_name, record_id, payload, deleted, updated_at)
          VALUES ${valuesClauses.join(', ')}
          ON CONFLICT (school_id, collection_name, record_id)
          DO UPDATE SET
            payload = EXCLUDED.payload,
            deleted = FALSE,
            updated_at = NOW()
          RETURNING updated_at
        `;
        const res = await client.query(sql, params);
        if (res.rows[0]?.updated_at) {
          serverTime = new Date(res.rows[0].updated_at).toISOString();
        }
      }

      await client.query('COMMIT');
      return {
        storage: 'postgres',
        serverTime,
        upsertedCount: validItems.length,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  // Fallback local row store
  const store = readFallbackSchool(schoolId);
  const serverTime = new Date().toISOString();
  for (const row of validItems) {
    const key = `${row.collection}::${row.recordId}`;
    store.records[key] = {
      schoolId,
      collection: row.collection,
      recordId: row.recordId,
      payload: row.payload,
      deleted: false,
      updatedAt: serverTime,
    };
  }
  writeFallbackSchool(schoolId, store);

  return {
    storage: 'local_fallback',
    serverTime,
    upsertedCount: validItems.length,
  };
}

export async function deleteHybridRecords(
  rawSchoolId: string,
  targets: Array<{ collection: HybridCollectionName; recordId: string }>
): Promise<{
  storage: 'postgres' | 'local_fallback';
  serverTime: string;
  deletedCount: number;
}> {
  const schoolId = sanitizeHybridSchoolId(rawSchoolId);
  if (!schoolId) {
    throw new Error('ID sekolah tidak valid.');
  }

  const validTargets: Array<{ collection: HybridCollectionName; recordId: string }> = [];
  for (const item of targets.slice(0, 5000)) {
    if (!item || typeof item !== 'object') continue;
    if (!isValidHybridCollection(item.collection)) continue;
    const recordId = sanitizeHybridRecordId(item.recordId);
    if (!recordId) continue;
    validTargets.push({ collection: item.collection, recordId });
  }

  const pool = await ensureHybridTablesInitialized();
  if (pool) {
    if (validTargets.length === 0) {
      const nowRes = await pool.query('SELECT NOW() AS server_now');
      return {
        storage: 'postgres',
        serverTime: new Date(nowRes.rows[0]?.server_now || Date.now()).toISOString(),
        deletedCount: 0,
      };
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let serverTime = new Date().toISOString();

      // Mark soft-deleted tombstones with updated_at = NOW() so remote clients sync deletions via ?since=
      for (const target of validTargets) {
        const res = await client.query(
          `
          INSERT INTO cbt_records (school_id, collection_name, record_id, payload, deleted, updated_at)
          VALUES ($1, $2, $3, '{}'::jsonb, TRUE, NOW())
          ON CONFLICT (school_id, collection_name, record_id)
          DO UPDATE SET
            deleted = TRUE,
            payload = '{}'::jsonb,
            updated_at = NOW()
          RETURNING updated_at
          `,
          [schoolId, target.collection, target.recordId]
        );
        if (res.rows[0]?.updated_at) {
          serverTime = new Date(res.rows[0].updated_at).toISOString();
        }
      }

      await client.query('COMMIT');
      return {
        storage: 'postgres',
        serverTime,
        deletedCount: validTargets.length,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  const store = readFallbackSchool(schoolId);
  const serverTime = new Date().toISOString();
  for (const target of validTargets) {
    const key = `${target.collection}::${target.recordId}`;
    store.records[key] = {
      schoolId,
      collection: target.collection,
      recordId: target.recordId,
      payload: {},
      deleted: true,
      updatedAt: serverTime,
    };
  }
  writeFallbackSchool(schoolId, store);

  return {
    storage: 'local_fallback',
    serverTime,
    deletedCount: validTargets.length,
  };
}

// =============================================================================
// School Snapshot & Platform Registry Helpers (Cloud SQL Primary when DB_HOST set)
// =============================================================================

export async function readSchoolSnapshotFromPostgres(schoolId: string): Promise<{
  schoolId: string;
  version: number;
  updatedAt: number;
  data: Record<string, unknown>;
} | null> {
  const safeId = sanitizeHybridSchoolId(schoolId);
  if (!safeId) return null;
  const pool = await ensureHybridTablesInitialized();
  if (!pool) return null;

  const res = await pool.query(
    'SELECT school_id, version, payload, updated_at FROM cbt_school_snapshots WHERE school_id = $1',
    [safeId]
  );
  const row = res.rows[0];
  if (!row || !row.payload || typeof row.payload !== 'object') return null;

  return {
    schoolId: String(row.school_id),
    version: Number(row.version) || 1,
    updatedAt: new Date(row.updated_at).getTime(),
    data: row.payload as Record<string, unknown>,
  };
}

export async function writeSchoolSnapshotToPostgres(
  schoolId: string,
  data: Record<string, unknown>
): Promise<{
  schoolId: string;
  version: number;
  updatedAt: number;
} | null> {
  const safeId = sanitizeHybridSchoolId(schoolId);
  if (!safeId) return null;
  const pool = await ensureHybridTablesInitialized();
  if (!pool) return null;

  const res = await pool.query(
    `
    INSERT INTO cbt_school_snapshots (school_id, version, payload, updated_at)
    VALUES ($1, 1, $2::jsonb, NOW())
    ON CONFLICT (school_id)
    DO UPDATE SET
      version = cbt_school_snapshots.version + 1,
      payload = EXCLUDED.payload,
      updated_at = NOW()
    RETURNING school_id, version, updated_at
    `,
    [safeId, JSON.stringify(data)]
  );
  const row = res.rows[0];
  return {
    schoolId: String(row.school_id),
    version: Number(row.version) || 1,
    updatedAt: new Date(row.updated_at).getTime(),
  };
}

export async function readPlatformRegistryFromPostgres(
  registryKey = 'registry_v1'
): Promise<unknown | null> {
  const pool = await ensureHybridTablesInitialized();
  if (!pool) return null;

  const res = await pool.query(
    'SELECT payload FROM platform_registry_state WHERE registry_key = $1',
    [registryKey]
  );
  return res.rows[0]?.payload ?? null;
}

export async function writePlatformRegistryToPostgres(
  payload: unknown,
  registryKey = 'registry_v1'
): Promise<boolean> {
  const pool = await ensureHybridTablesInitialized();
  if (!pool) return false;

  await pool.query(
    `
    INSERT INTO platform_registry_state (registry_key, payload, updated_at)
    VALUES ($1, $2::jsonb, NOW())
    ON CONFLICT (registry_key)
    DO UPDATE SET
      payload = EXCLUDED.payload,
      updated_at = NOW()
    `,
    [registryKey, JSON.stringify(payload)]
  );
  return true;
}
