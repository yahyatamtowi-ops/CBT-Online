import type {
  PlatformRoute,
  PlatformSettings,
  ProPaymentProofMeta,
  ProPlanOption,
  ProPlanTier,
  PublicSchoolInfo,
  SchoolApprovalStatus,
  SchoolLevel,
  SchoolRegistrationInput,
} from '../types/platform.ts';

export const DEFAULT_SCHOOL_ID = 'school-sma-negeri-1-kabun';
export const DEFAULT_SCHOOL_SLUG = 'sma-negeri-1-kabun';

export const DEFAULT_PUBLIC_SCHOOL: PublicSchoolInfo = {
  id: DEFAULT_SCHOOL_ID,
  slug: DEFAULT_SCHOOL_SLUG,
  npsn: '10402920',
  schoolName: 'SMA Negeri 1 Kabun',
  level: 'SMA / MA',
  city: 'Kabupaten Rokan Hulu',
  province: 'Riau',
  academicYear: '2026/2027 — Semester Ganjil',
  logoUrl: '/assets/aistudio/LOGO_SMANSA_3D_d5e941c9.png',
  status: 'approved',
  maxStudents: 72,
  createdAt: '2026-01-01T00:00:00.000Z',
  approvedAt: '2026-01-01T00:00:00.000Z',
  isDefaultSchool: true,
  proStatus: 'free',
};

export const ALLOWED_SCHOOL_LEVELS: readonly SchoolLevel[] = [
  'SD / MI',
  'SMP / MTs',
  'SMA / MA',
  'SMK',
  'Madrasah / Pesantren',
  'Lainnya',
];

export const DEFAULT_PRO_PRICES = {
  pro_monthly: 199000,
  pro_semester: 899000,
  pro_annual: 1499000,
} as const;

export const DEFAULT_PRO_QUOTAS = {
  pro_monthly: 2000,
  pro_semester: 3500,
  pro_annual: 5000,
} as const;

export const PRO_PLAN_OPTIONS: readonly ProPlanOption[] = [
  {
    id: 'pro_monthly',
    name: 'Mode Pro Bulanan',
    tagline: 'Untuk pelaksanaan UTS / PAS jangka pendek',
    priceIdr: DEFAULT_PRO_PRICES.pro_monthly,
    durationMonths: 1,
    maxStudentsQuota: 2000,
    highlights: [
      'Kuota hingga 2.000 siswa, kelas & guru tanpa batas',
      'Jadwal ujian tanpa batas per guru + Pengawas Ujian',
      'Kamera AI, deteksi mengobrol, nilai otomatis & toleransi 4x–5x',
      '10 tema warna, Mode Gelap, 7 font & ganti logo sekolah',
    ],
  },
  {
    id: 'pro_semester',
    name: 'Mode Pro Semester',
    tagline: 'Pilihan terpopuler untuk 1 semester penuh',
    priceIdr: DEFAULT_PRO_PRICES.pro_semester,
    durationMonths: 6,
    maxStudentsQuota: 3500,
    highlights: [
      'Kuota hingga 3.500 siswa, kelas & guru tanpa batas',
      'Cetak PDF, ekspor laporan & import massal CSV/XLSX',
      'Kamera AI, deteksi mengobrol, nilai otomatis & watermark',
      'Akses penuh Sub Menu Pengawas Ujian & semua tema/font',
    ],
  },
  {
    id: 'pro_annual',
    name: 'Mode Pro Tahunan',
    tagline: 'Untuk sekolah dengan ujian rutin sepanjang tahun',
    priceIdr: DEFAULT_PRO_PRICES.pro_annual,
    durationMonths: 12,
    maxStudentsQuota: 5000,
    highlights: [
      'Kuota hingga 5.000 siswa, kelas, guru & jadwal tanpa batas',
      'Hemat maksimal untuk 1 tahun ajaran penuh',
      'Kustomisasi penuh logo sekolah, tema warna & tipografi',
      'Semua fitur keamanan lanjutan, pengawas & cetak PDF aktif',
    ],
  },
];

export const ALLOWED_PRO_PROOF_MIMES = [
  'image/jpeg',
  'image/png',
  'application/pdf',
] as const;

export const MAX_PRO_PROOF_BYTES = 5 * 1024 * 1024; // 5 MB

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const USERNAME_REGEX = /^[a-zA-Z0-9._-]{4,48}$/;
const NPSN_REGEX = /^[0-9]{6,16}$/;

export function isValidNpsn(npsn: string): boolean {
  return NPSN_REGEX.test(String(npsn || '').replace(/\s+/g, '').trim());
}

export function buildProPlanOptions(
  settings?: Pick<
    PlatformSettings,
    | 'proPriceMonthlyIdr'
    | 'proPriceSemesterIdr'
    | 'proPriceAnnualIdr'
    | 'proQuotaMonthly'
    | 'proQuotaSemester'
    | 'proQuotaAnnual'
  > | null
): ProPlanOption[] {
  const monthly =
    typeof settings?.proPriceMonthlyIdr === 'number' &&
    Number.isFinite(settings.proPriceMonthlyIdr) &&
    settings.proPriceMonthlyIdr >= 1000
      ? Math.round(settings.proPriceMonthlyIdr)
      : DEFAULT_PRO_PRICES.pro_monthly;
  const semester =
    typeof settings?.proPriceSemesterIdr === 'number' &&
    Number.isFinite(settings.proPriceSemesterIdr) &&
    settings.proPriceSemesterIdr >= 1000
      ? Math.round(settings.proPriceSemesterIdr)
      : DEFAULT_PRO_PRICES.pro_semester;
  const annual =
    typeof settings?.proPriceAnnualIdr === 'number' &&
    Number.isFinite(settings.proPriceAnnualIdr) &&
    settings.proPriceAnnualIdr >= 1000
      ? Math.round(settings.proPriceAnnualIdr)
      : DEFAULT_PRO_PRICES.pro_annual;

  const quotaMonthly =
    typeof settings?.proQuotaMonthly === 'number' &&
    Number.isFinite(settings.proQuotaMonthly) &&
    settings.proQuotaMonthly >= 100
      ? Math.min(50000, Math.round(settings.proQuotaMonthly))
      : DEFAULT_PRO_QUOTAS.pro_monthly;
  const quotaSemester =
    typeof settings?.proQuotaSemester === 'number' &&
    Number.isFinite(settings.proQuotaSemester) &&
    settings.proQuotaSemester >= 100
      ? Math.min(50000, Math.round(settings.proQuotaSemester))
      : DEFAULT_PRO_QUOTAS.pro_semester;
  const quotaAnnual =
    typeof settings?.proQuotaAnnual === 'number' &&
    Number.isFinite(settings.proQuotaAnnual) &&
    settings.proQuotaAnnual >= 100
      ? Math.min(50000, Math.round(settings.proQuotaAnnual))
      : DEFAULT_PRO_QUOTAS.pro_annual;

  const priceMap: Record<ProPlanTier, number> = {
    pro_monthly: monthly,
    pro_semester: semester,
    pro_annual: annual,
  };
  const quotaMap: Record<ProPlanTier, number> = {
    pro_monthly: quotaMonthly,
    pro_semester: quotaSemester,
    pro_annual: quotaAnnual,
  };

  return PRO_PLAN_OPTIONS.map((plan) => {
    const resolvedQuota = quotaMap[plan.id] ?? plan.maxStudentsQuota;
    const formattedQuota = resolvedQuota.toLocaleString('id-ID');
    const updatedHighlights = plan.highlights.map((item, idx) =>
      idx === 0
        ? item.replace(/Kuota hingga [0-9.,]+ siswa/i, `Kuota hingga ${formattedQuota} siswa`)
        : item
    );
    return {
      ...plan,
      priceIdr: priceMap[plan.id] ?? plan.priceIdr,
      maxStudentsQuota: resolvedQuota,
      highlights: updatedHighlights,
    };
  });
}

export function getProPlanById(
  planId: string,
  settings?: Pick<
    PlatformSettings,
    | 'proPriceMonthlyIdr'
    | 'proPriceSemesterIdr'
    | 'proPriceAnnualIdr'
    | 'proQuotaMonthly'
    | 'proQuotaSemester'
    | 'proQuotaAnnual'
  > | null
): ProPlanOption | null {
  const plans = buildProPlanOptions(settings);
  return plans.find((p) => p.id === planId) || null;
}

export function formatIdr(amount: number): string {
  return `Rp ${Math.max(0, Math.round(amount || 0)).toLocaleString('id-ID')}`;
}

/**
 * Strictly validates a base64 payment proof payload (MIME allowlist, prefix match,
 * decoded size cap, and binary magic-byte header verification for JPEG/PNG/PDF).
 */
export function validateProProofPayload(input: {
  fileName?: string;
  mimeType?: string;
  dataUrl?: string;
}): { ok: true; proof: ProPaymentProofMeta } | { ok: false; error: string } {
  const rawName = String(input?.fileName || 'bukti-pembayaran').trim().slice(0, 140);
  const safeName = rawName.replace(/[^a-zA-Z0-9._\-\s]/g, '_') || 'bukti-pembayaran';
  const rawMime = String(input?.mimeType || '').trim().toLowerCase();
  const normalizedMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

  if (
    !ALLOWED_PRO_PROOF_MIMES.includes(
      normalizedMime as (typeof ALLOWED_PRO_PROOF_MIMES)[number]
    )
  ) {
    return {
      ok: false,
      error: 'Format bukti pembayaran harus berupa file JPEG, PNG, atau PDF.',
    };
  }

  const dataUrl = String(input?.dataUrl || '').trim();
  const match = dataUrl.match(
    /^data:(image\/jpeg|image\/jpg|image\/png|application\/pdf);base64,([A-Za-z0-9+/=\r\n]+)$/
  );
  if (!match) {
    return {
      ok: false,
      error: 'Isi file bukti pembayaran tidak valid atau rusak. Unggah ulang file JPEG/PNG/PDF.',
    };
  }

  const urlMime = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  if (urlMime !== normalizedMime) {
    return {
      ok: false,
      error: 'Tipe file bukti pembayaran tidak sesuai dengan ekstensi yang diunggah.',
    };
  }

  const b64Clean = match[2].replace(/\s+/g, '');
  const estimatedBytes = Math.floor((b64Clean.length * 3) / 4);
  if (estimatedBytes < 32) {
    return { ok: false, error: 'File bukti pembayaran terlalu kecil atau kosong.' };
  }
  if (estimatedBytes > MAX_PRO_PROOF_BYTES) {
    return { ok: false, error: 'Ukuran file bukti pembayaran maksimal 5 MB.' };
  }

  // Decode first 16 bytes to verify real JPEG / PNG / PDF magic signature
  let headerBytes: Uint8Array;
  try {
    const sampleB64 = b64Clean.slice(0, 24);
    if (typeof Buffer !== 'undefined') {
      headerBytes = Buffer.from(sampleB64, 'base64');
    } else if (typeof atob === 'function') {
      const bin = atob(sampleB64);
      headerBytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        headerBytes[i] = bin.charCodeAt(i);
      }
    } else {
      headerBytes = new Uint8Array();
    }
  } catch {
    return { ok: false, error: 'Gagal membaca data file bukti pembayaran.' };
  }

  if (headerBytes.length >= 4) {
    if (normalizedMime === 'image/jpeg') {
      const isJpeg =
        headerBytes[0] === 0xff && headerBytes[1] === 0xd8 && headerBytes[2] === 0xff;
      if (!isJpeg) {
        return { ok: false, error: 'File tidak dikenali sebagai gambar JPEG yang sah.' };
      }
    } else if (normalizedMime === 'image/png') {
      const isPng =
        headerBytes[0] === 0x89 &&
        headerBytes[1] === 0x50 &&
        headerBytes[2] === 0x4e &&
        headerBytes[3] === 0x47;
      if (!isPng) {
        return { ok: false, error: 'File tidak dikenali sebagai gambar PNG yang sah.' };
      }
    } else if (normalizedMime === 'application/pdf') {
      const isPdf =
        headerBytes[0] === 0x25 &&
        headerBytes[1] === 0x50 &&
        headerBytes[2] === 0x44 &&
        headerBytes[3] === 0x46;
      if (!isPdf) {
        return { ok: false, error: 'File tidak dikenali sebagai dokumen PDF yang sah.' };
      }
    }
  }

  return {
    ok: true,
    proof: {
      fileName: safeName,
      mimeType: normalizedMime as ProPaymentProofMeta['mimeType'],
      sizeBytes: estimatedBytes,
      dataUrl: `data:${normalizedMime};base64,${b64Clean}`,
      uploadedAt: new Date().toISOString(),
    },
  };
}

/**
 * Converts a school name into a clean, URL-safe slug (e.g. "SMA Negeri 1 Kabun" -> "sma-negeri-1-kabun").
 */
export function slugifySchoolName(raw: string): string {
  const cleaned = String(raw || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 64);
  return cleaned || 'sekolah';
}

export function isValidSchoolSlug(slug: string): boolean {
  return slug.length >= 2 && slug.length <= 72 && SLUG_REGEX.test(slug);
}

/**
 * Generates a unique slug given a list of existing slugs.
 */
export function ensureUniqueSchoolSlug(baseName: string, existingSlugs: Iterable<string>): string {
  const existing = new Set(Array.from(existingSlugs, (s) => s.toLowerCase()));
  const base = slugifySchoolName(baseName);
  if (!existing.has(base)) return base;
  let suffix = 2;
  while (existing.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

/**
 * Parses window pathname + search (+ optional hash fallback) into a deterministic PlatformRoute.
 */
export function parsePlatformRoute(pathname: string, search = '', hash = ''): PlatformRoute {
  let effectivePath = (pathname || '/').trim();
  let effectiveSearch = search || '';

  // Hash-route compatibility fallback (e.g. /#/sekolah/sma-negeri-1-kabun on static hosts)
  if ((effectivePath === '/' || effectivePath === '/index.html') && hash && hash.startsWith('#/')) {
    const hashBody = hash.slice(1);
    const qIdx = hashBody.indexOf('?');
    if (qIdx >= 0) {
      effectivePath = hashBody.slice(0, qIdx);
      effectiveSearch = effectiveSearch || hashBody.slice(qIdx);
    } else {
      effectivePath = hashBody;
    }
  }

  const normalizedPath = effectivePath.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(effectiveSearch);

  if (normalizedPath === '/super-admin' || normalizedPath === '/master-admin') {
    return { kind: 'super_admin' };
  }

  if (normalizedPath === '/admin-sekolah' || normalizedPath === '/login-sekolah') {
    const prefillSlug = (params.get('sekolah') || '').trim().toLowerCase() || undefined;
    return { kind: 'school_admin_login', prefillSlug };
  }

  if (normalizedPath === '/daftar-sekolah' || normalizedPath === '/daftar') {
    return { kind: 'gateway', initialTab: 'register' };
  }

  if (normalizedPath === '/status' || normalizedPath === '/cek-status') {
    return { kind: 'gateway', initialTab: 'status' };
  }

  const schoolMatch = normalizedPath.match(
    /^\/sekolah\/([a-z0-9-]+)(?:\/(guru|pengawas|siswa))?$/i
  );
  if (schoolMatch) {
    const slug = schoolMatch[1].toLowerCase();
    const sub = (schoolMatch[2] || '').toLowerCase();
    const initialStaffRole =
      sub === 'guru' ? 'teacher' : sub === 'pengawas' ? 'proctor' : null;
    return { kind: 'school_portal', slug, initialStaffRole };
  }

  // Query-param fallback (?sekolah=slug) for link compatibility
  const querySlug = (params.get('sekolah') || '').trim().toLowerCase();
  if (querySlug && isValidSchoolSlug(querySlug)) {
    const sub = (params.get('portal') || '').trim().toLowerCase();
    return {
      kind: 'school_portal',
      slug: querySlug,
      initialStaffRole: sub === 'guru' ? 'teacher' : sub === 'pengawas' ? 'proctor' : null,
    };
  }

  const tab = (params.get('tab') || '').trim().toLowerCase();
  if (tab === 'daftar' || tab === 'register') {
    return { kind: 'gateway', initialTab: 'register' };
  }
  if (tab === 'status') {
    return { kind: 'gateway', initialTab: 'status' };
  }
  return { kind: 'gateway', initialTab: 'school_admin' };
}

export function buildSchoolPortalPath(slug: string): string {
  return `/sekolah/${encodeURIComponent(slug.toLowerCase())}`;
}

export function buildSchoolStaffPath(
  slug: string,
  role: 'guru' | 'pengawas' | 'teacher' | 'proctor'
): string {
  const segment = role === 'teacher' ? 'guru' : role === 'proctor' ? 'pengawas' : role;
  return `/sekolah/${encodeURIComponent(slug.toLowerCase())}/${segment}`;
}

export function buildSchoolAdminLoginPath(slug?: string): string {
  return slug ? `/admin-sekolah?sekolah=${encodeURIComponent(slug.toLowerCase())}` : '/admin-sekolah';
}

export function buildSuperAdminPath(): string {
  return '/super-admin';
}

export function buildAbsoluteUrl(relativePath: string, origin?: string): string {
  const resolvedOrigin =
    origin !== undefined ? origin : typeof window !== 'undefined' ? window.location.origin : '';
  const cleanOrigin = (resolvedOrigin || '').replace(/\/+$/, '');
  const cleanPath = relativePath.startsWith('/') ? relativePath : `/${relativePath}`;
  return cleanOrigin ? `${cleanOrigin}${cleanPath}` : cleanPath;
}

/**
 * Pure access guard checking whether a school's Student/Teacher exam portal is currently accessible.
 */
export function canSchoolAccessExamPortal(
  school: Pick<PublicSchoolInfo, 'status' | 'rejectionReason'> | null | undefined
): { allowed: boolean; reason?: string } {
  if (!school) {
    return {
      allowed: false,
      reason: 'Sekolah tidak ditemukan dalam sistem. Periksa kembali tautan portal ujian sekolah Anda.',
    };
  }
  if (school.status === 'approved') {
    return { allowed: true };
  }
  if (school.status === 'pending') {
    return {
      allowed: false,
      reason:
        'Pendaftaran sekolah ini masih menunggu konfirmasi Super Admin Pusat. Portal ujian akan aktif otomatis setelah disetujui.',
    };
  }
  if (school.status === 'suspended') {
    return {
      allowed: false,
      reason:
        'Akses portal sekolah ini sedang ditangguhkan sementara oleh Super Admin Pusat. Hubungi pengelola pusat aplikasi.',
    };
  }
  return {
    allowed: false,
    reason: school.rejectionReason
      ? `Pendaftaran sekolah ditolak: ${school.rejectionReason}`
      : 'Pendaftaran sekolah ini tidak disetujui oleh Super Admin Pusat.',
  };
}

/**
 * Pure access guard checking whether a School Admin is permitted to sign in.
 */
export function canSchoolAdminLogin(
  status: SchoolApprovalStatus,
  rejectionReason?: string
): { allowed: boolean; error?: string } {
  if (status === 'approved') return { allowed: true };
  if (status === 'pending') {
    return {
      allowed: false,
      error:
        'Pendaftaran sekolah Anda sedang menunggu konfirmasi dari Super Admin Pusat. Silakan cek status pendaftaran secara berkala.',
    };
  }
  if (status === 'suspended') {
    return {
      allowed: false,
      error:
        'Akses Admin Sekolah sedang ditangguhkan oleh Super Admin Pusat. Hubungi administrator pusat untuk mengaktifkan kembali.',
    };
  }
  return {
    allowed: false,
    error: rejectionReason
      ? `Pendaftaran sekolah ditolak oleh Super Admin (${rejectionReason}).`
      : 'Pendaftaran sekolah ditolak oleh Super Admin Pusat.',
  };
}

/**
 * Validates all fields of a new school registration payload.
 */
export function validateSchoolRegistrationInput(
  input: Partial<SchoolRegistrationInput>
): { ok: true; cleaned: SchoolRegistrationInput } | { ok: false; error: string } {
  const schoolName = String(input.schoolName ?? '').trim();
  const npsn = String(input.npsn ?? '').replace(/\s+/g, '').trim();
  const level = (ALLOWED_SCHOOL_LEVELS.includes(input.level as SchoolLevel)
    ? input.level
    : 'SMA / MA') as SchoolLevel;
  const city = String(input.city ?? '').trim();
  const province = String(input.province ?? '').trim();
  const principalName = String(input.principalName ?? '').trim();
  const contactEmail = String(input.contactEmail ?? '').trim().toLowerCase();
  const contactPhone = String(input.contactPhone ?? '').trim();
  const adminUsername = String(input.adminUsername ?? '').trim().toLowerCase();
  const adminDisplayName =
    String(input.adminDisplayName ?? '').trim() || `Admin Sekolah ${schoolName}`;
  const adminPassword = String(input.adminPassword ?? '');
  const academicYear = String(input.academicYear ?? '').trim() || '2026/2027 — Semester Ganjil';

  if (schoolName.length < 4 || schoolName.length > 140) {
    return { ok: false, error: 'Nama sekolah wajib diisi (minimal 4 karakter).' };
  }
  if (!NPSN_REGEX.test(npsn)) {
    return { ok: false, error: 'NPSN harus berupa angka 6–16 digit tanpa spasi.' };
  }
  if (city.length < 2 || city.length > 80) {
    return { ok: false, error: 'Kota / Kabupaten wajib diisi.' };
  }
  if (province.length < 2 || province.length > 80) {
    return { ok: false, error: 'Provinsi wajib diisi.' };
  }
  if (principalName.length < 3 || principalName.length > 120) {
    return { ok: false, error: 'Nama Kepala Sekolah / Penanggung Jawab wajib diisi.' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail) || contactEmail.length > 160) {
    return { ok: false, error: 'Alamat email resmi sekolah tidak valid.' };
  }
  if (contactPhone.length < 8 || contactPhone.length > 24) {
    return { ok: false, error: 'Nomor WhatsApp / Telepon kontak wajib diisi (minimal 8 digit).' };
  }
  if (!USERNAME_REGEX.test(adminUsername)) {
    return {
      ok: false,
      error:
        'Username Admin Sekolah harus 4–48 karakter (huruf, angka, titik, garis bawah, atau strip).',
    };
  }
  if (adminPassword.length < 8 || adminPassword.length > 128) {
    return { ok: false, error: 'Password Admin Sekolah minimal 8 karakter.' };
  }

  return {
    ok: true,
    cleaned: {
      schoolName,
      npsn,
      level,
      city,
      province,
      principalName,
      contactEmail,
      contactPhone,
      adminUsername,
      adminDisplayName,
      adminPassword,
      academicYear,
    },
  };
}

/**
 * Returns isolated LocalStorage keys for each school tenant.
 * Default school (`sma-negeri-1-kabun`) preserves the legacy storage keys so existing school data migrates seamlessly.
 */
export function getTenantStorageKeys(schoolId: string): {
  dbKey: string;
  sessionKey: string;
  unpushedKey: string;
  answersBackupKey: string;
} {
  const safeId = String(schoolId || DEFAULT_SCHOOL_ID).trim() || DEFAULT_SCHOOL_ID;
  if (safeId === DEFAULT_SCHOOL_ID) {
    return {
      dbKey: 'cerdasexam_cbt_db_v2',
      sessionKey: 'cerdasexam_cbt_session_v2',
      unpushedKey: 'cerdasexam_cbt_unpushed_v2',
      answersBackupKey: 'cerdasexam_attempt_answers_v1',
    };
  }
  const cleanSuffix = safeId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return {
    dbKey: `cerdasexam_cbt_db_v2__${cleanSuffix}`,
    sessionKey: `cerdasexam_cbt_session_v2__${cleanSuffix}`,
    unpushedKey: `cerdasexam_cbt_unpushed_v2__${cleanSuffix}`,
    answersBackupKey: `cerdasexam_attempt_answers_v1__${cleanSuffix}`,
  };
}
