/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, Clock, GraduationCap, XCircle } from 'lucide-react';
import { AnimatedAppBackground } from './components/AnimatedAppBackground';
import {
  AutoFullscreenController,
  FullscreenToggleButton,
} from './components/FullscreenToggleButton';
import { LandingPortal } from './components/LandingPortal';
import { OfflineStatusBanner } from './components/OfflineStatusBanner';
import { OpeningSplash } from './components/OpeningSplash';
import { TransitionLoader } from './components/TransitionLoader';
import { AdminPortal } from './components/admin/AdminPortal';
import { ProctorPortal } from './components/proctor/ProctorPortal';
import { StudentPortal } from './components/student/StudentPortal';
import { TeacherPortal } from './components/teacher/TeacherPortal';
import { PlatformGateway } from './components/platform/PlatformGateway';
import { SuperAdminLogin } from './components/platform/SuperAdminLogin';
import { SuperAdminPortal } from './components/platform/SuperAdminPortal';
import { CBTProvider, useCBT } from './context/CBTContext';
import { PlatformProvider, usePlatform } from './context/PlatformContext';
import { FirestoreErrorBoundary } from './components/FirestoreErrorBoundary';
import type { PublicSchoolInfo } from './types/platform';
import { installGlobalVoiceUnlock } from './utils/audioAlert';
import {
  canSchoolAccessExamPortal,
  DEFAULT_PLATFORM_LOGO_URL,
} from './utils/multiSchool';
import { registerExamServiceWorker } from './utils/offlineExamCache';

const INTRO_SEEN_PLATFORM_KEY = 'cerdasexam_intro_seen_platform_v1';
const INTRO_SEEN_SUPER_ADMIN_KEY = 'cerdasexam_intro_seen_super_admin_v1';

function shouldSkipIntro(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('autostart') === '1';
}

function hasSeenSessionIntro(storageKey: string): boolean {
  if (typeof window === 'undefined') return true;
  if (shouldSkipIntro()) return true;
  try {
    return window.sessionStorage.getItem(storageKey) === '1';
  } catch {
    return false;
  }
}

function markSessionIntroSeen(storageKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(storageKey, '1');
  } catch {
    // ignore storage errors
  }
}

function SchoolAdminShell() {
  const { db, transitionOverlay } = useCBT();
  return (
    <>
      <AdminPortal />
      <OfflineStatusBanner />
      <TransitionLoader
        overlay={transitionOverlay}
        logoUrl={db.school.logoUrl}
        schoolName={db.school.schoolName}
      />
    </>
  );
}

function SchoolExamPortalRouter({
  initialStaffRole,
}: {
  initialStaffRole?: 'teacher' | 'proctor' | null;
}) {
  const { db, session, transitionOverlay } = useCBT();
  const [showSplash, setShowSplash] = useState<boolean>(
    () => !shouldSkipIntro() && !initialStaffRole
  );

  const handleSplashComplete = useCallback(() => {
    setShowSplash(false);
  }, []);

  let activePortal: React.ReactNode;
  if (!session || session.role === 'admin') {
    // Admin Sekolah never runs on the student/teacher school link (/sekolah/:slug)
    activePortal = <LandingPortal initialStaffRole={initialStaffRole ?? null} />;
  } else if (session.role === 'teacher') {
    activePortal = <TeacherPortal />;
  } else if (session.role === 'proctor') {
    activePortal = <ProctorPortal />;
  } else {
    activePortal = <StudentPortal />;
  }

  return (
    <>
      {activePortal}
      <OfflineStatusBanner />
      {showSplash && (
        <OpeningSplash
          variant="school"
          logoUrl={db.school.logoUrl}
          schoolName={db.school.schoolName}
          onComplete={handleSplashComplete}
        />
      )}
      <TransitionLoader
        overlay={transitionOverlay}
        logoUrl={db.school.logoUrl}
        schoolName={db.school.schoolName}
      />
    </>
  );
}

function SchoolPortalGate({
  slug,
  initialStaffRole,
}: {
  slug: string;
  initialStaffRole?: 'teacher' | 'proctor' | null;
}) {
  const { publicSchools, publicStatus, lookupSchool, navigate } = usePlatform();
  const [resolvedSchool, setResolvedSchool] = useState<PublicSchoolInfo | null>(() =>
    publicSchools.find((s) => s.slug.toLowerCase() === slug.toLowerCase()) || null
  );
  const [loading, setLoading] = useState<boolean>(() => !resolvedSchool);
  const [notFoundError, setNotFoundError] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    const cached = publicSchools.find((s) => s.slug.toLowerCase() === slug.toLowerCase());
    if (cached) {
      setResolvedSchool(cached);
      setLoading(false);
      setNotFoundError('');
      return;
    }

    setLoading(true);
    setNotFoundError('');
    void lookupSchool(slug).then((res) => {
      if (cancelled) return;
      setLoading(false);
      if (res.ok && res.data) {
        setResolvedSchool(res.data);
      } else {
        setResolvedSchool(null);
        setNotFoundError(
          res.error || 'Tautan portal sekolah tidak ditemukan atau belum terdaftar.'
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [lookupSchool, publicSchools, slug]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-slate-700 dark:bg-slate-950 dark:text-slate-300">
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4 text-sm font-semibold dark:border-slate-800 dark:bg-slate-900">
          <GraduationCap className="h-5 w-5 animate-pulse text-indigo-600" />
          <span>Memuat portal ujian sekolah...</span>
        </div>
      </div>
    );
  }

  if (!resolvedSchool) {
    return (
      <div className="relative flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 dark:bg-slate-950">
        <div className="fixed top-4 right-4 z-20">
          <FullscreenToggleButton variant="landing" />
        </div>
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900">
          <AlertCircle className="mx-auto h-9 w-9 text-rose-500" />
          <h1 className="mt-3 text-lg font-bold text-slate-900 dark:text-white">
            Portal Sekolah Tidak Ditemukan
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {notFoundError ||
              `Kode portal "/sekolah/${slug}" tidak terdaftar. Pastikan tautan yang diberikan oleh Admin Sekolah Anda sudah benar.`}
          </p>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Kembali ke Gerbang Multi-Sekolah</span>
          </button>
        </div>
      </div>
    );
  }

  const portalAccess = canSchoolAccessExamPortal(resolvedSchool);
  if (!portalAccess.allowed) {
    const isPending = resolvedSchool.status === 'pending';
    const isRejected = resolvedSchool.status === 'rejected';
    return (
      <div className="relative flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 dark:bg-slate-950">
        <div className="fixed top-4 right-4 z-20">
          <FullscreenToggleButton variant="landing" />
        </div>
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900">
          {isPending ? (
            <Clock className="mx-auto h-9 w-9 text-amber-500" />
          ) : isRejected ? (
            <XCircle className="mx-auto h-9 w-9 text-rose-500" />
          ) : (
            <AlertCircle className="mx-auto h-9 w-9 text-slate-500" />
          )}
          <h1 className="mt-3 text-lg font-bold text-slate-900 dark:text-white">
            {resolvedSchool.schoolName}
          </h1>
          <p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
            {isPending
              ? 'Portal Ujian Belum Aktif — Menunggu Konfirmasi Super Admin Pusat'
              : isRejected
                ? 'Pendaftaran Sekolah Ditolak'
                : 'Akses Portal Ujian Sedang Ditangguhkan'}
          </p>
          <p className="mt-2.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {isPending
              ? 'Pendaftaran sekolah ini masih menunggu verifikasi dari Super Admin Pusat. Portal ujian murid dan guru akan terbuka otomatis setelah disetujui.'
              : isRejected
                ? resolvedSchool.rejectionReason ||
                  'Pendaftaran sekolah tidak disetujui oleh pengelola pusat.'
                : 'Pengelola pusat menangguhkan sementara akses sekolah ini. Hubungi Admin Sekolah Anda.'}
          </p>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="mt-5 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Ke Gerbang Multi-Sekolah</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <CBTProvider
      key={resolvedSchool.id}
      school={resolvedSchool}
      platformSettings={publicStatus?.settings}
    >
      <SchoolExamPortalRouter initialStaffRole={initialStaffRole ?? null} />
    </CBTProvider>
  );
}

function SuperAdminLoginWithOpening() {
  const { publicStatus } = usePlatform();
  const [showSplash, setShowSplash] = useState<boolean>(
    () => !hasSeenSessionIntro(INTRO_SEEN_SUPER_ADMIN_KEY)
  );

  const handleComplete = useCallback(() => {
    markSessionIntroSeen(INTRO_SEEN_SUPER_ADMIN_KEY);
    setShowSplash(false);
  }, []);

  return (
    <>
      <SuperAdminLogin />
      {showSplash && (
        <OpeningSplash
          variant="super_admin"
          logoUrl={publicStatus?.settings.platformLogoUrl}
          title={publicStatus?.settings.platformName || 'CerdasExam CBT'}
          subtitle="Kendali Pusat Multi-Sekolah · Login Akun Google"
          onComplete={handleComplete}
        />
      )}
    </>
  );
}

function PlatformGatewayWithOpening({
  initialTab,
}: {
  initialTab: 'login' | 'register' | 'status';
}) {
  const { publicStatus } = usePlatform();
  const [showSplash, setShowSplash] = useState<boolean>(
    () => !hasSeenSessionIntro(INTRO_SEEN_PLATFORM_KEY)
  );

  const handleComplete = useCallback(() => {
    markSessionIntroSeen(INTRO_SEEN_PLATFORM_KEY);
    setShowSplash(false);
  }, []);

  return (
    <>
      <PlatformGateway initialTab={initialTab} />
      {showSplash && (
        <OpeningSplash
          variant="platform"
          logoUrl={publicStatus?.settings.platformLogoUrl}
          title={publicStatus?.settings.platformName || 'CerdasExam CBT'}
          subtitle={
            publicStatus?.settings.tagline ||
            'Platform Ujian Berbasis Komputer Multi-Sekolah Terpadu'
          }
          onComplete={handleComplete}
        />
      )}
    </>
  );
}

function MultiSchoolRouter() {
  const {
    route,
    navigate,
    publicStatus,
    superAdminSession,
    superAdminLoggingOut,
    schoolAdminSession,
    activeSchoolAdminSchool,
    logoutSchoolAdmin,
    syncSchoolAdminCredentials,
  } = usePlatform();

  const superAdminLogoutOverlay = superAdminLoggingOut
    ? {
        id: 9001,
        kind: 'logout' as const,
        title: 'Mengakhiri Sesi Super Admin',
        subtitle:
          'Menutup sesi Master Admin Pusat dan mengamankan akses platform secara aman...',
      }
    : null;

  // 1. Dedicated Super Admin Pusat route (/super-admin)
  if (route.kind === 'super_admin') {
    return (
      <>
        {superAdminSession ? <SuperAdminPortal /> : <SuperAdminLoginWithOpening />}
        <TransitionLoader
          overlay={superAdminLogoutOverlay}
          logoUrl={publicStatus?.settings.platformLogoUrl || DEFAULT_PLATFORM_LOGO_URL}
          schoolName={publicStatus?.settings.platformName || 'CerdasExam CBT'}
        />
      </>
    );
  }

  // 2. Dedicated School Exam Portal route for Students, Teachers, and Proctors (/sekolah/:slug)
  if (route.kind === 'school_portal') {
    return (
      <SchoolPortalGate
        slug={route.slug}
        initialStaffRole={route.initialStaffRole ?? null}
      />
    );
  }

  // 3. Gateway (/) or Admin Sekolah Login (/admin-sekolah)
  if (schoolAdminSession && activeSchoolAdminSchool) {
    return (
      <CBTProvider
        key={`admin-${activeSchoolAdminSchool.id}`}
        school={activeSchoolAdminSchool}
        platformSettings={publicStatus?.settings}
        externalAdminSession={schoolAdminSession}
        onExternalAdminLogout={() => {
          void logoutSchoolAdmin();
          navigate('/');
        }}
        onSyncSchoolAdminCredentials={syncSchoolAdminCredentials}
      >
        <SchoolAdminShell />
      </CBTProvider>
    );
  }

  const gatewayInitialTab =
    route.kind === 'gateway'
      ? route.initialTab === 'register'
        ? 'register'
        : route.initialTab === 'status'
          ? 'status'
          : 'login'
      : 'login';

  return <PlatformGatewayWithOpening initialTab={gatewayInitialTab} />;
}

export default function App() {
  useEffect(() => {
    void registerExamServiceWorker();
    const uninstallVoiceUnlock = installGlobalVoiceUnlock();
    return () => {
      uninstallVoiceUnlock();
    };
  }, []);

  return (
    <FirestoreErrorBoundary>
      <PlatformProvider>
        <AutoFullscreenController />
        <AnimatedAppBackground />
        <MultiSchoolRouter />
      </PlatformProvider>
    </FirestoreErrorBoundary>
  );
}
