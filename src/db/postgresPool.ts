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

import type { DataCleanupCategoryId, PostgresTableMetric } from '../types/platform.ts';
import { estimateJsonByteSize, isOlderThanRetentionDays } from '../utils/dataMonitorLogic.ts';

interface ResolvedDbEnv {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  useSsl: boolean;
  provider: 'google_cloud' | 'neon';
  source?: 'url' | 'discrete';
}

const PLACEHOLDER_DB_TOKENS = new Set([
  'db_host',
  'db_port',
  'db_user',
  'db_password',
  'db_pass',
  'db_name',
  'db_database',
  'sql_host',
  'sql_port',
  'sql_user',
  'sql_password',
  'sql_db_name',
  'neon_database_url',
  'cloud_sql_database_url',
  'database_url',
  'your_host',
  'your_user',
  'your_username',
  'your_password',
  'your_db_name',
  'your_database',
  'change_me',
  'changeme',
  'placeholder',
  'nama_user',
  'nama_database',
  'kata_sandi',
]);

export function stripWrappingQuotes(raw: string, trimInner = true): string {
  const outer = String(raw ?? '').trim();
  if (outer.length >= 2) {
    const first = outer[0];
    const last = outer[outer.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      const inner = outer.slice(1, -1);
      return trimInner ? inner.trim() : inner;
    }
  }
  return trimInner ? outer : String(raw ?? '');
}

export function isPlaceholderDbValue(raw: string | undefined): boolean {
  const normalized = stripWrappingQuotes(String(raw ?? '')).toLowerCase();
  if (!normalized) return false;
  if (PLACEHOLDER_DB_TOKENS.has(normalized)) return true;
  if (/^<[^<>]+>$/.test(normalized)) return true;
  if (/^\$\{[a-z0-9_]+\}$/i.test(normalized)) return true;
  return false;
}

export function findPlaceholderDbFields(resolved: ResolvedDbEnv): string[] {
  const badFields: string[] = [];
  const discrete = resolved.source === 'discrete';
  if (isPlaceholderDbValue(resolved.host)) {
    badFields.push(discrete ? 'DB_HOST' : 'host URL');
  }
  if (isPlaceholderDbValue(resolved.user)) {
    badFields.push(discrete ? 'DB_USER' : 'username URL');
  }
  if (isPlaceholderDbValue(resolved.password)) {
    badFields.push(discrete ? 'DB_PASSWORD' : 'password URL');
  }
  if (isPlaceholderDbValue(resolved.database)) {
    badFields.push(discrete ? 'DB_NAME' : 'nama database URL');
  }
  return badFields;
}

export function validateResolvedPostgresEnv(resolved: ResolvedDbEnv): string | null {
  const badFields = findPlaceholderDbFields(resolved);
  if (badFields.length === 0) return null;

  const providerLabel = resolved.provider === 'neon' ? 'Neon' : 'Cloud SQL';
  const hint =
    resolved.provider === 'neon'
      ? 'Isi NEON_DATABASE_URL (salin Connection string lengkap dari Neon Console → Connect) atau ganti nilai tersebut dengan kredensial asli Neon tanpa tanda kutip, lalu redeploy di Netlify.'
      : 'Isi CLOUD_SQL_DATABASE_URL atau ganti nilai tersebut dengan kredensial asli Cloud SQL tanpa tanda kutip, lalu redeploy di Netlify.';

  return `Nilai variabel lingkungan (${badFields.join(', ')}) di Netlify masih berisi teks nama variabel/placeholder, bukan kredensial asli ${providerLabel}. ${hint}`;
}

export function formatPostgresErrorMessage(
  err: unknown,
  target: 'google_cloud' | 'neon',
  userLabel?: string
): string {
  const rawMessage = err instanceof Error ? err.message : '';
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  const providerLabel = target === 'neon' ? 'Neon' : 'Cloud SQL';
  const preferredUrlVar = target === 'neon' ? 'NEON_DATABASE_URL' : 'CLOUD_SQL_DATABASE_URL';

  if (code === '28P01' || /password authentication failed/i.test(rawMessage)) {
    const safeUser = userLabel ? stripWrappingQuotes(userLabel) : '';
    if (safeUser && isPlaceholderDbValue(safeUser)) {
      return `Autentikasi gagal untuk user '${safeUser}'. Variabel DB_USER di Netlify masih berisi teks placeholder '${safeUser}', bukan username asli ${providerLabel}. Isi ${preferredUrlVar} dengan Connection string lengkap dari konsol ${providerLabel} (atau ganti DB_USER, DB_PASSWORD, dan DB_NAME dengan nilai asli tanpa tanda kutip), lalu redeploy.`;
    }
    const userPart = safeUser ? ` untuk user '${safeUser}'` : '';
    return `Autentikasi password gagal${userPart} di ${providerLabel}. Periksa kembali ${preferredUrlVar} atau pasangan DB_USER & DB_PASSWORD di Environment Variables Netlify (pastikan tidak ada tanda kutip/spasi tambahan atau reset password di konsol ${providerLabel}), lalu redeploy.`;
  }

  if (code === '3D000' || /database .* does not exist/i.test(rawMessage)) {
    return `Database ${providerLabel} tidak ditemukan. Pastikan DB_NAME atau nama database pada ${preferredUrlVar} sudah benar${target === 'neon' ? ' (biasanya neondb)' : ''}.`;
  }

  if (code === 'ENOTFOUND') {
    return `Host ${providerLabel} tidak ditemukan (DNS gagal). Periksa kembali DB_HOST atau hostname pada ${preferredUrlVar} di Environment Variables Netlify.`;
  }

  if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT') {
    return `Koneksi ke server ${providerLabel} ditolak atau melewati batas waktu. Pastikan instance aktif, host/port benar, dan SSL diaktifkan.`;
  }

  return rawMessage || 'Gagal membaca statistik PostgreSQL.';
}

function isNeonHost(host: string): boolean {
  const lower = host.trim().toLowerCase();
  return lower.includes('neon.tech') || lower.includes('.neon.');
}

function parsePostgresConnectionUrl(
  rawUrl: string | undefined,
  forcedProvider?: 'google_cloud' | 'neon'
): ResolvedDbEnv | null {
  const trimmed = stripWrappingQuotes(String(rawUrl || ''));
  if (!trimmed || (!trimmed.startsWith('postgres://') && !trimmed.startsWith('postgresql://'))) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.trim();
    const user = decodeURIComponent(parsed.username || '').trim();
    const password = decodeURIComponent(parsed.password || '');
    const database = parsed.pathname.replace(/^\/+/, '').trim();
    const portNum = parsed.port ? Number(parsed.port) : 5432;
    const port = Number.isFinite(portNum) && portNum > 0 && portNum <= 65535 ? Math.floor(portNum) : 5432;
    if (!host || !user || !database) return null;
    const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    const provider: 'google_cloud' | 'neon' =
      forcedProvider || (isNeonHost(host) ? 'neon' : 'google_cloud');
    const useSsl = provider === 'neon' || isNeonHost(host) ? true : sslMode !== 'disable';
    return { host, port, user, password, database, useSsl, provider, source: 'url' };
  } catch {
    return null;
  }
}

export function resolveProviderPostgresEnv(
  target: 'google_cloud' | 'neon',
  env: NodeJS.ProcessEnv = process.env
): ResolvedDbEnv | null {
  const host = stripWrappingQuotes(env.DB_HOST || env.SQL_HOST || env.PGHOST || '');
  const user = stripWrappingQuotes(env.DB_USER || env.SQL_USER || env.PGUSER || '');
  const password = stripWrappingQuotes(
    env.DB_PASSWORD ?? env.SQL_PASSWORD ?? env.PGPASSWORD ?? '',
    false
  );
  const database = stripWrappingQuotes(env.DB_NAME || env.SQL_DB_NAME || env.PGDATABASE || '');
  const portRaw = Number(stripWrappingQuotes(env.DB_PORT || env.SQL_PORT || env.PGPORT || '5432'));
  const port = Number.isFinite(portRaw) && portRaw > 0 && portRaw <= 65535 ? Math.floor(portRaw) : 5432;
  const sslRaw = stripWrappingQuotes(String(env.DB_SSL ?? env.PGSSLMODE ?? 'true')).toLowerCase();
  const isUnixSocket = host.startsWith('/');
  const neonDiscrete = isNeonHost(host);
  const useSsl = neonDiscrete
    ? true
    : !isUnixSocket && sslRaw !== 'false' && sslRaw !== '0' && sslRaw !== 'disable';

  const fromDiscrete =
    host && user && database
      ? ({
          host,
          port,
          user,
          password,
          database,
          useSsl,
          provider: neonDiscrete ? 'neon' : 'google_cloud',
          source: 'discrete',
        } as ResolvedDbEnv)
      : null;

  if (target === 'neon') {
    const candidates: Array<ResolvedDbEnv | null> = [
      parsePostgresConnectionUrl(env.NEON_DATABASE_URL, 'neon'),
      parsePostgresConnectionUrl(env.NETLIFY_DATABASE_URL, 'neon'),
      parsePostgresConnectionUrl(env.NETLIFY_DATABASE_URL_UNPOOLED, 'neon'),
      parsePostgresConnectionUrl(env.DATABASE_URL_UNPOOLED),
      parsePostgresConnectionUrl(env.POSTGRES_URL),
      parsePostgresConnectionUrl(env.DATABASE_URL),
      fromDiscrete,
    ].filter((entry) => entry !== null && entry.provider === 'neon');

    const validMatch = candidates.find((entry) => entry && validateResolvedPostgresEnv(entry) === null);
    return validMatch || candidates[0] || null;
  }

  // target === 'google_cloud'
  const gcpCandidates: Array<ResolvedDbEnv | null> = [
    fromDiscrete,
    parsePostgresConnectionUrl(env.CLOUD_SQL_DATABASE_URL, 'google_cloud'),
    parsePostgresConnectionUrl(env.POSTGRES_URL),
    parsePostgresConnectionUrl(env.DATABASE_URL),
  ].filter((entry) => entry !== null && entry.provider === 'google_cloud');

  const validGcpMatch = gcpCandidates.find((entry) => entry && validateResolvedPostgresEnv(entry) === null);
  return validGcpMatch || gcpCandidates[0] || null;
}

export function resolvePostgresEnv(env: NodeJS.ProcessEnv = process.env): ResolvedDbEnv | null {
  const gcp = resolveProviderPostgresEnv('google_cloud', env);
  const neon = resolveProviderPostgresEnv('neon', env);
  if (gcp && validateResolvedPostgresEnv(gcp) === null) return gcp;
  if (neon && validateResolvedPostgresEnv(neon) === null) return neon;
  return gcp || neon;
}

export function detectPrimaryPostgresProvider(
  env: NodeJS.ProcessEnv = process.env
): 'google_cloud' | 'neon' | null {
  const resolved = resolvePostgresEnv(env);
  return resolved ? resolved.provider : null;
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
  const resolved = resolvePostgresEnv(env);
  if (!resolved) return false;
  return validateResolvedPostgresEnv(resolved) === null;
}

const globalForPg = globalThis as unknown as {
  __cerdasExamPgPool?: Pool;
  __cerdasExamPgSchemaReady?: Promise<void>;
};

export function getPostgresPool(): Pool | null {
  const resolved = resolvePostgresEnv();
  if (!resolved || validateResolvedPostgresEnv(resolved) !== null) return null;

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

// =============================================================================
// Data Monitor Inspection & Selective Purge Helpers (Cloud SQL, Neon, Fallback)
// =============================================================================

const globalForProviderPools = globalThis as unknown as {
  __cerdasExamProviderPools?: Partial<Record<'google_cloud' | 'neon', Pool>>;
};

function getProviderPool(target: 'google_cloud' | 'neon'): { pool: Pool; env: ResolvedDbEnv } | null {
  const resolved = resolveProviderPostgresEnv(target);
  if (!resolved || validateResolvedPostgresEnv(resolved) !== null) return null;

  const primary = resolvePostgresEnv();
  if (primary && primary.provider === target && primary.host === resolved.host && primary.database === resolved.database) {
    const primaryPool = getPostgresPool();
    if (primaryPool) return { pool: primaryPool, env: resolved };
  }

  if (!globalForProviderPools.__cerdasExamProviderPools) {
    globalForProviderPools.__cerdasExamProviderPools = {};
  }
  if (!globalForProviderPools.__cerdasExamProviderPools[target]) {
    const pool = new Pool({
      ...buildPostgresPoolConfig(resolved),
      max: 4,
    });
    pool.on('error', (err) => {
      console.error(`[${target} Pool] Unexpected idle client error:`, err.message);
    });
    globalForProviderPools.__cerdasExamProviderPools[target] = pool;
  }
  return { pool: globalForProviderPools.__cerdasExamProviderPools[target]!, env: resolved };
}

function redactHostLabel(host: string, database: string): string {
  const cleanHost = host.trim();
  const maskedHost =
    cleanHost.length > 36
      ? `${cleanHost.slice(0, 18)}…${cleanHost.slice(-14)}`
      : cleanHost;
  return `${maskedHost} / ${database}`;
}

export interface PostgresProviderInspectionResult {
  configured: boolean;
  connected: boolean;
  hostLabel: string;
  databaseName: string;
  databaseBytes: number;
  activeConnections: number;
  tables: PostgresTableMetric[];
  tombstoneRows: number;
  tombstoneBytes: number;
  errorMessage?: string;
}

export async function inspectPostgresProviderStats(
  target: 'google_cloud' | 'neon'
): Promise<PostgresProviderInspectionResult> {
  const resolved = resolveProviderPostgresEnv(target);
  if (!resolved) {
    return {
      configured: false,
      connected: false,
      hostLabel: target === 'neon' ? 'NEON_DATABASE_URL belum diatur' : 'DB_HOST / Cloud SQL belum diatur',
      databaseName: '-',
      databaseBytes: 0,
      activeConnections: 0,
      tables: [],
      tombstoneRows: 0,
      tombstoneBytes: 0,
    };
  }

  const hostLabel = redactHostLabel(resolved.host, resolved.database);
  const configValidationError = validateResolvedPostgresEnv(resolved);
  if (configValidationError) {
    return {
      configured: true,
      connected: false,
      hostLabel,
      databaseName: resolved.database,
      databaseBytes: 0,
      activeConnections: 0,
      tables: [],
      tombstoneRows: 0,
      tombstoneBytes: 0,
      errorMessage: configValidationError,
    };
  }

  const entry = getProviderPool(target);
  if (!entry) {
    return {
      configured: false,
      connected: false,
      hostLabel,
      databaseName: resolved.database,
      databaseBytes: 0,
      activeConnections: 0,
      tables: [],
      tombstoneRows: 0,
      tombstoneBytes: 0,
    };
  }

  const { pool, env } = entry;

  try {
    const dbMetaRes = await pool.query(
      `SELECT pg_database_size(current_database())::bigint AS db_bytes, current_database() AS db_name`
    );
    const databaseBytes = Number(dbMetaRes.rows[0]?.db_bytes || 0);
    const databaseName = String(dbMetaRes.rows[0]?.db_name || env.database);

    let activeConnections = 0;
    try {
      const connRes = await pool.query(
        `SELECT count(*)::int AS active_conns FROM pg_stat_activity WHERE datname = current_database()`
      );
      activeConnections = Number(connRes.rows[0]?.active_conns || 0);
    } catch {
      activeConnections = 1;
    }

    const tables: PostgresTableMetric[] = [];
    let tombstoneRows = 0;
    let tombstoneBytes = 0;

    // Inspect strictly allowlisted application tables (no dynamic user table names)
    const regCheck = await pool.query(
      `SELECT
        to_regclass('public.cbt_records') AS has_cbt_records,
        to_regclass('public.cbt_school_snapshots') AS has_snapshots,
        to_regclass('public.platform_registry_state') AS has_registry`
    );
    const flags = regCheck.rows[0] || {};

    if (flags.has_cbt_records) {
      const stat = await pool.query(
        `SELECT
          count(*)::int AS total_rows,
          count(*) FILTER (WHERE deleted = TRUE)::int AS deleted_rows,
          pg_total_relation_size('public.cbt_records')::bigint AS total_bytes,
          COALESCE(SUM(octet_length(payload::text)) FILTER (WHERE deleted = TRUE), 0)::bigint AS deleted_bytes
         FROM cbt_records`
      );
      const r = stat.rows[0] || {};
      tombstoneRows = Number(r.deleted_rows || 0);
      tombstoneBytes = Number(r.deleted_bytes || 0) + tombstoneRows * 96;
      tables.push({
        tableName: 'cbt_records',
        rowCount: Number(r.total_rows || 0),
        deadOrDeletedRows: tombstoneRows,
        totalBytes: Number(r.total_bytes || 0),
      });
    }

    if (flags.has_snapshots) {
      const stat = await pool.query(
        `SELECT
          count(*)::int AS total_rows,
          pg_total_relation_size('public.cbt_school_snapshots')::bigint AS total_bytes
         FROM cbt_school_snapshots`
      );
      const r = stat.rows[0] || {};
      tables.push({
        tableName: 'cbt_school_snapshots',
        rowCount: Number(r.total_rows || 0),
        deadOrDeletedRows: 0,
        totalBytes: Number(r.total_bytes || 0),
      });
    }

    if (flags.has_registry) {
      const stat = await pool.query(
        `SELECT
          count(*)::int AS total_rows,
          pg_total_relation_size('public.platform_registry_state')::bigint AS total_bytes
         FROM platform_registry_state`
      );
      const r = stat.rows[0] || {};
      tables.push({
        tableName: 'platform_registry_state',
        rowCount: Number(r.total_rows || 0),
        deadOrDeletedRows: 0,
        totalBytes: Number(r.total_bytes || 0),
      });
    }

    return {
      configured: true,
      connected: true,
      hostLabel,
      databaseName,
      databaseBytes,
      activeConnections,
      tables,
      tombstoneRows,
      tombstoneBytes,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      hostLabel,
      databaseName: env.database,
      databaseBytes: 0,
      activeConnections: 0,
      tables: [],
      tombstoneRows: 0,
      tombstoneBytes: 0,
      errorMessage: formatPostgresErrorMessage(err, target, env.user),
    };
  }
}

export interface LocalHybridFallbackStats {
  schoolFilesCount: number;
  totalBytes: number;
  totalRows: number;
  tombstoneRows: number;
  tombstoneBytes: number;
  byCollection: Record<string, { count: number; bytes: number }>;
}

export function inspectLocalHybridFallbackStats(): LocalHybridFallbackStats {
  const byCollection: Record<string, { count: number; bytes: number }> = {};
  let schoolFilesCount = 0;
  let totalBytes = 0;
  let totalRows = 0;
  let tombstoneRows = 0;
  let tombstoneBytes = 0;

  const schoolIds = new Set<string>(fallbackMemoryStore.keys());
  try {
    const dir = getFallbackDir();
    if (fs.existsSync(dir)) {
      for (const file of fs.readdirSync(dir)) {
        if (file.endsWith('.json')) {
          schoolIds.add(file.slice(0, -5));
        }
      }
    }
  } catch {
    // Use memory keys only
  }

  for (const schoolId of schoolIds) {
    const store = readFallbackSchool(schoolId);
    const rows = Object.values(store.records || {});
    if (rows.length === 0) continue;
    schoolFilesCount += 1;
    totalBytes += estimateJsonByteSize(store);
    for (const row of rows) {
      totalRows += 1;
      const rowBytes = estimateJsonByteSize(row);
      if (row.deleted) {
        tombstoneRows += 1;
        tombstoneBytes += rowBytes;
      } else {
        const entry = byCollection[row.collection] || { count: 0, bytes: 0 };
        entry.count += 1;
        entry.bytes += rowBytes;
        byCollection[row.collection] = entry;
      }
    }
  }

  return {
    schoolFilesCount,
    totalBytes,
    totalRows,
    tombstoneRows,
    tombstoneBytes,
    byCollection,
  };
}

export async function purgeHybridDataByCategories(
  categories: DataCleanupCategoryId[],
  olderThanDays: number
): Promise<{ deletedByCategory: Record<string, number>; freedBytes: number }> {
  const deletedByCategory: Record<string, number> = {};
  let freedBytes = 0;
  const catSet = new Set<DataCleanupCategoryId>(categories);
  const hasCutoff = Number.isFinite(olderThanDays) && olderThanDays > 0;
  const cutoffIso = hasCutoff
    ? new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000).toISOString()
    : null;

  // 1. Purge configured PostgreSQL providers (Cloud SQL and/or Neon)
  for (const target of ['google_cloud', 'neon'] as const) {
    const entry = getProviderPool(target);
    if (!entry) continue;
    try {
      const regCheck = await entry.pool.query(
        `SELECT to_regclass('public.cbt_records') AS has_cbt_records`
      );
      if (!regCheck.rows[0]?.has_cbt_records) continue;

      if (catSet.has('hybrid_tombstones')) {
        const res = cutoffIso
          ? await entry.pool.query(
              `DELETE FROM cbt_records WHERE deleted = TRUE AND updated_at < $1::timestamptz RETURNING octet_length(payload::text) AS sz`,
              [cutoffIso]
            )
          : await entry.pool.query(
              `DELETE FROM cbt_records WHERE deleted = TRUE RETURNING octet_length(payload::text) AS sz`
            );
        const count = res.rowCount || 0;
        deletedByCategory.hybrid_tombstones = (deletedByCategory.hybrid_tombstones || 0) + count;
        freedBytes += res.rows.reduce((acc, r) => acc + Number(r.sz || 0) + 96, 0);
      }

      const collectionPairs: Array<{ cat: DataCleanupCategoryId; col: HybridCollectionName }> = [
        { cat: 'audit_logs', col: 'audit_logs' },
        { cat: 'violation_logs', col: 'violations' },
        { cat: 'toilet_requests', col: 'toilet_requests' },
      ];
      for (const pair of collectionPairs) {
        if (!catSet.has(pair.cat)) continue;
        const res = cutoffIso
          ? await entry.pool.query(
              `DELETE FROM cbt_records WHERE collection_name = $1 AND updated_at < $2::timestamptz RETURNING octet_length(payload::text) AS sz`,
              [pair.col, cutoffIso]
            )
          : await entry.pool.query(
              `DELETE FROM cbt_records WHERE collection_name = $1 RETURNING octet_length(payload::text) AS sz`,
              [pair.col]
            );
        const count = res.rowCount || 0;
        deletedByCategory[pair.cat] = (deletedByCategory[pair.cat] || 0) + count;
        freedBytes += res.rows.reduce((acc, r) => acc + Number(r.sz || 0) + 96, 0);
      }

      if (catSet.has('completed_attempts')) {
        const res = cutoffIso
          ? await entry.pool.query(
              `DELETE FROM cbt_records WHERE collection_name = 'attempts' AND payload->>'status' IN ('submitted', 'locked') AND updated_at < $1::timestamptz RETURNING octet_length(payload::text) AS sz`,
              [cutoffIso]
            )
          : await entry.pool.query(
              `DELETE FROM cbt_records WHERE collection_name = 'attempts' AND payload->>'status' IN ('submitted', 'locked') RETURNING octet_length(payload::text) AS sz`
            );
        const count = res.rowCount || 0;
        deletedByCategory.completed_attempts = (deletedByCategory.completed_attempts || 0) + count;
        freedBytes += res.rows.reduce((acc, r) => acc + Number(r.sz || 0) + 96, 0);
      }
    } catch (err) {
      console.error(`[${target}] Selective purge error:`, err instanceof Error ? err.message : err);
    }
  }

  // 2. Purge local hybrid fallback files (used in preview/dev)
  const schoolIds = new Set<string>(fallbackMemoryStore.keys());
  try {
    const dir = getFallbackDir();
    if (fs.existsSync(dir)) {
      for (const file of fs.readdirSync(dir)) {
        if (file.endsWith('.json')) schoolIds.add(file.slice(0, -5));
      }
    }
  } catch {
    // Ignore
  }

  for (const schoolId of schoolIds) {
    const store = readFallbackSchool(schoolId);
    let mutated = false;
    for (const [key, row] of Object.entries(store.records || {})) {
      const rowBytes = estimateJsonByteSize(row);
      const isOldEnough = isOlderThanRetentionDays(row.updatedAt, olderThanDays);

      if (row.deleted && catSet.has('hybrid_tombstones') && isOldEnough) {
        delete store.records[key];
        deletedByCategory.hybrid_tombstones = (deletedByCategory.hybrid_tombstones || 0) + 1;
        freedBytes += rowBytes;
        mutated = true;
        continue;
      }
      if (!row.deleted && row.collection === 'audit_logs' && catSet.has('audit_logs') && isOldEnough) {
        delete store.records[key];
        deletedByCategory.audit_logs = (deletedByCategory.audit_logs || 0) + 1;
        freedBytes += rowBytes;
        mutated = true;
        continue;
      }
      if (!row.deleted && row.collection === 'violations' && catSet.has('violation_logs') && isOldEnough) {
        delete store.records[key];
        deletedByCategory.violation_logs = (deletedByCategory.violation_logs || 0) + 1;
        freedBytes += rowBytes;
        mutated = true;
        continue;
      }
      if (!row.deleted && row.collection === 'toilet_requests' && catSet.has('toilet_requests') && isOldEnough) {
        delete store.records[key];
        deletedByCategory.toilet_requests = (deletedByCategory.toilet_requests || 0) + 1;
        freedBytes += rowBytes;
        mutated = true;
        continue;
      }
      if (
        !row.deleted &&
        row.collection === 'attempts' &&
        catSet.has('completed_attempts') &&
        isOldEnough
      ) {
        const status = String((row.payload as Record<string, unknown> | undefined)?.status || '');
        if (status === 'submitted' || status === 'locked') {
          delete store.records[key];
          deletedByCategory.completed_attempts = (deletedByCategory.completed_attempts || 0) + 1;
          freedBytes += rowBytes;
          mutated = true;
        }
      }
    }
    if (mutated) {
      writeFallbackSchool(schoolId, store);
    }
  }

  return { deletedByCategory, freedBytes };
}
