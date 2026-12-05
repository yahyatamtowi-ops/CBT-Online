import type {
  BackgroundAnimationStyle,
  CBTDatabase,
  ExamPackage,
  GlobalSecurityConfig,
  ThemeAccent,
  ThemeConfig,
  ThemeFont,
  ThemeMode,
} from '../types/cbt.ts';
import type { PlatformSettings, PublicSchoolInfo } from '../types/platform.ts';

/**
 * Pure domain rules & catalog for Mode Reguler vs Mode Pro feature gating,
 * curated Themes, curated Google Fonts, and automatic Pro-expiry rollback.
 */

export const REGULAR_LIMITS = {
  maxStudents: 72, // Setara 2 Kelas (36 siswa/kelas)
  maxClasses: 2,
  maxTeachers: 2,
  maxSchedulesPerTeacher: 1,
  maxExamParticipantsPerPackage: 72,
  maxViolationTolerance: 3,
  maxPackages: 2,
  maxQuestionsPerPackage: 25,
} as const;

export interface ResolvedRegularLimits {
  maxStudents: number;
  maxClasses: number;
  maxTeachers: number;
  maxSchedulesPerTeacher: number;
}

export function resolveRegularLimits(
  settings?: Pick<
    PlatformSettings,
    | 'regularMaxStudents'
    | 'regularMaxClasses'
    | 'regularMaxTeachers'
    | 'regularMaxSchedulesPerTeacher'
  > | null
): ResolvedRegularLimits {
  const maxStudents =
    typeof settings?.regularMaxStudents === 'number' &&
    Number.isFinite(settings.regularMaxStudents) &&
    settings.regularMaxStudents >= 10
      ? Math.min(5000, Math.round(settings.regularMaxStudents))
      : REGULAR_LIMITS.maxStudents;
  const maxClasses =
    typeof settings?.regularMaxClasses === 'number' &&
    Number.isFinite(settings.regularMaxClasses) &&
    settings.regularMaxClasses >= 1
      ? Math.min(200, Math.round(settings.regularMaxClasses))
      : REGULAR_LIMITS.maxClasses;
  const maxTeachers =
    typeof settings?.regularMaxTeachers === 'number' &&
    Number.isFinite(settings.regularMaxTeachers) &&
    settings.regularMaxTeachers >= 1
      ? Math.min(200, Math.round(settings.regularMaxTeachers))
      : REGULAR_LIMITS.maxTeachers;
  const maxSchedulesPerTeacher =
    typeof settings?.regularMaxSchedulesPerTeacher === 'number' &&
    Number.isFinite(settings.regularMaxSchedulesPerTeacher) &&
    settings.regularMaxSchedulesPerTeacher >= 1
      ? Math.min(50, Math.round(settings.regularMaxSchedulesPerTeacher))
      : REGULAR_LIMITS.maxSchedulesPerTeacher;

  return {
    maxStudents,
    maxClasses,
    maxTeachers,
    maxSchedulesPerTeacher,
  };
}

export const DEFAULT_THEME_MODE: ThemeMode = 'light';
export const DEFAULT_THEME_ACCENT: ThemeAccent = 'indigo';
export const DEFAULT_THEME_FONT: ThemeFont = 'plus-jakarta';
export const DEFAULT_BACKGROUND_ANIMATION: BackgroundAnimationStyle = 'none';

export interface ThemePalettePreset {
  id: ThemeAccent;
  label: string;
  tagline: string;
  swatch: string;
  accentSoft: string;
  surfaceTint: string;
  isPro: boolean;
}

export interface FontPreset {
  id: ThemeFont;
  label: string;
  cssFamily: string;
  category: 'Sans Modern' | 'Geometris' | 'Editorial' | 'Ramah Baca' | 'Serif Akademik';
  description: string;
  sampleText: string;
  isPro: boolean;
}

export interface BackgroundAnimationPreset {
  id: BackgroundAnimationStyle;
  label: string;
  tagline: string;
  description: string;
  isPro: boolean;
}

export const CURATED_THEMES: ThemePalettePreset[] = [
  {
    id: 'indigo',
    label: 'Indigo Profesional',
    tagline: 'Standar resmi & bersih (Mode Reguler)',
    swatch: '#4f46e5',
    accentSoft: '#e0e7ff',
    surfaceTint: '#eef2ff',
    isPro: false,
  },
  {
    id: 'blue',
    label: 'Samudra Nusantara',
    tagline: 'Biru tegas & terpercaya',
    swatch: '#2563eb',
    accentSoft: '#dbeafe',
    surfaceTint: '#eff6ff',
    isPro: true,
  },
  {
    id: 'emerald',
    label: 'Zamrud Akademia',
    tagline: 'Hijau sejuk & fokus ujian',
    swatch: '#059669',
    accentSoft: '#d1fae5',
    surfaceTint: '#ecfdf5',
    isPro: true,
  },
  {
    id: 'teal',
    label: 'Toska Modern',
    tagline: 'Kontemporer & menenangkan',
    swatch: '#0d9488',
    accentSoft: '#ccfbf1',
    surfaceTint: '#f0fdfa',
    isPro: true,
  },
  {
    id: 'amber',
    label: 'Emas Cendekia',
    tagline: 'Hangat & prestisius',
    swatch: '#d97706',
    accentSoft: '#fef3c7',
    surfaceTint: '#fffbeb',
    isPro: true,
  },
  {
    id: 'rose',
    label: 'Delima Elegan',
    tagline: 'Berani & dinamis',
    swatch: '#e11d48',
    accentSoft: '#ffe4e6',
    surfaceTint: '#fff1f2',
    isPro: true,
  },
  {
    id: 'violet',
    label: 'Amethyst Royal',
    tagline: 'Ungu premium berkelas',
    swatch: '#7c3aed',
    accentSoft: '#ede9fe',
    surfaceTint: '#f5f3ff',
    isPro: true,
  },
  {
    id: 'cyan',
    label: 'Sian Futuristik',
    tagline: 'Tajam & modern digital',
    swatch: '#0891b2',
    accentSoft: '#cffafe',
    surfaceTint: '#ecfeff',
    isPro: true,
  },
  {
    id: 'crimson',
    label: 'Merah Bata Nusantara',
    tagline: 'Klasik berwibawa',
    swatch: '#dc2626',
    accentSoft: '#fee2e2',
    surfaceTint: '#fef2f2',
    isPro: true,
  },
  {
    id: 'slate',
    label: 'Grafit Monokrom',
    tagline: 'Minimalis editorial tegas',
    swatch: '#334155',
    accentSoft: '#e2e8f0',
    surfaceTint: '#f8fafc',
    isPro: true,
  },
];

export const CURATED_FONTS: FontPreset[] = [
  {
    id: 'plus-jakarta',
    label: 'Plus Jakarta Sans',
    cssFamily: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
    category: 'Sans Modern',
    description: 'Font standar bersih & seimbang untuk semua perangkat.',
    sampleText: 'Ujian Nasional Berbasis Komputer 2026',
    isPro: false,
  },
  {
    id: 'outfit',
    label: 'Outfit',
    cssFamily: '"Outfit", ui-sans-serif, system-ui, sans-serif',
    category: 'Geometris',
    description: 'Geometris kontemporer, modern, dan sangat rapi di judul.',
    sampleText: 'Ujian Nasional Berbasis Komputer 2026',
    isPro: true,
  },
  {
    id: 'manrope',
    label: 'Manrope',
    cssFamily: '"Manrope", ui-sans-serif, system-ui, sans-serif',
    category: 'Sans Modern',
    description: 'Proporsi presisi tinggi untuk dasbor & tabel nilai padat.',
    sampleText: 'Ujian Nasional Berbasis Komputer 2026',
    isPro: true,
  },
  {
    id: 'dm-sans',
    label: 'DM Sans',
    cssFamily: '"DM Sans", ui-sans-serif, system-ui, sans-serif',
    category: 'Geometris',
    description: 'Ringkas, ramah mata, ideal untuk antarmuka lembar ujian.',
    sampleText: 'Ujian Nasional Berbasis Komputer 2026',
    isPro: true,
  },
  {
    id: 'bricolage',
    label: 'Bricolage Grotesque',
    cssFamily: '"Bricolage Grotesque", ui-sans-serif, system-ui, sans-serif',
    category: 'Editorial',
    description: 'Tipografi ekspresif dengan karakter kreatif yang kuat.',
    sampleText: 'Ujian Nasional Berbasis Komputer 2026',
    isPro: true,
  },
  {
    id: 'lexend',
    label: 'Lexend',
    cssFamily: '"Lexend", ui-sans-serif, system-ui, sans-serif',
    category: 'Ramah Baca',
    description: 'Dirancang khusus meningkatkan kecepatan & kenyamanan membaca soal.',
    sampleText: 'Ujian Nasional Berbasis Komputer 2026',
    isPro: true,
  },
  {
    id: 'lora',
    label: 'Lora',
    cssFamily: '"Lora", Georgia, Cambria, serif',
    category: 'Serif Akademik',
    description: 'Gaya serif akademik elegan bernuansa buku & jurnal ilmiah.',
    sampleText: 'Ujian Nasional Berbasis Komputer 2026',
    isPro: true,
  },
];

export const CURATED_BACKGROUND_ANIMATIONS: BackgroundAnimationPreset[] = [
  {
    id: 'none',
    label: 'Statis (Default)',
    tagline: 'Batik lembut tanpa animasi gerak',
    description: 'Latar belakang statis ringan standar untuk Mode Reguler.',
    isPro: false,
  },
  {
    id: 'aurora',
    label: 'Aurora Sutra',
    tagline: 'Pendaran gradien cahaya lembut mengalir',
    description: 'Pita cahaya halus bergerak perlahan mengikuti palet warna tema.',
    isPro: true,
  },
  {
    id: 'particles',
    label: 'Partikel Cahaya',
    tagline: 'Bintik cahaya melayang organik',
    description: 'Partikel lembut melayang tenang di latar untuk nuansa modern.',
    isPro: true,
  },
  {
    id: 'geometric',
    label: 'Geometri Melayang',
    tagline: 'Cincin & poligon tipis berotasi halus',
    description: 'Bentuk geometris transparan berputar lambat bernuansa akademik.',
    isPro: true,
  },
  {
    id: 'waves',
    label: 'Gelombang Harmoni',
    tagline: 'Lapisan ombak SVG bergerak berirama',
    description: 'Gelombang berlapis lembut mengalir di bagian bawah layar.',
    isPro: true,
  },
  {
    id: 'constellation',
    label: 'Rasi Bintang',
    tagline: 'Jaringan simpul & garis dinamis',
    description: 'Konstelasi simpul digital terhubung bergerak lembut & futuristik.',
    isPro: true,
  },
];

export type ProFeatureKey =
  | 'print_and_export'
  | 'bulk_import'
  | 'proctor_portal'
  | 'advanced_security_camera'
  | 'dynamic_watermark'
  | 'auto_score_explanation'
  | 'extended_violation_tolerance'
  | 'custom_school_logo'
  | 'item_analysis'
  | 'premium_themes_and_fonts'
  | 'unlimited_students'
  | 'unlimited_classes'
  | 'unlimited_packages'
  | 'unlimited_teachers';

export interface ProComparisonRow {
  feature: string;
  regular: string;
  pro: string;
}

export const PRO_COMPARISON_MATRIX: ProComparisonRow[] = [
  {
    feature: 'Manajemen Siswa & Kelas',
    regular: `Maks. ${REGULAR_LIMITS.maxStudents} Siswa (setara ${REGULAR_LIMITS.maxClasses} Kelas)`,
    pro: 'Hingga 2.000 – 5.000+ Siswa & kelas tanpa batas',
  },
  {
    feature: 'Manajemen Akun Guru',
    regular: `Maks. ${REGULAR_LIMITS.maxTeachers} Guru`,
    pro: 'Akun guru tanpa batas',
  },
  {
    feature: 'Sesi & Jadwal Ujian',
    regular: `Maks. ${REGULAR_LIMITS.maxSchedulesPerTeacher} Jadwal per Guru`,
    pro: 'Jadwal & paket ujian tanpa batas per guru',
  },
  {
    feature: 'Kamera, Jangkauan Wajah & Deteksi Mengobrol',
    regular: 'Terkunci (Khusus Mode Pro)',
    pro: 'Aktif penuh dengan bingkai wajah & deteksi suara',
  },
  {
    feature: 'Nilai & Pembahasan Otomatis + Watermark Dinamis',
    regular: 'Terkunci (Khusus Mode Pro)',
    pro: 'Aktif penuh setelah siswa selesai ujian',
  },
  {
    feature: 'Batas Toleransi Pelanggaran Global',
    regular: `Maks. default ${REGULAR_LIMITS.maxViolationTolerance}x (4x & 5x terkunci)`,
    pro: 'Fleksibel penuh 1x hingga 5x peringatan',
  },
  {
    feature: 'Sub Menu Pengawas Ujian & Portal Pengawas',
    regular: 'Terkunci (Khusus Mode Pro)',
    pro: 'Akses penuh pembagian kelas & ruang pengawas',
  },
  {
    feature: 'Tema, Warna, Font & Animasi Latar',
    regular: 'Hanya Terang, Indigo Profesional, Plus Jakarta & Statis',
    pro: '10 Tema Keren, Mode Gelap, 7 Font & 5 Animasi Latar Bergerak',
  },
  {
    feature: 'Identitas Sekolah (Ubah Logo)',
    regular: 'Logo terkunci (bawaan aplikasi)',
    pro: 'Bebas unggah & ganti logo resmi sekolah',
  },
  {
    feature: 'Cetak PDF, Ekspor Nilai & Import Massal CSV/XLSX',
    regular: 'Terkunci (Khusus Mode Pro)',
    pro: 'Akses penuh cetak PDF, ekspor & import massal',
  },
];

export function isValidThemeAccent(val: unknown): val is ThemeAccent {
  return typeof val === 'string' && CURATED_THEMES.some((t) => t.id === val);
}

export function isValidThemeFont(val: unknown): val is ThemeFont {
  return typeof val === 'string' && CURATED_FONTS.some((f) => f.id === val);
}

export function isValidThemeMode(val: unknown): val is ThemeMode {
  return val === 'light' || val === 'dark';
}

export function isValidBackgroundAnimation(val: unknown): val is BackgroundAnimationStyle {
  return (
    typeof val === 'string' &&
    CURATED_BACKGROUND_ANIMATIONS.some((item) => item.id === val)
  );
}

export function isSchoolProActive(
  school?: Pick<PublicSchoolInfo, 'proStatus' | 'proExpiresAt'> | null,
  nowMs = Date.now()
): boolean {
  if (!school || school.proStatus !== 'active') return false;
  if (school.proExpiresAt) {
    const exp = Date.parse(school.proExpiresAt);
    if (Number.isFinite(exp) && exp <= nowMs) {
      return false;
    }
  }
  return true;
}

export function canAccessProFeature(
  isPro: boolean,
  _feature: ProFeatureKey
): boolean {
  return Boolean(isPro);
}

export function canUseViolationTolerance(isPro: boolean, tolerance: number): boolean {
  if (isPro) return tolerance >= 1 && tolerance <= 5;
  return tolerance >= 1 && tolerance <= REGULAR_LIMITS.maxViolationTolerance;
}

export function canChangeSchoolLogo(isPro: boolean): boolean {
  return Boolean(isPro);
}

export function sanitizeSecurityForMode(
  security: GlobalSecurityConfig,
  isPro: boolean
): GlobalSecurityConfig {
  if (isPro) {
    return {
      ...security,
      maxViolationTolerance: Math.max(1, Math.min(5, Math.round(security.maxViolationTolerance || 3))),
    };
  }
  const rawTolerance = Math.round(security.maxViolationTolerance || REGULAR_LIMITS.maxViolationTolerance);
  const safeTolerance =
    rawTolerance > REGULAR_LIMITS.maxViolationTolerance
      ? REGULAR_LIMITS.maxViolationTolerance
      : Math.max(1, rawTolerance);

  return {
    ...security,
    requireCameraMonitoring: false,
    enableDynamicWatermark: false,
    showScoreAndExplanationAuto: false,
    maxViolationTolerance: safeTolerance,
  };
}

export function canUseThemeSelection(
  isPro: boolean,
  selection: {
    mode?: ThemeMode;
    accent?: ThemeAccent;
    font?: ThemeFont;
    backgroundAnimation?: BackgroundAnimationStyle;
  }
): { allowed: boolean; reason?: string } {
  if (isPro) return { allowed: true };
  if (selection.mode && selection.mode !== DEFAULT_THEME_MODE) {
    return {
      allowed: false,
      reason: 'Mode Gelap termasuk Fitur Mode Pro. Mode Reguler hanya mendukung Mode Terang, Indigo Profesional.',
    };
  }
  if (selection.accent && selection.accent !== DEFAULT_THEME_ACCENT) {
    return {
      allowed: false,
      reason:
        'Pilihan tema warna premium termasuk Fitur Mode Pro. Mode Reguler hanya menggunakan tema Terang, Indigo Profesional.',
    };
  }
  if (selection.font && selection.font !== DEFAULT_THEME_FONT) {
    return {
      allowed: false,
      reason:
        'Pilihan font premium termasuk Fitur Mode Pro. Mode Reguler hanya menggunakan font Plus Jakarta Sans (Default).',
    };
  }
  if (
    selection.backgroundAnimation &&
    selection.backgroundAnimation !== DEFAULT_BACKGROUND_ANIMATION
  ) {
    return {
      allowed: false,
      reason:
        'Animasi latar belakang bergerak termasuk Fitur Mode Pro. Mode Reguler hanya menggunakan latar belakang Statis (Default).',
    };
  }
  return { allowed: true };
}

export function resolveEffectiveTheme(
  rawTheme: Partial<ThemeConfig> | undefined,
  isPro: boolean
): Required<ThemeConfig> {
  if (!isPro) {
    return {
      mode: DEFAULT_THEME_MODE,
      accent: DEFAULT_THEME_ACCENT,
      font: DEFAULT_THEME_FONT,
      backgroundAnimation: DEFAULT_BACKGROUND_ANIMATION,
    };
  }
  return {
    mode: isValidThemeMode(rawTheme?.mode) ? rawTheme.mode : DEFAULT_THEME_MODE,
    accent: isValidThemeAccent(rawTheme?.accent) ? rawTheme.accent : DEFAULT_THEME_ACCENT,
    font: isValidThemeFont(rawTheme?.font) ? rawTheme.font : DEFAULT_THEME_FONT,
    backgroundAnimation: isValidBackgroundAnimation(rawTheme?.backgroundAnimation)
      ? rawTheme.backgroundAnimation
      : DEFAULT_BACKGROUND_ANIMATION,
  };
}

export function getEffectiveStudentLimit(
  school?: Pick<PublicSchoolInfo, 'proStatus' | 'proExpiresAt' | 'maxStudents'> | null,
  regularLimits?: Partial<ResolvedRegularLimits> | null
): number {
  if (isSchoolProActive(school)) {
    return Math.max(school?.maxStudents || 2000, 500);
  }
  return regularLimits?.maxStudents ?? REGULAR_LIMITS.maxStudents;
}

export function checkStudentAdditionAllowed(params: {
  isPro: boolean;
  currentCount: number;
  addingCount: number;
  proQuota?: number;
  regularLimits?: Partial<ResolvedRegularLimits> | null;
}): { allowed: boolean; limit: number; remaining: number; reason?: string } {
  const regMaxStudents = params.regularLimits?.maxStudents ?? REGULAR_LIMITS.maxStudents;
  const regMaxClasses = params.regularLimits?.maxClasses ?? REGULAR_LIMITS.maxClasses;
  const limit = params.isPro
    ? Math.max(params.proQuota || 2000, 500)
    : regMaxStudents;
  const remaining = Math.max(0, limit - params.currentCount);
  if (params.currentCount + params.addingCount > limit) {
    return {
      allowed: false,
      limit,
      remaining,
      reason: params.isPro
        ? `Kuota peserta Mode Pro sekolah Anda (${limit.toLocaleString('id-ID')} peserta) telah tercapai. Hubungi Super Admin Pusat untuk perluasan kuota.`
        : `Batas Mode Reguler maksimal ${regMaxStudents.toLocaleString('id-ID')} Siswa (setara ${regMaxClasses} Kelas) telah tercapai (saat ini ${params.currentCount.toLocaleString('id-ID')} siswa). Aktifkan Mode Pro untuk kuota lebih besar.`,
    };
  }
  return { allowed: true, limit, remaining };
}

export function checkClassAdditionAllowed(params: {
  isPro: boolean;
  currentCount: number;
  addingCount?: number;
  regularLimits?: Partial<ResolvedRegularLimits> | null;
}): { allowed: boolean; limit: number | null; remaining: number | null; reason?: string } {
  if (params.isPro) return { allowed: true, limit: null, remaining: null };
  const regMaxClasses = params.regularLimits?.maxClasses ?? REGULAR_LIMITS.maxClasses;
  const regMaxStudents = params.regularLimits?.maxStudents ?? REGULAR_LIMITS.maxStudents;
  const adding = params.addingCount ?? 1;
  const remaining = Math.max(0, regMaxClasses - params.currentCount);
  if (params.currentCount + adding > regMaxClasses) {
    return {
      allowed: false,
      limit: regMaxClasses,
      remaining,
      reason: `Batas Mode Reguler maksimal ${regMaxClasses} Kelas (setara ${regMaxStudents.toLocaleString('id-ID')} Siswa) telah tercapai (saat ini ${params.currentCount} kelas). Aktifkan Mode Pro untuk jumlah kelas tanpa batas.`,
    };
  }
  return { allowed: true, limit: regMaxClasses, remaining };
}

export function checkTeacherAdditionAllowed(params: {
  isPro: boolean;
  currentCount: number;
  addingCount?: number;
  regularLimits?: Partial<ResolvedRegularLimits> | null;
}): { allowed: boolean; limit: number | null; reason?: string } {
  if (params.isPro) return { allowed: true, limit: null };
  const regMaxTeachers = params.regularLimits?.maxTeachers ?? REGULAR_LIMITS.maxTeachers;
  const adding = params.addingCount ?? 1;
  if (params.currentCount + adding > regMaxTeachers) {
    return {
      allowed: false,
      limit: regMaxTeachers,
      reason: `Batas Mode Reguler maksimal ${regMaxTeachers} Guru telah tercapai (saat ini ${params.currentCount} guru). Aktifkan Mode Pro untuk akun guru tanpa batas.`,
    };
  }
  return { allowed: true, limit: regMaxTeachers };
}

export function checkTeacherScheduleAllowed(params: {
  isPro: boolean;
  teacherId: string;
  packages: readonly Pick<ExamPackage, 'id' | 'teacherId'>[];
  editingPackageId?: string;
  regularLimits?: Partial<ResolvedRegularLimits> | null;
}): { allowed: boolean; currentCount: number; limit: number | null; reason?: string } {
  const existingForTeacher = params.packages.filter(
    (p) => p.teacherId === params.teacherId && p.id !== params.editingPackageId
  );
  if (params.isPro) {
    return { allowed: true, currentCount: existingForTeacher.length, limit: null };
  }
  const regMaxSchedules =
    params.regularLimits?.maxSchedulesPerTeacher ?? REGULAR_LIMITS.maxSchedulesPerTeacher;
  if (existingForTeacher.length >= regMaxSchedules) {
    return {
      allowed: false,
      currentCount: existingForTeacher.length,
      limit: regMaxSchedules,
      reason: `Mode Reguler membatasi masing-masing guru hanya dapat mendaftarkan maksimal ${regMaxSchedules} Jadwal Ujian. Aktifkan Mode Pro untuk jadwal tanpa batas.`,
    };
  }
  return {
    allowed: true,
    currentCount: existingForTeacher.length,
    limit: regMaxSchedules,
  };
}

export function checkPackageCreationAllowed(params: {
  isPro: boolean;
  currentPackageCount: number;
  regularLimits?: Partial<ResolvedRegularLimits> | null;
}): { allowed: boolean; limit: number | null; reason?: string } {
  if (params.isPro) return { allowed: true, limit: null };
  const regMaxSchedules =
    params.regularLimits?.maxSchedulesPerTeacher ?? REGULAR_LIMITS.maxSchedulesPerTeacher;
  if (params.currentPackageCount >= regMaxSchedules) {
    return {
      allowed: false,
      limit: regMaxSchedules,
      reason: `Mode Reguler membatasi maksimal ${regMaxSchedules} jadwal ujian per guru. Aktifkan Mode Pro untuk membuat jadwal tanpa batas.`,
    };
  }
  return { allowed: true, limit: regMaxSchedules };
}

/**
 * Automatically reverts every Mode Pro-only configuration in a school's CBTDatabase
 * back to Mode Reguler defaults (triggered on Mode Reguler boot and immediately
 * when an active Mode Pro subscription expires).
 */
export function enforceRegularModeDefaults(
  db: CBTDatabase,
  defaultLogoUrl: string
): { nextDb: CBTDatabase; changed: boolean } {
  let changed = false;

  // 1. Theme, Font & Background Animation -> Terang, Indigo Profesional, Plus Jakarta Sans, Statis
  const curMode = db.theme?.mode || DEFAULT_THEME_MODE;
  const curAccent = db.theme?.accent || DEFAULT_THEME_ACCENT;
  const curFont = db.theme?.font || DEFAULT_THEME_FONT;
  const curBgAnim = db.theme?.backgroundAnimation || DEFAULT_BACKGROUND_ANIMATION;
  const nextTheme: Required<ThemeConfig> = {
    mode: DEFAULT_THEME_MODE,
    accent: DEFAULT_THEME_ACCENT,
    font: DEFAULT_THEME_FONT,
    backgroundAnimation: DEFAULT_BACKGROUND_ANIMATION,
  };
  if (
    curMode !== nextTheme.mode ||
    curAccent !== nextTheme.accent ||
    curFont !== nextTheme.font ||
    curBgAnim !== nextTheme.backgroundAnimation
  ) {
    changed = true;
  }

  // 2. Security -> Camera OFF, Watermark OFF, Auto Score/Explanation OFF, Tolerance <= 3
  const nextSecurity = sanitizeSecurityForMode(db.security, false);
  if (
    nextSecurity.requireCameraMonitoring !== db.security.requireCameraMonitoring ||
    nextSecurity.enableDynamicWatermark !== db.security.enableDynamicWatermark ||
    nextSecurity.showScoreAndExplanationAuto !== db.security.showScoreAndExplanationAuto ||
    nextSecurity.maxViolationTolerance !== db.security.maxViolationTolerance
  ) {
    changed = true;
  }

  // 3. Proctor sub-menu -> Disabled
  const nextProctorConfig = {
    ...db.proctorConfig,
    enabled: false,
  };
  if (db.proctorConfig?.enabled) {
    changed = true;
  }

  // 4. School Logo -> Revert custom Pro logo back to default school logo
  const targetDefaultLogo = defaultLogoUrl || '';
  const nextSchool =
    db.school.logoUrl !== targetDefaultLogo
      ? { ...db.school, logoUrl: targetDefaultLogo }
      : db.school;
  if (nextSchool !== db.school) {
    changed = true;
  }

  if (!changed) {
    return { nextDb: db, changed: false };
  }

  return {
    changed: true,
    nextDb: {
      ...db,
      theme: nextTheme,
      security: nextSecurity,
      proctorConfig: nextProctorConfig,
      school: nextSchool,
    },
  };
}

export function validateQrisImageDataUrl(dataUrl: string): { ok: boolean; error?: string } {
  const trimmed = (dataUrl || '').trim();
  if (!trimmed) return { ok: true }; // empty means cleared/unset
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      error: 'Gambar QRIS harus berformat PNG atau JPEG yang valid.',
    };
  }
  const b64 = match[2];
  const approxBytes = Math.floor((b64.length * 3) / 4);
  if (approxBytes < 32 || approxBytes > 2 * 1024 * 1024) {
    return {
      ok: false,
      error: 'Ukuran gambar QRIS harus antara 32 byte hingga maksimal 2 MB.',
    };
  }
  return { ok: true };
}

export function validatePlatformLogoDataUrl(dataUrl: string): { ok: boolean; error?: string } {
  const trimmed = (dataUrl || '').trim();
  if (!trimmed) return { ok: true }; // empty resets to default application logo
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      error: 'Logo aplikasi harus berformat PNG, JPEG, atau WebP yang valid.',
    };
  }
  const b64 = match[2];
  const approxBytes = Math.floor((b64.length * 3) / 4);
  if (approxBytes < 32 || approxBytes > 2 * 1024 * 1024) {
    return {
      ok: false,
      error: 'Ukuran file logo aplikasi harus antara 32 byte hingga maksimal 2 MB.',
    };
  }
  return { ok: true };
}

/**
 * Strictly validates Super Admin signature upload: PNG only, 32 B – 2 MB.
 */
export function validateSuperAdminSignaturePngDataUrl(
  dataUrl: string
): { ok: boolean; error?: string } {
  const trimmed = (dataUrl || '').trim();
  if (!trimmed) return { ok: true }; // empty removes signature
  const match = /^data:(image\/png);base64,([A-Za-z0-9+/=]+)$/.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      error: 'Tanda tangan Super Admin wajib berformat file PNG (.png) yang valid.',
    };
  }
  const b64 = match[2];
  const approxBytes = Math.floor((b64.length * 3) / 4);
  if (approxBytes < 32 || approxBytes > 2 * 1024 * 1024) {
    return {
      ok: false,
      error: 'Ukuran file tanda tangan PNG harus antara 32 byte hingga maksimal 2 MB.',
    };
  }
  return { ok: true };
}

/**
 * Validates custom incoming message notification audio upload (MP3, WAV, OGG, M4A, AAC, WebM, max 1.5 MB).
 */
export function validateNotificationAudioDataUrl(
  dataUrl: string
): { ok: boolean; error?: string } {
  const trimmed = (dataUrl || '').trim();
  if (!trimmed) return { ok: true }; // empty resets custom audio
  const match =
    /^data:(audio\/(?:mpeg|mp3|wav|x-wav|wave|ogg|mp4|x-m4a|aac|webm));base64,([A-Za-z0-9+/=]+)$/.exec(
      trimmed
    );
  if (!match) {
    return {
      ok: false,
      error:
        'File nada notifikasi harus berformat audio MP3, WAV, OGG, M4A, AAC, atau WebM yang valid.',
    };
  }
  const b64 = match[2];
  const approxBytes = Math.floor((b64.length * 3) / 4);
  if (approxBytes < 64 || approxBytes > Math.round(1.5 * 1024 * 1024)) {
    return {
      ok: false,
      error: 'Ukuran file nada notifikasi harus antara 64 byte hingga maksimal 1,5 MB.',
    };
  }
  return { ok: true };
}

export function applyThemeAndFontToDocument(theme: Required<ThemeConfig>): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme.accent === 'indigo') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', theme.accent);
  }
  if (theme.font === 'plus-jakarta') {
    root.removeAttribute('data-font');
  } else {
    root.setAttribute('data-font', theme.font);
  }
  if (!theme.backgroundAnimation || theme.backgroundAnimation === 'none') {
    root.removeAttribute('data-bg-anim');
  } else {
    root.setAttribute('data-bg-anim', theme.backgroundAnimation);
  }
  if (theme.mode === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('cbt-theme-updated', { detail: theme })
    );
  }
}
