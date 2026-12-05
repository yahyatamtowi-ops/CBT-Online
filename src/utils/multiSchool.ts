import type {
  PlatformRoute,
  PlatformSettings,
  ProPaymentProofMeta,
  ProPlanOption,
  ProPlanTier,
  ProPromoOffer,
  ProQuotaTierOption,
  ProTierPricingResult,
  PublicSchoolInfo,
  SchoolApprovalStatus,
  SchoolLevel,
  SchoolRegistrationInput,
} from '../types/platform.ts';

export const DEFAULT_PLATFORM_LOGO_URL =
  '/assets/aistudio/Logo_Monogram_TY_Metalik_Modern_5798d2f7.png';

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

export const DEFAULT_PRO_QUOTA_TIERS: readonly ProQuotaTierOption[] = [
  // Mode Pro Bulanan
  {
    id: 'pro_monthly_150',
    planId: 'pro_monthly',
    label: 'Starter 150 Siswa',
    maxStudentsQuota: 150,
    priceIdr: 99000,
  },
  {
    id: 'pro_monthly_500',
    planId: 'pro_monthly',
    label: 'Standar 500 Siswa',
    maxStudentsQuota: 500,
    priceIdr: 149000,
    badge: 'Populer',
  },
  {
    id: 'pro_monthly_1000',
    planId: 'pro_monthly',
    label: 'Menengah 1.000 Siswa',
    maxStudentsQuota: 1000,
    priceIdr: 199000,
  },
  {
    id: 'pro_monthly_2000',
    planId: 'pro_monthly',
    label: 'Besar 2.000 Siswa',
    maxStudentsQuota: 2000,
    priceIdr: 299000,
  },
  // Mode Pro Semester
  {
    id: 'pro_semester_200',
    planId: 'pro_semester',
    label: 'Starter 200 Siswa',
    maxStudentsQuota: 200,
    priceIdr: 449000,
  },
  {
    id: 'pro_semester_600',
    planId: 'pro_semester',
    label: 'Standar 600 Siswa',
    maxStudentsQuota: 600,
    priceIdr: 699000,
    badge: 'Populer',
  },
  {
    id: 'pro_semester_1500',
    planId: 'pro_semester',
    label: 'Menengah 1.500 Siswa',
    maxStudentsQuota: 1500,
    priceIdr: 899000,
  },
  {
    id: 'pro_semester_3500',
    planId: 'pro_semester',
    label: 'Besar 3.500 Siswa',
    maxStudentsQuota: 3500,
    priceIdr: 1299000,
  },
  // Mode Pro Tahunan
  {
    id: 'pro_annual_250',
    planId: 'pro_annual',
    label: 'Starter 250 Siswa',
    maxStudentsQuota: 250,
    priceIdr: 799000,
  },
  {
    id: 'pro_annual_750',
    planId: 'pro_annual',
    label: 'Standar 750 Siswa',
    maxStudentsQuota: 750,
    priceIdr: 1199000,
    badge: 'Terlaris',
  },
  {
    id: 'pro_annual_2000',
    planId: 'pro_annual',
    label: 'Menengah 2.000 Siswa',
    maxStudentsQuota: 2000,
    priceIdr: 1499000,
  },
  {
    id: 'pro_annual_5000',
    planId: 'pro_annual',
    label: 'Besar 5.000 Siswa',
    maxStudentsQuota: 5000,
    priceIdr: 2199000,
  },
];

const PRO_PLAN_ORDER: readonly ProPlanTier[] = ['pro_monthly', 'pro_semester', 'pro_annual'];

export const PRO_PLAN_OPTIONS: readonly ProPlanOption[] = [
  {
    id: 'pro_monthly',
    name: 'Mode Pro Bulanan',
    tagline: 'Untuk pelaksanaan UTS / PAS jangka pendek',
    priceIdr: DEFAULT_PRO_PRICES.pro_monthly,
    durationMonths: 1,
    maxStudentsQuota: 2000,
    highlights: [
      'Pilihan kuota fleksibel hingga 2.000 siswa, kelas & guru tanpa batas',
      'Jadwal ujian tanpa batas per guru + Pengawas Ujian',
      'Kamera AI, deteksi mengobrol, nilai otomatis & toleransi 4x–5x',
      '10 tema warna, Mode Gelap, 7 font, animasi latar & ganti logo sekolah',
    ],
    tiers: DEFAULT_PRO_QUOTA_TIERS.filter((t) => t.planId === 'pro_monthly'),
  },
  {
    id: 'pro_semester',
    name: 'Mode Pro Semester',
    tagline: 'Pilihan terpopuler untuk 1 semester penuh',
    priceIdr: DEFAULT_PRO_PRICES.pro_semester,
    durationMonths: 6,
    maxStudentsQuota: 3500,
    highlights: [
      'Pilihan kuota fleksibel hingga 3.500 siswa, kelas & guru tanpa batas',
      'Cetak PDF, ekspor laporan & import massal CSV/XLSX',
      'Kamera AI, deteksi mengobrol, nilai otomatis & watermark',
      'Akses penuh Sub Menu Pengawas Ujian & semua tema/font',
    ],
    tiers: DEFAULT_PRO_QUOTA_TIERS.filter((t) => t.planId === 'pro_semester'),
  },
  {
    id: 'pro_annual',
    name: 'Mode Pro Tahunan',
    tagline: 'Untuk sekolah dengan ujian rutin sepanjang tahun',
    priceIdr: DEFAULT_PRO_PRICES.pro_annual,
    durationMonths: 12,
    maxStudentsQuota: 5000,
    highlights: [
      'Pilihan kuota fleksibel hingga 5.000 siswa, kelas, guru & jadwal tanpa batas',
      'Hemat maksimal untuk 1 tahun ajaran penuh',
      'Kustomisasi penuh logo sekolah, tema warna, animasi & tipografi',
      'Semua fitur keamanan lanjutan, pengawas & cetak PDF aktif',
    ],
    tiers: DEFAULT_PRO_QUOTA_TIERS.filter((t) => t.planId === 'pro_annual'),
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

export function sanitizeProQuotaTiers(
  raw: unknown,
  legacySettings?: Pick<
    PlatformSettings,
    | 'proPriceMonthlyIdr'
    | 'proPriceSemesterIdr'
    | 'proPriceAnnualIdr'
    | 'proQuotaMonthly'
    | 'proQuotaSemester'
    | 'proQuotaAnnual'
  > | null
): ProQuotaTierOption[] {
  const validPlanSet = new Set<string>(PRO_PLAN_ORDER);
  const byPlan: Record<ProPlanTier, ProQuotaTierOption[]> = {
    pro_monthly: [],
    pro_semester: [],
    pro_annual: [],
  };

  const seenIds = new Set<string>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const candidate = item as Partial<ProQuotaTierOption>;
      const planId = String(candidate.planId || '').trim() as ProPlanTier;
      if (!validPlanSet.has(planId)) continue;
      if (byPlan[planId].length >= 12) continue;

      const rawQuota = Number(candidate.maxStudentsQuota);
      const rawPrice = Number(candidate.priceIdr);
      if (!Number.isFinite(rawQuota) || rawQuota < 50) continue;
      if (!Number.isFinite(rawPrice) || rawPrice < 1000) continue;

      const maxStudentsQuota = Math.min(50000, Math.max(50, Math.round(rawQuota)));
      const priceIdr = Math.min(100000000, Math.max(1000, Math.round(rawPrice)));

      const baseId =
        String(candidate.id || '')
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, '_')
          .slice(0, 64) || `${planId}_${maxStudentsQuota}`;
      let uniqueId = baseId;
      let suffix = 2;
      while (seenIds.has(uniqueId)) {
        uniqueId = `${baseId}_${suffix}`;
        suffix += 1;
      }
      seenIds.add(uniqueId);

      const label =
        String(candidate.label || '').trim().slice(0, 60) ||
        `Kuota ${maxStudentsQuota.toLocaleString('id-ID')} Siswa`;
      const badge = String(candidate.badge || '').trim().slice(0, 24) || undefined;

      byPlan[planId].push({
        id: uniqueId,
        planId,
        label,
        maxStudentsQuota,
        priceIdr,
        ...(badge ? { badge } : {}),
      });
    }
  }

  const legacyPriceMap: Record<ProPlanTier, number | undefined> = {
    pro_monthly: legacySettings?.proPriceMonthlyIdr,
    pro_semester: legacySettings?.proPriceSemesterIdr,
    pro_annual: legacySettings?.proPriceAnnualIdr,
  };
  const legacyQuotaMap: Record<ProPlanTier, number | undefined> = {
    pro_monthly: legacySettings?.proQuotaMonthly,
    pro_semester: legacySettings?.proQuotaSemester,
    pro_annual: legacySettings?.proQuotaAnnual,
  };

  const result: ProQuotaTierOption[] = [];
  for (const planId of PRO_PLAN_ORDER) {
    let planTiers = byPlan[planId];
    if (planTiers.length === 0) {
      planTiers = DEFAULT_PRO_QUOTA_TIERS.filter((t) => t.planId === planId).map((t) => ({ ...t }));
      const legacyQuota = legacyQuotaMap[planId];
      const legacyPrice = legacyPriceMap[planId];
      if (
        typeof legacyQuota === 'number' &&
        Number.isFinite(legacyQuota) &&
        legacyQuota >= 100 &&
        legacyQuota !== DEFAULT_PRO_QUOTAS[planId]
      ) {
        const clampedQuota = Math.min(50000, Math.round(legacyQuota));
        const top = planTiers[planTiers.length - 1];
        top.maxStudentsQuota = clampedQuota;
        top.label = `Besar ${clampedQuota.toLocaleString('id-ID')} Siswa`;
      }
      if (
        typeof legacyPrice === 'number' &&
        Number.isFinite(legacyPrice) &&
        legacyPrice >= 1000 &&
        legacyPrice !== DEFAULT_PRO_PRICES[planId]
      ) {
        const clampedPrice = Math.min(100000000, Math.round(legacyPrice));
        planTiers[0].priceIdr = clampedPrice;
      }
    }
    planTiers.sort((a, b) => a.maxStudentsQuota - b.maxStudentsQuota || a.priceIdr - b.priceIdr);
    result.push(...planTiers);
  }
  return result;
}

export function sanitizeProPromos(raw: unknown): ProPromoOffer[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const out: ProPromoOffer[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    if (out.length >= 40) break;
    const c = item as Partial<ProPromoOffer>;
    const title = String(c.title || '').trim().slice(0, 100);
    const code = String(c.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 32);
    if (!title || !code) continue;

    const discountType = c.discountType === 'fixed' ? 'fixed' : 'percent';
    const rawVal = Number(c.discountValue);
    if (!Number.isFinite(rawVal) || rawVal <= 0) continue;
    const discountValue =
      discountType === 'percent'
        ? Math.min(95, Math.max(1, Math.round(rawVal)))
        : Math.min(50000000, Math.max(1000, Math.round(rawVal)));

    const scope = c.scope === 'selected' ? 'selected' : 'all';
    const targetTierIds =
      scope === 'selected' && Array.isArray(c.targetTierIds)
        ? Array.from(
            new Set(
              c.targetTierIds
                .map((id) => String(id || '').trim().slice(0, 64))
                .filter(Boolean)
            )
          ).slice(0, 50)
        : [];

    let id =
      String(c.id || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64) || `promo_${code.toLowerCase()}`;
    if (seenIds.has(id)) {
      id = `${id}_${out.length + 1}`;
    }
    seenIds.add(id);

    const startsAt =
      typeof c.startsAt === 'string' && c.startsAt.trim() && Number.isFinite(Date.parse(c.startsAt))
        ? c.startsAt.trim().slice(0, 40)
        : undefined;
    const endsAt =
      typeof c.endsAt === 'string' && c.endsAt.trim() && Number.isFinite(Date.parse(c.endsAt))
        ? c.endsAt.trim().slice(0, 40)
        : undefined;
    const description = String(c.description || '').trim().slice(0, 220) || undefined;
    const createdAt =
      typeof c.createdAt === 'string' && Number.isFinite(Date.parse(c.createdAt))
        ? c.createdAt
        : new Date().toISOString();

    out.push({
      id,
      code,
      title,
      ...(description ? { description } : {}),
      discountType,
      discountValue,
      scope,
      targetTierIds,
      active: c.active !== false,
      ...(startsAt ? { startsAt } : {}),
      ...(endsAt ? { endsAt } : {}),
      createdAt,
    });
  }
  return out;
}

export function isPromoCurrentlyActive(promo: ProPromoOffer, nowMs = Date.now()): boolean {
  if (!promo || !promo.active) return false;
  if (promo.startsAt) {
    const startMs = Date.parse(promo.startsAt);
    if (Number.isFinite(startMs) && nowMs < startMs) return false;
  }
  if (promo.endsAt) {
    const rawEnd = promo.endsAt.trim();
    const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(rawEnd);
    const endMs = Date.parse(isDateOnly ? `${rawEnd}T23:59:59.999Z` : rawEnd);
    if (Number.isFinite(endMs) && nowMs > endMs) return false;
  }
  return true;
}

export function doesPromoApplyToTier(
  promo: ProPromoOffer,
  tier: Pick<ProQuotaTierOption, 'id' | 'planId'>
): boolean {
  if (promo.scope === 'all') return true;
  if (!Array.isArray(promo.targetTierIds) || promo.targetTierIds.length === 0) return false;
  return promo.targetTierIds.includes(tier.id) || promo.targetTierIds.includes(tier.planId);
}

function computeSinglePromoDiscount(originalPriceIdr: number, promo: ProPromoOffer): number {
  const safeBase = Math.max(0, Math.round(originalPriceIdr));
  if (safeBase <= 0) return 0;
  if (promo.discountType === 'percent') {
    const pct = Math.min(95, Math.max(0, promo.discountValue));
    return Math.min(safeBase, Math.round((safeBase * pct) / 100));
  }
  return Math.min(safeBase, Math.max(0, Math.round(promo.discountValue)));
}

export function calculateTierPromoPricing(
  tier: ProQuotaTierOption,
  promos: readonly ProPromoOffer[] | null | undefined,
  options?: { promoId?: string; promoCode?: string; nowMs?: number }
): ProTierPricingResult {
  const originalPriceIdr = Math.max(0, Math.round(tier.priceIdr));
  const nowMs = options?.nowMs ?? Date.now();
  const activeApplicable = (promos || []).filter(
    (p) => isPromoCurrentlyActive(p, nowMs) && doesPromoApplyToTier(p, tier)
  );

  let chosen: ProPromoOffer | null = null;
  if (options?.promoId) {
    chosen = activeApplicable.find((p) => p.id === options.promoId) || null;
  } else if (options?.promoCode) {
    const targetCode = options.promoCode.trim().toUpperCase();
    chosen = activeApplicable.find((p) => p.code.toUpperCase() === targetCode) || null;
  } else if (activeApplicable.length > 0) {
    // Automatically choose the active applicable promo with the largest discount
    let bestDiscount = -1;
    for (const promo of activeApplicable) {
      const d = computeSinglePromoDiscount(originalPriceIdr, promo);
      if (d > bestDiscount) {
        bestDiscount = d;
        chosen = promo;
      }
    }
  }

  const discountAmountIdr = chosen ? computeSinglePromoDiscount(originalPriceIdr, chosen) : 0;
  const finalPriceIdr = Math.max(0, originalPriceIdr - discountAmountIdr);

  return {
    tier,
    originalPriceIdr,
    discountAmountIdr,
    finalPriceIdr,
    appliedPromo: discountAmountIdr > 0 ? chosen : null,
  };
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
    | 'proQuotaTiers'
  > | null
): ProPlanOption[] {
  const allTiers = sanitizeProQuotaTiers(settings?.proQuotaTiers, settings);
  const hasExplicitTiers = Array.isArray(settings?.proQuotaTiers) && settings!.proQuotaTiers.length > 0;

  const legacyPriceMap: Record<ProPlanTier, number | undefined> = {
    pro_monthly:
      typeof settings?.proPriceMonthlyIdr === 'number' &&
      Number.isFinite(settings.proPriceMonthlyIdr) &&
      settings.proPriceMonthlyIdr >= 1000
        ? Math.round(settings.proPriceMonthlyIdr)
        : undefined,
    pro_semester:
      typeof settings?.proPriceSemesterIdr === 'number' &&
      Number.isFinite(settings.proPriceSemesterIdr) &&
      settings.proPriceSemesterIdr >= 1000
        ? Math.round(settings.proPriceSemesterIdr)
        : undefined,
    pro_annual:
      typeof settings?.proPriceAnnualIdr === 'number' &&
      Number.isFinite(settings.proPriceAnnualIdr) &&
      settings.proPriceAnnualIdr >= 1000
        ? Math.round(settings.proPriceAnnualIdr)
        : undefined,
  };

  return PRO_PLAN_OPTIONS.map((plan) => {
    const tiers = allTiers.filter((t) => t.planId === plan.id);
    const minPrice = tiers.length > 0 ? Math.min(...tiers.map((t) => t.priceIdr)) : plan.priceIdr;
    const maxQuota =
      tiers.length > 0 ? Math.max(...tiers.map((t) => t.maxStudentsQuota)) : plan.maxStudentsQuota;
    const resolvedPrice =
      !hasExplicitTiers && legacyPriceMap[plan.id] !== undefined
        ? legacyPriceMap[plan.id]!
        : minPrice;
    const formattedQuota = maxQuota.toLocaleString('id-ID');
    const updatedHighlights = plan.highlights.map((item, idx) =>
      idx === 0
        ? item.replace(/hingga [0-9.,]+ siswa/i, `hingga ${formattedQuota} siswa`)
        : item
    );
    return {
      ...plan,
      priceIdr: resolvedPrice,
      maxStudentsQuota: maxQuota,
      highlights: updatedHighlights,
      tiers,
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
    | 'proQuotaTiers'
  > | null
): ProPlanOption | null {
  const plans = buildProPlanOptions(settings);
  return plans.find((p) => p.id === planId) || null;
}

export function resolveProTierSelection(
  planId: string,
  tierId?: string | null,
  settings?: Pick<
    PlatformSettings,
    | 'proPriceMonthlyIdr'
    | 'proPriceSemesterIdr'
    | 'proPriceAnnualIdr'
    | 'proQuotaMonthly'
    | 'proQuotaSemester'
    | 'proQuotaAnnual'
    | 'proQuotaTiers'
  > | null
): { plan: ProPlanOption; tier: ProQuotaTierOption } | null {
  const plan = getProPlanById(planId, settings);
  if (!plan || plan.tiers.length === 0) return null;
  if (tierId) {
    const exact = plan.tiers.find((t) => t.id === tierId);
    if (exact) return { plan, tier: exact };
  }
  return { plan, tier: plan.tiers[0] };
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
