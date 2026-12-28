import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import type {
  DataCleanupRequestPayload,
  DataCleanupResultPayload,
  DataMonitorQuotaLimits,
  DataMonitorSnapshot,
  DataRetentionPolicy,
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
  SchoolSupportChatPayload,
  SuperAdminAuthSession,
  SuperAdminOverviewPayload,
  SuperAdminSupportInboxPayload,
  SupportChatMessage,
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
import {
  PLATFORM_LIVE_CHANNEL_ID,
  subscribeToLiveExamEvents,
} from '../utils/realtimeSync';
import { onAuthStateChanged } from 'firebase/auth';
import { firebaseAuth, googleSignOut } from '../lib/firebase';
import {
  emitFirestoreSyncSignal,
  subscribeToGlobalSyncSignal,
} from '../services/hybridSyncClient';
import { getOrCreateDeviceSessionId } from '../utils/hybridSync';
import { speakLoginWelcome } from '../utils/audioAlert';

const PUBLIC_SCHOOLS_MIRROR_KEY = 'cerdasexam_platform_schools_mirror_v1';
const PLATFORM_BROADCAST_CHANNEL = 'cerdasexam_platform_sync_v1';
// Non-sensitive flag only (never stores tokens) indicating Google Master Admin did not explicitly sign out
const SA_GOOGLE_ACTIVE_FLAG_KEY = 'cerdasexam_sa_google_active_v1';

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
  platformSyncTick: number;
  supportChatSyncTick: number;
  superAdminSession: SuperAdminAuthSession | null;
  superAdminLoggingOut: boolean;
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
  loginSuperAdminWithGoogle: (
    idToken: string,
    options?: { silent?: boolean }
  ) => Promise<ApiResult<SuperAdminAuthSession>>;
  logoutSuperAdmin: () => Promise<void>;
  loginSchoolAdmin: (payload: {
    schoolIdentifier: string;
    username: string;
    password: string;
  }) => Promise<ApiResult<{ session: SchoolAdminAuthSession; school: PublicSchoolInfo }>>;
  recoverSchoolAdminPassword: (payload: {
    username: string;
    npsn: string;
    newPassword: string;
  }) => Promise<ApiResult<{ schoolName: string; username: string; npsn: string }>>;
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
  deleteProUpgradeRequest: (requestId: string) => Promise<ApiResult>;
  reviewProUpgradeRequest: (
    requestId: string,
    payload: {
      status: 'approved' | 'rejected' | 'cancelled';
      rejectionReason?: string;
      cancelReason?: string;
      durationMonths?: number;
      maxStudents?: number;
    }
  ) => Promise<
    ApiResult<{
      request: ProUpgradeRequest;
      school?: ManagedSchoolRecord;
      supportMessage?: SupportChatMessage;
    }>
  >;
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
  // Realtime Support Chat ("Hubungi Developer" <-> "Pengaduan Pelanggan")
  fetchSchoolSupportChat: () => Promise<ApiResult<SchoolSupportChatPayload>>;
  sendSchoolSupportMessage: (
    body: string
  ) => Promise<ApiResult<{ message: SupportChatMessage; chat: SchoolSupportChatPayload }>>;
  markSchoolSupportRead: () => Promise<ApiResult>;
  deleteSchoolSupportMessage: (
    messageId: string,
    mode: 'self' | 'everyone'
  ) => Promise<ApiResult<SchoolSupportChatPayload>>;
  clearSchoolSupportMessages: (
    mode: 'self' | 'sent'
  ) => Promise<ApiResult<{ deletedCount: number; chat: SchoolSupportChatPayload }>>;
  fetchSuperAdminSupportInbox: () => Promise<ApiResult<SuperAdminSupportInboxPayload>>;
  sendSuperAdminSupportMessage: (
    schoolId: string,
    body: string
  ) => Promise<ApiResult<{ message: SupportChatMessage; inbox: SuperAdminSupportInboxPayload }>>;
  markSuperAdminSupportRead: (schoolId: string) => Promise<ApiResult>;
  deleteSuperAdminSupportMessage: (
    schoolId: string,
    messageId: string,
    mode: 'self' | 'everyone'
  ) => Promise<ApiResult<SuperAdminSupportInboxPayload>>;
  clearSuperAdminSupportMessages: (
    schoolId: string,
    mode: 'self' | 'sent' | 'everyone'
  ) => Promise<ApiResult<{ deletedCount: number; inbox: SuperAdminSupportInboxPayload }>>;
  // Super Admin Pantau Data (Quota & Storage Monitor + Selective Reset + Auto Cleanup Policy)
  fetchDataMonitorSnapshot: () => Promise<ApiResult<DataMonitorSnapshot>>;
  runSelectiveDataCleanup: (
    payload: DataCleanupRequestPayload
  ) => Promise<ApiResult<DataCleanupResultPayload>>;
  updateDataMonitorPolicy: (payload: {
    retentionPolicy?: Partial<DataRetentionPolicy>;
    limits?: Partial<DataMonitorQuotaLimits>;
  }) => Promise<ApiResult<DataMonitorSnapshot>>;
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
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(PUBLIC_SCHOOLS_MIRROR_KEY);
    if (raw === null) return [DEFAULT_PUBLIC_SCHOOL];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PublicSchoolInfo =>
        Boolean(item && typeof item === 'object' && typeof item.slug === 'string' && typeof item.id === 'string')
    );
  } catch {
    return [];
  }
}

function writeLocalSchoolsMirror(schools: PublicSchoolInfo[]): void {
  if (typeof window === 'undefined') return;
  try {
    const merged = new Map<string, PublicSchoolInfo>();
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
  const [platformSyncTick, setPlatformSyncTick] = useState<number>(0);
  const [supportChatSyncTick, setSupportChatSyncTick] = useState<number>(0);
  // Bearer tokens live strictly in memory (never written to localStorage/sessionStorage)
  const [superAdminSession, setSuperAdminSession] = useState<SuperAdminAuthSession | null>(null);
  const [superAdminLoggingOut, setSuperAdminLoggingOut] = useState<boolean>(false);
  const [schoolAdminSession, setSchoolAdminSession] = useState<SchoolAdminAuthSession | null>(null);
  const [activeSchoolAdminSchool, setActiveSchoolAdminSchool] = useState<PublicSchoolInfo | null>(
    null
  );

  const notifyLocalPlatformTabs = useCallback((reason: string, type: 'platform_updated' | 'support_chat_updated' = 'platform_updated') => {
    // Emit lightweight Firestore `sync_signals/global` strictly after server mutation succeeded
    void emitFirestoreSyncSignal(getOrCreateDeviceSessionId());

    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
    try {
      const bc = new BroadcastChannel(PLATFORM_BROADCAST_CHANNEL);
      bc.postMessage({ type, reason, ts: Date.now() });
      bc.close();
    } catch {
      // Ignore unsupported BroadcastChannel contexts
    }
  }, []);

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
    const insideSchoolPortal =
      route.kind === 'school_portal' ||
      (route.kind !== 'super_admin' && Boolean(schoolAdminSession));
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
        fetch('/api/platform/status', {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        }),
        fetch('/api/platform/schools/public', {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        }),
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
          setActiveSchoolAdminSchool((prev) => {
            if (!prev) return prev;
            const latest = list.find((s) => s.id === prev.id);
            return latest || prev;
          });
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

  // Real-time platform sync across Express SSE, Netlify Blobs delta polling, and same-browser tabs
  useEffect(() => {
    let lastRefreshAt = 0;
    let lastChatTickAt = 0;
    const triggerLiveRefresh = () => {
      const now = Date.now();
      if (now - lastRefreshAt < 400) return;
      lastRefreshAt = now;
      void refreshPublicPlatform();
      setPlatformSyncTick((prev) => prev + 1);
    };
    const triggerChatRefresh = () => {
      const now = Date.now();
      if (now - lastChatTickAt < 250) return;
      lastChatTickAt = now;
      setSupportChatSyncTick((prev) => prev + 1);
    };

    const unsubscribeLive = subscribeToLiveExamEvents({
      schoolId: PLATFORM_LIVE_CHANNEL_ID,
      onEvent: (evt) => {
        if (evt.kind === 'support_chat_updated' || evt.platformChange === 'support_chat_updated') {
          triggerChatRefresh();
          return;
        }
        if (evt.kind === 'platform_updated') {
          triggerLiveRefresh();
        }
      },
    });

    // Listen to lightweight Firestore `sync_signals/global` for instant multi-device refresh
    const unsubscribeGlobalSignal = subscribeToGlobalSyncSignal({
      localDeviceId: getOrCreateDeviceSessionId(),
      onRemoteUpdate: () => {
        triggerLiveRefresh();
        triggerChatRefresh();
      },
    });

    let bc: BroadcastChannel | null = null;
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(PLATFORM_BROADCAST_CHANNEL);
        bc.onmessage = (msg) => {
          if (msg.data && typeof msg.data === 'object') {
            if (msg.data.type === 'support_chat_updated') {
              triggerChatRefresh();
            } else if (msg.data.type === 'platform_updated') {
              triggerLiveRefresh();
            }
          }
        };
      } catch {
        bc = null;
      }
    }

    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void refreshPublicPlatform();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleVisibilityOrFocus);
      window.addEventListener('online', handleVisibilityOrFocus);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    }

    return () => {
      unsubscribeLive();
      unsubscribeGlobalSignal();
      if (bc) {
        try {
          bc.close();
        } catch {
          // ignore
        }
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleVisibilityOrFocus);
        window.removeEventListener('online', handleVisibilityOrFocus);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      }
    };
  }, [refreshPublicPlatform]);

  const lookupSchool = useCallback(
    async (identifier: string): Promise<ApiResult<PublicSchoolInfo>> => {
      const clean = identifier.trim();
      if (!clean) {
        return { ok: false, error: 'Masukkan NPSN atau kode portal sekolah terlebih dahulu.' };
      }

      const fallbackFromMirror = (): PublicSchoolInfo | null => {
        const mirror = readLocalSchoolsMirror();
        return matchSchoolInList(mirror, clean);
      };

      try {
        const res = await fetch(
          `/api/platform/schools/lookup/${encodeURIComponent(clean)}`,
          { headers: { Accept: 'application/json' }, cache: 'no-store' }
        );
        const { isJson, data: json } = await parseJsonSafe(res);
        if (res.ok && isJson && json.ok && json.school) {
          const found = json.school as PublicSchoolInfo;
          if (found.status === 'approved') {
            writeLocalSchoolsMirror([...readLocalSchoolsMirror(), found]);
          }
          return { ok: true, data: found };
        }
        // Only fall back to local mirror when backend is unreachable or returned non-JSON/5xx
        // (never resurrect a school that the server authoritatively returned 404 JSON for!)
        const cached = fallbackFromMirror();
        if (cached && (!isJson || res.status >= 500)) {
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
        speakLoginWelcome({ role: 'super_admin', displayName: sess.displayName });
        return { ok: true, data: sess };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    []
  );

  const loginSuperAdminWithGoogle = useCallback(
    async (
      idToken: string,
      options?: { silent?: boolean }
    ): Promise<ApiResult<SuperAdminAuthSession>> => {
      try {
        const res = await fetch('/api/platform/super-admin/google-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ idToken }),
          cache: 'no-store',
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
        try {
          window.sessionStorage.setItem(SA_GOOGLE_ACTIVE_FLAG_KEY, '1');
        } catch {
          // ignore storage errors
        }
        if (!options?.silent) {
          speakLoginWelcome({ role: 'super_admin', displayName: sess.displayName });
        }
        return { ok: true, data: sess };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat saat memverifikasi Akun Google.' };
      }
    },
    []
  );

  // If browser reloads on /super-admin while Google Master Admin is still signed in (and did not click logout),
  // seamlessly re-verify their Firebase Google ID token on the server without storing any bearer token in storage.
  useEffect(() => {
    if (route.kind !== 'super_admin' || superAdminSession) return;
    let shouldRestore = false;
    try {
      shouldRestore = window.sessionStorage.getItem(SA_GOOGLE_ACTIVE_FLAG_KEY) === '1';
    } catch {
      shouldRestore = false;
    }
    if (!shouldRestore) return;

    let cancelled = false;
    const unsubscribe = onAuthStateChanged(firebaseAuth, (user) => {
      if (cancelled || !user) return;
      void user
        .getIdToken(false)
        .then((idToken) => {
          if (cancelled || !idToken) return;
          return loginSuperAdminWithGoogle(idToken, { silent: true });
        })
        .catch(() => {
          // Stay on Google login screen if silent re-auth fails
        });
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [loginSuperAdminWithGoogle, route.kind, superAdminSession]);

  const logoutSuperAdmin = useCallback(async () => {
    if (superAdminLoggingOut) return;
    setSuperAdminLoggingOut(true);
    const token = superAdminSession?.token;
    const usedGoogle = superAdminSession?.authProvider === 'google';
    try {
      window.sessionStorage.removeItem(SA_GOOGLE_ACTIVE_FLAG_KEY);
    } catch {
      // ignore
    }

    const revokeWork = (async () => {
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
    })();

    const minVisualDelay = new Promise<void>((resolve) => {
      window.setTimeout(resolve, 900);
    });

    await Promise.all([revokeWork, minVisualDelay]);
    setSuperAdminSession(null);
    window.setTimeout(() => {
      setSuperAdminLoggingOut(false);
    }, 180);
  }, [superAdminLoggingOut, superAdminSession?.authProvider, superAdminSession?.token]);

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
        speakLoginWelcome({
          role: 'school_admin',
          displayName: sess.displayName,
          schoolName: school.schoolName,
        });
        return { ok: true, data: { session: sess, school } };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    []
  );

  const recoverSchoolAdminPassword = useCallback(
    async (payload: {
      username: string;
      npsn: string;
      newPassword: string;
    }): Promise<ApiResult<{ schoolName: string; username: string; npsn: string }>> => {
      try {
        const res = await fetch('/api/platform/school-admin/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(payload),
          cache: 'no-store',
        });
        const { isJson, data: json } = await parseJsonSafe(res);
        if (!res.ok || !isJson || !json.ok) {
          return {
            ok: false,
            error: String(json.error || 'Gagal memulihkan password Admin Sekolah.'),
          };
        }
        return {
          ok: true,
          data: {
            schoolName: String(json.schoolName || ''),
            username: String(json.username || payload.username),
            npsn: String(json.npsn || payload.npsn),
          },
        };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat. Periksa koneksi Anda.' };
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

  const refreshGoogleSuperAdminSession = useCallback(async (): Promise<SuperAdminAuthSession | null> => {
    try {
      const user = firebaseAuth.currentUser;
      if (!user) return null;
      const freshIdToken = await user.getIdToken(true);
      if (!freshIdToken) return null;
      const res = await fetch('/api/platform/super-admin/google-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ idToken: freshIdToken }),
        cache: 'no-store',
      });
      const { isJson, data: json } = await parseJsonSafe(res);
      if (res.ok && isJson && json.ok && json.session) {
        const renewed = json.session as SuperAdminAuthSession;
        setSuperAdminSession(renewed);
        return renewed;
      }
    } catch {
      // Silent fallback to normal 401 handling
    }
    return null;
  }, []);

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
      const performRequest = async (bearerToken: string) => {
        const res = await fetch(url, {
          ...init,
          cache: 'no-store',
          headers: {
            Accept: 'application/json',
            ...(init.body ? { 'Content-Type': 'application/json' } : {}),
            ...(init.headers || {}),
            Authorization: `Bearer ${bearerToken}`,
          },
        });
        const { isJson, data: json } = await parseJsonSafe(res);
        return { res, isJson, json };
      };

      let attempt = await performRequest(superAdminSession.token);
      if (attempt.res.status === 401 && superAdminSession.authProvider === 'google') {
        const renewed = await refreshGoogleSuperAdminSession();
        if (renewed?.token) {
          attempt = await performRequest(renewed.token);
        }
      }
      if (attempt.res.status === 401) {
        setSuperAdminSession(null);
      }
      return {
        ok: attempt.res.ok && attempt.isJson && Boolean(attempt.json.ok),
        json: attempt.json,
        status: attempt.res.status,
      };
    },
    [refreshGoogleSuperAdminSession, superAdminSession?.authProvider, superAdminSession?.token]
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
        notifyLocalPlatformTabs('school_deleted', 'platform_updated');
        notifyLocalPlatformTabs('support_chat_updated', 'support_chat_updated');
        setSupportChatSyncTick((prev) => prev + 1);
        await refreshPublicPlatform();
        return { ok: true };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [notifyLocalPlatformTabs, refreshPublicPlatform, superAdminFetch]
  );

  const deleteProUpgradeRequest = useCallback(
    async (requestId: string): Promise<ApiResult> => {
      try {
        const { ok, json } = await superAdminFetch(
          `/api/platform/admin/pro-requests/${encodeURIComponent(requestId)}`,
          { method: 'DELETE' }
        );
        if (!ok) {
          return {
            ok: false,
            error: String(json.error || 'Gagal menghapus data pengajuan Mode Pro.'),
          };
        }
        notifyLocalPlatformTabs('pro_request_deleted', 'platform_updated');
        await refreshPublicPlatform();
        return { ok: true };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [notifyLocalPlatformTabs, refreshPublicPlatform, superAdminFetch]
  );

  const reviewProUpgradeRequest = useCallback(
    async (
      requestId: string,
      payload: {
        status: 'approved' | 'rejected' | 'cancelled';
        rejectionReason?: string;
        cancelReason?: string;
        durationMonths?: number;
        maxStudents?: number;
      }
    ): Promise<
      ApiResult<{
        request: ProUpgradeRequest;
        school?: ManagedSchoolRecord;
        supportMessage?: SupportChatMessage;
      }>
    > => {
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
        notifyLocalPlatformTabs('pro_request_reviewed', 'platform_updated');
        if (json.supportMessage) {
          notifyLocalPlatformTabs('support_chat_updated', 'support_chat_updated');
          setSupportChatSyncTick((prev) => prev + 1);
        }
        await refreshPublicPlatform();
        return {
          ok: true,
          data: {
            request: json.request as ProUpgradeRequest,
            school: json.school as ManagedSchoolRecord | undefined,
            supportMessage: json.supportMessage as SupportChatMessage | undefined,
          },
        };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [notifyLocalPlatformTabs, refreshPublicPlatform, superAdminFetch]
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
        const savedSettings = json.settings as PlatformSettings;
        setPublicStatus((prev) =>
          prev
            ? { ...prev, settings: savedSettings }
            : prev
        );
        notifyLocalPlatformTabs('platform_settings_updated');
        void refreshPublicPlatform();
        return { ok: true, data: savedSettings };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [notifyLocalPlatformTabs, refreshPublicPlatform, superAdminFetch]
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

  const fetchSchoolSupportChat = useCallback(async (): Promise<
    ApiResult<SchoolSupportChatPayload>
  > => {
    if (!schoolAdminSession?.token) {
      return { ok: false, error: 'Sesi Admin Sekolah tidak aktif.' };
    }
    try {
      const res = await fetch('/api/platform/school-admin/support-chat', {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${schoolAdminSession.token}`,
        },
        cache: 'no-store',
      });
      const { isJson, data: json } = await parseJsonSafe(res);
      if (res.status === 401) {
        setSchoolAdminSession(null);
        setActiveSchoolAdminSchool(null);
      }
      if (!res.ok || !isJson || !json.ok || !json.data) {
        return { ok: false, error: String(json.error || 'Gagal memuat pesan dukungan.') };
      }
      return { ok: true, data: json.data as SchoolSupportChatPayload };
    } catch {
      return { ok: false, error: 'Gagal menghubungi server pusat.' };
    }
  }, [schoolAdminSession?.token]);

  const sendSchoolSupportMessage = useCallback(
    async (
      body: string
    ): Promise<ApiResult<{ message: SupportChatMessage; chat: SchoolSupportChatPayload }>> => {
      if (!schoolAdminSession?.token) {
        return { ok: false, error: 'Sesi Admin Sekolah tidak aktif.' };
      }
      try {
        const res = await fetch('/api/platform/school-admin/support-chat/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${schoolAdminSession.token}`,
          },
          body: JSON.stringify({ body }),
          cache: 'no-store',
        });
        const { isJson, data: json } = await parseJsonSafe(res);
        if (res.status === 401) {
          setSchoolAdminSession(null);
          setActiveSchoolAdminSchool(null);
        }
        if (!res.ok || !isJson || !json.ok || !json.message || !json.data) {
          return { ok: false, error: String(json.error || 'Gagal mengirim pesan.') };
        }
        notifyLocalPlatformTabs('support_chat_updated', 'support_chat_updated');
        setSupportChatSyncTick((prev) => prev + 1);
        return {
          ok: true,
          data: {
            message: json.message as SupportChatMessage,
            chat: json.data as SchoolSupportChatPayload,
          },
        };
      } catch {
        return { ok: false, error: 'Gagal mengirim pesan ke server pusat.' };
      }
    },
    [notifyLocalPlatformTabs, schoolAdminSession?.token]
  );

  const markSchoolSupportRead = useCallback(async (): Promise<ApiResult> => {
    if (!schoolAdminSession?.token) return { ok: false, error: 'Sesi Admin Sekolah tidak aktif.' };
    try {
      const res = await fetch('/api/platform/school-admin/support-chat/read', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${schoolAdminSession.token}`,
        },
        cache: 'no-store',
      });
      const { isJson, data: json } = await parseJsonSafe(res);
      if (!res.ok || !isJson || !json.ok) {
        return { ok: false, error: String(json.error || 'Gagal menandai pesan telah dibaca.') };
      }
      notifyLocalPlatformTabs('support_chat_updated', 'support_chat_updated');
      setSupportChatSyncTick((prev) => prev + 1);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Gagal menghubungi server pusat.' };
    }
  }, [notifyLocalPlatformTabs, schoolAdminSession?.token]);

  const fetchSuperAdminSupportInbox = useCallback(async (): Promise<
    ApiResult<SuperAdminSupportInboxPayload>
  > => {
    try {
      const { ok, json } = await superAdminFetch('/api/platform/admin/support-chat');
      if (!ok || !json.data) {
        return { ok: false, error: String(json.error || 'Gagal memuat daftar pengaduan.') };
      }
      return { ok: true, data: json.data as SuperAdminSupportInboxPayload };
    } catch {
      return { ok: false, error: 'Gagal menghubungi server pusat.' };
    }
  }, [superAdminFetch]);

  const sendSuperAdminSupportMessage = useCallback(
    async (
      schoolId: string,
      body: string
    ): Promise<ApiResult<{ message: SupportChatMessage; inbox: SuperAdminSupportInboxPayload }>> => {
      try {
        const { ok, json } = await superAdminFetch(
          `/api/platform/admin/support-chat/${encodeURIComponent(schoolId)}/messages`,
          {
            method: 'POST',
            body: JSON.stringify({ body }),
          }
        );
        if (!ok || !json.message || !json.data) {
          return { ok: false, error: String(json.error || 'Gagal mengirim balasan.') };
        }
        notifyLocalPlatformTabs('support_chat_updated', 'support_chat_updated');
        setSupportChatSyncTick((prev) => prev + 1);
        return {
          ok: true,
          data: {
            message: json.message as SupportChatMessage,
            inbox: json.data as SuperAdminSupportInboxPayload,
          },
        };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [notifyLocalPlatformTabs, superAdminFetch]
  );

  const markSuperAdminSupportRead = useCallback(
    async (schoolId: string): Promise<ApiResult> => {
      try {
        const { ok, json } = await superAdminFetch(
          `/api/platform/admin/support-chat/${encodeURIComponent(schoolId)}/read`,
          { method: 'POST' }
        );
        if (!ok) {
          return { ok: false, error: String(json.error || 'Gagal menandai pesan telah dibaca.') };
        }
        notifyLocalPlatformTabs('support_chat_updated', 'support_chat_updated');
        setSupportChatSyncTick((prev) => prev + 1);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [notifyLocalPlatformTabs, superAdminFetch]
  );

  const deleteSchoolSupportMessage = useCallback(
    async (
      messageId: string,
      mode: 'self' | 'everyone'
    ): Promise<ApiResult<SchoolSupportChatPayload>> => {
      if (!schoolAdminSession?.token) {
        return { ok: false, error: 'Sesi Admin Sekolah tidak aktif.' };
      }
      try {
        const res = await fetch(
          `/api/platform/school-admin/support-chat/messages/${encodeURIComponent(messageId)}?mode=${encodeURIComponent(mode)}`,
          {
            method: 'DELETE',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              Authorization: `Bearer ${schoolAdminSession.token}`,
            },
            body: JSON.stringify({ mode }),
            cache: 'no-store',
          }
        );
        const { isJson, data: json } = await parseJsonSafe(res);
        if (res.status === 401) {
          setSchoolAdminSession(null);
          setActiveSchoolAdminSchool(null);
        }
        if (!res.ok || !isJson || !json.ok || !json.data) {
          return { ok: false, error: String(json.error || 'Gagal menghapus pesan.') };
        }
        notifyLocalPlatformTabs('support_chat_updated', 'support_chat_updated');
        setSupportChatSyncTick((prev) => prev + 1);
        return { ok: true, data: json.data as SchoolSupportChatPayload };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [notifyLocalPlatformTabs, schoolAdminSession?.token]
  );

  const clearSchoolSupportMessages = useCallback(
    async (
      mode: 'self' | 'sent'
    ): Promise<ApiResult<{ deletedCount: number; chat: SchoolSupportChatPayload }>> => {
      if (!schoolAdminSession?.token) {
        return { ok: false, error: 'Sesi Admin Sekolah tidak aktif.' };
      }
      try {
        const res = await fetch(
          `/api/platform/school-admin/support-chat/messages?mode=${encodeURIComponent(mode)}`,
          {
            method: 'DELETE',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              Authorization: `Bearer ${schoolAdminSession.token}`,
            },
            body: JSON.stringify({ mode }),
            cache: 'no-store',
          }
        );
        const { isJson, data: json } = await parseJsonSafe(res);
        if (res.status === 401) {
          setSchoolAdminSession(null);
          setActiveSchoolAdminSchool(null);
        }
        if (!res.ok || !isJson || !json.ok || !json.data) {
          return { ok: false, error: String(json.error || 'Gagal menghapus pesan.') };
        }
        notifyLocalPlatformTabs('support_chat_updated', 'support_chat_updated');
        setSupportChatSyncTick((prev) => prev + 1);
        return {
          ok: true,
          data: {
            deletedCount: Number(json.deletedCount || 0),
            chat: json.data as SchoolSupportChatPayload,
          },
        };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [notifyLocalPlatformTabs, schoolAdminSession?.token]
  );

  const deleteSuperAdminSupportMessage = useCallback(
    async (
      schoolId: string,
      messageId: string,
      mode: 'self' | 'everyone'
    ): Promise<ApiResult<SuperAdminSupportInboxPayload>> => {
      try {
        const { ok, json } = await superAdminFetch(
          `/api/platform/admin/support-chat/${encodeURIComponent(schoolId)}/messages/${encodeURIComponent(messageId)}?mode=${encodeURIComponent(mode)}`,
          {
            method: 'DELETE',
            body: JSON.stringify({ mode }),
          }
        );
        if (!ok || !json.data) {
          return { ok: false, error: String(json.error || 'Gagal menghapus pesan.') };
        }
        notifyLocalPlatformTabs('support_chat_updated', 'support_chat_updated');
        setSupportChatSyncTick((prev) => prev + 1);
        return { ok: true, data: json.data as SuperAdminSupportInboxPayload };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [notifyLocalPlatformTabs, superAdminFetch]
  );

  const clearSuperAdminSupportMessages = useCallback(
    async (
      schoolId: string,
      mode: 'self' | 'sent' | 'everyone'
    ): Promise<ApiResult<{ deletedCount: number; inbox: SuperAdminSupportInboxPayload }>> => {
      try {
        const { ok, json } = await superAdminFetch(
          `/api/platform/admin/support-chat/${encodeURIComponent(schoolId)}/messages?mode=${encodeURIComponent(mode)}`,
          {
            method: 'DELETE',
            body: JSON.stringify({ mode }),
          }
        );
        if (!ok || !json.data) {
          return { ok: false, error: String(json.error || 'Gagal menghapus pesan.') };
        }
        notifyLocalPlatformTabs('support_chat_updated', 'support_chat_updated');
        setSupportChatSyncTick((prev) => prev + 1);
        return {
          ok: true,
          data: {
            deletedCount: Number(json.deletedCount || 0),
            inbox: json.data as SuperAdminSupportInboxPayload,
          },
        };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [notifyLocalPlatformTabs, superAdminFetch]
  );

  const fetchDataMonitorSnapshot = useCallback(async (): Promise<
    ApiResult<DataMonitorSnapshot>
  > => {
    try {
      const { ok, json } = await superAdminFetch('/api/platform/admin/data-monitor');
      if (!ok || !json.snapshot) {
        return {
          ok: false,
          error: String(json.error || 'Gagal memuat statistik kuota dan penggunaan data.'),
        };
      }
      return { ok: true, data: json.snapshot as DataMonitorSnapshot };
    } catch {
      return { ok: false, error: 'Gagal menghubungi server pusat.' };
    }
  }, [superAdminFetch]);

  const runSelectiveDataCleanup = useCallback(
    async (
      payload: DataCleanupRequestPayload
    ): Promise<ApiResult<DataCleanupResultPayload>> => {
      try {
        const { ok, json } = await superAdminFetch('/api/platform/admin/data-monitor/cleanup', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (!ok || !json.result) {
          return {
            ok: false,
            error: String(json.error || 'Gagal menjalankan pembersihan data terpilih.'),
          };
        }
        notifyLocalPlatformTabs('data_monitor_cleaned', 'platform_updated');
        void refreshPublicPlatform();
        return { ok: true, data: json.result as DataCleanupResultPayload };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [notifyLocalPlatformTabs, refreshPublicPlatform, superAdminFetch]
  );

  const updateDataMonitorPolicy = useCallback(
    async (payload: {
      retentionPolicy?: Partial<DataRetentionPolicy>;
      limits?: Partial<DataMonitorQuotaLimits>;
    }): Promise<ApiResult<DataMonitorSnapshot>> => {
      try {
        const { ok, json } = await superAdminFetch('/api/platform/admin/data-monitor/policy', {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        if (!ok || !json.snapshot) {
          return {
            ok: false,
            error: String(json.error || 'Gagal menyimpan kebijakan pembersihan data.'),
          };
        }
        notifyLocalPlatformTabs('platform_settings_updated', 'platform_updated');
        void refreshPublicPlatform();
        return { ok: true, data: json.snapshot as DataMonitorSnapshot };
      } catch {
        return { ok: false, error: 'Gagal menghubungi server pusat.' };
      }
    },
    [notifyLocalPlatformTabs, refreshPublicPlatform, superAdminFetch]
  );

  return (
    <PlatformContext.Provider
      value={{
        route,
        navigate,
        publicStatus,
        publicSchools,
        loadingPlatform,
        platformSyncTick,
        supportChatSyncTick,
        superAdminSession,
        superAdminLoggingOut,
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
        recoverSchoolAdminPassword,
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
        deleteProUpgradeRequest,
        reviewProUpgradeRequest,
        downloadPlatformBackup,
        updatePlatformSettings,
        changeSuperAdminPassword,
        fetchSchoolSupportChat,
        sendSchoolSupportMessage,
        markSchoolSupportRead,
        deleteSchoolSupportMessage,
        clearSchoolSupportMessages,
        fetchSuperAdminSupportInbox,
        sendSuperAdminSupportMessage,
        markSuperAdminSupportRead,
        deleteSuperAdminSupportMessage,
        clearSuperAdminSupportMessages,
        fetchDataMonitorSnapshot,
        runSelectiveDataCleanup,
        updateDataMonitorPolicy,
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
