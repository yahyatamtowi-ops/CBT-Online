import crypto from 'node:crypto';
import fs from 'node:fs';

export const DEFAULT_SUPER_ADMIN_EMAIL = 'tamtowiyahya65@gmail.com';
const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface CertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certCache: CertCache | null = null;
let cachedDefaultProjectId: string | null = null;

export function getFirebaseProjectId(): string {
  if (cachedDefaultProjectId) return cachedDefaultProjectId;
  try {
    const configUrl = new URL('../../firebase-applet-config.json', import.meta.url);
    const raw = fs.readFileSync(configUrl, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: unknown };
    if (typeof parsed.projectId === 'string' && parsed.projectId.trim()) {
      cachedDefaultProjectId = parsed.projectId.trim();
      return cachedDefaultProjectId;
    }
  } catch {
    // Fallback below if config file is unavailable in bundled runtime
  }
  const envProjectId = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    ''
  ).trim();
  cachedDefaultProjectId = envProjectId || 'gen-lang-client-0435359898';
  return cachedDefaultProjectId;
}

export function getAuthorizedSuperAdminEmails(envValue?: string): string[] {
  const raw =
    typeof envValue === 'string'
      ? envValue
      : (process.env.SUPER_ADMIN_EMAIL || '').trim();
  const parsed = raw
    .split(/[,;\s]+/)
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.includes('@') && item.length <= 160);

  if (parsed.length > 0) {
    return Array.from(new Set(parsed));
  }
  return [DEFAULT_SUPER_ADMIN_EMAIL];
}

function decodeBase64UrlToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

function parseJsonSegment<T>(segment: string): T | null {
  try {
    const decoded = decodeBase64UrlToBuffer(segment).toString('utf8');
    const parsed = JSON.parse(decoded);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && certCache.expiresAtMs > now) {
    return certCache.certs;
  }

  const resp = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} saat mengambil sertifikat publik Google.`);
  }

  const certs = (await resp.json()) as Record<string, string>;
  if (!certs || typeof certs !== 'object' || Object.keys(certs).length === 0) {
    throw new Error('Sertifikat publik Google tidak valid.');
  }

  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) : 3600;

  certCache = {
    certs,
    expiresAtMs: now + maxAgeSec * 1000,
  };
  return certs;
}

export interface VerifiedGoogleSuperAdminIdentity {
  uid: string;
  email: string;
  displayName: string;
  photoUrl?: string;
}

export interface VerifyGoogleIdTokenOptions {
  projectId?: string;
  authorizedEmails?: string[];
  nowSec?: number;
  fetchCerts?: (forceRefresh?: boolean) => Promise<Record<string, string>>;
}

export type VerifyGoogleIdTokenResult =
  | { ok: true; identity: VerifiedGoogleSuperAdminIdentity }
  | { ok: false; status: number; error: string };

/**
 * Cryptographically verifies a Firebase Auth Google ID Token (RS256) on the server
 * using Google's official public X.509 certificates, and enforces email verification
 * and the authorized Super Admin Pusat email allowlist.
 */
export async function verifySuperAdminGoogleIdToken(
  idToken: string,
  options: VerifyGoogleIdTokenOptions = {}
): Promise<VerifyGoogleIdTokenResult> {
  const rawToken = typeof idToken === 'string' ? idToken.trim() : '';
  if (!rawToken || rawToken.length > 16384) {
    return {
      ok: false,
      status: 400,
      error: 'Token autentikasi Google tidak ditemukan atau tidak valid.',
    };
  }

  const parts = rawToken.split('.');
  if (parts.length !== 3 || parts.some((p) => !p)) {
    return {
      ok: false,
      status: 401,
      error: 'Format token Google tidak valid.',
    };
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = parseJsonSegment<{ alg?: unknown; kid?: unknown }>(headerB64);
  const payload = parseJsonSegment<{
    aud?: unknown;
    iss?: unknown;
    sub?: unknown;
    exp?: unknown;
    iat?: unknown;
    auth_time?: unknown;
    email?: unknown;
    email_verified?: unknown;
    name?: unknown;
    picture?: unknown;
  }>(payloadB64);

  if (!header || !payload) {
    return {
      ok: false,
      status: 401,
      error: 'Payload token Google tidak dapat dibaca.',
    };
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
    return {
      ok: false,
      status: 401,
      error: 'Algoritma atau pengenal kunci token Google tidak sah.',
    };
  }

  const projectId = (options.projectId || getFirebaseProjectId()).trim();
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const nowSec = typeof options.nowSec === 'number' ? options.nowSec : Math.floor(Date.now() / 1000);
  const clockSkewSec = 30;

  if (payload.aud !== projectId) {
    return {
      ok: false,
      status: 401,
      error: 'Token Google tidak ditujukan untuk aplikasi ini.',
    };
  }

  if (payload.iss !== expectedIssuer) {
    return {
      ok: false,
      status: 401,
      error: 'Penerbit token Google tidak sah.',
    };
  }

  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
    return {
      ok: false,
      status: 401,
      error: 'Identitas pengguna pada token Google tidak valid.',
    };
  }

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec - clockSkewSec) {
    return {
      ok: false,
      status: 401,
      error: 'Sesi login Google telah kedaluwarsa. Silakan masuk kembali.',
    };
  }

  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + 300) {
    return {
      ok: false,
      status: 401,
      error: 'Waktu penerbitan token Google tidak valid.',
    };
  }

  if (
    payload.auth_time !== undefined &&
    (typeof payload.auth_time !== 'number' ||
      !Number.isFinite(payload.auth_time) ||
      payload.auth_time > nowSec + 300)
  ) {
    return {
      ok: false,
      status: 401,
      error: 'Waktu autentikasi token Google tidak valid.',
    };
  }

  // Resolve public key / X.509 cert for kid
  const certLoader = options.fetchCerts || fetchGooglePublicCerts;
  let certPem: string | undefined;
  try {
    let certs = await certLoader(false);
    certPem = certs[header.kid];
    if (!certPem) {
      certs = await certLoader(true);
      certPem = certs[header.kid];
    }
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'Gagal memverifikasi sertifikat publik Google. Periksa koneksi internet server lalu coba lagi.',
    };
  }

  if (!certPem) {
    return {
      ok: false,
      status: 401,
      error: 'Kunci penandatanganan token Google tidak dikenali.',
    };
  }

  // Verify RS256 cryptographic signature
  let signatureValid = false;
  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signatureBuf = decodeBase64UrlToBuffer(signatureB64);
    signatureValid = verifier.verify(certPem, signatureBuf);
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    return {
      ok: false,
      status: 401,
      error: 'Tanda tangan kriptografi token Google tidak valid.',
    };
  }

  if (payload.email_verified !== true || typeof payload.email !== 'string' || !payload.email.trim()) {
    return {
      ok: false,
      status: 403,
      error: 'Akun Google harus memiliki alamat email yang terverifikasi.',
    };
  }

  const normalizedEmail = payload.email.trim().toLowerCase();
  const allowedEmails = (options.authorizedEmails || getAuthorizedSuperAdminEmails()).map((e) =>
    e.trim().toLowerCase()
  );

  if (!allowedEmails.includes(normalizedEmail)) {
    return {
      ok: false,
      status: 403,
      error: `Akun Google "${normalizedEmail}" tidak terdaftar sebagai Super Admin Pusat yang berwenang. Hubungi pengelola sistem atau periksa konfigurasi SUPER_ADMIN_EMAIL.`,
    };
  }

  const displayName =
    typeof payload.name === 'string' && payload.name.trim()
      ? payload.name.trim().slice(0, 120)
      : 'Super Admin Pusat';
  const photoUrl =
    typeof payload.picture === 'string' && /^https:\/\//i.test(payload.picture.trim())
      ? payload.picture.trim().slice(0, 500)
      : undefined;

  return {
    ok: true,
    identity: {
      uid: payload.sub.trim(),
      email: normalizedEmail,
      displayName,
      photoUrl,
    },
  };
}
