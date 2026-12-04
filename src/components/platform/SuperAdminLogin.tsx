import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Shield,
  ShieldCheck,
} from 'lucide-react';
import { usePlatform } from '../../context/PlatformContext';

export function SuperAdminLogin() {
  const { publicStatus, navigate, bootstrapSuperAdmin, loginSuperAdmin } = usePlatform();

  const isConfigured = publicStatus?.superAdminConfigured ?? true;
  const platformName = publicStatus?.settings.platformName || 'CerdasExam CBT';

  const [displayName, setDisplayName] = useState('Super Admin Pusat');
  const [username, setUsername] = useState('superadmin');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!isConfigured) {
      if (password.length < 8) {
        setError('Password Super Admin Pusat minimal 8 karakter.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Konfirmasi password tidak cocok.');
        return;
      }
      setLoading(true);
      const res = await bootstrapSuperAdmin({
        username,
        password,
        displayName,
      });
      setLoading(false);
      if (!res.ok) {
        setError(res.error || 'Gagal mengaktifkan Super Admin Pusat.');
      }
      return;
    }

    setLoading(true);
    const res = await loginSuperAdmin({ username, password });
    setLoading(false);
    if (!res.ok) {
      setError(res.error || 'Username atau password Super Admin Pusat tidak valid.');
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-between bg-slate-50 px-4 py-8 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto w-full max-w-md">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 transition hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Kembali ke Gerbang Multi-Sekolah</span>
        </button>

        <div className="mt-5 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-indigo-600">
              {isConfigured ? (
                <Shield className="h-5 w-5" />
              ) : (
                <ShieldCheck className="h-5 w-5" />
              )}
            </div>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {platformName} · Master Admin
              </div>
              <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                {isConfigured
                  ? 'Login Super Admin Pusat'
                  : 'Pengaturan Awal Super Admin Pusat'}
              </h1>
            </div>
          </div>

          <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {isConfigured
              ? 'Masuk ke Konsol Pusat Aplikasi untuk mengonfirmasi pendaftaran sekolah baru, mengatur kuota, dan mengelola akses seluruh sekolah.'
              : 'Belum ada kredensial Super Admin Pusat yang ditetapkan. Buat akun Master Admin satu kali di bawah ini untuk mengunci kendali pusat aplikasi.'}
          </p>

          {error && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {!isConfigured && (
              <div>
                <label
                  htmlFor="sa-display-name"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Nama Tampilan Master Admin
                </label>
                <input
                  id="sa-display-name"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="sa-username"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Username Super Admin Pusat
              </label>
              <input
                id="sa-username"
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="superadmin"
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div>
              <label
                htmlFor="sa-password"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                {isConfigured
                  ? 'Password Super Admin Pusat'
                  : 'Buat Password Super Admin (min. 8 karakter)'}
              </label>
              <div className="relative mt-1.5">
                <KeyRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="sa-password"
                  type={showPass ? 'text' : 'password'}
                  required
                  minLength={isConfigured ? 1 : 8}
                  autoComplete={isConfigured ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isConfigured ? 'Masukkan password pusat' : 'Minimal 8 karakter'}
                  className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pr-10 pl-9 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label="Tampilkan atau sembunyikan password"
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {!isConfigured && (
              <div>
                <label
                  htmlFor="sa-confirm-password"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Konfirmasi Password
                </label>
                <div className="relative mt-1.5">
                  <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="sa-confirm-password"
                    type={showPass ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ulangi password"
                    className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pr-3 pl-9 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60 dark:bg-indigo-600 dark:hover:bg-indigo-500"
            >
              <Shield className="h-4 w-4" />
              <span>
                {loading
                  ? 'Memproses...'
                  : isConfigured
                    ? 'Masuk Konsol Super Admin Pusat'
                    : 'Aktifkan & Masuk Super Admin Pusat'}
              </span>
            </button>
          </form>
        </div>
      </div>

      <footer className="mx-auto mt-8 max-w-md text-center text-[11px] text-slate-500 dark:text-slate-400">
        Jalur khusus Master Admin Pusat (<code className="font-mono">/super-admin</code>). Terpisah
        dari Login Admin Sekolah dan Portal Ujian Siswa/Guru.
      </footer>
    </div>
  );
}
