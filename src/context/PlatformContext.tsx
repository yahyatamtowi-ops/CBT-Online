import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import type {
  ManagedSchoolRecord,
  PlatformPublicStatus,
  PlatformRoute,
  PlatformSettings,
  ProRequestSubmitInput,
  ProUpgradeRequest,
  PublicSchoolInfo,
  SchoolAdminAuthSession,
  SchoolApprovalStatus,
  SchoolProOverviewPayload,
  SchoolRegistrationInput,
  SuperAdminAuthSession,
  SuperAdminOverviewPayload,
} from '../types/platform';
import {
  DEFAULT_PUBLIC_SCHOOL,
  parsePlatformRoute,
  slugifySchoolName,
} from '../utils/multiSchool';
import {
  applyThemeAndFontToDocument,
  resolveEffectiveTheme,
} from '../utils/proEntitlements';
import { googleSignOut } from '../lib/firebase';

const PUBLIC_SCHOOLS_MIRROR_KEY = 'cerdasexam_platform_schools_mirror_v1';

interface ApiResult<T = void> {
  ok: boolean;
  data?: T;
  error?: string;
}

interface PlatformContextValue {
  route: PlatformRoute;
  navigate: (path: string, options?: { replace?: boolean }) => void;
  publicStatus: PlatformPublicStatus | null;
  publicSchools: PublicSchoolInfo[];
  loadingPlatform: boolean;
  superAdminSession: SuperAdminAuthSession | null;
  schoolAdminSession: SchoolAdminAuthSession | null;
  activeSchoolAdminSchool: PublicSchoolInfo | null;
  refreshPublicPlatform: () => Promise<void>;
  lookupSchool: (identifier: string) => Promise<ApiResult<PublicSchoolInfo>>;
  registerSchool: (
    input: Partial<SchoolRegistrationInput>
  ) => Promise<ApiResult<PublicSchoolInfo>>;
  bootstrapSuperAdmin: (payload: {
    username: string;
    password: string;
    displayName?: string;
  }) => Promise<ApiResult<SuperAdminAuthSession>>;
  loginSuperAdmin: (payload: {
    username: string;
    password: string;
  }) => Promise<ApiResult<SuperAdminAuthSession>>;
  loginSuperAdminWithGoogle: (idToken: string) => Promise<ApiResult<SuperAdminAuthSession>>;
  logoutSuperAdmin: () => Promise<void>;
  loginSchoolAdmin: (payload: {
    schoolIdentifier: string;
    username: string;
    password: string;
  }) => Promise<ApiResult<{ session: SchoolAdminAuthSession; school: PublicSchoolInfo }>>;
  logoutSchoolAdmin: () => Promise<void>;
  syncSchoolAdminCredentials: (payload: {
    newUsername?: string;
    newPassword: string;
    newDisplayName?: string;
  }) => Promise<ApiResult<ManagedSchoolRecord>>;
  fetchSchoolProOverview: () => Promise<ApiResult<SchoolProOverviewPayload>>;
  submitProUpgradeRequest: (
    input: Partial<ProRequestSubmitInput>
  ) => Promise<ApiResult<{ request: ProUpgradeRequest; school: PublicSchoolInfo }>>;
  // Super Admin Pusat management actions
  fetchSuperAdminOverview: () => Promise<ApiResult<SuperAdminOverviewPayload>>;
  createSchoolDirect: (
    input: Partial<SchoolRegistrationInput>
  ) => Promise<ApiResult<ManagedSchoolRecord>>;
  updateSchoolStatus: (
    schoolId: string,
    payload: {
      status: SchoolApprovalStatus;
      rejectionReason?: string;
      notes?: string;
      maxStudents?: number;
    }
  ) => Promise<ApiResult<ManagedSchoolRecord>>;
  updateSchoolDetails: (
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
    }
  ) => Promise<ApiResult<ManagedSchoolRecord>>;
  resetSchoolAdminPassword: (
    schoolId: string,
    payload: {
      newUsername?: string;
      newPassword: string;
      newDisplayName?: string;
    }
  ) => Promise<ApiResult<ManagedSchoolRecord>>;
  deleteSchool: (schoolId: string) => Promise<ApiResult>;
  reviewProUpgradeRequest: (
    requestId: string,
    payload: {
      status: 'approved' | 'rejected';
      rejectionReason?: string;
      durationMonths?: number;
      maxStudents?: number;
    }
  ) => Promise<ApiResult<{ request: ProUpgradeRequest; school?: ManagedSchoolRecord }>>;
  downloadPlatformBackup: () => Promise<ApiResult<{ json: string; fileName: string }>>;
  updatePlatformSettings: (
    patch: Partial<PlatformSettings>
  ) => Promise<ApiResult<PlatformSettings>>;
  changeSuperAdminPassword: (payload: {
    currentPassword: string;
    newUsername?: string;
    newPassword: string;
    newDisplayName?: string;
  }) => Promise<ApiResult>;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

async function parseJsonSafe(res: Response): Promise<{ isJson: boolean; data: Record<string, unknown> }> {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('application/json')) {
    return { isJson: false, data: {} };
  }
  try {
    const parsed = (await res.json()) as Record<string, unknown>;
    return { isJson: true, data: parsed && typeof parsed === 'object' ? parsed : {} };
  } catch {
    return { isJson: false, data: {} };
  }
}

function readLocalSchoolsMirror(): PublicSchoolInfo[] {
  if (typeof window === 'undefined') return [DEFAULT_PUBLIC_SCHOOL];
  try {
    const raw = window.localStorage.getItem(PUBLIC_SCHOOLS_MIRROR_KEY);
    if (!raw) return [DEFAULT_PUBLIC_SCHOOL];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [DEFAULT_PUBLIC_SCHOOL];
    const valid = parsed.filter(
      (item): item is PublicSchoolInfo =>
        Boolean(item && typeof item === 'object' && typeof item.slug === 'string' && typeof item.id === 'string')
    );
    const hasDefault = valid.some((s) => s.slug === DEFAULT_PUBLIC_SCHOOL.slug);
    return hasDefault ? valid : [DEFAULT_PUBLIC_SCHOOL, ...valid];
  } catch {
    return [DEFAULT_PUBLIC_SCHOOL];
  }
}

function writeLocalSchoolsMirror(schools: PublicSchoolInfo[]): void {
  if (typeof window === 'undefined') return;
  try {
    const merged = new Map<string, PublicSchoolInfo>();
    merged.set(DEFAULT_PUBLIC_SCHOOL.slug, DEFAULT_PUBLIC_SCHOOL);
    for (const s of schools) {
      if (s && s.slug) {
        merged.set(s.slug, s);
      }
    }
    window.localStorage.setItem(
      PUBLIC_SCHOOLS_MIRROR_KEY,
      JSON.stringify(Array.from(merged.values()))
    );
  } catch {
    // ignore quota errors
  }
}

function matchSchoolInList(
  schools: PublicSchoolInfo[],
  identifier: string
): PublicSchoolInfo | null {
  const clean = identifier.trim();
  if (!clean) return null;
  const cleanLower = clean.toLowerCase();
  const cleanSlug = slugifySchoolName(clean);
  const digits = clean.replace(/\D/g, '');
  return (
    schools.find(
      (s) =>
        s.slug.toLowerCase() === cleanLower ||
        s.slug === cleanSlug ||
        s.id.toLowerCase() === cleanLower ||
        (digits.length >= 6 && s.npsn === digits)
    ) || null
  );
}

export function PlatformProvider({ children }: { children: React.ReactNode }) {
  const [route, setRoute] = useState<PlatformRoute>(() =>
    parsePlatformRoute(
      typeof window !== 'undefined' ? window.location.pathname : '/',
      typeof window !== 'undefined' ? window.location.search : '',
      typeof window !== 'undefined' ? window.location.hash : ''
    )
  );
  const [publicStatus, setPublicStatus] = useState<PlatformPublicStatus | null>(null);
  const [publicSchools, setPublicSchools] = useState<PublicSchoolInfo[]>(() =>
    readLocalSchoolsMirror()
  );
  const [loadingPlatform, setLoadingPlatform] = useState<boolean>(true);
  // Bearer tokens live strictly in memory (never written to localStorage/sessionStorage)
  const [superAdminSession, setSuperAdminSession] = useState<SuperAdminAuthSession | null>(null);
  const [schoolAdminSession, setSchoolAdminSession] = useState<SchoolAdminAuthSession | null>(null);
  const [activeSchoolAdminSchool, setActiveSchoolAdminSchool] = useState<PublicSchoolInfo | null>(
    null
  );

  const syncRouteFromWindow = useCallback(() => {
    if (typeof window === 'undefined') return;
    setRoute(
      parsePlatformRoute(
        window.location.pathname,
        window.location.search,
        window.location.hash
      )
    );
  }, []);

  useEffect(() => {
    window.addEventListener('popstate', syncRouteFromWindow);
    window.addEventListener('hashchange', syncRouteFromWindow);
    return () => {
      window.removeEventListener('popstate', syncRouteFromWindow);
      window.removeEventListener('hashchange', syncRouteFromWindow);
    };
  }, [syncRouteFromWindow]);

  // Apply Super Admin / Platform theme & font when viewing Gateway or Super Admin console
  useEffect(() => {
    const insideSchoolPortal = route.kind === 'school_portal' || Boolean(schoolAdminSession);
    if (insideSchoolPortal) return;
    const settings = publicStatus?.settings;
    const resolved = resolveEffectiveTheme(
      {
        mode: settings?.platformThemeMode,
        accent: settings?.platformThemeAccent,
        font: settings?.platformFontFamily,
        backgroundAnimation: settings?.platformBackgroundAnimation,
      },
      true
    );
    applyThemeAndFontToDocument(resolved);
  }, [
    route.kind,
    schoolAdminSession,
    publicStatus?.settings?.platformThemeMode,
    publicStatus?.settings?.platformThemeAccent,
    publicStatus?.settings?.platformFontFamily,
    publicStatus?.settings?.platformBackgroundAnimation,
  ]);

  const navigate = useCallback((path: string, options?: { replace?: boolean }) => {
    if (typeof window === 'undefined') return;
    const normalized = path.startsWith('/') ? path : `/${path}`;
    if (options?.replace) {
      window.history.replaceState({}, '', normalized);
    } else {
      window.history.pushState({}, '', normalized);
    }
    const url = new URL(normalized, window.location.origin);
    setRoute(parsePlatformRoute(url.pathname, url.search, url.hash));
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const refreshPublicPlatform = useCallback(async () => {
    try {
      const [statusRes, schoolsRes] = await Promise.all([
        fetch('/api/platform/status', { headers: { Accept: 'application/json' } }),
        fetch('/api/platform/schools/public', { headers: { Accept: 'application/json' } }),
      ]);
      if (statusRes.ok) {
        const { isJson, data: statusJson } = await parseJsonSafe(statusRes);
        if (isJson && statusJson.ok) {
          setPublicStatus({
            superAdminConfigured: Boolean(statusJson.superAdminConfigured),
            superAdminEnvManaged: Boolean(statusJson.superAdminEnvManaged),
            superAdminGoogleAuthEnabled:
              statusJson.superAdminGoogleAuthEnabled !== false,
            settings: statusJson.settings as PlatformSettings,
            stats: statusJson.stats as PlatformPublicStatus['stats'],
          });
        }
      }
      if (schoolsRes.ok) {
        const { isJson, data: schoolsJson } = await parseJsonSafe(schoolsRes);
        if (isJson && schoolsJson.ok && Array.isArray(schoolsJson.schools)) {
          const list = schoolsJson.schools as PublicSchoolInfo[];
          setPublicSchools(list);
          writeLocalSchoolsMirror(list);
        }
      }
    } catch {
      // Keep local mirror on transient offline/static host error
      setPublicSchools((prev) => (prev.length > 0 ? prev : readLocalSchoolsMirror()));
    } finally {
      setLoadingPlatform(false);
    }
  }, []);

  useEffect(() => {
    void refreshPublicPlatform();
  }, [refreshPublicPlatform]);

  const lookupSchool = useCallback(
    async (identifier: string): Promise<ApiResult<PublicSchoolInfo>> => {
      const clean = identifier.trim();
      if (!clean) {
        return { ok: false, error: 'Masukkan NPSN atau kode portal sekolah terlebih dahulu.' };
      }

      const fallbackFromMirror = (): PublicSchoolInfo | null => {
        const mirror = readLocalSchoolsMirror();
        return matchSchoolInList(mirror, clean) || matchSchoolInList([DEFAULT_PUBLIC_SCHOOL], clean);
      };

      try {
        const res = await fetch(
          `/api/platform/schools/lookup/${encodeURIComponent(clean)}`,
          { headers: { Accept: 'application/json' } }
        );
        const { isJson, data: json } = await parseJsonSafe(res);
        if (res.ok && isJson && json.ok && json.school) {
          const found = json.school as PublicSchoolInfo;
          if (found.status === 'approved') {
            writeLocalSchoolsMirror([...readLocalSchoolsMirror(), found]);
          }
          return { ok: true, data: found };
        }
        // Netlify resilience: if backend returned non-JSON (static SPA fallback) or cold-start 404
        // for a known approved/default school, resolve smoothly from local mirror/default school.
        const cached = fallbackFromMirror();
        if (cached && (!isJson || res.status === 404 || res.status >= 500)) {
          return { ok: true, data: cached };
        }
        return {
          ok: false,
          error: String(json.error || 'Sekolah tidak ditemukan.'),
        };
      } catch {
        const cached = fallbackFromMirror();
        if (cached) {
          return { ok: true, data: cached };
        }
        return { ok: false, error: 'Gagal menghubungi server pusat. Periksa koneksi Anda.' };
      }
    },
    []
  );

  const registerSchool = useCallback(
    async (input: Partial<SchoolRegistrationInput>): Promise<ApiResult<PublicSchoolInfo>> => {
      try {
        const res = await fetch('/api/platform/schools/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(input),
        });
        const { isJson, data: json } = await parseJsonSafe(res);
        if (!res.ok || !isJson || !json.ok || !json.school) {
          return {
            ok: false,
            error: String(json.error || 'Gagal mengirim pendaftaran sekolah.'),
          };
        }
        await refreshPublicPlatform();
        return { ok: true, data: json.school as PublicSchoolInfo };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat saat mendaftar.' };
      }
    },
    [refreshPublicPlatform]
  );

  const bootstrapSuperAdmin = useCallback(
    async (payload: {
      username: string;
      password: string;
      displayName?: string;
    }): Promise<ApiResult<SuperAdminAuthSession>> => {
      try {
        const res = await fetch('/api/platform/bootstrap', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(payload),
        });
        const { isJson, data: json } = await parseJsonSafe(res);
        if (!res.ok || !isJson || !json.ok || !json.session) {
          return {
            ok: false,
            error: String(json.error || 'Gagal mengaktifkan akun Super Admin Pusat.'),
          };
        }
        const sess = json.session as SuperAdminAuthSession;
        setSuperAdminSession(sess);
        await refreshPublicPlatform();
        return { ok: true, data: sess };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [refreshPublicPlatform]
  );

  const loginSuperAdmin = useCallback(
    async (payload: {
      username: string;
      password: string;
    }): Promise<ApiResult<SuperAdminAuthSession>> => {
      try {
        const res = await fetch('/api/platform/super-admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(payload),
        });
        const { isJson, data: json } = await parseJsonSafe(res);
        if (!res.ok || !isJson || !json.ok || !json.session) {
          return {
            ok: false,
            error: String(json.error || 'Gagal masuk sebagai Super Admin Pusat.'),
          };
        }
        const sess = json.session as SuperAdminAuthSession;
        setSuperAdminSession(sess);
        return { ok: true, data: sess };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    []
  );

  const loginSuperAdminWithGoogle = useCallback(
    async (idToken: string): Promise<ApiResult<SuperAdminAuthSession>> => {
      try {
        const res = await fetch('/api/platform/super-admin/google-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ idToken }),
        });
        const { isJson, data: json } = await parseJsonSafe(res);
        if (!res.ok || !isJson || !json.ok || !json.session) {
          return {
            ok: false,
            error: String(
              json.error ||
                'Akun Google tidak memiliki izin akses Super Admin Pusat atau verifikasi gagal.'
            ),
          };
        }
        const sess = json.session as SuperAdminAuthSession;
        setSuperAdminSession(sess);
        return { ok: true, data: sess };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat saat memverifikasi Akun Google.' };
      }
    },
    []
  );

  const logoutSuperAdmin = useCallback(async () => {
    const token = superAdminSession?.token;
    const usedGoogle = superAdminSession?.authProvider === 'google';
    setSuperAdminSession(null);
    if (token) {
      try {
        await fetch('/api/platform/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // ignore network error on logout
      }
    }
    if (usedGoogle) {
      await googleSignOut().catch(() => {
        // ignore firebase sign-out errors
      });
    }
  }, [superAdminSession?.authProvider, superAdminSession?.token]);

  const loginSchoolAdmin = useCallback(
    async (payload: {
      schoolIdentifier: string;
      username: string;
      password: string;
    }): Promise<ApiResult<{ session: SchoolAdminAuthSession; school: PublicSchoolInfo }>> => {
      try {
        const res = await fetch('/api/platform/school-admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(payload),
        });
        const { isJson, data: json } = await parseJsonSafe(res);
        if (!res.ok || !isJson || !json.ok || !json.session || !json.school) {
          return {
            ok: false,
            error: String(json.error || 'Gagal masuk sebagai Admin Sekolah.'),
          };
        }
        const sess = json.session as SchoolAdminAuthSession;
        const school = json.school as PublicSchoolInfo;
        setSchoolAdminSession(sess);
        setActiveSchoolAdminSchool(school);
        if (school.status === 'approved') {
          writeLocalSchoolsMirror([...readLocalSchoolsMirror(), school]);
        }
        return { ok: true, data: { session: sess, school } };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    []
  );

  const logoutSchoolAdmin = useCallback(async () => {
    const token = schoolAdminSession?.token;
    setSchoolAdminSession(null);
    setActiveSchoolAdminSchool(null);
    if (token) {
      try {
        await fetch('/api/platform/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // ignore
      }
    }
  }, [schoolAdminSession?.token]);

  const syncSchoolAdminCredentials = useCallback(
    async (payload: {
      newUsername?: string;
      newPassword: string;
      newDisplayName?: string;
    }): Promise<ApiResult<ManagedSchoolRecord>> => {
      if (!schoolAdminSession?.token) {
        return { ok: false, error: 'Sesi Admin Sekolah tidak aktif.' };
      }
      try {
        const res = await fetch('/api/platform/school-admin/credentials', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${schoolAdminSession.token}`,
          },
          body: JSON.stringify(payload),
        });
        const { isJson, data: json } = await parseJsonSafe(res);
        if (!res.ok || !isJson || !json.ok) {
          return {
            ok: false,
            error: String(json.error || 'Gagal menyinkronkan kredensial Admin Sekolah.'),
          };
        }
        const updated = json.school as ManagedSchoolRecord;
        setSchoolAdminSession((prev) =>
          prev
            ? {
                ...prev,
                username: updated.adminUsername,
                displayName: updated.adminDisplayName,
              }
            : null
        );
        return { ok: true, data: updated };
      } catch {
        return { ok: false, error: 'Gagal menyinkronkan kredensial ke server pusat.' };
      }
    },
    [schoolAdminSession?.token]
  );

  const fetchSchoolProOverview = useCallback(async (): Promise<
    ApiResult<SchoolProOverviewPayload>
  > => {
    if (!schoolAdminSession?.token) {
      return { ok: false, error: 'Sesi Admin Sekolah tidak aktif.' };
    }
    try {
      const res = await fetch('/api/platform/school-admin/pro', {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${schoolAdminSession.token}`,
        },
      });
      const { isJson, data: json } = await parseJsonSafe(res);
      if (res.status === 401) {
        setSchoolAdminSession(null);
        setActiveSchoolAdminSchool(null);
      }
      if (!res.ok || !isJson || !json.ok || !json.data) {
        return {
          ok: false,
          error: String(json.error || 'Gagal memuat informasi Mode Pro sekolah.'),
        };
      }
      const payload = json.data as SchoolProOverviewPayload;
      setActiveSchoolAdminSchool(payload.school);
      return { ok: true, data: payload };
    } catch {
      return { ok: false, error: 'Gagal menghubungi server pusat.' };
    }
  }, [schoolAdminSession?.token]);

  const submitProUpgradeRequest = useCallback(
    async (
      input: Partial<ProRequestSubmitInput>
    ): Promise<ApiResult<{ request: ProUpgradeRequest; school: PublicSchoolInfo }>> => {
      if (!schoolAdminSession?.token) {
        return { ok: false, error: 'Sesi Admin Sekolah tidak aktif.' };
      }
      try {
        const res = await fetch('/api/platform/school-admin/pro/request', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${schoolAdminSession.token}`,
          },
          body: JSON.stringify(input),
        });
        const { isJson, data: json } = await parseJsonSafe(res);
        if (res.status === 401) {
          setSchoolAdminSession(null);
          setActiveSchoolAdminSchool(null);
        }
        if (!res.ok || !isJson || !json.ok || !json.request || !json.school) {
          return {
            ok: false,
            error: String(json.error || 'Gagal mengirim permintaan akses Mode Pro.'),
          };
        }
        const school = json.school as PublicSchoolInfo;
        setActiveSchoolAdminSchool(school);
        await refreshPublicPlatform();
        return {
          ok: true,
          data: {
            request: json.request as ProUpgradeRequest,
            school,
          },
        };
      } catch {
        return { ok: false, error: 'Gagal mengirim bukti pembayaran ke server pusat.' };
      }
    },
    [refreshPublicPlatform, schoolAdminSession?.token]
  );

  const superAdminFetch = useCallback(
    async (
      url: string,
      init: RequestInit = {}
    ): Promise<{ ok: boolean; json: Record<string, unknown>; status: number }> => {
      if (!superAdminSession?.token) {
        return {
          ok: false,
          status: 401,
          json: { error: 'Sesi Super Admin Pusat belum aktif.' },
        };
      }
      const res = await fetch(url, {
        ...init,
        headers: {
          Accept: 'application/json',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(init.headers || {}),
          Authorization: `Bearer ${superAdminSession.token}`,
        },
      });
      const { isJson, data: json } = await parseJsonSafe(res);
      if (res.status === 401) {
        setSuperAdminSession(null);
      }
      return { ok: res.ok && isJson && Boolean(json.ok), json, status: res.status };
    },
    [superAdminSession?.token]
  );

  const fetchSuperAdminOverview = useCallback(async (): Promise<
    ApiResult<SuperAdminOverviewPayload>
  > => {
    try {
      const { ok, json } = await superAdminFetch('/api/platform/admin/overview');
      if (!ok || !json.overview) {
        return { ok: false, error: String(json.error || 'Gagal memuat data konsol pusat.') };
      }
      return { ok: true, data: json.overview as SuperAdminOverviewPayload };
    } catch {
      return { ok: false, error: 'Gagal memuat data dari server pusat.' };
    }
  }, [superAdminFetch]);

  const createSchoolDirect = useCallback(
    async (input: Partial<SchoolRegistrationInput>): Promise<ApiResult<ManagedSchoolRecord>> => {
      try {
        const { ok, json } = await superAdminFetch('/api/platform/admin/schools', {
          method: 'POST',
          body: JSON.stringify(input),
        });
        if (!ok || !json.school) {
          return { ok: false, error: String(json.error || 'Gagal menambahkan sekolah baru.') };
        }
        await refreshPublicPlatform();
        return { ok: true, data: json.school as ManagedSchoolRecord };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [refreshPublicPlatform, superAdminFetch]
  );

  const updateSchoolStatus = useCallback(
    async (
      schoolId: string,
      payload: {
        status: SchoolApprovalStatus;
        rejectionReason?: string;
        notes?: string;
        maxStudents?: number;
      }
    ): Promise<ApiResult<ManagedSchoolRecord>> => {
      try {
        const { ok, json } = await superAdminFetch(
          `/api/platform/admin/schools/${encodeURIComponent(schoolId)}/status`,
          {
            method: 'PATCH',
            body: JSON.stringify(payload),
          }
        );
        if (!ok || !json.school) {
          return { ok: false, error: String(json.error || 'Gagal memperbarui status sekolah.') };
        }
        await refreshPublicPlatform();
        return { ok: true, data: json.school as ManagedSchoolRecord };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [refreshPublicPlatform, superAdminFetch]
  );

  const updateSchoolDetails = useCallback(
    async (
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
      }
    ): Promise<ApiResult<ManagedSchoolRecord>> => {
      try {
        const { ok, json } = await superAdminFetch(
          `/api/platform/admin/schools/${encodeURIComponent(schoolId)}`,
          {
            method: 'PATCH',
            body: JSON.stringify(patch),
          }
        );
        if (!ok || !json.school) {
          return { ok: false, error: String(json.error || 'Gagal memperbarui profil sekolah.') };
        }
        await refreshPublicPlatform();
        return { ok: true, data: json.school as ManagedSchoolRecord };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [refreshPublicPlatform, superAdminFetch]
  );

  const resetSchoolAdminPassword = useCallback(
    async (
      schoolId: string,
      payload: { newUsername?: string; newPassword: string; newDisplayName?: string }
    ): Promise<ApiResult<ManagedSchoolRecord>> => {
      try {
        const { ok, json } = await superAdminFetch(
          `/api/platform/admin/schools/${encodeURIComponent(schoolId)}/reset-password`,
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        );
        if (!ok || !json.school) {
          return {
            ok: false,
            error: String(json.error || 'Gagal mengatur ulang password Admin Sekolah.'),
          };
        }
        return { ok: true, data: json.school as ManagedSchoolRecord };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [superAdminFetch]
  );

  const deleteSchool = useCallback(
    async (schoolId: string): Promise<ApiResult> => {
      try {
        const { ok, json } = await superAdminFetch(
          `/api/platform/admin/schools/${encodeURIComponent(schoolId)}`,
          { method: 'DELETE' }
        );
        if (!ok) {
          return { ok: false, error: String(json.error || 'Gagal menghapus data sekolah.') };
        }
        await refreshPublicPlatform();
        return { ok: true };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [refreshPublicPlatform, superAdminFetch]
  );

  const reviewProUpgradeRequest = useCallback(
    async (
      requestId: string,
      payload: {
        status: 'approved' | 'rejected';
        rejectionReason?: string;
        durationMonths?: number;
        maxStudents?: number;
      }
    ): Promise<ApiResult<{ request: ProUpgradeRequest; school?: ManagedSchoolRecord }>> => {
      try {
        const { ok, json } = await superAdminFetch(
          `/api/platform/admin/pro-requests/${encodeURIComponent(requestId)}`,
          {
            method: 'PATCH',
            body: JSON.stringify(payload),
          }
        );
        if (!ok || !json.request) {
          return {
            ok: false,
            error: String(json.error || 'Gagal memproses konfirmasi Mode Pro.'),
          };
        }
        await refreshPublicPlatform();
        return {
          ok: true,
          data: {
            request: json.request as ProUpgradeRequest,
            school: json.school as ManagedSchoolRecord | undefined,
          },
        };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [refreshPublicPlatform, superAdminFetch]
  );

  const downloadPlatformBackup = useCallback(async (): Promise<
    ApiResult<{ json: string; fileName: string }>
  > => {
    if (!superAdminSession?.token) {
      return { ok: false, error: 'Sesi Super Admin Pusat belum aktif.' };
    }
    try {
      const res = await fetch('/api/platform/admin/backup', {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${superAdminSession.token}`,
        },
      });
      if (res.status === 401) {
        setSuperAdminSession(null);
        return { ok: false, error: 'Sesi Super Admin Pusat berakhir. Silakan masuk kembali.' };
      }
      if (!res.ok) {
        return { ok: false, error: 'Gagal mengunduh cadangan data pusat.' };
      }
      const text = await res.text();
      const dateStamp = new Date().toISOString().slice(0, 10);
      return {
        ok: true,
        data: {
          json: text,
          fileName: `cerdasexam-platform-backup-${dateStamp}.json`,
        },
      };
    } catch {
      return { ok: false, error: 'Gagal mengunduh cadangan data pusat.' };
    }
  }, [superAdminSession?.token]);

  const updatePlatformSettings = useCallback(
    async (patch: Partial<PlatformSettings>): Promise<ApiResult<PlatformSettings>> => {
      try {
        const { ok, json } = await superAdminFetch('/api/platform/admin/settings', {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
        if (!ok || !json.settings) {
          return { ok: false, error: String(json.error || 'Gagal menyimpan pengaturan pusat.') };
        }
        await refreshPublicPlatform();
        return { ok: true, data: json.settings as PlatformSettings };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [refreshPublicPlatform, superAdminFetch]
  );

  const changeSuperAdminPassword = useCallback(
    async (payload: {
      currentPassword: string;
      newUsername?: string;
      newPassword: string;
      newDisplayName?: string;
    }): Promise<ApiResult> => {
      try {
        const { ok, json } = await superAdminFetch('/api/platform/admin/change-password', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (!ok) {
          return {
            ok: false,
            error: String(json.error || 'Gagal memperbarui kredensial Super Admin Pusat.'),
          };
        }
        if (payload.newUsername || payload.newDisplayName) {
          setSuperAdminSession((prev) =>
            prev
              ? {
                  ...prev,
                  username: payload.newUsername?.trim().toLowerCase() || prev.username,
                  displayName: payload.newDisplayName?.trim() || prev.displayName,
                }
              : null
          );
        }
        return { ok: true };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [superAdminFetch]
  );

  return (
    <PlatformContext.Provider
      value={{
        route,
        navigate,
        publicStatus,
        publicSchools,
        loadingPlatform,
        superAdminSession,
        schoolAdminSession,
        activeSchoolAdminSchool,
        refreshPublicPlatform,
        lookupSchool,
        registerSchool,
        bootstrapSuperAdmin,
        loginSuperAdmin,
        loginSuperAdminWithGoogle,
        logoutSuperAdmin,
        loginSchoolAdmin,
        logoutSchoolAdmin,
        syncSchoolAdminCredentials,
        fetchSchoolProOverview,
        submitProUpgradeRequest,
        fetchSuperAdminOverview,
        createSchoolDirect,
        updateSchoolStatus,
        updateSchoolDetails,
        resetSchoolAdminPassword,
        deleteSchool,
        reviewProUpgradeRequest,
        downloadPlatformBackup,
        updatePlatformSettings,
        changeSuperAdminPassword,
      }}
    >
      {children}
    </PlatformContext.Provider>
  );
}

export function usePlatform(): PlatformContextValue {
  const ctx = useContext(PlatformContext);
  if (!ctx) {
    throw new Error('usePlatform must be used within PlatformProvider');
  }
  return ctx;
}
