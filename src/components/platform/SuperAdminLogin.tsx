import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { usePlatform } from '../../context/PlatformContext';
import { googleSignOut, signInSuperAdminWithGoogle } from '../../lib/firebase';
import { unlockAudioAndSpeech } from '../../utils/audioAlert';
import { FullscreenToggleButton } from '../FullscreenToggleButton';
import { GoogleSignInButton } from '../GoogleSignInButton';
import { PlatformBrandLogo } from './PlatformBrandLogo';

export function SuperAdminLogin() {
  const { publicStatus, navigate, loginSuperAdminWithGoogle } = usePlatform();
  const platformName = publicStatus?.settings.platformName || 'CerdasExam CBT';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleGoogleSignIn = async () => {
    unlockAudioAndSpeech();
    setError('');
    setLoading(true);
    try {
      const { idToken } = await signInSuperAdminWithGoogle();
      const res = await loginSuperAdminWithGoogle(idToken);
      if (!res.ok) {
        // Sign out the unauthorized Google session from Firebase client so user can pick another account cleanly
        await googleSignOut().catch(() => {});
        setError(
          res.error ||
            'Akun Google ini tidak terdaftar sebagai Super Admin Pusat yang berwenang.'
        );
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Gagal masuk dengan Akun Google. Silakan coba lagi.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative z-10 flex min-h-screen flex-col justify-between px-4 py-8 text-slate-900 dark:text-slate-100">
      <div className="mx-auto my-auto w-full max-w-md">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 transition hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Kembali ke Gerbang Multi-Sekolah</span>
          </button>
          <FullscreenToggleButton variant="landing" />
        </div>

        <div
          data-testid="superadmin-google-login-card"
          className="mt-5 rounded-xl border border-slate-200/90 bg-white/95 p-6 shadow-sm backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/95"
        >
          <div className="flex items-center gap-3">
            <PlatformBrandLogo
              logoUrl={publicStatus?.settings.platformLogoUrl}
              platformName={platformName}
              variant="master"
              size="md"
            />
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {platformName} · Master Admin
              </div>
              <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                Login Super Admin Pusat
              </h1>
            </div>
          </div>

          <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Autentikasi Master Admin kini menggunakan Akun Google resmi yang diverifikasi secara
            kriptografis di server untuk mengelola pendaftaran sekolah, kuota, dan Mode Pro.
          </p>

          {error && (
            <div
              role="alert"
              data-testid="superadmin-login-error"
              className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs leading-relaxed text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="mt-6 space-y-3">
            <div className="flex flex-col">
              {loading ? (
                <button
                  type="button"
                  disabled
                  data-testid="superadmin-google-loading"
                  className="inline-flex w-full items-center justify-center gap-2.5 rounded-lg border border-slate-200 bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Memverifikasi Akun Google...</span>
                </button>
              ) : (
                <div className="flex justify-stretch [&>button]:w-full [&>button]:py-3 [&>button]:text-sm">
                  <GoogleSignInButton
                    onClick={() => void handleGoogleSignIn()}
                    disabled={loading}
                    label="Masuk dengan Akun Google"
                  />
                </div>
              )}
            </div>

            <div className="rounded-lg border border-slate-200/80 bg-slate-50/90 px-3.5 py-3 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                <ShieldCheck className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                <span>Keamanan OAuth 2.0 & Verifikasi Server</span>
              </div>
              <ul className="mt-1.5 space-y-1">
                <li className="flex items-start gap-1.5">
                  <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    Hanya email Akun Google yang terdaftar pada daftar izin Master Admin
                    (<code className="font-mono">SUPER_ADMIN_EMAIL</code>) yang dapat masuk.
                  </span>
                </li>
                <li className="flex items-start gap-1.5">
                  <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    Tanda tangan ID Token Google diverifikasi penuh di sisi server sebelum sesi
                    konsol diterbitkan.
                  </span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      <footer className="mx-auto mt-8 max-w-md text-center text-[11px] text-slate-500 dark:text-slate-400">
        Jalur khusus Master Admin Pusat (<code className="font-mono">/super-admin</code>). Terpisah
        dari Login Admin Sekolah dan Portal Ujian Siswa/Guru.
      </footer>
    </div>
  );
}
