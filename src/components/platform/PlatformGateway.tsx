import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  LogIn,
  Search,
  Shield,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { usePlatform } from '../../context/PlatformContext';
import type { PublicSchoolInfo, SchoolLevel } from '../../types/platform';
import {
  buildAbsoluteUrl,
  buildSchoolPortalPath,
  buildSuperAdminPath,
} from '../../utils/multiSchool';
import { unlockAudioAndSpeech } from '../../utils/audioAlert';
import { FullscreenToggleButton } from '../FullscreenToggleButton';
import { PlatformBrandLogo } from './PlatformBrandLogo';

type GatewayTab = 'login' | 'register' | 'status' | 'forgot';

const SCHOOL_LEVELS: SchoolLevel[] = [
  'SD / MI',
  'SMP / MTs',
  'SMA / MA',
  'SMK',
  'Madrasah / Pesantren',
  'Lainnya',
];

function StatusLabel({ status }: { status: PublicSchoolInfo['status'] }) {
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Aktif & Disetujui
      </span>
    );
  }
  if (status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
        <Clock className="h-3.5 w-3.5" />
        Menunggu Konfirmasi
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400">
        <XCircle className="h-3.5 w-3.5" />
        Pendaftaran Ditolak
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400">
      <AlertCircle className="h-3.5 w-3.5" />
      Akses Ditangguhkan
    </span>
  );
}

export function PlatformGateway({
  initialTab = 'login',
}: {
  initialTab?: GatewayTab;
}) {
  const {
    publicStatus,
    publicSchools,
    navigate,
    loginSchoolAdmin,
    recoverSchoolAdminPassword,
    registerSchool,
    lookupSchool,
  } = usePlatform();

  const [tab, setTab] = useState<GatewayTab>(initialTab);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  // School Admin Login Form
  const [loginSchoolId, setLoginSchoolId] = useState('');
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPass, setShowLoginPass] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');

  // Forgot Password Form (Username + NPSN)
  const [forgotUsername, setForgotUsername] = useState('');
  const [forgotNpsn, setForgotNpsn] = useState('');
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState('');
  const [showForgotPass, setShowForgotPass] = useState(false);
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const [forgotSuccess, setForgotSuccess] = useState<{
    schoolName: string;
    username: string;
    npsn: string;
  } | null>(null);

  // School Registration Form
  const [regSchoolName, setRegSchoolName] = useState('');
  const [regNpsn, setRegNpsn] = useState('');
  const [regLevel, setRegLevel] = useState<SchoolLevel>('SMA / MA');
  const [regCity, setRegCity] = useState('');
  const [regProvince, setRegProvince] = useState('');
  const [regAcademicYear, setRegAcademicYear] = useState('2026/2027 — Semester Ganjil');
  const [regPrincipalName, setRegPrincipalName] = useState('');
  const [regContactEmail, setRegContactEmail] = useState('');
  const [regContactPhone, setRegContactPhone] = useState('');
  const [regAdminUsername, setRegAdminUsername] = useState('');
  const [regAdminPassword, setRegAdminPassword] = useState('');
  const [showRegPass, setShowRegPass] = useState(false);
  const [regLoading, setRegLoading] = useState(false);
  const [regError, setRegError] = useState('');
  const [registeredSchool, setRegisteredSchool] = useState<PublicSchoolInfo | null>(null);

  // Status Lookup Form
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [lookupResult, setLookupResult] = useState<PublicSchoolInfo | null>(null);

  const approvedSchools = publicSchools.filter((s) => s.status === 'approved');
  const platformName = publicStatus?.settings.platformName || 'CerdasExam CBT';
  const allowSelfRegistration = publicStatus?.settings.allowSelfRegistration ?? true;

  const handleCopyLink = (slug: string) => {
    const fullUrl = buildAbsoluteUrl(buildSchoolPortalPath(slug));
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(fullUrl);
    }
    setCopiedSlug(slug);
    window.setTimeout(() => {
      setCopiedSlug((prev) => (prev === slug ? null : prev));
    }, 2200);
  };

  const handleSchoolAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    unlockAudioAndSpeech();
    setLoginError('');
    setLoginLoading(true);
    const res = await loginSchoolAdmin({
      schoolIdentifier: loginSchoolId,
      username: loginUsername,
      password: loginPassword,
    });
    setLoginLoading(false);
    if (!res.ok) {
      setLoginError(res.error || 'Gagal masuk ke Portal Admin Sekolah.');
    }
  };

  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotError('');
    setForgotSuccess(null);
    if (forgotNewPassword.length < 6) {
      setForgotError('Password baru minimal 6 karakter.');
      return;
    }
    if (forgotNewPassword !== forgotConfirmPassword) {
      setForgotError('Konfirmasi password baru tidak cocok.');
      return;
    }
    setForgotLoading(true);
    const res = await recoverSchoolAdminPassword({
      username: forgotUsername,
      npsn: forgotNpsn,
      newPassword: forgotNewPassword,
    });
    setForgotLoading(false);
    if (!res.ok || !res.data) {
      setForgotError(
        res.error || 'Username atau NPSN sekolah tidak sesuai. Silakan periksa kembali.'
      );
      return;
    }
    setForgotSuccess(res.data);
    setForgotNewPassword('');
    setForgotConfirmPassword('');
  };

  const handleSchoolRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegError('');
    setRegLoading(true);
    const res = await registerSchool({
      schoolName: regSchoolName,
      npsn: regNpsn,
      level: regLevel,
      city: regCity,
      province: regProvince,
      academicYear: regAcademicYear,
      principalName: regPrincipalName,
      contactEmail: regContactEmail,
      contactPhone: regContactPhone,
      adminUsername: regAdminUsername,
      adminPassword: regAdminPassword,
      adminDisplayName: `Admin Sekolah ${regSchoolName.trim()}`.trim(),
    });
    setRegLoading(false);
    if (!res.ok || !res.data) {
      setRegError(res.error || 'Gagal mengirim pendaftaran sekolah.');
      return;
    }
    setRegisteredSchool(res.data);
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError('');
    setLookupResult(null);
    setLookupLoading(true);
    const res = await lookupSchool(lookupQuery);
    setLookupLoading(false);
    if (!res.ok || !res.data) {
      setLookupError(res.error || 'Sekolah tidak ditemukan.');
      return;
    }
    setLookupResult(res.data);
  };

  const cardWidthClass = tab === 'register' ? 'max-w-[540px]' : 'max-w-[420px]';

  return (
    <div className="batik-shell relative flex min-h-screen flex-col bg-slate-100/80 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Subtle floating top-right icon-only controls: Fullscreen + Super Admin (no menu bar, no text) */}
      <div className="pointer-events-none fixed top-4 right-4 z-30 flex items-center gap-2 sm:top-5 sm:right-6">
        <div className="pointer-events-auto">
          <FullscreenToggleButton variant="icon" />
        </div>
        <button
          type="button"
          onClick={() => navigate(buildSuperAdminPath())}
          aria-label="Masuk Super Admin"
          title="Super Admin"
          data-testid="super-admin-icon-btn"
          className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200/90 bg-white/95 text-indigo-600 shadow-xs backdrop-blur transition hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-700 dark:border-slate-800 dark:bg-slate-900/95 dark:text-indigo-400 dark:hover:border-indigo-500 dark:hover:bg-slate-800"
        >
          <Shield className="h-4.5 w-4.5" />
        </button>
      </div>

      {/* Centered compact container with generous open whitespace around the card */}
      <main className="flex flex-1 flex-col items-center justify-center px-4 py-12 sm:px-6 sm:py-16">
        <div className={`w-full ${cardWidthClass} space-y-4 transition-all duration-200`}>
          {/* Compact centered brand identity */}
          <div className="flex flex-col items-center text-center">
            <button
              type="button"
              onClick={() => {
                setTab('login');
                navigate('/');
              }}
              className="rounded-xl transition hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              aria-label={platformName}
            >
              <PlatformBrandLogo
                logoUrl={publicStatus?.settings.platformLogoUrl}
                platformName={platformName}
                variant="platform"
                size="md"
              />
            </button>
            <h1 className="mt-3 text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              {platformName}
            </h1>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Portal Manajemen Sekolah & Akses Ujian Terpadu
            </p>
          </div>

          {publicStatus?.settings.announcementActive &&
            publicStatus.settings.announcementText && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/90 px-4 py-3 text-xs dark:border-indigo-900/60 dark:bg-indigo-950/40">
                <div className="font-semibold text-indigo-900 dark:text-indigo-200">
                  {publicStatus.settings.announcementTitle || 'Informasi Pusat'}
                </div>
                <p className="mt-0.5 leading-relaxed text-indigo-800 dark:text-indigo-300">
                  {publicStatus.settings.announcementText}
                </p>
              </div>
            )}

          {/* Compact Primary Auth Card (no menu bar; compact links at bottom) */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs sm:p-6 dark:border-slate-800 dark:bg-slate-900">
            {/* VIEW 1: Login Admin Sekolah */}
            {tab === 'login' && (
              <form onSubmit={handleSchoolAdminLogin} className="space-y-3.5">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Masuk Admin Sekolah
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Untuk sekolah yang telah dikonfirmasi dan aktif.
                  </p>
                </div>

                {loginError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{loginError}</span>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="school-admin-identifier"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    NPSN / Kode Sekolah{' '}
                    <span className="font-normal text-slate-400">(opsional)</span>
                  </label>
                  <div className="relative mt-1">
                    <Building2 className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="school-admin-identifier"
                      type="text"
                      value={loginSchoolId}
                      onChange={(e) => setLoginSchoolId(e.target.value)}
                      placeholder="Contoh: 10402920"
                      className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="school-admin-username"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Username Admin Sekolah
                  </label>
                  <input
                    id="school-admin-username"
                    type="text"
                    required
                    autoComplete="username"
                    value={loginUsername}
                    onChange={(e) => setLoginUsername(e.target.value)}
                    placeholder="Masukkan username"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="school-admin-password"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Password
                  </label>
                  <div className="relative mt-1">
                    <KeyRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="school-admin-password"
                      type={showLoginPass ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Masukkan password"
                      className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-10 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPass((v) => !v)}
                      aria-label={showLoginPass ? 'Sembunyikan password' : 'Lihat password'}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      {showLoginPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loginLoading}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
                >
                  <LogIn className="h-4 w-4" />
                  <span>{loginLoading ? 'Memverifikasi...' : 'Masuk Admin Sekolah'}</span>
                </button>

                {/* Bilah Lupa Password (Username + NPSN Sekolah) */}
                <div className="flex items-center justify-between rounded-lg border border-slate-200/80 bg-slate-50/80 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                  <span className="text-slate-600 dark:text-slate-400">
                    Lupa password Admin Sekolah?
                  </span>
                  <button
                    type="button"
                    data-testid="gateway-forgot-password-btn"
                    onClick={() => {
                      setForgotUsername(loginUsername);
                      setForgotNpsn(loginSchoolId.replace(/\D/g, ''));
                      setForgotError('');
                      setForgotSuccess(null);
                      setTab('forgot');
                    }}
                    className="inline-flex shrink-0 items-center gap-1 font-semibold text-indigo-600 transition hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>Lupa Password</span>
                  </button>
                </div>
              </form>
            )}

            {/* VIEW 1B: Pemulihan Lupa Password (Username + NPSN) */}
            {tab === 'forgot' && (
              <div data-testid="gateway-forgot-password-panel" className="space-y-3.5">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Pemulihan Lupa Password
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Masukkan <strong>Username Admin Sekolah</strong> dan{' '}
                    <strong>NPSN Sekolah</strong> Anda untuk mengatur ulang password.
                  </p>
                </div>

                {forgotError && (
                  <div
                    role="alert"
                    data-testid="forgot-password-error"
                    className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{forgotError}</span>
                  </div>
                )}

                {forgotSuccess ? (
                  <div
                    data-testid="forgot-password-success"
                    className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/80 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/30"
                  >
                    <div className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <div className="text-xs leading-relaxed text-emerald-900 dark:text-emerald-200">
                        <div className="font-bold">Password Berhasil Diperbarui</div>
                        <p className="mt-1">
                          Password untuk akun{' '}
                          <span className="font-mono font-semibold">{forgotSuccess.username}</span>{' '}
                          ({forgotSuccess.schoolName} · NPSN{' '}
                          <span className="font-mono tabular-nums">{forgotSuccess.npsn}</span>) telah
                          diatur ulang. Silakan masuk menggunakan password baru Anda.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="forgot-back-to-login-btn"
                      onClick={() => {
                        setLoginSchoolId(forgotSuccess.npsn);
                        setLoginUsername(forgotSuccess.username);
                        setLoginPassword('');
                        setLoginError('');
                        setTab('login');
                      }}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700"
                    >
                      <LogIn className="h-3.5 w-3.5" />
                      <span>Masuk dengan Password Baru</span>
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleForgotPasswordSubmit} className="space-y-3">
                    <div>
                      <label
                        htmlFor="forgot-admin-username"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        Username Admin Sekolah
                      </label>
                      <input
                        id="forgot-admin-username"
                        data-testid="forgot-username-input"
                        type="text"
                        required
                        autoComplete="username"
                        value={forgotUsername}
                        onChange={(e) => setForgotUsername(e.target.value)}
                        placeholder="Masukkan username admin sekolah"
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="forgot-school-npsn"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        NPSN Sekolah
                      </label>
                      <div className="relative mt-1">
                        <Building2 className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        <input
                          id="forgot-school-npsn"
                          data-testid="forgot-npsn-input"
                          type="text"
                          required
                          inputMode="numeric"
                          value={forgotNpsn}
                          onChange={(e) =>
                            setForgotNpsn(e.target.value.replace(/\D/g, '').slice(0, 16))
                          }
                          placeholder="Contoh: 10402920"
                          className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 font-mono text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="forgot-new-password"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        Password Baru (min. 6 karakter)
                      </label>
                      <div className="relative mt-1">
                        <KeyRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        <input
                          id="forgot-new-password"
                          data-testid="forgot-new-password-input"
                          type={showForgotPass ? 'text' : 'password'}
                          required
                          minLength={6}
                          autoComplete="new-password"
                          value={forgotNewPassword}
                          onChange={(e) => setForgotNewPassword(e.target.value)}
                          placeholder="Masukkan password baru"
                          className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-10 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() => setShowForgotPass((v) => !v)}
                          aria-label={showForgotPass ? 'Sembunyikan password' : 'Lihat password'}
                          className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          {showForgotPass ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="forgot-confirm-password"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        Konfirmasi Password Baru
                      </label>
                      <input
                        id="forgot-confirm-password"
                        data-testid="forgot-confirm-password-input"
                        type={showForgotPass ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={forgotConfirmPassword}
                        onChange={(e) => setForgotConfirmPassword(e.target.value)}
                        placeholder="Ulangi password baru"
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>

                    <button
                      type="submit"
                      data-testid="forgot-password-submit-btn"
                      disabled={forgotLoading}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
                    >
                      <KeyRound className="h-4 w-4" />
                      <span>{forgotLoading ? 'Memverifikasi...' : 'Atur Ulang Password'}</span>
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* VIEW 2: Daftar Sekolah Baru */}
            {tab === 'register' && (
              <div>
                {registeredSchool ? (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/50 dark:bg-amber-950/30">
                      <div className="flex items-start gap-2.5">
                        <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
                        <div>
                          <h3 className="text-sm font-bold text-amber-900 dark:text-amber-200">
                            Pendaftaran Sekolah Berhasil Dikirim
                          </h3>
                          <p className="mt-1 text-xs leading-relaxed text-amber-800 dark:text-amber-300">
                            Data sekolah Anda berstatus{' '}
                            <strong>Menunggu Konfirmasi</strong>. Setelah disetujui, Admin Sekolah
                            dapat masuk dan membagikan link portal ujian.
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950">
                      <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">Nama Sekolah</dt>
                          <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                            {registeredSchool.schoolName}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">NPSN</dt>
                          <dd className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums dark:text-white">
                            {registeredSchool.npsn}
                          </dd>
                        </div>
                        <div className="sm:col-span-2">
                          <dt className="text-slate-500 dark:text-slate-400">
                            Calon Tautan Portal Ujian (aktif setelah disetujui)
                          </dt>
                          <dd className="mt-1 flex items-center gap-2 font-mono text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                            <Link2 className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">
                              {buildAbsoluteUrl(buildSchoolPortalPath(registeredSchool.slug))}
                            </span>
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setLookupQuery(registeredSchool.npsn);
                          setLookupResult(registeredSchool);
                          setTab('status');
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        <Search className="h-3.5 w-3.5" />
                        <span>Cek Status</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRegisteredSchool(null);
                          setRegSchoolName('');
                          setRegNpsn('');
                          setRegCity('');
                          setRegProvince('');
                          setRegPrincipalName('');
                          setRegContactEmail('');
                          setRegContactPhone('');
                          setRegAdminUsername('');
                          setRegAdminPassword('');
                        }}
                        className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        Daftarkan Sekolah Lain
                      </button>
                    </div>
                  </div>
                ) : !allowSelfRegistration ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                    <div className="font-bold">Pendaftaran Mandiri Sedang Ditutup</div>
                    <p className="mt-1 leading-relaxed">
                      Pengelola pusat saat ini menutup pendaftaran mandiri. Hubungi pengelola pusat
                      untuk aktivasi sekolah Anda.
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handleSchoolRegister} className="space-y-3.5">
                    <div>
                      <h2 className="text-base font-bold text-slate-900 dark:text-white">
                        Daftarkan Sekolah Baru
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        Lengkapi identitas sekolah & akun Admin Sekolah untuk diverifikasi.
                      </p>
                    </div>

                    {regError && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                      >
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{regError}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Nama Sekolah Lengkap
                        </label>
                        <input
                          type="text"
                          required
                          value={regSchoolName}
                          onChange={(e) => setRegSchoolName(e.target.value)}
                          placeholder="Contoh: SMA Negeri 2 Harapan"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          NPSN (8 Digit)
                        </label>
                        <input
                          type="text"
                          required
                          inputMode="numeric"
                          value={regNpsn}
                          onChange={(e) => setRegNpsn(e.target.value.replace(/\D/g, '').slice(0, 12))}
                          placeholder="20209988"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm tabular-nums focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Jenjang
                        </label>
                        <select
                          value={regLevel}
                          onChange={(e) => setRegLevel(e.target.value as SchoolLevel)}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        >
                          {SCHOOL_LEVELS.map((lvl) => (
                            <option key={lvl} value={lvl}>
                              {lvl}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Kabupaten / Kota
                        </label>
                        <input
                          type="text"
                          required
                          value={regCity}
                          onChange={(e) => setRegCity(e.target.value)}
                          placeholder="Pekanbaru"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Provinsi
                        </label>
                        <input
                          type="text"
                          required
                          value={regProvince}
                          onChange={(e) => setRegProvince(e.target.value)}
                          placeholder="Riau"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Kepala Sekolah / PIC
                        </label>
                        <input
                          type="text"
                          required
                          value={regPrincipalName}
                          onChange={(e) => setRegPrincipalName(e.target.value)}
                          placeholder="Nama penanggung jawab"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Tahun Ajaran
                        </label>
                        <input
                          type="text"
                          value={regAcademicYear}
                          onChange={(e) => setRegAcademicYear(e.target.value)}
                          placeholder="2026/2027"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Email Resmi Sekolah
                        </label>
                        <input
                          type="email"
                          required
                          value={regContactEmail}
                          onChange={(e) => setRegContactEmail(e.target.value)}
                          placeholder="operator@sekolah.sch.id"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          No. WhatsApp / Telepon
                        </label>
                        <input
                          type="tel"
                          required
                          value={regContactPhone}
                          onChange={(e) => setRegContactPhone(e.target.value)}
                          placeholder="0812xxxxxxxx"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Akun Login Admin Sekolah
                      </div>
                      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                            Username Admin
                          </label>
                          <input
                            type="text"
                            required
                            value={regAdminUsername}
                            onChange={(e) => setRegAdminUsername(e.target.value)}
                            placeholder="adminsmanda"
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                            Password (min. 8 karakter)
                          </label>
                          <div className="relative mt-1">
                            <input
                              type={showRegPass ? 'text' : 'password'}
                              required
                              minLength={8}
                              value={regAdminPassword}
                              onChange={(e) => setRegAdminPassword(e.target.value)}
                              placeholder="Minimal 8 karakter"
                              className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-9 pl-3 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-900"
                            />
                            <button
                              type="button"
                              onClick={() => setShowRegPass((v) => !v)}
                              aria-label="Lihat password"
                              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            >
                              {showRegPass ? (
                                <EyeOff className="h-3.5 w-3.5" />
                              ) : (
                                <Eye className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={regLoading}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
                    >
                      <UserPlus className="h-4 w-4" />
                      <span>
                        {regLoading ? 'Mengirim Pendaftaran...' : 'Kirim Pendaftaran Sekolah'}
                      </span>
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* VIEW 3: Cek Status Pendaftaran */}
            {tab === 'status' && (
              <div className="space-y-3.5">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Cek Status Verifikasi
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Masukkan NPSN atau kode portal sekolah Anda.
                  </p>
                </div>

                <form onSubmit={handleLookup} className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={lookupQuery}
                    onChange={(e) => setLookupQuery(e.target.value)}
                    placeholder="Contoh: 10402920"
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                  />
                  <button
                    type="submit"
                    disabled={lookupLoading}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                  >
                    <Search className="h-4 w-4" />
                    <span>{lookupLoading ? 'Mencari...' : 'Cek'}</span>
                  </button>
                </form>

                {lookupError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{lookupError}</span>
                  </div>
                )}

                {lookupResult && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                          {lookupResult.schoolName}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          NPSN <span className="font-mono tabular-nums">{lookupResult.npsn}</span> ·{' '}
                          {lookupResult.city}
                        </div>
                      </div>
                      <StatusLabel status={lookupResult.status} />
                    </div>

                    {lookupResult.status === 'rejected' && lookupResult.rejectionReason && (
                      <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                        <strong>Catatan Penolakan:</strong> {lookupResult.rejectionReason}
                      </div>
                    )}

                    {lookupResult.status === 'approved' && (
                      <div className="mt-3 space-y-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                          <span className="truncate">
                            {buildAbsoluteUrl(buildSchoolPortalPath(lookupResult.slug))}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyLink(lookupResult.slug)}
                            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-sans text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950/50"
                          >
                            {copiedSlug === lookupResult.slug ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-600" />
                                <span>Tersalin</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                <span>Salin</span>
                              </>
                            )}
                          </button>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setLoginSchoolId(lookupResult.npsn);
                              setTab('login');
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                          >
                            <LogIn className="h-3.5 w-3.5" />
                            <span>Login Admin</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => navigate(buildSchoolPortalPath(lookupResult.slug))}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            <span>Portal Ujian</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Compact inline action links (replaces menu bar without truncation) */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5 text-xs dark:border-slate-800">
              {tab !== 'login' ? (
                <button
                  type="button"
                  data-testid="gateway-switch-login"
                  onClick={() => {
                    setTab('login');
                    setLoginError('');
                  }}
                  className="inline-flex items-center gap-1.5 font-semibold text-indigo-600 transition hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  <span>Masuk Admin Sekolah</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="gateway-switch-register"
                  onClick={() => {
                    setTab('register');
                    setRegError('');
                  }}
                  className="inline-flex items-center gap-1.5 font-semibold text-indigo-600 transition hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Daftar Sekolah Baru</span>
                </button>
              )}

              {tab !== 'status' ? (
                <button
                  type="button"
                  data-testid="gateway-switch-status"
                  onClick={() => {
                    setTab('status');
                    setLookupError('');
                  }}
                  className="inline-flex items-center gap-1.5 font-medium text-slate-600 transition hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>Cek Status Pendaftaran</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="gateway-switch-register"
                  onClick={() => {
                    setTab('register');
                    setRegError('');
                  }}
                  className="inline-flex items-center gap-1.5 font-medium text-slate-600 transition hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Daftar Sekolah Baru</span>
                </button>
              )}
            </div>
          </div>

          {/* Compact Active School Exam Portals Strip (keeps background clean & uncluttered) */}
          {approvedSchools.length > 0 && (
            <div className="rounded-xl border border-slate-200/80 bg-white/90 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/90">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <span>Portal Ujian Murid & Guru Aktif</span>
                <span className="tabular-nums">{approvedSchools.length} sekolah</span>
              </div>
              <div className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
                {approvedSchools.slice(0, 4).map((school) => {
                  const portalPath = buildSchoolPortalPath(school.slug);
                  const isCopied = copiedSlug === school.slug;
                  return (
                    <div
                      key={school.id}
                      className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {school.schoolName}
                        </div>
                        <div className="truncate font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                          NPSN {school.npsn}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleCopyLink(school.slug)}
                          aria-label={`Salin tautan ${school.schoolName}`}
                          title="Salin tautan portal ujian"
                          className="rounded-md border border-slate-200 p-1.5 text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          {isCopied ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate(portalPath)}
                          className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
                        >
                          <span>Buka</span>
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
