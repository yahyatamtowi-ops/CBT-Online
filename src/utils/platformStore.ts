import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  DataCleanupCategoryId,
  DataCleanupRunSummary,
  DataMonitorQuotaLimits,
  DataRetentionPolicy,
  IncomingMessageSoundPreset,
  ManagedSchoolRecord,
  PlatformAuditEntry,
  PlatformPublicStatus,
  PlatformSettings,
  ProPaymentReceiptData,
  ProRequestSubmitInput,
  ProUpgradeRequest,
  PublicSchoolInfo,
  SchoolApprovalStatus,
  SchoolProOverviewPayload,
  SchoolRegistrationInput,
  SchoolSupportChatPayload,
  SuperAdminOverviewPayload,
  SuperAdminSupportInboxPayload,
  SupportChatMessage,
  SupportChatThreadSummary,
} from '../types/platform.ts';
import {
  buildProPlanOptions,
  calculateTierPromoPricing,
  canSchoolAdminLogin,
  DEFAULT_PRO_PRICES,
  DEFAULT_PRO_QUOTA_TIERS,
  DEFAULT_PRO_QUOTAS,
  DEFAULT_SCHOOL_ID,
  DEFAULT_SCHOOL_SLUG,
  ensureUniqueSchoolSlug,
  getProPlanById,
  isPromoCurrentlyActive,
  isValidNpsn,
  resolveProTierSelection,
  sanitizeProPromos,
  sanitizeProQuotaTiers,
  validateProProofPayload,
  validateSchoolRegistrationInput,
} from './multiSchool.ts';
import {
  DEFAULT_BACKGROUND_ANIMATION,
  DEFAULT_THEME_ACCENT,
  DEFAULT_THEME_FONT,
  DEFAULT_THEME_MODE,
  isValidBackgroundAnimation,
  isValidThemeAccent,
  isValidThemeFont,
  isValidThemeMode,
  REGULAR_LIMITS,
  validateNotificationAudioDataUrl,
  validatePlatformLogoDataUrl,
  validateQrisImageDataUrl,
  validateSuperAdminSignaturePngDataUrl,
} from './proEntitlements.ts';
import { isValidIncomingMessageSoundPreset } from './notificationSound.ts';
import {
  DEFAULT_SUPER_ADMIN_EMAIL,
  getAuthorizedSuperAdminEmails,
  getFirebaseProjectId,
} from './googleIdTokenVerifier.ts';
import {
  computeNextScheduledRunAt,
  DEFAULT_DATA_MONITOR_LIMITS,
  DEFAULT_DATA_RETENTION_POLICY,
  estimateJsonByteSize,
  isOlderThanRetentionDays,
  sanitizeDataMonitorLimits,
  sanitizeDataRetentionPolicy,
} from './dataMonitorLogic.ts';

const DEFAULT_SCHOOL_LOGO = '/assets/aistudio/LOGO_SMANSA_3D_d5e941c9.png';

interface StoredSuperAdmin {
  username: string;
  displayName: string;
  passwordHash: string;
  claimedAt: string;
}

interface StoredSchoolRecord extends ManagedSchoolRecord {
  adminPasswordHash: string;
}

export interface RevokedSessionRecord {
  jti: string;
  exp: number;
}

export interface PlatformRegistryFile {
  version: number;
  superAdmin: StoredSuperAdmin | null;
  settings: PlatformSettings;
  schools: StoredSchoolRecord[];
  proRequests: ProUpgradeRequest[];
  auditLogs: PlatformAuditEntry[];
  supportMessages?: SupportChatMessage[];
  defaultSchoolDeleted?: boolean;
  cleanedLegacySma2KabunPro?: boolean;
  revokedJtis?: RevokedSessionRecord[];
}

export interface VerifiedBearerSession {
  token: string;
  role: 'super_admin' | 'school_admin';
  username: string;
  displayName: string;
  email?: string;
  photoUrl?: string;
  authProvider?: 'google' | 'password';
  schoolId?: string;
  schoolSlug?: string;
  expiresAt: number;
}

/**
 * Hashes a password using Node's native scrypt KDF with a 16-byte random salt.
 */
export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Verifies a plaintext password against a scrypt hash using timing-safe comparison.
 */
export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  if (!password || !storedHash || !storedHash.startsWith('scrypt$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(keyHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function timingSafeTextEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function toPublicSchoolInfo(s: StoredSchoolRecord): PublicSchoolInfo {
  return {
    id: s.id,
    slug: s.slug,
    npsn: s.npsn,
    schoolName: s.schoolName,
    level: s.level,
    city: s.city,
    province: s.province,
    academicYear: s.academicYear,
    logoUrl: s.logoUrl,
    status: s.status,
    rejectionReason: s.rejectionReason,
    maxStudents: s.maxStudents,
    createdAt: s.createdAt,
    approvedAt: s.approvedAt,
    isDefaultSchool: s.isDefaultSchool,
    proStatus: s.proStatus || 'free',
    proPlanId: s.proPlanId,
    proPlanName: s.proPlanName,
    proActivatedAt: s.proActivatedAt,
    proExpiresAt: s.proExpiresAt,
  };
}

export function toManagedSchoolRecord(s: StoredSchoolRecord): ManagedSchoolRecord {
  const { adminPasswordHash: _omitted, ...safe } = s;
  return {
    ...safe,
    proStatus: safe.proStatus || 'free',
  };
}

function createInitialRegistry(): PlatformRegistryFile {
  const now = new Date().toISOString();
  return {
    version: 1,
    superAdmin: null,
    settings: {
      platformName: 'CerdasExam CBT',
      tagline: 'Platform Ujian Berbasis Komputer Multi-Sekolah Terpadu',
      platformLogoUrl: '',
      allowSelfRegistration: true,
      defaultMaxStudents: REGULAR_LIMITS.maxStudents,
      announcementActive: false,
      announcementTitle: 'Informasi Layanan Pusat',
      announcementText:
        'Sekolah baru wajib mendaftar terlebih dahulu dan menunggu konfirmasi Super Admin Pusat sebelum dapat mengakses portal Admin Sekolah dan portal ujian.',
      proPriceMonthlyIdr: DEFAULT_PRO_PRICES.pro_monthly,
      proPriceSemesterIdr: DEFAULT_PRO_PRICES.pro_semester,
      proPriceAnnualIdr: DEFAULT_PRO_PRICES.pro_annual,
      proQuotaMonthly: DEFAULT_PRO_QUOTAS.pro_monthly,
      proQuotaSemester: DEFAULT_PRO_QUOTAS.pro_semester,
      proQuotaAnnual: DEFAULT_PRO_QUOTAS.pro_annual,
      proQuotaTiers: DEFAULT_PRO_QUOTA_TIERS.map((t) => ({ ...t })),
      proPromos: [],
      regularMaxStudents: REGULAR_LIMITS.maxStudents,
      regularMaxClasses: REGULAR_LIMITS.maxClasses,
      regularMaxTeachers: REGULAR_LIMITS.maxTeachers,
      regularMaxSchedulesPerTeacher: REGULAR_LIMITS.maxSchedulesPerTeacher,
      proPaymentBankEnabled: true,
      proPaymentBankName: 'Bank BRI / BSI / Mandiri',
      proPaymentAccountNumber: '1234-01-009876-50-1',
      proPaymentAccountHolder: 'Pengelola Pusat CerdasExam CBT',
      proPaymentQrisEnabled: true,
      proPaymentQrisMerchantName: 'CerdasExam CBT Nusantara',
      proPaymentQrisNmid: 'ID102026000891234',
      proPaymentQrisImageUrl: '',
      proPaymentQrisNote: 'Scan kode QRIS melalui aplikasi bank atau e-wallet (DANA, GoPay, OVO, ShopeePay, LinkAja).',
      proPaymentDanaEnabled: true,
      proPaymentDanaNumber: '0812-3456-7890',
      proPaymentDanaHolder: 'Pengelola Pusat CerdasExam CBT',
      proPaymentInstruction:
        'Pilih metode pembayaran (Rekening Bank, QRIS, atau DANA) sesuai nominal paket Mode Pro, lalu unggah bukti transfer (JPEG, PNG, atau PDF maks. 5 MB) untuk diverifikasi Super Admin Pusat.',
      platformThemeMode: DEFAULT_THEME_MODE,
      platformThemeAccent: DEFAULT_THEME_ACCENT,
      platformFontFamily: DEFAULT_THEME_FONT,
      platformBackgroundAnimation: DEFAULT_BACKGROUND_ANIMATION,
      superAdminSignaturePng: '',
      superAdminSignatureName: '',
      incomingMessageSoundPreset: 'chime',
      incomingMessageSoundDataUrl: '',
      incomingMessageSoundName: '',
      dataRetentionPolicy: {
        ...DEFAULT_DATA_RETENTION_POLICY,
        categories: [...DEFAULT_DATA_RETENTION_POLICY.categories],
      },
      dataMonitorLimits: { ...DEFAULT_DATA_MONITOR_LIMITS },
    },
    schools: [
      {
        id: DEFAULT_SCHOOL_ID,
        slug: DEFAULT_SCHOOL_SLUG,
        npsn: '10402920',
        schoolName: 'SMA Negeri 1 Kabun',
        level: 'SMA / MA',
        city: 'Kabupaten Rokan Hulu',
        province: 'Riau',
        academicYear: '2026/2027 — Semester Ganjil',
        logoUrl: DEFAULT_SCHOOL_LOGO,
        status: 'approved',
        maxStudents: REGULAR_LIMITS.maxStudents,
        principalName: 'Kepala SMA Negeri 1 Kabun',
        contactEmail: 'admin@sman1kabun.sch.id',
        contactPhone: '081200000001',
        adminUsername: 'smansakabun',
        adminDisplayName: 'Admin Sekolah SMA Negeri 1 Kabun',
        adminPasswordHash: hashPasswordScrypt('Smansakabun123!'),
        notes: 'Sekolah bawaan awal (Mode Reguler aktif).',
        createdAt: now,
        approvedAt: now,
        updatedAt: now,
        isDefaultSchool: true,
        proStatus: 'free',
      },
    ],
    proRequests: [],
    supportMessages: [],
    defaultSchoolDeleted: false,
    auditLogs: [
      {
        id: `paud-init`,
        timestamp: now,
        actorRole: 'super_admin',
        actorName: 'Sistem Pusat',
        action: 'Inisialisasi Platform Multi-Sekolah',
        detail:
          'SMA Negeri 1 Kabun terdaftar sebagai sekolah aktif bawaan (Admin Sekolah: smansakabun).',
        schoolId: DEFAULT_SCHOOL_ID,
      },
    ],
  };
}

export interface PlatformStoreOptions {
  dataFilePath?: string | null;
  sessionSecret?: string;
  getEnvSuperAdmin?: () => { username: string; password: string; displayName: string } | null;
}

interface SignedTokenPayload {
  jti: string;
  role: 'super_admin' | 'school_admin';
  username: string;
  displayName: string;
  email?: string;
  photoUrl?: string;
  authProvider?: 'google' | 'password';
  schoolId?: string;
  schoolSlug?: string;
  exp: number;
}

function resolveSessionSigningKey(customSecret?: string): Buffer {
  const explicit = (customSecret || process.env.PLATFORM_SESSION_SECRET || '').trim();
  if (explicit) {
    return crypto.createHash('sha256').update(`cerdasexam:session:v1:${explicit}`).digest();
  }
  const envPass = (process.env.SUPER_ADMIN_PASSWORD || '').trim();
  const projectId = getFirebaseProjectId();
  const material = `cerdasexam:session:v1:${projectId}:${DEFAULT_SUPER_ADMIN_EMAIL}:${envPass || 'default-key'}`;
  return crypto.createHash('sha256').update(material).digest();
}

function encodeBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64Url(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

function sanitizeProPaymentReceipt(raw: unknown): ProPaymentReceiptData | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Partial<ProPaymentReceiptData>;
  if (
    typeof r.receiptNumber !== 'string' ||
    !r.receiptNumber.trim() ||
    typeof r.requestId !== 'string' ||
    !r.requestId.trim() ||
    typeof r.schoolId !== 'string' ||
    !r.schoolId.trim()
  ) {
    return undefined;
  }
  const logoStr = typeof r.platformLogoUrl === 'string' ? r.platformLogoUrl.trim() : '';
  const sigStr =
    typeof r.superAdminSignaturePng === 'string' &&
    validateSuperAdminSignaturePngDataUrl(r.superAdminSignaturePng).ok
      ? r.superAdminSignaturePng.trim()
      : '';
  return {
    receiptNumber: r.receiptNumber.trim().slice(0, 64),
    requestId: r.requestId.trim().slice(0, 80),
    issuedAt:
      typeof r.issuedAt === 'string' && Number.isFinite(Date.parse(r.issuedAt))
        ? r.issuedAt
        : new Date().toISOString(),
    approvedBy: String(r.approvedBy || 'Super Admin Pusat').trim().slice(0, 120),
    schoolId: r.schoolId.trim().slice(0, 120),
    schoolName: String(r.schoolName || 'Sekolah').trim().slice(0, 140),
    npsn: String(r.npsn || '').trim().slice(0, 32),
    schoolSlug: typeof r.schoolSlug === 'string' ? r.schoolSlug.trim().slice(0, 120) : undefined,
    planName: String(r.planName || 'Mode Pro').trim().slice(0, 120),
    tierLabel: typeof r.tierLabel === 'string' ? r.tierLabel.trim().slice(0, 120) : undefined,
    durationMonths:
      typeof r.durationMonths === 'number' && Number.isFinite(r.durationMonths)
        ? Math.max(1, Math.min(60, Math.round(r.durationMonths)))
        : 1,
    maxStudentsQuota:
      typeof r.maxStudentsQuota === 'number' && Number.isFinite(r.maxStudentsQuota)
        ? Math.max(50, Math.min(50000, Math.round(r.maxStudentsQuota)))
        : 2000,
    originalAmountIdr:
      typeof r.originalAmountIdr === 'number' && Number.isFinite(r.originalAmountIdr)
        ? Math.max(0, Math.round(r.originalAmountIdr))
        : 0,
    discountAmountIdr:
      typeof r.discountAmountIdr === 'number' && Number.isFinite(r.discountAmountIdr)
        ? Math.max(0, Math.round(r.discountAmountIdr))
        : 0,
    finalAmountIdr:
      typeof r.finalAmountIdr === 'number' && Number.isFinite(r.finalAmountIdr)
        ? Math.max(0, Math.round(r.finalAmountIdr))
        : 0,
    appliedPromoCode:
      typeof r.appliedPromoCode === 'string' ? r.appliedPromoCode.trim().slice(0, 40) : undefined,
    appliedPromoTitle:
      typeof r.appliedPromoTitle === 'string' ? r.appliedPromoTitle.trim().slice(0, 120) : undefined,
    paymentMethod: String(r.paymentMethod || 'Transfer Bank').trim().slice(0, 80),
    senderName: String(r.senderName || '-').trim().slice(0, 120),
    proActivatedAt:
      typeof r.proActivatedAt === 'string' && Number.isFinite(Date.parse(r.proActivatedAt))
        ? r.proActivatedAt
        : new Date().toISOString(),
    proExpiresAt:
      typeof r.proExpiresAt === 'string' && Number.isFinite(Date.parse(r.proExpiresAt))
        ? r.proExpiresAt
        : new Date().toISOString(),
    platformName: String(r.platformName || 'CerdasExam CBT').trim().slice(0, 80),
    platformLogoUrl: logoStr || undefined,
    superAdminSignaturePng: sigStr || undefined,
    superAdminSignatureName:
      typeof r.superAdminSignatureName === 'string'
        ? r.superAdminSignatureName.trim().slice(0, 120)
        : undefined,
  };
}

function sanitizeSupportMessages(raw: unknown): SupportChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: SupportChatMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Partial<SupportChatMessage>;
    if (
      typeof m.id !== 'string' ||
      !m.id.trim() ||
      typeof m.schoolId !== 'string' ||
      !m.schoolId.trim() ||
      typeof m.body !== 'string' ||
      !m.body.trim()
    ) {
      continue;
    }
    const receipt = sanitizeProPaymentReceipt(m.receipt);
    out.push({
      id: m.id.trim().slice(0, 80),
      schoolId: m.schoolId.trim().slice(0, 120),
      schoolName: String(m.schoolName || 'Sekolah').trim().slice(0, 140),
      npsn: String(m.npsn || '').trim().slice(0, 32),
      senderRole: m.senderRole === 'super_admin' ? 'super_admin' : 'school_admin',
      senderName: String(m.senderName || 'Pengguna').trim().slice(0, 120),
      body: m.body.trim().slice(0, 2000),
      createdAt:
        typeof m.createdAt === 'string' && Number.isFinite(Date.parse(m.createdAt))
          ? m.createdAt
          : new Date().toISOString(),
      readBySuperAdmin: Boolean(m.readBySuperAdmin),
      readBySchoolAdmin: Boolean(m.readBySchoolAdmin),
      ...(m.deletedForSchoolAdmin ? { deletedForSchoolAdmin: true } : {}),
      ...(m.deletedForSuperAdmin ? { deletedForSuperAdmin: true } : {}),
      ...(receipt ? { receipt } : {}),
    });
  }
  return out.filter((m) => !(m.deletedForSchoolAdmin && m.deletedForSuperAdmin)).slice(-1500);
}

function isLegacySma2KabunSchoolName(name: unknown): boolean {
  return (
    String(name || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ') === 'sma negeri 2 kabun'
  );
}

function sanitizeRegistryFile(raw: unknown): PlatformRegistryFile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const parsed = raw as Partial<PlatformRegistryFile>;
  if (!Array.isArray(parsed.schools)) return null;
  const initial = createInitialRegistry();
  const now = Date.now();
  const revokedJtis = Array.isArray(parsed.revokedJtis)
    ? parsed.revokedJtis
        .filter(
          (item): item is RevokedSessionRecord =>
            Boolean(item) &&
            typeof item.jti === 'string' &&
            item.jti.length > 0 &&
            typeof item.exp === 'number' &&
            item.exp > now
        )
        .slice(-200)
    : [];
  const defaultSchoolDeleted = Boolean(parsed.defaultSchoolDeleted);
  const cleanedLegacySma2KabunPro = Boolean(parsed.cleanedLegacySma2KabunPro);
  const hasExistingAuditHistory = Array.isArray(parsed.auditLogs) && parsed.auditLogs.length > 0;
  const mergedSettingsRaw: PlatformSettings = { ...initial.settings, ...(parsed.settings || {}) };
  const mergedSettings: PlatformSettings = {
    ...mergedSettingsRaw,
    proQuotaTiers: sanitizeProQuotaTiers(parsed.settings?.proQuotaTiers, mergedSettingsRaw),
    proPromos: sanitizeProPromos(parsed.settings?.proPromos),
    dataRetentionPolicy: sanitizeDataRetentionPolicy(parsed.settings?.dataRetentionPolicy, now),
    dataMonitorLimits: sanitizeDataMonitorLimits(parsed.settings?.dataMonitorLimits),
  };
  const resolvedSchools =
    parsed.schools.length > 0
      ? parsed.schools
      : defaultSchoolDeleted || hasExistingAuditHistory
        ? []
        : initial.schools;

  const activeSchoolIds = new Set(resolvedSchools.map((s) => s.id));
  const rawProRequests = Array.isArray(parsed.proRequests) ? parsed.proRequests : [];
  const prunedProRequests = rawProRequests.filter((r) => {
    if (!r || typeof r !== 'object') return false;
    if (!activeSchoolIds.has(r.schoolId)) return false;
    if (!cleanedLegacySma2KabunPro && isLegacySma2KabunSchoolName(r.schoolName)) return false;
    return true;
  });

  if (!cleanedLegacySma2KabunPro) {
    for (const s of resolvedSchools) {
      if (isLegacySma2KabunSchoolName(s.schoolName) && s.proStatus === 'pending') {
        s.proStatus = 'free';
      }
    }
  }

  const prunedSupportMessages = sanitizeSupportMessages(parsed.supportMessages).filter((m) =>
    activeSchoolIds.has(m.schoolId)
  );

  return {
    version: 1,
    superAdmin: parsed.superAdmin ?? null,
    settings: mergedSettings,
    schools: resolvedSchools,
    proRequests: prunedProRequests,
    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    supportMessages: prunedSupportMessages,
    defaultSchoolDeleted,
    cleanedLegacySma2KabunPro: true,
    revokedJtis,
  };
}

export class PlatformRegistryStore {
  private data: PlatformRegistryFile;
  private readonly dataFilePath: string | null;
  private readonly signingKey: Buffer;
  private readonly getEnvSuperAdmin: () => {
    username: string;
    password: string;
    displayName: string;
  } | null;
  private readonly sessions = new Map<string, VerifiedBearerSession>();
  private readonly revokedJtis = new Map<string, number>();
  private needsPostHydratePersist = false;

  constructor(options: PlatformStoreOptions = {}) {
    this.dataFilePath = options.dataFilePath ?? null;
    this.signingKey = resolveSessionSigningKey(options.sessionSecret);
    this.getEnvSuperAdmin =
      options.getEnvSuperAdmin ??
      (() => {
        const pw = (process.env.SUPER_ADMIN_PASSWORD || '').trim();
        if (!pw) return null;
        return {
          username: (process.env.SUPER_ADMIN_USERNAME || 'superadmin').trim().toLowerCase(),
          password: pw,
          displayName: (process.env.SUPER_ADMIN_DISPLAY_NAME || 'Super Admin Pusat').trim(),
        };
      });
    this.data = this.load();
    this.syncRevokedMapFromData();
    this.reconcileExpiredProSubscriptions();
  }

  public consumeNeedsPostHydratePersist(): boolean {
    const val = this.needsPostHydratePersist;
    this.needsPostHydratePersist = false;
    return val;
  }

  private pruneOrphansIfNeeded(): boolean {
    const activeSchoolIds = new Set(this.data.schools.map((s) => s.id));
    const prevProCount = this.data.proRequests.length;
    const prevMsgCount = (this.data.supportMessages || []).length;
    this.data.proRequests = this.data.proRequests.filter((r) => activeSchoolIds.has(r.schoolId));
    this.data.supportMessages = (this.data.supportMessages || []).filter(
      (m) => activeSchoolIds.has(m.schoolId) && !(m.deletedForSchoolAdmin && m.deletedForSuperAdmin)
    );
    const changed =
      this.data.proRequests.length !== prevProCount ||
      (this.data.supportMessages || []).length !== prevMsgCount;
    if (changed) this.persist();
    return changed;
  }

  private syncRevokedMapFromData(): void {
    const now = Date.now();
    for (const [jti, exp] of this.revokedJtis.entries()) {
      if (exp <= now) this.revokedJtis.delete(jti);
    }
    if (Array.isArray(this.data.revokedJtis)) {
      for (const item of this.data.revokedJtis) {
        if (item && typeof item.jti === 'string' && typeof item.exp === 'number' && item.exp > now) {
          this.revokedJtis.set(item.jti, item.exp);
        }
      }
    }
  }

  public exportRegistryState(): PlatformRegistryFile {
    const now = Date.now();
    const activeRevoked: RevokedSessionRecord[] = [];
    for (const [jti, exp] of this.revokedJtis.entries()) {
      if (exp > now) activeRevoked.push({ jti, exp });
    }
    return JSON.parse(
      JSON.stringify({
        ...this.data,
        revokedJtis: activeRevoked.slice(-200),
      })
    ) as PlatformRegistryFile;
  }

  public hydrateRegistryState(raw: unknown): boolean {
    const rawObj =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Partial<PlatformRegistryFile>)
        : null;
    const prevProLen = Array.isArray(rawObj?.proRequests) ? rawObj!.proRequests.length : 0;
    const prevMsgLen = Array.isArray(rawObj?.supportMessages) ? rawObj!.supportMessages.length : 0;
    const hadCleanupFlag = Boolean(rawObj?.cleanedLegacySma2KabunPro);

    const sanitized = sanitizeRegistryFile(raw);
    if (!sanitized) return false;
    this.data = sanitized;
    this.syncRevokedMapFromData();
    const expiredChanged = this.reconcileExpiredProSubscriptions();
    if (
      expiredChanged ||
      sanitized.proRequests.length !== prevProLen ||
      (sanitized.supportMessages || []).length !== prevMsgLen ||
      !hadCleanupFlag
    ) {
      this.needsPostHydratePersist = true;
      this.persist();
    }
    return true;
  }

  /**
   * Automatically reverts any school whose Mode Pro subscription has expired
   * back to Mode Reguler ('free') and default Regular quota (72 students).
   */
  public reconcileExpiredProSubscriptions(nowMs = Date.now()): boolean {
    let changed = false;
    const nowIso = new Date(nowMs).toISOString();
    for (const school of this.data.schools) {
      if (school.proStatus === 'active' && school.proExpiresAt) {
        const expMs = Date.parse(school.proExpiresAt);
        if (Number.isFinite(expMs) && expMs <= nowMs) {
          const prevPlan = school.proPlanName || 'Mode Pro';
          school.proStatus = 'free';
          school.proPlanId = undefined;
          school.proPlanName = undefined;
          school.proActivatedAt = undefined;
          school.proExpiresAt = undefined;
          const fallbackRegQuota =
            typeof this.data.settings.regularMaxStudents === 'number' &&
            Number.isFinite(this.data.settings.regularMaxStudents) &&
            this.data.settings.regularMaxStudents >= 10
              ? Math.round(this.data.settings.regularMaxStudents)
              : REGULAR_LIMITS.maxStudents;
          school.maxStudents = fallbackRegQuota;
          school.updatedAt = nowIso;
          this.addAudit(
            'super_admin',
            'Sistem Otomatis',
            'Masa Aktif Mode Pro Berakhir',
            `${school.schoolName} (${prevPlan}) otomatis dikembalikan ke Mode Reguler (kuota ${fallbackRegQuota} siswa & pengaturan default).`,
            school.id
          );
          changed = true;
        }
      }
    }
    if (changed) {
      this.persist();
    }
    return changed;
  }

  private load(): PlatformRegistryFile {
    if (this.dataFilePath) {
      try {
        if (fs.existsSync(this.dataFilePath)) {
          const raw = fs.readFileSync(this.dataFilePath, 'utf8');
          const sanitized = sanitizeRegistryFile(JSON.parse(raw));
          if (sanitized) return sanitized;
        }
      } catch {
        // fallback to fresh registry
      }
    }
    const fresh = createInitialRegistry();
    this.persist(fresh);
    return fresh;
  }

  private persist(target: PlatformRegistryFile = this.data): void {
    if (!this.dataFilePath) return;
    try {
      const dir = path.dirname(this.dataFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${this.dataFilePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(target, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.dataFilePath);
    } catch {
      // ignore read-only fs errors gracefully
    }
  }

  private addAudit(
    actorRole: PlatformAuditEntry['actorRole'],
    actorName: string,
    action: string,
    detail: string,
    schoolId?: string
  ): void {
    this.data.auditLogs = [
      {
        id: `paud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        actorRole,
        actorName,
        action,
        detail,
        schoolId,
      },
      ...this.data.auditLogs,
    ].slice(0, 250);
  }

  private signTokenPayload(payload: SignedTokenPayload): string {
    const encodedPayload = encodeBase64Url(JSON.stringify(payload));
    const signingInput = `ce1.${encodedPayload}`;
    const sig = crypto.createHmac('sha256', this.signingKey).update(signingInput).digest();
    return `${signingInput}.${encodeBase64Url(sig)}`;
  }

  private parseSignedToken(token: string): SignedTokenPayload | null {
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== 'ce1') return null;
    const [, encodedPayload, encodedSig] = parts;
    if (!encodedPayload || !encodedSig) return null;
    try {
      const signingInput = `ce1.${encodedPayload}`;
      const expectedSig = crypto
        .createHmac('sha256', this.signingKey)
        .update(signingInput)
        .digest();
      const actualSig = decodeBase64Url(encodedSig);
      if (actualSig.length !== expectedSig.length) return null;
      if (!crypto.timingSafeEqual(actualSig, expectedSig)) return null;

      const parsed = JSON.parse(decodeBase64Url(encodedPayload).toString('utf8')) as Partial<SignedTokenPayload>;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof parsed.jti !== 'string' ||
        (parsed.role !== 'super_admin' && parsed.role !== 'school_admin') ||
        typeof parsed.username !== 'string' ||
        typeof parsed.displayName !== 'string' ||
        typeof parsed.exp !== 'number' ||
        !Number.isFinite(parsed.exp)
      ) {
        return null;
      }
      return parsed as SignedTokenPayload;
    } catch {
      return null;
    }
  }

  private issueSession(params: Omit<VerifiedBearerSession, 'token' | 'expiresAt'>): VerifiedBearerSession {
    const expiresAt = Date.now() + 12 * 60 * 60 * 1000; // 12 hours
    const payload: SignedTokenPayload = {
      jti: crypto.randomBytes(12).toString('hex'),
      role: params.role,
      username: params.username,
      displayName: params.displayName,
      email: params.email,
      photoUrl: params.photoUrl,
      authProvider: params.authProvider,
      schoolId: params.schoolId,
      schoolSlug: params.schoolSlug,
      exp: expiresAt,
    };
    const token = this.signTokenPayload(payload);
    const session: VerifiedBearerSession = {
      ...params,
      token,
      expiresAt,
    };
    this.sessions.set(token, session);
    // Prune expired sessions
    if (this.sessions.size > 500) {
      const now = Date.now();
      for (const [k, s] of this.sessions.entries()) {
        if (s.expiresAt <= now) this.sessions.delete(k);
      }
    }
    return session;
  }

  public verifyBearerToken(authHeader?: string): VerifiedBearerSession | null {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    if (!token) return null;

    const now = Date.now();
    // Always verify stateless HMAC token first when present so revocations apply consistently across instances
    if (token.startsWith('ce1.')) {
      const payload = this.parseSignedToken(token);
      if (!payload || payload.exp <= now) {
        this.sessions.delete(token);
        return null;
      }
      const revokedExp = this.revokedJtis.get(payload.jti);
      if (revokedExp && revokedExp > now) {
        this.sessions.delete(token);
        return null;
      }
      const session: VerifiedBearerSession = {
        token,
        role: payload.role,
        username: payload.username,
        displayName: payload.displayName,
        email: payload.email,
        photoUrl: payload.photoUrl,
        authProvider: payload.authProvider,
        schoolId: payload.schoolId,
        schoolSlug: payload.schoolSlug,
        expiresAt: payload.exp,
      };
      this.sessions.set(token, session);
      return session;
    }

    const session = this.sessions.get(token);
    if (!session) return null;
    if (session.expiresAt <= now) {
      this.sessions.delete(token);
      return null;
    }
    return session;
  }

  public revokeBearerToken(authHeader?: string): void {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return;
    const token = authHeader.slice(7).trim();
    if (!token) return;
    this.sessions.delete(token);
    if (token.startsWith('ce1.')) {
      const payload = this.parseSignedToken(token);
      if (payload && payload.exp > Date.now()) {
        this.revokedJtis.set(payload.jti, payload.exp);
        const now = Date.now();
        const pruned = Array.from(this.revokedJtis.entries())
          .filter(([, exp]) => exp > now)
          .map(([jti, exp]) => ({ jti, exp }))
          .slice(-200);
        this.data.revokedJtis = pruned;
        this.persist();
      }
    }
  }

  public getPublicStatus(): PlatformPublicStatus {
    this.reconcileExpiredProSubscriptions();
    const envCfg = this.getEnvSuperAdmin();
    const approvedSchools = this.data.schools.filter((s) => s.status === 'approved').length;
    const pendingSchools = this.data.schools.filter((s) => s.status === 'pending').length;
    return {
      superAdminConfigured: Boolean(envCfg || this.data.superAdmin),
      superAdminEnvManaged: Boolean(envCfg),
      superAdminGoogleAuthEnabled: true,
      settings: {
        ...this.data.settings,
        platformBackgroundAnimation:
          this.data.settings.platformBackgroundAnimation || DEFAULT_BACKGROUND_ANIMATION,
      },
      stats: {
        totalSchools: this.data.schools.length,
        approvedSchools,
        pendingSchools,
      },
    };
  }

  public listPublicSchools(): PublicSchoolInfo[] {
    this.reconcileExpiredProSubscriptions();
    return this.data.schools.map(toPublicSchoolInfo);
  }

  public findPublicSchoolBySlugOrNpsn(identifier: string): PublicSchoolInfo | null {
    this.reconcileExpiredProSubscriptions();
    const q = String(identifier || '').trim().toLowerCase();
    if (!q) return null;
    const match = this.data.schools.find(
      (s) =>
        s.slug.toLowerCase() === q ||
        s.npsn.toLowerCase() === q ||
        s.id.toLowerCase() === q
    );
    return match ? toPublicSchoolInfo(match) : null;
  }

  /**
   * One-time first-run bootstrap claim for Super Admin Pusat when SUPER_ADMIN_PASSWORD env var is unset.
   * Locks permanently once claimed or whenever env var is configured.
   */
  public bootstrapSuperAdmin(payload: {
    username: string;
    password: string;
    displayName?: string;
  }):
    | { ok: true; session: VerifiedBearerSession }
    | { ok: false; status: number; error: string } {
    if (this.getEnvSuperAdmin() || this.data.superAdmin) {
      return {
        ok: false,
        status: 409,
        error: 'Akun Super Admin Pusat sudah dikonfigurasi. Silakan masuk menggunakan kredensial Anda.',
      };
    }

    const username = String(payload.username || '').trim().toLowerCase();
    const password = String(payload.password || '');
    const displayName = String(payload.displayName || '').trim() || 'Super Admin Pusat';

    if (!/^[a-z0-9._-]{4,48}$/.test(username)) {
      return {
        ok: false,
        status: 400,
        error: 'Username Super Admin minimal 4 karakter (huruf, angka, titik, underscore, atau strip).',
      };
    }
    if (password.length < 8 || password.length > 128) {
      return {
        ok: false,
        status: 400,
        error: 'Password Super Admin minimal 8 karakter.',
      };
    }

    this.data.superAdmin = {
      username,
      displayName,
      passwordHash: hashPasswordScrypt(password),
      claimedAt: new Date().toISOString(),
    };
    this.addAudit(
      'super_admin',
      displayName,
      'Aktivasi Awal Super Admin Pusat',
      `Akun Master Admin Pusat (${username}) berhasil dibuat dan dikunci.`
    );
    this.persist();

    const session = this.issueSession({
      role: 'super_admin',
      username,
      displayName,
    });
    return { ok: true, session };
  }

  public loginSuperAdmin(payload: {
    username: string;
    password: string;
  }):
    | { ok: true; session: VerifiedBearerSession }
    | { ok: false; status: number; error: string } {
    const username = String(payload.username || '').trim().toLowerCase();
    const password = String(payload.password || '');
    if (!username || !password) {
      return { ok: false, status: 400, error: 'Username dan password Super Admin wajib diisi.' };
    }

    const envCfg = this.getEnvSuperAdmin();
    if (envCfg) {
      if (
        !timingSafeTextEqual(username, envCfg.username) ||
        !timingSafeTextEqual(password, envCfg.password)
      ) {
        return { ok: false, status: 401, error: 'Username atau password Super Admin tidak sesuai.' };
      }
      this.addAudit(
        'super_admin',
        envCfg.displayName,
        'Login Super Admin Pusat',
        `Super Admin (${envCfg.username}) masuk ke Konsol Pusat Aplikasi.`
      );
      this.persist();
      const session = this.issueSession({
        role: 'super_admin',
        username: envCfg.username,
        displayName: envCfg.displayName,
      });
      return { ok: true, session };
    }

    const stored = this.data.superAdmin;
    if (!stored) {
      return {
        ok: false,
        status: 412,
        error: 'Akun Super Admin Pusat belum diatur. Lakukan pengaturan awal terlebih dahulu.',
      };
    }

    if (
      !timingSafeTextEqual(username, stored.username) ||
      !verifyPasswordScrypt(password, stored.passwordHash)
    ) {
      return { ok: false, status: 401, error: 'Username atau password Super Admin tidak sesuai.' };
    }

    this.addAudit(
      'super_admin',
      stored.displayName,
      'Login Super Admin Pusat',
      `Super Admin (${stored.username}) masuk ke Konsol Pusat Aplikasi.`
    );
    this.persist();

    const session = this.issueSession({
      role: 'super_admin',
      username: stored.username,
      displayName: stored.displayName,
      authProvider: 'password',
    });
    return { ok: true, session };
  }

  public loginSuperAdminWithGoogle(payload: {
    email: string;
    displayName?: string;
    photoUrl?: string;
  }):
    | { ok: true; session: VerifiedBearerSession }
    | { ok: false; status: number; error: string } {
    const normalizedEmail = String(payload.email || '').trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      return { ok: false, status: 400, error: 'Email Akun Google tidak valid.' };
    }
    const displayName =
      String(payload.displayName || '').trim().slice(0, 120) || 'Super Admin Pusat';
    const photoUrl =
      typeof payload.photoUrl === 'string' && /^https:\/\//i.test(payload.photoUrl.trim())
        ? payload.photoUrl.trim().slice(0, 500)
        : undefined;

    this.addAudit(
      'super_admin',
      displayName,
      'Login Super Admin Pusat (Akun Google)',
      `Super Admin masuk ke Konsol Pusat menggunakan Akun Google terverifikasi (${normalizedEmail}).`
    );
    this.persist();

    const session = this.issueSession({
      role: 'super_admin',
      username: normalizedEmail,
      displayName,
      email: normalizedEmail,
      photoUrl,
      authProvider: 'google',
    });
    return { ok: true, session };
  }

  public registerSchool(
    rawInput: Partial<SchoolRegistrationInput>,
    options?: { autoApproveBySuperAdmin?: string }
  ):
    | { ok: true; school: PublicSchoolInfo; managedSchool: ManagedSchoolRecord }
    | { ok: false; status: number; error: string } {
    if (!options?.autoApproveBySuperAdmin && !this.data.settings.allowSelfRegistration) {
      return {
        ok: false,
        status: 403,
        error:
          'Pendaftaran sekolah baru sedang ditutup sementara oleh Super Admin Pusat. Hubungi pengelola pusat.',
      };
    }

    const validated = validateSchoolRegistrationInput(rawInput);
    if (!validated.ok) {
      return { ok: false, status: 400, error: validated.error };
    }
    const input = validated.cleaned;

    const dupNpsn = this.data.schools.find((s) => s.npsn === input.npsn);
    if (dupNpsn) {
      return {
        ok: false,
        status: 409,
        error: `NPSN ${input.npsn} sudah terdaftar atas nama "${dupNpsn.schoolName}". Cek status pendaftaran atau masuk sebagai Admin Sekolah.`,
      };
    }

    const slug = ensureUniqueSchoolSlug(
      input.schoolName,
      this.data.schools.map((s) => s.slug)
    );
    const now = new Date().toISOString();
    const isApproved = Boolean(options?.autoApproveBySuperAdmin);

    const record: StoredSchoolRecord = {
      id: `school-${slug}-${crypto.randomBytes(3).toString('hex')}`,
      slug,
      npsn: input.npsn,
      schoolName: input.schoolName,
      level: input.level,
      city: input.city,
      province: input.province,
      academicYear: input.academicYear || '2026/2027 — Semester Ganjil',
      logoUrl: '',
      status: isApproved ? 'approved' : 'pending',
      maxStudents: this.data.settings.defaultMaxStudents || 1000,
      principalName: input.principalName,
      contactEmail: input.contactEmail,
      contactPhone: input.contactPhone,
      adminUsername: input.adminUsername,
      adminDisplayName: input.adminDisplayName,
      adminPasswordHash: hashPasswordScrypt(input.adminPassword),
      notes: isApproved
        ? `Ditambahkan langsung oleh ${options?.autoApproveBySuperAdmin}.`
        : 'Menunggu verifikasi dan konfirmasi Super Admin Pusat.',
      createdAt: now,
      approvedAt: isApproved ? now : undefined,
      updatedAt: now,
    };

    this.data.schools = [record, ...this.data.schools];
    this.addAudit(
      isApproved ? 'super_admin' : 'public',
      isApproved ? options!.autoApproveBySuperAdmin! : record.principalName,
      isApproved ? 'Tambah & Aktifkan Sekolah Baru' : 'Pendaftaran Sekolah Baru',
      isApproved
        ? `${record.schoolName} (NPSN ${record.npsn}, slug: /sekolah/${record.slug}) ditambahkan dan langsung diaktifkan.`
        : `${record.schoolName} (NPSN ${record.npsn}, ${record.city}) mendaftar dan menunggu konfirmasi Super Admin.`,
      record.id
    );
    this.persist();

    return {
      ok: true,
      school: toPublicSchoolInfo(record),
      managedSchool: toManagedSchoolRecord(record),
    };
  }

  public loginSchoolAdmin(payload: {
    schoolIdentifier: string;
    username: string;
    password: string;
  }):
    | { ok: true; session: VerifiedBearerSession; school: PublicSchoolInfo }
    | { ok: false; status: number; error: string } {
    this.reconcileExpiredProSubscriptions();
    const schoolIdInput = String(payload.schoolIdentifier || '').trim().toLowerCase();
    const username = String(payload.username || '').trim().toLowerCase();
    const password = String(payload.password || '');

    if (!username || !password) {
      return { ok: false, status: 400, error: 'Username dan password Admin Sekolah wajib diisi.' };
    }

    let matchedSchool: StoredSchoolRecord | undefined;
    if (schoolIdInput) {
      matchedSchool = this.data.schools.find(
        (s) =>
          s.slug.toLowerCase() === schoolIdInput ||
          s.npsn.toLowerCase() === schoolIdInput ||
          s.id.toLowerCase() === schoolIdInput
      );
      if (!matchedSchool) {
        return {
          ok: false,
          status: 404,
          error: `Sekolah dengan NPSN / Kode "${payload.schoolIdentifier}" tidak ditemukan. Pastikan sekolah sudah mendaftar.`,
        };
      }
    } else {
      // Allow matching by unique adminUsername when schoolIdentifier is omitted
      const candidates = this.data.schools.filter(
        (s) => s.adminUsername.toLowerCase() === username
      );
      if (candidates.length === 1) {
        matchedSchool = candidates[0];
      } else if (candidates.length > 1) {
        return {
          ok: false,
          status: 400,
          error: 'Terdapat lebih dari satu sekolah dengan username tersebut. Mohon masukkan NPSN atau Kode Sekolah Anda.',
        };
      } else {
        return {
          ok: false,
          status: 401,
          error: 'Kredensial Admin Sekolah tidak valid atau sekolah belum terdaftar.',
        };
      }
    }

    if (matchedSchool.adminUsername.toLowerCase() !== username) {
      return { ok: false, status: 401, error: 'Username atau password Admin Sekolah tidak sesuai.' };
    }
    if (!verifyPasswordScrypt(password, matchedSchool.adminPasswordHash)) {
      return { ok: false, status: 401, error: 'Username atau password Admin Sekolah tidak sesuai.' };
    }

    const access = canSchoolAdminLogin(matchedSchool.status, matchedSchool.rejectionReason);
    if (!access.allowed) {
      return { ok: false, status: 403, error: access.error || 'Akses sekolah belum aktif.' };
    }

    this.addAudit(
      'school_admin',
      matchedSchool.adminDisplayName,
      'Login Admin Sekolah',
      `Admin Sekolah (${matchedSchool.adminUsername}) masuk mengelola ${matchedSchool.schoolName}.`,
      matchedSchool.id
    );
    this.persist();

    const session = this.issueSession({
      role: 'school_admin',
      username: matchedSchool.adminUsername,
      displayName: matchedSchool.adminDisplayName,
      schoolId: matchedSchool.id,
      schoolSlug: matchedSchool.slug,
    });
    return {
      ok: true,
      session,
      school: toPublicSchoolInfo(matchedSchool),
    };
  }

  /**
   * Self-service password recovery for School Admin verified by exact Username + NPSN match.
   * Uses scrypt hashing and returns generic mismatch errors to prevent account enumeration.
   */
  public recoverSchoolAdminPassword(payload: {
    username: string;
    npsn: string;
    newPassword: string;
  }):
    | { ok: true; schoolName: string; username: string; npsn: string }
    | { ok: false; status: number; error: string } {
    const cleanUser = String(payload.username || '').trim().toLowerCase();
    const cleanNpsn = String(payload.npsn || '').replace(/\s+/g, '').trim();
    const nextPass = String(payload.newPassword || '');

    if (!cleanUser || !cleanNpsn) {
      return {
        ok: false,
        status: 400,
        error: 'Username Admin Sekolah dan NPSN Sekolah wajib diisi.',
      };
    }
    if (!isValidNpsn(cleanNpsn)) {
      return {
        ok: false,
        status: 400,
        error: 'NPSN harus berupa angka 6–16 digit yang valid.',
      };
    }
    if (nextPass.length < 6 || nextPass.length > 128) {
      return {
        ok: false,
        status: 400,
        error: 'Password baru minimal 6 karakter (maksimal 128 karakter).',
      };
    }

    const matchedSchool = this.data.schools.find(
      (s) => s.npsn === cleanNpsn && s.adminUsername.toLowerCase() === cleanUser
    );
    if (!matchedSchool) {
      return {
        ok: false,
        status: 400,
        error:
          'Username atau NPSN sekolah tidak cocok. Periksa kembali data Anda atau hubungi Super Admin Pusat.',
      };
    }
    if (matchedSchool.status === 'rejected' || matchedSchool.status === 'suspended') {
      return {
        ok: false,
        status: 403,
        error:
          'Akun sekolah ini sedang ditangguhkan atau ditolak. Hubungi Super Admin Pusat untuk bantuan.',
      };
    }

    matchedSchool.adminPasswordHash = hashPasswordScrypt(nextPass);
    matchedSchool.updatedAt = new Date().toISOString();

    this.addAudit(
      'school_admin',
      matchedSchool.adminDisplayName || matchedSchool.adminUsername,
      'Pemulihan Password Admin Sekolah (Lupa Password)',
      `Password Admin Sekolah (${matchedSchool.adminUsername}) untuk ${matchedSchool.schoolName} (NPSN ${matchedSchool.npsn}) diperbarui melalui fitur Lupa Password.`,
      matchedSchool.id
    );
    this.persist();

    return {
      ok: true,
      schoolName: matchedSchool.schoolName,
      username: matchedSchool.adminUsername,
      npsn: matchedSchool.npsn,
    };
  }

  public getSuperAdminOverview(activeSession?: VerifiedBearerSession): SuperAdminOverviewPayload {
    this.reconcileExpiredProSubscriptions();
    this.pruneOrphansIfNeeded();
    const envCfg = this.getEnvSuperAdmin();
    const approvedSchools = this.data.schools.filter((s) => s.status === 'approved');
    const pendingSchools = this.data.schools.filter((s) => s.status === 'pending');
    const suspendedSchools = this.data.schools.filter((s) => s.status === 'suspended');
    const rejectedSchools = this.data.schools.filter((s) => s.status === 'rejected');
    const proActiveSchools = this.data.schools.filter((s) => s.proStatus === 'active');
    const pendingProRequests = this.data.proRequests.filter((r) => r.status === 'pending');

    return {
      superAdmin: {
        username:
          activeSession?.username ||
          envCfg?.username ||
          this.data.superAdmin?.username ||
          'superadmin',
        displayName:
          activeSession?.displayName ||
          envCfg?.displayName ||
          this.data.superAdmin?.displayName ||
          'Super Admin Pusat',
        email: activeSession?.email,
        photoUrl: activeSession?.photoUrl,
        authProvider: activeSession?.authProvider || 'google',
        authorizedGoogleEmails: getAuthorizedSuperAdminEmails(),
        envManaged: Boolean(envCfg),
      },
      settings: {
        ...this.data.settings,
        proQuotaTiers: sanitizeProQuotaTiers(this.data.settings.proQuotaTiers, this.data.settings),
        proPromos: sanitizeProPromos(this.data.settings.proPromos),
        platformBackgroundAnimation:
          this.data.settings.platformBackgroundAnimation || DEFAULT_BACKGROUND_ANIMATION,
      },
      schools: this.data.schools.map(toManagedSchoolRecord),
      proRequests: this.data.proRequests,
      auditLogs: this.data.auditLogs,
      stats: {
        totalSchools: this.data.schools.length,
        approvedSchools: approvedSchools.length,
        pendingSchools: pendingSchools.length,
        suspendedSchools: suspendedSchools.length,
        rejectedSchools: rejectedSchools.length,
        totalStudentQuota: approvedSchools.reduce((sum, s) => sum + (s.maxStudents || 0), 0),
        proActiveSchools: proActiveSchools.length,
        pendingProRequests: pendingProRequests.length,
        supportUnreadCount: (this.data.supportMessages || []).filter(
          (m) => m.senderRole === 'school_admin' && !m.readBySuperAdmin && !m.deletedForSuperAdmin
        ).length,
      },
    };
  }

  public updateSchoolStatus(
    schoolId: string,
    status: SchoolApprovalStatus,
    actorName: string,
    options?: { rejectionReason?: string; notes?: string; maxStudents?: number }
  ):
    | { ok: true; school: ManagedSchoolRecord }
    | { ok: false; status: number; error: string } {
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) {
      return { ok: false, status: 404, error: 'Data sekolah tidak ditemukan.' };
    }
    const allowedStatuses: SchoolApprovalStatus[] = ['pending', 'approved', 'rejected', 'suspended'];
    if (!allowedStatuses.includes(status)) {
      return { ok: false, status: 400, error: 'Status sekolah tidak valid.' };
    }

    const now = new Date().toISOString();
    target.status = status;
    target.updatedAt = now;
    if (status === 'approved') {
      target.approvedAt = target.approvedAt || now;
      target.rejectionReason = undefined;
    } else if (status === 'rejected') {
      target.rejectionReason =
        String(options?.rejectionReason || '').trim() ||
        'Data pendaftaran belum memenuhi persyaratan verifikasi.';
    }
    if (typeof options?.notes === 'string') {
      target.notes = options.notes.trim().slice(0, 300);
    }
    if (typeof options?.maxStudents === 'number' && Number.isFinite(options.maxStudents)) {
      target.maxStudents = Math.max(50, Math.min(50000, Math.round(options.maxStudents)));
    }

    const actionLabel =
      status === 'approved'
        ? 'Konfirmasi & Aktifkan Sekolah'
        : status === 'rejected'
          ? 'Tolak Pendaftaran Sekolah'
          : status === 'suspended'
            ? 'Tangguhkan Akses Sekolah'
            : 'Kembalikan Status Menunggu';

    this.addAudit(
      'super_admin',
      actorName,
      actionLabel,
      `${target.schoolName} (NPSN ${target.npsn}) -> status: ${status}${
        target.rejectionReason ? ` (${target.rejectionReason})` : ''
      }.`,
      target.id
    );
    this.persist();
    return { ok: true, school: toManagedSchoolRecord(target) };
  }

  public updateSchoolDetails(
    schoolId: string,
    patch: {
      schoolName?: string;
      npsn?: string;
      academicYear?: string;
      city?: string;
      province?: string;
      maxStudents?: number;
      notes?: string;
      adminDisplayName?: string;
    },
    actorName: string
  ):
    | { ok: true; school: ManagedSchoolRecord }
    | { ok: false; status: number; error: string } {
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) return { ok: false, status: 404, error: 'Data sekolah tidak ditemukan.' };

    if (typeof patch.npsn === 'string' && patch.npsn.trim()) {
      const cleanNpsn = patch.npsn.replace(/\s+/g, '').trim();
      if (!isValidNpsn(cleanNpsn)) {
        return {
          ok: false,
          status: 400,
          error: 'NPSN harus berupa angka 6–16 digit tanpa spasi.',
        };
      }
      const duplicate = this.data.schools.find(
        (s) => s.id !== schoolId && s.npsn === cleanNpsn
      );
      if (duplicate) {
        return {
          ok: false,
          status: 409,
          error: `NPSN ${cleanNpsn} sudah digunakan oleh sekolah lain (${duplicate.schoolName}).`,
        };
      }
      target.npsn = cleanNpsn;
    }

    if (typeof patch.schoolName === 'string' && patch.schoolName.trim().length >= 4) {
      target.schoolName = patch.schoolName.trim().slice(0, 140);
    }
    if (typeof patch.academicYear === 'string' && patch.academicYear.trim().length >= 4) {
      target.academicYear = patch.academicYear.trim().slice(0, 80);
    }
    if (typeof patch.city === 'string' && patch.city.trim().length >= 2) {
      target.city = patch.city.trim().slice(0, 80);
    }
    if (typeof patch.province === 'string' && patch.province.trim().length >= 2) {
      target.province = patch.province.trim().slice(0, 80);
    }
    if (typeof patch.maxStudents === 'number' && Number.isFinite(patch.maxStudents)) {
      target.maxStudents = Math.max(50, Math.min(50000, Math.round(patch.maxStudents)));
    }
    if (typeof patch.notes === 'string') {
      target.notes = patch.notes.trim().slice(0, 300);
    }
    if (typeof patch.adminDisplayName === 'string' && patch.adminDisplayName.trim().length >= 2) {
      target.adminDisplayName = patch.adminDisplayName.trim().slice(0, 120);
    }
    target.updatedAt = new Date().toISOString();

    this.addAudit(
      'super_admin',
      actorName,
      'Perbarui Profil Sekolah',
      `Detail & kuota ${target.schoolName} diperbarui (NPSN: ${target.npsn} · Kuota: ${target.maxStudents} siswa).`,
      target.id
    );
    this.persist();
    return { ok: true, school: toManagedSchoolRecord(target) };
  }

  public getSchoolProOverview(
    schoolId: string
  ): { ok: true; payload: SchoolProOverviewPayload } | { ok: false; status: number; error: string } {
    this.reconcileExpiredProSubscriptions();
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) {
      return { ok: false, status: 404, error: 'Data sekolah tidak ditemukan.' };
    }
    const schoolRequests = this.data.proRequests.filter((r) => r.schoolId === schoolId);
    const activePromos = sanitizeProPromos(this.data.settings.proPromos).filter((p) =>
      isPromoCurrentlyActive(p)
    );
    return {
      ok: true,
      payload: {
        school: toPublicSchoolInfo(target),
        plans: buildProPlanOptions(this.data.settings),
        promos: activePromos,
        paymentInfo: {
          bankEnabled: this.data.settings.proPaymentBankEnabled !== false,
          bankName: this.data.settings.proPaymentBankName || 'Bank BRI / BSI / Mandiri',
          accountNumber: this.data.settings.proPaymentAccountNumber || '1234-01-009876-50-1',
          accountHolder:
            this.data.settings.proPaymentAccountHolder || 'Pengelola Pusat CerdasExam CBT',
          qrisEnabled: this.data.settings.proPaymentQrisEnabled !== false,
          qrisMerchantName:
            this.data.settings.proPaymentQrisMerchantName || 'CerdasExam CBT Nusantara',
          qrisNmid: this.data.settings.proPaymentQrisNmid || '',
          qrisImageUrl: this.data.settings.proPaymentQrisImageUrl || '',
          qrisNote:
            this.data.settings.proPaymentQrisNote ||
            'Scan kode QRIS melalui aplikasi bank atau e-wallet yang mendukung QRIS.',
          danaEnabled: this.data.settings.proPaymentDanaEnabled !== false,
          danaNumber: this.data.settings.proPaymentDanaNumber || '0812-3456-7890',
          danaHolder:
            this.data.settings.proPaymentDanaHolder || 'Pengelola Pusat CerdasExam CBT',
          instruction:
            this.data.settings.proPaymentInstruction ||
            'Pilih metode pembayaran (Rekening Bank, QRIS, atau DANA) sesuai nominal paket Mode Pro, lalu unggah bukti pembayaran (JPEG/PNG/PDF maks. 5 MB).',
        },
        requests: schoolRequests,
      },
    };
  }

  public submitProUpgradeRequest(
    schoolId: string,
    input: Partial<ProRequestSubmitInput>,
    actorName: string
  ):
    | { ok: true; request: ProUpgradeRequest; school: PublicSchoolInfo }
    | { ok: false; status: number; error: string } {
    this.reconcileExpiredProSubscriptions();
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) {
      return { ok: false, status: 404, error: 'Data sekolah tidak ditemukan.' };
    }

    const selection = resolveProTierSelection(
      String(input.planId || ''),
      typeof input.tierId === 'string' ? input.tierId.trim() : undefined,
      this.data.settings
    );
    if (!selection) {
      return { ok: false, status: 400, error: 'Pilihan paket Mode Pro tidak valid.' };
    }
    const { plan, tier } = selection;

    const allPromos = sanitizeProPromos(this.data.settings.proPromos);
    const requestedPromoCode =
      typeof input.promoCode === 'string' ? input.promoCode.trim().toUpperCase() : '';
    const requestedPromoId = typeof input.promoId === 'string' ? input.promoId.trim() : '';

    // Server-authoritative price & promo calculation
    const pricing = calculateTierPromoPricing(tier, allPromos, {
      ...(requestedPromoId ? { promoId: requestedPromoId } : {}),
      ...(requestedPromoCode ? { promoCode: requestedPromoCode } : {}),
    });

    if (requestedPromoCode && !pricing.appliedPromo) {
      return {
        ok: false,
        status: 400,
        error: `Kode promo "${requestedPromoCode}" tidak aktif atau tidak berlaku untuk paket ${plan.name} (${tier.label}).`,
      };
    }

    const senderName = String(input.senderName || '').trim();
    if (senderName.length < 3 || senderName.length > 120) {
      return { ok: false, status: 400, error: 'Nama pengirim / pemilik rekening wajib diisi.' };
    }

    const paymentMethod = String(input.paymentMethod || 'Transfer Bank').trim().slice(0, 80);
    const transferNote = String(input.transferNote || '').trim().slice(0, 300) || undefined;

    const proofCheck = validateProProofPayload(input.proof || {});
    if (!proofCheck.ok) {
      return { ok: false, status: 400, error: proofCheck.error };
    }

    const now = new Date().toISOString();
    const request: ProUpgradeRequest = {
      id: `pro-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      schoolId: target.id,
      schoolName: target.schoolName,
      npsn: target.npsn,
      schoolSlug: target.slug,
      requestedBy: actorName || target.adminDisplayName,
      planId: plan.id,
      planName: plan.name,
      tierId: tier.id,
      tierLabel: tier.label,
      maxStudentsQuota: tier.maxStudentsQuota,
      originalAmountIdr: pricing.originalPriceIdr,
      discountAmountIdr: pricing.discountAmountIdr,
      appliedPromoId: pricing.appliedPromo?.id,
      appliedPromoCode: pricing.appliedPromo?.code,
      appliedPromoTitle: pricing.appliedPromo?.title,
      amountIdr: pricing.finalPriceIdr,
      durationMonths: plan.durationMonths,
      paymentMethod,
      senderName,
      transferNote,
      proof: proofCheck.proof,
      status: 'pending',
      submittedAt: now,
    };

    this.data.proRequests = [request, ...this.data.proRequests].slice(0, 100);
    if (target.proStatus !== 'active') {
      target.proStatus = 'pending';
    }
    target.updatedAt = now;

    const promoSummary = pricing.appliedPromo
      ? ` · Promo ${pricing.appliedPromo.code} (-Rp ${pricing.discountAmountIdr.toLocaleString('id-ID')})`
      : '';
    this.addAudit(
      'school_admin',
      actorName || target.adminDisplayName,
      'Pengajuan Akses Mode Pro',
      `${target.schoolName} mengajukan ${plan.name} — ${tier.label} (maks. ${tier.maxStudentsQuota.toLocaleString('id-ID')} siswa, Rp ${pricing.finalPriceIdr.toLocaleString('id-ID')}${promoSummary}) dengan bukti ${proofCheck.proof.fileName}.`,
      target.id
    );
    this.persist();

    return { ok: true, request, school: toPublicSchoolInfo(target) };
  }

  public reviewProUpgradeRequest(
    requestId: string,
    payload: {
      status: 'approved' | 'rejected' | 'cancelled';
      rejectionReason?: string;
      cancelReason?: string;
      durationMonths?: number;
      maxStudents?: number;
    },
    actorName: string
  ):
    | {
        ok: true;
        request: ProUpgradeRequest;
        school?: ManagedSchoolRecord;
        supportMessage?: SupportChatMessage;
      }
    | { ok: false; status: number; error: string } {
    const reqItem = this.data.proRequests.find((r) => r.id === requestId);
    if (!reqItem) {
      return { ok: false, status: 404, error: 'Pengajuan Mode Pro tidak ditemukan.' };
    }
    if (
      payload.status !== 'approved' &&
      payload.status !== 'rejected' &&
      payload.status !== 'cancelled'
    ) {
      return { ok: false, status: 400, error: 'Status konfirmasi Mode Pro tidak valid.' };
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const targetSchool = this.data.schools.find((s) => s.id === reqItem.schoolId);
    let supportMessage: SupportChatMessage | undefined;

    if (payload.status === 'cancelled') {
      if (reqItem.status !== 'approved') {
        return {
          ok: false,
          status: 400,
          error: 'Hanya pengajuan yang sudah disetujui yang dapat dibatalkan persetujuannya.',
        };
      }
      const cancelReason =
        String(payload.cancelReason || payload.rejectionReason || '').trim().slice(0, 300) ||
        'Persetujuan Mode Pro dibatalkan oleh Super Admin Pusat.';
      reqItem.status = 'cancelled';
      reqItem.cancelledAt = nowIso;
      reqItem.cancelledBy = actorName;
      reqItem.cancelReason = cancelReason;

      const fallbackRegQuota =
        typeof this.data.settings.regularMaxStudents === 'number' &&
        Number.isFinite(this.data.settings.regularMaxStudents) &&
        this.data.settings.regularMaxStudents >= 10
          ? Math.round(this.data.settings.regularMaxStudents)
          : REGULAR_LIMITS.maxStudents;

      if (targetSchool) {
        targetSchool.proStatus = 'free';
        targetSchool.proPlanId = undefined;
        targetSchool.proPlanName = undefined;
        targetSchool.proActivatedAt = undefined;
        targetSchool.proExpiresAt = undefined;
        targetSchool.maxStudents = fallbackRegQuota;
        targetSchool.updatedAt = nowIso;
      }

      // Send real-time cancellation notice into the school's support chat
      supportMessage = {
        id: `chat-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
        schoolId: reqItem.schoolId,
        schoolName: reqItem.schoolName,
        npsn: reqItem.npsn,
        senderRole: 'super_admin',
        senderName: (actorName || 'Super Admin Pusat').trim().slice(0, 120),
        body: `Pemberitahuan dari Super Admin Pusat:\nPersetujuan akses Mode Pro (${reqItem.planName}${reqItem.tierLabel ? ` — ${reqItem.tierLabel}` : ''}) untuk ${reqItem.schoolName} telah dibatalkan.\n\nAlasan: ${cancelReason}\nStatus sekolah Anda dikembalikan ke Mode Reguler (kuota ${fallbackRegQuota} siswa). Silakan hubungi kami melalui chat ini apabila memerlukan klarifikasi lebih lanjut.`,
        createdAt: nowIso,
        readBySuperAdmin: true,
        readBySchoolAdmin: false,
      };
      this.data.supportMessages = [...(this.data.supportMessages || []), supportMessage].slice(-1500);

      this.addAudit(
        'super_admin',
        actorName,
        'Batal Setujui Mode Pro',
        `Persetujuan Mode Pro (${reqItem.planName}${reqItem.tierLabel ? ` — ${reqItem.tierLabel}` : ''}) untuk ${reqItem.schoolName} dibatalkan. Sekolah dikembalikan ke Mode Reguler (kuota ${fallbackRegQuota} siswa). Alasan: ${cancelReason}`,
        reqItem.schoolId
      );

      this.persist();
      return {
        ok: true,
        request: reqItem,
        school: targetSchool ? toManagedSchoolRecord(targetSchool) : undefined,
        supportMessage,
      };
    }

    reqItem.status = payload.status;
    reqItem.reviewedAt = nowIso;
    reqItem.reviewedBy = actorName;

    if (payload.status === 'approved') {
      reqItem.rejectionReason = undefined;
      reqItem.cancelledAt = undefined;
      reqItem.cancelledBy = undefined;
      reqItem.cancelReason = undefined;

      const plan = getProPlanById(reqItem.planId, this.data.settings);
      const months =
        typeof payload.durationMonths === 'number' && Number.isFinite(payload.durationMonths)
          ? Math.max(1, Math.min(60, Math.round(payload.durationMonths)))
          : reqItem.durationMonths || 1;
      const baseDate =
        targetSchool?.proExpiresAt && Date.parse(targetSchool.proExpiresAt) > now.getTime()
          ? new Date(targetSchool.proExpiresAt)
          : new Date(now.getTime());
      baseDate.setMonth(baseDate.getMonth() + months);

      const quotaTarget =
        typeof payload.maxStudents === 'number' && Number.isFinite(payload.maxStudents)
          ? Math.max(50, Math.min(50000, Math.round(payload.maxStudents)))
          : typeof reqItem.maxStudentsQuota === 'number' &&
              Number.isFinite(reqItem.maxStudentsQuota) &&
              reqItem.maxStudentsQuota >= 50
            ? Math.min(50000, Math.round(reqItem.maxStudentsQuota))
            : Math.max(targetSchool?.maxStudents || 72, plan?.maxStudentsQuota || 2000);

      const activatedAt = targetSchool?.proActivatedAt || nowIso;
      const expiresAt = baseDate.toISOString();

      if (targetSchool) {
        targetSchool.proStatus = 'active';
        targetSchool.proPlanId = reqItem.planId;
        targetSchool.proPlanName = reqItem.tierLabel
          ? `${reqItem.planName} (${reqItem.tierLabel})`
          : reqItem.planName;
        targetSchool.proActivatedAt = activatedAt;
        targetSchool.proExpiresAt = expiresAt;
        targetSchool.maxStudents = quotaTarget;
        targetSchool.updatedAt = nowIso;
      }

      // Build official payment receipt & deliver confirmation message into School Admin inbox
      const yyyymmdd = nowIso.slice(0, 10).replace(/-/g, '');
      const receiptSuffix = crypto.randomBytes(2).toString('hex').toUpperCase();
      const receiptNumber = `STRUK-PRO-${yyyymmdd}-${receiptSuffix}`;
      const originalAmount =
        typeof reqItem.originalAmountIdr === 'number' && reqItem.originalAmountIdr > 0
          ? reqItem.originalAmountIdr
          : reqItem.amountIdr;
      const discountAmount =
        typeof reqItem.discountAmountIdr === 'number' && reqItem.discountAmountIdr > 0
          ? reqItem.discountAmountIdr
          : Math.max(0, originalAmount - reqItem.amountIdr);

      const receipt: ProPaymentReceiptData = {
        receiptNumber,
        requestId: reqItem.id,
        issuedAt: nowIso,
        approvedBy: (actorName || 'Super Admin Pusat').trim().slice(0, 120),
        schoolId: reqItem.schoolId,
        schoolName: reqItem.schoolName,
        npsn: reqItem.npsn,
        schoolSlug: reqItem.schoolSlug,
        planName: reqItem.planName,
        tierLabel: reqItem.tierLabel,
        durationMonths: months,
        maxStudentsQuota: quotaTarget,
        originalAmountIdr: originalAmount,
        discountAmountIdr: discountAmount,
        finalAmountIdr: reqItem.amountIdr,
        appliedPromoCode: reqItem.appliedPromoCode,
        appliedPromoTitle: reqItem.appliedPromoTitle,
        paymentMethod: reqItem.paymentMethod,
        senderName: reqItem.senderName,
        proActivatedAt: activatedAt,
        proExpiresAt: expiresAt,
        platformName: this.data.settings.platformName || 'CerdasExam CBT',
        platformLogoUrl: this.data.settings.platformLogoUrl || undefined,
        superAdminSignaturePng: this.data.settings.superAdminSignaturePng || undefined,
        superAdminSignatureName:
          (this.data.settings.superAdminSignatureName || '').trim() ||
          (actorName || 'Super Admin Pusat').trim().slice(0, 120),
      };

      const formattedExpiry = new Date(expiresAt).toLocaleDateString('id-ID', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      });
      const formattedPaid = new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        maximumFractionDigits: 0,
      }).format(reqItem.amountIdr);

      supportMessage = {
        id: `chat-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
        schoolId: reqItem.schoolId,
        schoolName: reqItem.schoolName,
        npsn: reqItem.npsn,
        senderRole: 'super_admin',
        senderName: (actorName || 'Super Admin Pusat').trim().slice(0, 120),
        body: `Konfirmasi Resmi dari Super Admin Pusat:\nPermintaan aktivasi Mode Pro untuk ${reqItem.schoolName} telah DISETUJUI dan AKTIF!\n\n• Paket: ${reqItem.planName}${reqItem.tierLabel ? ` — ${reqItem.tierLabel}` : ''} (${months} bulan)\n• Kuota Maksimal Siswa: ${quotaTarget.toLocaleString('id-ID')} siswa\n• Total Pembayaran: ${formattedPaid}\n• Berlaku hingga: ${formattedExpiry}\n• No. Struk: ${receiptNumber}\n\nStruk Bukti Pembayaran resmi dari Master Admin telah dilampirkan di bawah ini dan dapat langsung diunduh dalam format PDF.`,
        createdAt: nowIso,
        readBySuperAdmin: true,
        readBySchoolAdmin: false,
        receipt,
      };
      this.data.supportMessages = [...(this.data.supportMessages || []), supportMessage].slice(-1500);

      this.addAudit(
        'super_admin',
        actorName,
        'Konfirmasi Mode Pro Aktif',
        `Mode Pro (${reqItem.planName}${reqItem.tierLabel ? ` — ${reqItem.tierLabel}` : ''}) untuk ${reqItem.schoolName} disetujui dan diaktifkan. Struk ${receiptNumber} dikirim ke Admin Sekolah.`,
        reqItem.schoolId
      );
    } else {
      reqItem.rejectionReason =
        String(payload.rejectionReason || '').trim().slice(0, 300) ||
        'Bukti pembayaran belum valid atau nominal transfer tidak sesuai.';
      if (targetSchool && targetSchool.proStatus !== 'active') {
        targetSchool.proStatus = 'rejected';
        targetSchool.updatedAt = nowIso;
      }
      this.addAudit(
        'super_admin',
        actorName,
        'Tolak Pengajuan Mode Pro',
        `Pengajuan Mode Pro ${reqItem.schoolName} ditolak: ${reqItem.rejectionReason}`,
        reqItem.schoolId
      );
    }

    this.persist();
    return {
      ok: true,
      request: reqItem,
      school: targetSchool ? toManagedSchoolRecord(targetSchool) : undefined,
      supportMessage,
    };
  }

  public exportRegistryBackup(): string {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        version: this.data.version,
        settings: this.data.settings,
        schools: this.data.schools.map(toManagedSchoolRecord),
        proRequests: this.data.proRequests.map((r) => ({
          ...r,
          proof: {
            fileName: r.proof.fileName,
            mimeType: r.proof.mimeType,
            sizeBytes: r.proof.sizeBytes,
            uploadedAt: r.proof.uploadedAt,
          },
        })),
        auditLogs: this.data.auditLogs,
      },
      null,
      2
    );
  }

  public resetSchoolAdminCredentials(
    schoolId: string,
    payload: { newUsername?: string; newPassword: string; newDisplayName?: string },
    actorName: string,
    actorRole: 'super_admin' | 'school_admin' = 'super_admin'
  ):
    | { ok: true; school: ManagedSchoolRecord }
    | { ok: false; status: number; error: string } {
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) return { ok: false, status: 404, error: 'Data sekolah tidak ditemukan.' };

    const nextPass = String(payload.newPassword || '');
    if (nextPass.length < 6 || nextPass.length > 128) {
      return { ok: false, status: 400, error: 'Password Admin Sekolah minimal 6 karakter.' };
    }
    if (payload.newUsername !== undefined) {
      const cleanUser = String(payload.newUsername).trim().toLowerCase();
      if (!/^[a-z0-9._-]{4,48}$/.test(cleanUser)) {
        return { ok: false, status: 400, error: 'Username Admin Sekolah tidak valid (minimal 4 karakter).' };
      }
      target.adminUsername = cleanUser;
    }
    if (payload.newDisplayName && payload.newDisplayName.trim()) {
      target.adminDisplayName = payload.newDisplayName.trim().slice(0, 120);
    }
    target.adminPasswordHash = hashPasswordScrypt(nextPass);
    target.updatedAt = new Date().toISOString();

    this.addAudit(
      actorRole,
      actorName,
      'Perbarui Kredensial Admin Sekolah',
      `Kredensial Admin Sekolah untuk ${target.schoolName} (${target.adminUsername}) diperbarui.`,
      target.id
    );
    this.persist();
    return { ok: true, school: toManagedSchoolRecord(target) };
  }

  public deleteSchool(
    schoolId: string,
    actorName: string
  ): { ok: true } | { ok: false; status: number; error: string } {
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) return { ok: false, status: 404, error: 'Data sekolah tidak ditemukan.' };
    if (target.id === DEFAULT_SCHOOL_ID || target.isDefaultSchool) {
      this.data.defaultSchoolDeleted = true;
    }
    const targetNpsn = String(target.npsn || '').trim();
    const targetNameLower = String(target.schoolName || '').trim().toLowerCase();
    this.data.schools = this.data.schools.filter((s) => s.id !== schoolId);
    const activeSchoolIds = new Set(this.data.schools.map((s) => s.id));
    this.data.proRequests = this.data.proRequests.filter((r) => {
      if (r.schoolId === schoolId) return false;
      if (targetNpsn && String(r.npsn || '').trim() === targetNpsn) return false;
      if (!activeSchoolIds.has(r.schoolId)) return false;
      if (targetNameLower && String(r.schoolName || '').trim().toLowerCase() === targetNameLower && !activeSchoolIds.has(r.schoolId)) {
        return false;
      }
      return true;
    });
    this.data.supportMessages = (this.data.supportMessages || []).filter(
      (m) => m.schoolId !== schoolId && activeSchoolIds.has(m.schoolId)
    );
    this.addAudit(
      'super_admin',
      actorName,
      'Hapus Data Sekolah',
      `${target.schoolName} (NPSN ${target.npsn}) dihapus permanen dari Direktori Sekolah, Menu Mode Pro, dan riwayat pesan.`,
      target.id
    );
    this.persist();
    return { ok: true };
  }

  public deleteProUpgradeRequest(
    requestId: string,
    actorName: string
  ): { ok: true } | { ok: false; status: number; error: string } {
    const target = this.data.proRequests.find((r) => r.id === requestId);
    if (!target) {
      return { ok: false, status: 404, error: 'Data pengajuan Mode Pro tidak ditemukan.' };
    }
    this.data.proRequests = this.data.proRequests.filter((r) => r.id !== requestId);
    const school = this.data.schools.find((s) => s.id === target.schoolId);
    if (school && school.proStatus === 'pending') {
      const hasOtherPending = this.data.proRequests.some(
        (r) => r.schoolId === school.id && r.status === 'pending'
      );
      if (!hasOtherPending) {
        school.proStatus = 'free';
        school.updatedAt = new Date().toISOString();
      }
    }
    this.addAudit(
      'super_admin',
      actorName,
      'Hapus Data Pengajuan Mode Pro',
      `Data pengajuan Mode Pro untuk ${target.schoolName} (${target.planName}) dihapus dari Menu Mode Pro.`,
      target.schoolId
    );
    this.persist();
    return { ok: true };
  }

  public updateSettings(
    patch: Partial<PlatformSettings>,
    actorName: string
  ): { ok: true; settings: PlatformSettings } | { ok: false; status: number; error: string } {
    if (typeof patch.proPaymentQrisImageUrl === 'string' && patch.proPaymentQrisImageUrl.trim()) {
      const qrisCheck = validateQrisImageDataUrl(patch.proPaymentQrisImageUrl);
      if (!qrisCheck.ok) {
        return { ok: false, status: 400, error: qrisCheck.error || 'Gambar QRIS tidak valid.' };
      }
    }

    if (typeof patch.platformLogoUrl === 'string' && patch.platformLogoUrl.trim()) {
      const logoCheck = validatePlatformLogoDataUrl(patch.platformLogoUrl);
      if (!logoCheck.ok) {
        return { ok: false, status: 400, error: logoCheck.error || 'Logo aplikasi tidak valid.' };
      }
    }

    if (typeof patch.superAdminSignaturePng === 'string' && patch.superAdminSignaturePng.trim()) {
      const sigCheck = validateSuperAdminSignaturePngDataUrl(patch.superAdminSignaturePng);
      if (!sigCheck.ok) {
        return {
          ok: false,
          status: 400,
          error: sigCheck.error || 'Tanda tangan Super Admin harus berupa file PNG.',
        };
      }
    }

    if (
      typeof patch.incomingMessageSoundDataUrl === 'string' &&
      patch.incomingMessageSoundDataUrl.trim()
    ) {
      const audioCheck = validateNotificationAudioDataUrl(patch.incomingMessageSoundDataUrl);
      if (!audioCheck.ok) {
        return {
          ok: false,
          status: 400,
          error: audioCheck.error || 'File nada notifikasi audio tidak valid.',
        };
      }
    }

    const next: PlatformSettings = {
      platformName:
        typeof patch.platformName === 'string' && patch.platformName.trim().length >= 2
          ? patch.platformName.trim().slice(0, 80)
          : this.data.settings.platformName,
      tagline:
        typeof patch.tagline === 'string' && patch.tagline.trim().length >= 4
          ? patch.tagline.trim().slice(0, 180)
          : this.data.settings.tagline,
      platformLogoUrl:
        typeof patch.platformLogoUrl === 'string'
          ? patch.platformLogoUrl.trim()
          : this.data.settings.platformLogoUrl || '',
      allowSelfRegistration:
        typeof patch.allowSelfRegistration === 'boolean'
          ? patch.allowSelfRegistration
          : this.data.settings.allowSelfRegistration,
      defaultMaxStudents:
        typeof patch.defaultMaxStudents === 'number' && Number.isFinite(patch.defaultMaxStudents)
          ? Math.max(10, Math.min(50000, Math.round(patch.defaultMaxStudents)))
          : typeof patch.regularMaxStudents === 'number' && Number.isFinite(patch.regularMaxStudents)
            ? Math.max(10, Math.min(5000, Math.round(patch.regularMaxStudents)))
            : this.data.settings.defaultMaxStudents,
      announcementActive:
        typeof patch.announcementActive === 'boolean'
          ? patch.announcementActive
          : this.data.settings.announcementActive,
      announcementTitle:
        typeof patch.announcementTitle === 'string'
          ? patch.announcementTitle.trim().slice(0, 140)
          : this.data.settings.announcementTitle,
      announcementText:
        typeof patch.announcementText === 'string'
          ? patch.announcementText.trim().slice(0, 600)
          : this.data.settings.announcementText,
      proPriceMonthlyIdr:
        typeof patch.proPriceMonthlyIdr === 'number' && Number.isFinite(patch.proPriceMonthlyIdr)
          ? Math.max(1000, Math.min(100000000, Math.round(patch.proPriceMonthlyIdr)))
          : this.data.settings.proPriceMonthlyIdr ?? DEFAULT_PRO_PRICES.pro_monthly,
      proPriceSemesterIdr:
        typeof patch.proPriceSemesterIdr === 'number' && Number.isFinite(patch.proPriceSemesterIdr)
          ? Math.max(1000, Math.min(100000000, Math.round(patch.proPriceSemesterIdr)))
          : this.data.settings.proPriceSemesterIdr ?? DEFAULT_PRO_PRICES.pro_semester,
      proPriceAnnualIdr:
        typeof patch.proPriceAnnualIdr === 'number' && Number.isFinite(patch.proPriceAnnualIdr)
          ? Math.max(1000, Math.min(100000000, Math.round(patch.proPriceAnnualIdr)))
          : this.data.settings.proPriceAnnualIdr ?? DEFAULT_PRO_PRICES.pro_annual,
      proQuotaMonthly:
        typeof patch.proQuotaMonthly === 'number' && Number.isFinite(patch.proQuotaMonthly)
          ? Math.max(100, Math.min(50000, Math.round(patch.proQuotaMonthly)))
          : this.data.settings.proQuotaMonthly ?? DEFAULT_PRO_QUOTAS.pro_monthly,
      proQuotaSemester:
        typeof patch.proQuotaSemester === 'number' && Number.isFinite(patch.proQuotaSemester)
          ? Math.max(100, Math.min(50000, Math.round(patch.proQuotaSemester)))
          : this.data.settings.proQuotaSemester ?? DEFAULT_PRO_QUOTAS.pro_semester,
      proQuotaAnnual:
        typeof patch.proQuotaAnnual === 'number' && Number.isFinite(patch.proQuotaAnnual)
          ? Math.max(100, Math.min(50000, Math.round(patch.proQuotaAnnual)))
          : this.data.settings.proQuotaAnnual ?? DEFAULT_PRO_QUOTAS.pro_annual,
      proQuotaTiers: (() => {
        const baseTiers = Array.isArray(patch.proQuotaTiers)
          ? sanitizeProQuotaTiers(patch.proQuotaTiers, this.data.settings)
          : sanitizeProQuotaTiers(this.data.settings.proQuotaTiers, this.data.settings).map((t) => ({
              ...t,
            }));
        if (!Array.isArray(patch.proQuotaTiers)) {
          const applyLegacyPlan = (
            planId: 'pro_monthly' | 'pro_semester' | 'pro_annual',
            price?: number,
            quota?: number
          ) => {
            const indices = baseTiers
              .map((t, idx) => (t.planId === planId ? idx : -1))
              .filter((idx) => idx >= 0);
            if (indices.length === 0) return;
            if (typeof price === 'number' && Number.isFinite(price) && price >= 1000) {
              const clampedPrice = Math.min(100000000, Math.round(price));
              baseTiers[indices[0]] = {
                ...baseTiers[indices[0]],
                priceIdr: clampedPrice,
              };
              for (let k = 1; k < indices.length; k++) {
                const idx = indices[k];
                if (baseTiers[idx].priceIdr < clampedPrice) {
                  baseTiers[idx] = {
                    ...baseTiers[idx],
                    priceIdr: clampedPrice,
                  };
                }
              }
            }
            if (typeof quota === 'number' && Number.isFinite(quota) && quota >= 100) {
              const lastIdx = indices[indices.length - 1];
              const clamped = Math.min(50000, Math.round(quota));
              baseTiers[lastIdx] = {
                ...baseTiers[lastIdx],
                maxStudentsQuota: clamped,
                label: `Besar ${clamped.toLocaleString('id-ID')} Siswa`,
              };
            }
          };
          applyLegacyPlan('pro_monthly', patch.proPriceMonthlyIdr, patch.proQuotaMonthly);
          applyLegacyPlan('pro_semester', patch.proPriceSemesterIdr, patch.proQuotaSemester);
          applyLegacyPlan('pro_annual', patch.proPriceAnnualIdr, patch.proQuotaAnnual);
        }
        return baseTiers;
      })(),
      proPromos: Array.isArray(patch.proPromos)
        ? sanitizeProPromos(patch.proPromos)
        : sanitizeProPromos(this.data.settings.proPromos),
      regularMaxStudents:
        typeof patch.regularMaxStudents === 'number' && Number.isFinite(patch.regularMaxStudents)
          ? Math.max(10, Math.min(5000, Math.round(patch.regularMaxStudents)))
          : this.data.settings.regularMaxStudents ?? REGULAR_LIMITS.maxStudents,
      regularMaxClasses:
        typeof patch.regularMaxClasses === 'number' && Number.isFinite(patch.regularMaxClasses)
          ? Math.max(1, Math.min(200, Math.round(patch.regularMaxClasses)))
          : this.data.settings.regularMaxClasses ?? REGULAR_LIMITS.maxClasses,
      regularMaxTeachers:
        typeof patch.regularMaxTeachers === 'number' && Number.isFinite(patch.regularMaxTeachers)
          ? Math.max(1, Math.min(200, Math.round(patch.regularMaxTeachers)))
          : this.data.settings.regularMaxTeachers ?? REGULAR_LIMITS.maxTeachers,
      regularMaxSchedulesPerTeacher:
        typeof patch.regularMaxSchedulesPerTeacher === 'number' &&
        Number.isFinite(patch.regularMaxSchedulesPerTeacher)
          ? Math.max(1, Math.min(50, Math.round(patch.regularMaxSchedulesPerTeacher)))
          : this.data.settings.regularMaxSchedulesPerTeacher ??
            REGULAR_LIMITS.maxSchedulesPerTeacher,
      proPaymentBankEnabled:
        typeof patch.proPaymentBankEnabled === 'boolean'
          ? patch.proPaymentBankEnabled
          : this.data.settings.proPaymentBankEnabled !== false,
      proPaymentBankName:
        typeof patch.proPaymentBankName === 'string'
          ? patch.proPaymentBankName.trim().slice(0, 120)
          : this.data.settings.proPaymentBankName,
      proPaymentAccountNumber:
        typeof patch.proPaymentAccountNumber === 'string'
          ? patch.proPaymentAccountNumber.trim().slice(0, 80)
          : this.data.settings.proPaymentAccountNumber,
      proPaymentAccountHolder:
        typeof patch.proPaymentAccountHolder === 'string'
          ? patch.proPaymentAccountHolder.trim().slice(0, 120)
          : this.data.settings.proPaymentAccountHolder,
      proPaymentQrisEnabled:
        typeof patch.proPaymentQrisEnabled === 'boolean'
          ? patch.proPaymentQrisEnabled
          : this.data.settings.proPaymentQrisEnabled !== false,
      proPaymentQrisMerchantName:
        typeof patch.proPaymentQrisMerchantName === 'string'
          ? patch.proPaymentQrisMerchantName.trim().slice(0, 120)
          : this.data.settings.proPaymentQrisMerchantName,
      proPaymentQrisNmid:
        typeof patch.proPaymentQrisNmid === 'string'
          ? patch.proPaymentQrisNmid.trim().slice(0, 80)
          : this.data.settings.proPaymentQrisNmid,
      proPaymentQrisImageUrl:
        typeof patch.proPaymentQrisImageUrl === 'string'
          ? patch.proPaymentQrisImageUrl.trim()
          : this.data.settings.proPaymentQrisImageUrl,
      proPaymentQrisNote:
        typeof patch.proPaymentQrisNote === 'string'
          ? patch.proPaymentQrisNote.trim().slice(0, 300)
          : this.data.settings.proPaymentQrisNote,
      proPaymentDanaEnabled:
        typeof patch.proPaymentDanaEnabled === 'boolean'
          ? patch.proPaymentDanaEnabled
          : this.data.settings.proPaymentDanaEnabled !== false,
      proPaymentDanaNumber:
        typeof patch.proPaymentDanaNumber === 'string'
          ? patch.proPaymentDanaNumber.trim().slice(0, 40)
          : this.data.settings.proPaymentDanaNumber,
      proPaymentDanaHolder:
        typeof patch.proPaymentDanaHolder === 'string'
          ? patch.proPaymentDanaHolder.trim().slice(0, 120)
          : this.data.settings.proPaymentDanaHolder,
      proPaymentInstruction:
        typeof patch.proPaymentInstruction === 'string'
          ? patch.proPaymentInstruction.trim().slice(0, 500)
          : this.data.settings.proPaymentInstruction,
      platformThemeMode: isValidThemeMode(patch.platformThemeMode)
        ? patch.platformThemeMode
        : this.data.settings.platformThemeMode || DEFAULT_THEME_MODE,
      platformThemeAccent: isValidThemeAccent(patch.platformThemeAccent)
        ? patch.platformThemeAccent
        : this.data.settings.platformThemeAccent || DEFAULT_THEME_ACCENT,
      platformFontFamily: isValidThemeFont(patch.platformFontFamily)
        ? patch.platformFontFamily
        : this.data.settings.platformFontFamily || DEFAULT_THEME_FONT,
      platformBackgroundAnimation: isValidBackgroundAnimation(patch.platformBackgroundAnimation)
        ? patch.platformBackgroundAnimation
        : this.data.settings.platformBackgroundAnimation || DEFAULT_BACKGROUND_ANIMATION,
      superAdminSignaturePng:
        typeof patch.superAdminSignaturePng === 'string'
          ? patch.superAdminSignaturePng.trim()
          : this.data.settings.superAdminSignaturePng || '',
      superAdminSignatureName:
        typeof patch.superAdminSignatureName === 'string'
          ? patch.superAdminSignatureName.trim().slice(0, 120)
          : this.data.settings.superAdminSignatureName || '',
      incomingMessageSoundPreset: isValidIncomingMessageSoundPreset(
        patch.incomingMessageSoundPreset
      )
        ? (patch.incomingMessageSoundPreset as IncomingMessageSoundPreset)
        : this.data.settings.incomingMessageSoundPreset || 'chime',
      incomingMessageSoundDataUrl:
        typeof patch.incomingMessageSoundDataUrl === 'string'
          ? patch.incomingMessageSoundDataUrl.trim()
          : this.data.settings.incomingMessageSoundDataUrl || '',
      incomingMessageSoundName:
        typeof patch.incomingMessageSoundName === 'string'
          ? patch.incomingMessageSoundName.trim().slice(0, 120)
          : this.data.settings.incomingMessageSoundName || '',
    };
    // Keep legacy min-price / max-quota summary fields aligned when proQuotaTiers was updated directly
    if (Array.isArray(patch.proQuotaTiers) && next.proQuotaTiers && next.proQuotaTiers.length > 0) {
      const mTiers = next.proQuotaTiers.filter((t) => t.planId === 'pro_monthly');
      const sTiers = next.proQuotaTiers.filter((t) => t.planId === 'pro_semester');
      const aTiers = next.proQuotaTiers.filter((t) => t.planId === 'pro_annual');
      if (mTiers.length > 0) {
        next.proPriceMonthlyIdr = Math.min(...mTiers.map((t) => t.priceIdr));
        next.proQuotaMonthly = Math.max(...mTiers.map((t) => t.maxStudentsQuota));
      }
      if (sTiers.length > 0) {
        next.proPriceSemesterIdr = Math.min(...sTiers.map((t) => t.priceIdr));
        next.proQuotaSemester = Math.max(...sTiers.map((t) => t.maxStudentsQuota));
      }
      if (aTiers.length > 0) {
        next.proPriceAnnualIdr = Math.min(...aTiers.map((t) => t.priceIdr));
        next.proQuotaAnnual = Math.max(...aTiers.map((t) => t.maxStudentsQuota));
      }
    }
    this.data.settings = next;
    this.addAudit(
      'super_admin',
      actorName,
      'Perbarui Pengaturan Pusat Platform',
      `Pendaftaran mandiri: ${next.allowSelfRegistration ? 'Dibuka' : 'Ditutup'} · Tema: ${next.platformThemeAccent}/${next.platformThemeMode} · Font: ${next.platformFontFamily} · Animasi Latar: ${next.platformBackgroundAnimation}.`
    );
    this.persist();
    return { ok: true, settings: { ...next } };
  }

  public changeSuperAdminPassword(payload: {
    currentPassword: string;
    newUsername?: string;
    newPassword: string;
    newDisplayName?: string;
  }): { ok: true } | { ok: false; status: number; error: string } {
    if (this.getEnvSuperAdmin()) {
      return {
        ok: false,
        status: 400,
        error:
          'Kredensial Super Admin dikelola melalui environment variable (SUPER_ADMIN_PASSWORD). Ubah pada pengaturan Secrets/Env server.',
      };
    }
    const stored = this.data.superAdmin;
    if (!stored) {
      return { ok: false, status: 412, error: 'Akun Super Admin belum diinisialisasi.' };
    }
    if (!verifyPasswordScrypt(payload.currentPassword || '', stored.passwordHash)) {
      return { ok: false, status: 401, error: 'Password Super Admin saat ini tidak sesuai.' };
    }
    const nextPass = String(payload.newPassword || '');
    if (nextPass.length < 8 || nextPass.length > 128) {
      return { ok: false, status: 400, error: 'Password baru Super Admin minimal 8 karakter.' };
    }
    if (payload.newUsername && payload.newUsername.trim()) {
      const cleanUser = payload.newUsername.trim().toLowerCase();
      if (!/^[a-z0-9._-]{4,48}$/.test(cleanUser)) {
        return { ok: false, status: 400, error: 'Username Super Admin tidak valid (minimal 4 karakter).' };
      }
      stored.username = cleanUser;
    }
    if (payload.newDisplayName && payload.newDisplayName.trim()) {
      stored.displayName = payload.newDisplayName.trim().slice(0, 120);
    }
    stored.passwordHash = hashPasswordScrypt(nextPass);
    this.addAudit(
      'super_admin',
      stored.displayName,
      'Ubah Kredensial Super Admin Pusat',
      `Username/password Master Admin Pusat (${stored.username}) berhasil diperbarui.`
    );
    this.persist();
    return { ok: true };
  }

  // ---------------------------------------------------------------------------
  // Realtime Support Chat (Admin Sekolah "Hubungi Developer" <-> Super Admin "Pengaduan Pelanggan")
  // ---------------------------------------------------------------------------

  public getSchoolSupportChat(
    schoolId: string
  ): { ok: true; payload: SchoolSupportChatPayload } | { ok: false; status: number; error: string } {
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) {
      return { ok: false, status: 404, error: 'Data sekolah tidak ditemukan.' };
    }
    const messages = (this.data.supportMessages || [])
      .filter((m) => m.schoolId === schoolId && !m.deletedForSchoolAdmin)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const unreadCount = messages.filter(
      (m) => m.senderRole === 'super_admin' && !m.readBySchoolAdmin
    ).length;
    return {
      ok: true,
      payload: {
        schoolId: target.id,
        schoolName: target.schoolName,
        messages,
        unreadCount,
      },
    };
  }

  public sendSchoolSupportMessage(
    schoolId: string,
    rawBody: string,
    actorName: string
  ):
    | { ok: true; message: SupportChatMessage; payload: SchoolSupportChatPayload }
    | { ok: false; status: number; error: string } {
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) {
      return { ok: false, status: 404, error: 'Data sekolah tidak ditemukan.' };
    }
    const body = String(rawBody || '').trim();
    if (body.length < 1 || body.length > 2000) {
      return {
        ok: false,
        status: 400,
        error: 'Isi pesan wajib diisi (maksimal 2.000 karakter).',
      };
    }

    const msg: SupportChatMessage = {
      id: `chat-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
      schoolId: target.id,
      schoolName: target.schoolName,
      npsn: target.npsn,
      senderRole: 'school_admin',
      senderName: (actorName || target.adminDisplayName || 'Admin Sekolah').trim().slice(0, 120),
      body,
      createdAt: new Date().toISOString(),
      readBySuperAdmin: false,
      readBySchoolAdmin: true,
    };

    const existing = this.data.supportMessages || [];
    this.data.supportMessages = [...existing, msg].slice(-1500);
    this.persist();

    const chatRes = this.getSchoolSupportChat(schoolId);
    if (!chatRes.ok) return chatRes;
    return { ok: true, message: msg, payload: chatRes.payload };
  }

  public markSchoolSupportRead(
    schoolId: string
  ): { ok: true; changed: boolean } | { ok: false; status: number; error: string } {
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) {
      return { ok: false, status: 404, error: 'Data sekolah tidak ditemukan.' };
    }
    let changed = false;
    for (const msg of this.data.supportMessages || []) {
      if (
        msg.schoolId === schoolId &&
        !msg.deletedForSchoolAdmin &&
        msg.senderRole === 'super_admin' &&
        !msg.readBySchoolAdmin
      ) {
        msg.readBySchoolAdmin = true;
        changed = true;
      }
    }
    if (changed) this.persist();
    return { ok: true, changed };
  }

  public deleteSchoolSupportMessage(
    schoolId: string,
    messageId: string,
    mode: 'self' | 'everyone' = 'self'
  ):
    | { ok: true; payload: SchoolSupportChatPayload }
    | { ok: false; status: number; error: string } {
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) {
      return { ok: false, status: 404, error: 'Data sekolah tidak ditemukan.' };
    }
    const list = this.data.supportMessages || [];
    const idx = list.findIndex((m) => m.id === messageId && m.schoolId === schoolId);
    if (idx === -1) {
      return { ok: false, status: 404, error: 'Pesan tidak ditemukan.' };
    }
    const msg = list[idx];
    if (mode === 'everyone') {
      if (msg.senderRole !== 'school_admin') {
        return {
          ok: false,
          status: 403,
          error: 'Anda hanya dapat menghapus untuk semua pihak pada pesan yang Anda kirim sendiri.',
        };
      }
      this.data.supportMessages = list.filter((m) => m.id !== messageId);
    } else {
      msg.deletedForSchoolAdmin = true;
      msg.readBySchoolAdmin = true;
      if (msg.deletedForSuperAdmin) {
        this.data.supportMessages = list.filter((m) => m.id !== messageId);
      }
    }
    this.persist();
    return this.getSchoolSupportChat(schoolId);
  }

  public clearSchoolSupportMessages(
    schoolId: string,
    mode: 'self' | 'sent' = 'self'
  ):
    | { ok: true; deletedCount: number; payload: SchoolSupportChatPayload }
    | { ok: false; status: number; error: string } {
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) {
      return { ok: false, status: 404, error: 'Data sekolah tidak ditemukan.' };
    }
    const list = this.data.supportMessages || [];
    let deletedCount = 0;

    if (mode === 'sent') {
      const kept: SupportChatMessage[] = [];
      for (const m of list) {
        if (m.schoolId === schoolId && m.senderRole === 'school_admin' && !m.deletedForSchoolAdmin) {
          deletedCount++;
          continue;
        }
        kept.push(m);
      }
      this.data.supportMessages = kept;
    } else {
      const kept: SupportChatMessage[] = [];
      for (const m of list) {
        if (m.schoolId === schoolId && !m.deletedForSchoolAdmin) {
          m.deletedForSchoolAdmin = true;
          m.readBySchoolAdmin = true;
          deletedCount++;
        }
        if (!(m.deletedForSchoolAdmin && m.deletedForSuperAdmin)) {
          kept.push(m);
        }
      }
      this.data.supportMessages = kept;
    }

    if (deletedCount > 0) this.persist();
    const chatRes = this.getSchoolSupportChat(schoolId);
    if (!chatRes.ok) return chatRes;
    return { ok: true, deletedCount, payload: chatRes.payload };
  }

  public getSuperAdminSupportInbox(): SuperAdminSupportInboxPayload {
    const allMessages = (this.data.supportMessages || [])
      .filter((m) => !m.deletedForSuperAdmin)
      .slice()
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const messagesBySchool: Record<string, SupportChatMessage[]> = {};
    for (const msg of allMessages) {
      if (!messagesBySchool[msg.schoolId]) messagesBySchool[msg.schoolId] = [];
      messagesBySchool[msg.schoolId].push(msg);
    }

    const threads: SupportChatThreadSummary[] = this.data.schools.map((school) => {
      const schoolMsgs = messagesBySchool[school.id] || [];
      const lastMessage = schoolMsgs.length > 0 ? schoolMsgs[schoolMsgs.length - 1] : null;
      const unreadForSuperAdmin = schoolMsgs.filter(
        (m) => m.senderRole === 'school_admin' && !m.readBySuperAdmin
      ).length;
      const unreadForSchoolAdmin = schoolMsgs.filter(
        (m) => m.senderRole === 'super_admin' && !m.readBySchoolAdmin && !m.deletedForSchoolAdmin
      ).length;
      return {
        schoolId: school.id,
        schoolName: school.schoolName,
        schoolSlug: school.slug,
        npsn: school.npsn,
        city: school.city,
        adminDisplayName: school.adminDisplayName,
        status: school.status,
        proStatus: school.proStatus || 'free',
        lastMessage,
        unreadForSuperAdmin,
        unreadForSchoolAdmin,
        totalMessages: schoolMsgs.length,
      };
    });

    threads.sort((a, b) => {
      if (b.unreadForSuperAdmin !== a.unreadForSuperAdmin) {
        return b.unreadForSuperAdmin - a.unreadForSuperAdmin;
      }
      const tsA = a.lastMessage ? Date.parse(a.lastMessage.createdAt) : 0;
      const tsB = b.lastMessage ? Date.parse(b.lastMessage.createdAt) : 0;
      if (tsB !== tsA) return tsB - tsA;
      return a.schoolName.localeCompare(b.schoolName, 'id');
    });

    const totalUnread = threads.reduce((sum, t) => sum + t.unreadForSuperAdmin, 0);
    return { threads, messagesBySchool, totalUnread };
  }

  public sendSuperAdminSupportMessage(
    schoolId: string,
    rawBody: string,
    actorName: string
  ):
    | { ok: true; message: SupportChatMessage; inbox: SuperAdminSupportInboxPayload }
    | { ok: false; status: number; error: string } {
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) {
      return { ok: false, status: 404, error: 'Sekolah tujuan tidak ditemukan.' };
    }
    const body = String(rawBody || '').trim();
    if (body.length < 1 || body.length > 2000) {
      return {
        ok: false,
        status: 400,
        error: 'Isi balasan wajib diisi (maksimal 2.000 karakter).',
      };
    }

    // Replying also marks incoming messages from that school as read by Super Admin
    for (const m of this.data.supportMessages || []) {
      if (m.schoolId === schoolId && m.senderRole === 'school_admin' && !m.deletedForSuperAdmin) {
        m.readBySuperAdmin = true;
      }
    }

    const msg: SupportChatMessage = {
      id: `chat-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
      schoolId: target.id,
      schoolName: target.schoolName,
      npsn: target.npsn,
      senderRole: 'super_admin',
      senderName: (actorName || 'Developer / Super Admin').trim().slice(0, 120),
      body,
      createdAt: new Date().toISOString(),
      readBySuperAdmin: true,
      readBySchoolAdmin: false,
    };

    const existing = this.data.supportMessages || [];
    this.data.supportMessages = [...existing, msg].slice(-1500);
    this.persist();

    return { ok: true, message: msg, inbox: this.getSuperAdminSupportInbox() };
  }

  public markSuperAdminSupportRead(
    schoolId: string
  ): { ok: true; changed: boolean } | { ok: false; status: number; error: string } {
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) {
      return { ok: false, status: 404, error: 'Sekolah tidak ditemukan.' };
    }
    let changed = false;
    for (const msg of this.data.supportMessages || []) {
      if (
        msg.schoolId === schoolId &&
        !msg.deletedForSuperAdmin &&
        msg.senderRole === 'school_admin' &&
        !msg.readBySuperAdmin
      ) {
        msg.readBySuperAdmin = true;
        changed = true;
      }
    }
    if (changed) this.persist();
    return { ok: true, changed };
  }

  public deleteSuperAdminSupportMessage(
    schoolId: string,
    messageId: string,
    mode: 'self' | 'everyone' = 'self'
  ):
    | { ok: true; inbox: SuperAdminSupportInboxPayload }
    | { ok: false; status: number; error: string } {
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) {
      return { ok: false, status: 404, error: 'Sekolah tidak ditemukan.' };
    }
    const list = this.data.supportMessages || [];
    const idx = list.findIndex((m) => m.id === messageId && m.schoolId === schoolId);
    if (idx === -1) {
      return { ok: false, status: 404, error: 'Pesan tidak ditemukan.' };
    }
    const msg = list[idx];
    if (mode === 'everyone') {
      this.data.supportMessages = list.filter((m) => m.id !== messageId);
    } else {
      msg.deletedForSuperAdmin = true;
      msg.readBySuperAdmin = true;
      if (msg.deletedForSchoolAdmin) {
        this.data.supportMessages = list.filter((m) => m.id !== messageId);
      }
    }
    this.persist();
    return { ok: true, inbox: this.getSuperAdminSupportInbox() };
  }

  public clearSuperAdminSupportMessages(
    schoolId: string,
    mode: 'self' | 'sent' | 'everyone' = 'self'
  ):
    | { ok: true; deletedCount: number; inbox: SuperAdminSupportInboxPayload }
    | { ok: false; status: number; error: string } {
    const target = this.data.schools.find((s) => s.id === schoolId);
    if (!target) {
      return { ok: false, status: 404, error: 'Sekolah tidak ditemukan.' };
    }
    const list = this.data.supportMessages || [];
    let deletedCount = 0;

    if (mode === 'everyone') {
      const kept: SupportChatMessage[] = [];
      for (const m of list) {
        if (m.schoolId === schoolId) {
          deletedCount++;
          continue;
        }
        kept.push(m);
      }
      this.data.supportMessages = kept;
    } else if (mode === 'sent') {
      const kept: SupportChatMessage[] = [];
      for (const m of list) {
        if (m.schoolId === schoolId && m.senderRole === 'super_admin' && !m.deletedForSuperAdmin) {
          deletedCount++;
          continue;
        }
        kept.push(m);
      }
      this.data.supportMessages = kept;
    } else {
      const kept: SupportChatMessage[] = [];
      for (const m of list) {
        if (m.schoolId === schoolId && !m.deletedForSuperAdmin) {
          m.deletedForSuperAdmin = true;
          m.readBySuperAdmin = true;
          deletedCount++;
        }
        if (!(m.deletedForSchoolAdmin && m.deletedForSuperAdmin)) {
          kept.push(m);
        }
      }
      this.data.supportMessages = kept;
    }

    if (deletedCount > 0) this.persist();
    return { ok: true, deletedCount, inbox: this.getSuperAdminSupportInbox() };
  }

  // ===========================================================================
  // Pantau Data: Policy, Limits, Footprint Inspection & Selective Platform Purge
  // ===========================================================================

  public getDataMonitorConfig(): {
    retentionPolicy: DataRetentionPolicy;
    limits: DataMonitorQuotaLimits;
  } {
    const retentionPolicy = sanitizeDataRetentionPolicy(this.data.settings.dataRetentionPolicy);
    const limits = sanitizeDataMonitorLimits(this.data.settings.dataMonitorLimits);
    return { retentionPolicy, limits };
  }

  public updateDataMonitorConfig(
    patch: {
      retentionPolicy?: Partial<DataRetentionPolicy>;
      limits?: Partial<DataMonitorQuotaLimits>;
    },
    actorName: string
  ): {
    retentionPolicy: DataRetentionPolicy;
    limits: DataMonitorQuotaLimits;
  } {
    const current = this.getDataMonitorConfig();
    const now = Date.now();

    let nextPolicy = current.retentionPolicy;
    if (patch.retentionPolicy && typeof patch.retentionPolicy === 'object') {
      const mergedRaw: DataRetentionPolicy = {
        ...current.retentionPolicy,
        ...patch.retentionPolicy,
      };
      // When enabling or changing intervalDays without an explicit nextRunAt, recalculate nextRunAt cleanly
      const explicitNextRunAt =
        typeof patch.retentionPolicy.nextRunAt === 'string' &&
        Number.isFinite(Date.parse(patch.retentionPolicy.nextRunAt));
      const intervalChanged =
        typeof patch.retentionPolicy.intervalDays === 'number' &&
        patch.retentionPolicy.intervalDays !== current.retentionPolicy.intervalDays;
      const turnedOn = Boolean(patch.retentionPolicy.enabled) && !current.retentionPolicy.enabled;
      if (mergedRaw.enabled && !explicitNextRunAt && (intervalChanged || turnedOn || !mergedRaw.nextRunAt)) {
        mergedRaw.nextRunAt = computeNextScheduledRunAt(
          mergedRaw.lastRunAt,
          mergedRaw.intervalDays,
          now
        );
      }
      if (!mergedRaw.enabled) {
        delete mergedRaw.nextRunAt;
      }
      nextPolicy = sanitizeDataRetentionPolicy(mergedRaw, now);
    }

    let nextLimits = current.limits;
    if (patch.limits && typeof patch.limits === 'object') {
      nextLimits = sanitizeDataMonitorLimits({
        ...current.limits,
        ...patch.limits,
      });
    }

    this.data.settings = {
      ...this.data.settings,
      dataRetentionPolicy: nextPolicy,
      dataMonitorLimits: nextLimits,
    };

    this.addAudit(
      'super_admin',
      actorName,
      'Perbarui Kebijakan Pantau Data',
      nextPolicy.enabled
        ? `Pembersihan berkala AKTIF setiap ${nextPolicy.intervalDays} hari (retensi >${nextPolicy.retentionDays} hari, ${nextPolicy.categories.length} kategori).`
        : 'Pengaturan batas kuota Pantau Data diperbarui (pembersihan berkala nonaktif).'
    );
    this.persist();
    return { retentionPolicy: nextPolicy, limits: nextLimits };
  }

  public recordDataCleanupRun(summary: DataCleanupRunSummary, updateScheduleClock: boolean): void {
    const current = this.getDataMonitorConfig();
    const nowMs = Date.parse(summary.executedAt) || Date.now();
    const nextPolicy: DataRetentionPolicy = {
      ...current.retentionPolicy,
      lastRunSummary: summary,
      ...(updateScheduleClock
        ? {
            lastRunAt: summary.executedAt,
            ...(current.retentionPolicy.enabled
              ? {
                  nextRunAt: computeNextScheduledRunAt(
                    summary.executedAt,
                    current.retentionPolicy.intervalDays,
                    nowMs
                  ),
                }
              : {}),
          }
        : {}),
    };
    this.data.settings = {
      ...this.data.settings,
      dataRetentionPolicy: sanitizeDataRetentionPolicy(nextPolicy, nowMs),
    };
    this.persist();
  }

  public inspectPlatformDataFootprint(): {
    totalRegistryBytes: number;
    totalSchoolsCount: number;
    schoolIds: string[];
    auditLogsCount: number;
    auditLogsBytes: number;
    supportMessagesCount: number;
    supportMessagesBytes: number;
    completedProProofsCount: number;
    completedProProofsBytes: number;
    inactiveSessionsCount: number;
    inactiveSessionsBytes: number;
  } {
    const now = Date.now();
    const totalRegistryBytes = estimateJsonByteSize(this.data);
    const auditLogs = this.data.auditLogs || [];
    const supportMessages = this.data.supportMessages || [];
    const completedProProofs = (this.data.proRequests || []).filter(
      (r) => r.status !== 'pending' && Boolean(r.proof?.dataUrl)
    );
    const expiredRevoked = (this.data.revokedJtis || []).filter((r) => r.exp <= now);
    const activeRevoked = (this.data.revokedJtis || []).filter((r) => r.exp > now);
    const inactiveSessionsCount = expiredRevoked.length + activeRevoked.length;
    const inactiveSessionsBytes = estimateJsonByteSize(this.data.revokedJtis || []);

    return {
      totalRegistryBytes,
      totalSchoolsCount: this.data.schools.length,
      schoolIds: this.data.schools.map((s) => s.id),
      auditLogsCount: auditLogs.length,
      auditLogsBytes: estimateJsonByteSize(auditLogs),
      supportMessagesCount: supportMessages.length,
      supportMessagesBytes: estimateJsonByteSize(supportMessages),
      completedProProofsCount: completedProProofs.length,
      completedProProofsBytes: completedProProofs.reduce(
        (acc, r) => acc + estimateJsonByteSize(r.proof?.dataUrl || ''),
        0
      ),
      inactiveSessionsCount,
      inactiveSessionsBytes,
    };
  }

  public purgePlatformRegistryCategories(
    categories: DataCleanupCategoryId[],
    olderThanDays: number,
    actorName: string,
    trigger: 'manual' | 'scheduled'
  ): { deletedByCategory: Record<string, number>; freedBytes: number } {
    const catSet = new Set<DataCleanupCategoryId>(categories);
    const deletedByCategory: Record<string, number> = {};
    let freedBytes = 0;
    const nowMs = Date.now();
    let mutated = false;

    if (catSet.has('audit_logs')) {
      const prev = this.data.auditLogs || [];
      const kept: PlatformAuditEntry[] = [];
      let removed = 0;
      for (const entry of prev) {
        if (isOlderThanRetentionDays(entry.timestamp, olderThanDays, nowMs)) {
          removed += 1;
          freedBytes += estimateJsonByteSize(entry);
        } else {
          kept.push(entry);
        }
      }
      if (removed > 0) {
        this.data.auditLogs = kept;
        deletedByCategory.audit_logs = removed;
        mutated = true;
      }
    }

    if (catSet.has('support_messages')) {
      const prev = this.data.supportMessages || [];
      const kept: SupportChatMessage[] = [];
      let removed = 0;
      for (const msg of prev) {
        if (isOlderThanRetentionDays(msg.createdAt, olderThanDays, nowMs)) {
          removed += 1;
          freedBytes += estimateJsonByteSize(msg);
        } else {
          kept.push(msg);
        }
      }
      if (removed > 0) {
        this.data.supportMessages = kept;
        deletedByCategory.support_messages = removed;
        mutated = true;
      }
    }

    if (catSet.has('pro_payment_proofs')) {
      let removed = 0;
      for (const req of this.data.proRequests || []) {
        if (req.status === 'pending') continue;
        if (!req.proof || !req.proof.dataUrl) continue;
        const ts = req.reviewedAt || req.cancelledAt || req.submittedAt;
        if (isOlderThanRetentionDays(ts, olderThanDays, nowMs)) {
          freedBytes += estimateJsonByteSize(req.proof.dataUrl);
          req.proof = {
            ...req.proof,
            dataUrl: '',
            sizeBytes: 0,
          };
          removed += 1;
          mutated = true;
        }
      }
      if (removed > 0) {
        deletedByCategory.pro_payment_proofs = removed;
      }
    }

    if (catSet.has('inactive_sessions')) {
      const prevRevoked = this.data.revokedJtis || [];
      let removed = 0;
      const kept: RevokedSessionRecord[] = [];
      for (const item of prevRevoked) {
        if (item.exp <= nowMs || olderThanDays <= 0) {
          removed += 1;
          freedBytes += estimateJsonByteSize(item);
          this.revokedJtis.delete(item.jti);
        } else {
          kept.push(item);
        }
      }
      if (removed > 0) {
        this.data.revokedJtis = kept;
        deletedByCategory.inactive_sessions = removed;
        mutated = true;
      }
    }

    const totalRemoved = Object.values(deletedByCategory).reduce((a, b) => a + b, 0);
    if (mutated || totalRemoved > 0) {
      this.addAudit(
        'super_admin',
        actorName,
        trigger === 'scheduled' ? 'Pembersihan Data Berkala Otomatis' : 'Reset Data Selektif',
        `Membersihkan ${totalRemoved} item pada registry pusat (${categories.join(', ')}).`
      );
      this.persist();
    }

    return { deletedByCategory, freedBytes };
  }
}
