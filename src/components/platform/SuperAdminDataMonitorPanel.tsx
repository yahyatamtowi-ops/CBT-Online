import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Cloud,
  ExternalLink,
  Flame,
  HardDrive,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { usePlatform } from '../../context/PlatformContext';
import type {
  DataCleanupCategoryId,
  DataCleanupResultPayload,
  DataMonitorQuotaLimits,
  DataMonitorSnapshot,
  ProviderStorageSnapshot,
  QuotaHealthStatus,
} from '../../types/platform';
import {
  DATA_CLEANUP_CATEGORIES,
  DEFAULT_DATA_MONITOR_LIMITS,
  INTERVAL_DAY_PRESETS,
  RETENTION_AGE_PRESETS,
  computeUsagePercent,
  formatBytes,
} from '../../utils/dataMonitorLogic';
import {
  probeFirebaseClientUsage,
  resetFirebaseDailyClientCounters,
  type FirebaseDailyClientUsage,
} from '../../utils/firebaseQuotaTracker';

interface SuperAdminDataMonitorPanelProps {
  onNotify: (type: 'success' | 'error', text: string) => void;
  onDataMutated?: () => void;
}

function healthBadgeStyle(health: QuotaHealthStatus): {
  label: string;
  barClass: string;
  textClass: string;
  bgClass: string;
} {
  if (health === 'critical') {
    return {
      label: 'Kritis',
      barClass: 'bg-rose-500',
      textClass: 'text-rose-700 dark:text-rose-400',
      bgClass: 'bg-rose-50 border-rose-200 dark:bg-rose-950/40 dark:border-rose-900',
    };
  }
  if (health === 'warning') {
    return {
      label: 'Perlu Perhatian',
      barClass: 'bg-amber-500',
      textClass: 'text-amber-700 dark:text-amber-400',
      bgClass: 'bg-amber-50 border-amber-200 dark:bg-amber-950/40 dark:border-amber-900',
    };
  }
  return {
    label: 'Aman',
    barClass: 'bg-emerald-500',
    textClass: 'text-emerald-700 dark:text-emerald-400',
    bgClass: 'bg-emerald-50 border-emerald-200 dark:bg-emerald-950/40 dark:border-emerald-900',
  };
}

function statusDotClass(status: ProviderStorageSnapshot['status']): string {
  if (status === 'connected_live') return 'bg-emerald-500';
  if (status === 'local_fallback') return 'bg-amber-500';
  if (status === 'error') return 'bg-rose-500';
  return 'bg-slate-400';
}

function formatDateTimeId(iso?: string | null): string {
  if (!iso) return 'Belum pernah';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Belum pernah';
  return new Date(ms).toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function ProviderIcon({ provider }: { provider: ProviderStorageSnapshot['provider'] }) {
  if (provider === 'firebase') {
    return (
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400">
        <Flame className="h-5 w-5" />
      </div>
    );
  }
  if (provider === 'google_cloud') {
    return (
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400">
        <Cloud className="h-5 w-5" />
      </div>
    );
  }
  return (
    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
      <Server className="h-5 w-5" />
    </div>
  );
}

export function SuperAdminDataMonitorPanel({
  onNotify,
  onDataMutated,
}: SuperAdminDataMonitorPanelProps) {
  const {
    fetchDataMonitorSnapshot,
    runSelectiveDataCleanup,
    updateDataMonitorPolicy,
  } = usePlatform();

  const [snapshot, setSnapshot] = useState<DataMonitorSnapshot | null>(null);
  const [fbProbe, setFbProbe] = useState<FirebaseDailyClientUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Quota Limits Editor State
  const [showLimitsEditor, setShowLimitsEditor] = useState(false);
  const [limitsDraft, setLimitsDraft] = useState<DataMonitorQuotaLimits>(
    DEFAULT_DATA_MONITOR_LIMITS
  );
  const [savingLimits, setSavingLimits] = useState(false);

  // Manual Selective Cleanup State
  const [selectedCategories, setSelectedCategories] = useState<DataCleanupCategoryId[]>(() =>
    DATA_CLEANUP_CATEGORIES.filter((c) => c.defaultScheduled).map((c) => c.id)
  );
  const [manualAgeDays, setManualAgeDays] = useState<number>(30);
  const [confirmCleanupOpen, setConfirmCleanupOpen] = useState(false);
  const [runningCleanup, setRunningCleanup] = useState(false);
  const [lastCleanupResult, setLastCleanupResult] =
    useState<DataCleanupResultPayload | null>(null);

  // Optional Scheduled Auto-Cleanup Policy State
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [intervalDays, setIntervalDays] = useState<number>(30);
  const [retentionDays, setRetentionDays] = useState<number>(30);
  const [autoCategories, setAutoCategories] = useState<DataCleanupCategoryId[]>(() =>
    DATA_CLEANUP_CATEGORIES.filter((c) => c.defaultScheduled).map((c) => c.id)
  );
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [runningScheduledNow, setRunningScheduledNow] = useState(false);

  const hydrateControlsFromSnapshot = useCallback((snap: DataMonitorSnapshot) => {
    setSnapshot(snap);
    setLimitsDraft(snap.limits);
    setAutoEnabled(snap.retentionPolicy.enabled);
    setIntervalDays(snap.retentionPolicy.intervalDays);
    setRetentionDays(snap.retentionPolicy.retentionDays);
    setAutoCategories(snap.retentionPolicy.categories);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [serverRes, fbRes] = await Promise.all([
        fetchDataMonitorSnapshot(),
        probeFirebaseClientUsage(),
      ]);
      setFbProbe(fbRes);
      if (!serverRes.ok || !serverRes.data) {
        setErrorMsg(serverRes.error || 'Gagal memuat data pemantauan kuota.');
      } else {
        hydrateControlsFromSnapshot(serverRes.data);
        if (serverRes.data.autoCleanupJustRan) {
          onNotify(
            'success',
            `Pembersihan otomatis berkala berjalan: ${serverRes.data.autoCleanupJustRan.totalDeletedItems} item dibersihkan (${formatBytes(serverRes.data.autoCleanupJustRan.freedBytes)}).`
          );
          onDataMutated?.();
        }
      }
    } catch {
      setErrorMsg('Gagal menghubungi server pusat saat memantau kuota.');
    } finally {
      setLoading(false);
    }
  }, [fetchDataMonitorSnapshot, hydrateControlsFromSnapshot, onDataMutated, onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const categoryMap = useMemo(() => {
    const map = new Map<DataCleanupCategoryId, DataMonitorSnapshot['categories'][number]>();
    for (const c of snapshot?.categories || []) {
      map.set(c.id, c);
    }
    return map;
  }, [snapshot]);

  const selectedEstimatedBytes = useMemo(() => {
    let total = 0;
    for (const id of selectedCategories) {
      total += categoryMap.get(id)?.bytes || 0;
    }
    return total;
  }, [categoryMap, selectedCategories]);

  const selectedEstimatedItems = useMemo(() => {
    let total = 0;
    for (const id of selectedCategories) {
      total += categoryMap.get(id)?.itemCount || 0;
    }
    return total;
  }, [categoryMap, selectedCategories]);

  const toggleManualCategory = (id: DataCleanupCategoryId) => {
    setConfirmCleanupOpen(false);
    setSelectedCategories((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleAutoCategory = (id: DataCleanupCategoryId) => {
    setAutoCategories((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectSafeManualCategories = () => {
    setConfirmCleanupOpen(false);
    setSelectedCategories(
      DATA_CLEANUP_CATEGORIES.filter((c) => c.risk === 'safe').map((c) => c.id)
    );
  };

  const selectAllManualCategories = () => {
    setConfirmCleanupOpen(false);
    setSelectedCategories(DATA_CLEANUP_CATEGORIES.map((c) => c.id));
  };

  const clearManualSelection = () => {
    setConfirmCleanupOpen(false);
    setSelectedCategories([]);
  };

  const handleSaveLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingLimits(true);
    const res = await updateDataMonitorPolicy({ limits: limitsDraft });
    setSavingLimits(false);
    if (!res.ok || !res.data) {
      onNotify('error', res.error || 'Gagal menyimpan batas kuota.');
      return;
    }
    hydrateControlsFromSnapshot(res.data);
    setShowLimitsEditor(false);
    onNotify('success', 'Batas kuota dan ambang peringatan berhasil diperbarui.');
  };

  const handleExecuteManualCleanup = async () => {
    if (selectedCategories.length === 0) {
      onNotify('error', 'Pilih minimal satu kategori data terlebih dahulu.');
      return;
    }
    setRunningCleanup(true);
    const res = await runSelectiveDataCleanup({
      categories: selectedCategories,
      olderThanDays: manualAgeDays,
      trigger: 'manual',
    });
    setRunningCleanup(false);
    setConfirmCleanupOpen(false);
    if (!res.ok || !res.data) {
      onNotify('error', res.error || 'Gagal membersihkan data terpilih.');
      return;
    }
    setLastCleanupResult(res.data);
    hydrateControlsFromSnapshot(res.data.snapshot);
    onDataMutated?.();
    onNotify(
      'success',
      `Berhasil membersihkan ${res.data.totalDeletedItems.toLocaleString('id-ID')} item data (${formatBytes(res.data.freedBytes)} dibebaskan).`
    );
  };

  const handleSaveRetentionPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (autoEnabled && autoCategories.length === 0) {
      onNotify(
        'error',
        'Pilih minimal satu kategori data sebelum mengaktifkan pembersihan berkala.'
      );
      return;
    }
    const safeInterval = Math.max(1, Math.min(365, Math.round(Number(intervalDays) || 30)));
    setSavingPolicy(true);
    const res = await updateDataMonitorPolicy({
      retentionPolicy: {
        enabled: autoEnabled,
        intervalDays: safeInterval,
        retentionDays,
        categories: autoCategories,
      },
    });
    setSavingPolicy(false);
    if (!res.ok || !res.data) {
      onNotify('error', res.error || 'Gagal menyimpan jadwal pembersihan berkala.');
      return;
    }
    hydrateControlsFromSnapshot(res.data);
    onNotify(
      'success',
      autoEnabled
        ? `Pembersihan berkala diaktifkan setiap ${safeInterval} hari sekali.`
        : 'Pembersihan berkala dinonaktifkan.'
    );
  };

  const handleRunScheduledPolicyNow = async () => {
    if (autoCategories.length === 0) {
      onNotify('error', 'Pilih minimal satu kategori data pada jadwal berkala.');
      return;
    }
    setRunningScheduledNow(true);
    const res = await runSelectiveDataCleanup({
      categories: autoCategories,
      olderThanDays: retentionDays,
      trigger: 'scheduled',
    });
    setRunningScheduledNow(false);
    if (!res.ok || !res.data) {
      onNotify('error', res.error || 'Gagal menjalankan pembersihan berkala sekarang.');
      return;
    }
    setLastCleanupResult(res.data);
    hydrateControlsFromSnapshot(res.data.snapshot);
    onDataMutated?.();
    onNotify(
      'success',
      `Jadwal berkala dijalankan manual: ${res.data.totalDeletedItems.toLocaleString('id-ID')} item dibersihkan (${formatBytes(res.data.freedBytes)}).`
    );
  };

  const handleResetDailyFbCounter = async () => {
    resetFirebaseDailyClientCounters();
    const fresh = await probeFirebaseClientUsage();
    setFbProbe(fresh);
    onNotify('success', 'Penghitung operasi harian Firebase di perangkat ini direset ke 0.');
  };

  const primaryBackendLabel =
    snapshot?.primaryStorageBackend === 'google_cloud_sql'
      ? 'Google Cloud SQL (Live)'
      : snapshot?.primaryStorageBackend === 'neon_postgres'
        ? 'Neon PostgreSQL (Live)'
        : snapshot?.runtimeEnvironment === 'netlify'
          ? 'Netlify Blobs (Fallback)'
          : 'Penyimpanan Lokal / Preview';

  const overallBadge = healthBadgeStyle(snapshot?.overallHealth || 'healthy');
  const providerList: ProviderStorageSnapshot[] = snapshot
    ? [
        snapshot.providers.firebase,
        snapshot.providers.googleCloud,
        snapshot.providers.neon,
      ]
    : [];

  return (
    <div data-testid="data-monitor-panel" className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
            <HardDrive className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Pantau Data &amp; Kuota Cloud
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Monitor kapasitas Firebase, Google Cloud SQL, dan Neon agar ruang penyimpanan tetap terkendali.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="toggle-quota-limits-btn"
            onClick={() => setShowLimitsEditor((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Atur Batas Kuota
          </button>
          <button
            type="button"
            data-testid="refresh-data-monitor-btn"
            disabled={loading}
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60 dark:bg-indigo-600 dark:hover:bg-indigo-500"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Segarkan Pantauan
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {errorMsg}
          </span>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="rounded-md bg-rose-100 px-2.5 py-1 text-[11px] font-semibold hover:bg-rose-200 dark:bg-rose-900/60 dark:hover:bg-rose-900"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Top KPI Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Total Data Terkelola
          </p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white">
            {snapshot ? formatBytes(snapshot.totalManagedBytes) : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {snapshot
              ? `${snapshot.totalSchoolsCount} sekolah · ${snapshot.schoolSnapshotsCount} snapshot ujian`
              : 'Memuat ukuran penyimpanan...'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Kesehatan Kuota Cloud
          </p>
          <div className="mt-1.5 flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-bold ${overallBadge.bgClass} ${overallBadge.textClass}`}
            >
              {snapshot?.overallHealth === 'healthy' ? (
                <ShieldCheck className="h-3.5 w-3.5" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" />
              )}
              {overallBadge.label}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Ambang peringatan {snapshot?.limits.warningThresholdPercent ?? 75}% · kritis{' '}
            {snapshot?.limits.criticalThresholdPercent ?? 90}%
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Penyimpanan Utama
          </p>
          <p className="mt-1.5 text-sm font-bold text-slate-900 dark:text-white">
            {primaryBackendLabel}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Terakhir dicek: {formatDateTimeId(snapshot?.generatedAt)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Pembersihan Berkala
          </p>
          <p className="mt-1.5 text-sm font-bold text-slate-900 dark:text-white">
            {snapshot?.retentionPolicy.enabled
              ? `Aktif (Tiap ${snapshot.retentionPolicy.intervalDays} hari)`
              : 'Nonaktif (Manual)'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {snapshot?.retentionPolicy.enabled
              ? `Jadwal berikut: ${formatDateTimeId(snapshot.retentionPolicy.nextRunAt)}`
              : 'Dapat diaktifkan kapan saja di bawah'}
          </p>
        </div>
      </div>

      {/* Collapsible Quota Limits Editor */}
      {showLimitsEditor && (
        <form
          onSubmit={handleSaveLimits}
          data-testid="quota-limits-form"
          className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-5 dark:border-indigo-900/70 dark:bg-indigo-950/20"
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Sesuaikan Batas Kuota Paket Cloud
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Sesuaikan angka di bawah dengan paket langganan Firebase, Google Cloud, dan Neon Anda agar persentase peringatan akurat.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowLimitsEditor(false)}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-white hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-white"
              aria-label="Tutup pengaturan batas kuota"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Kuota Storage Firebase (MB)
              <input
                type="number"
                min={64}
                max={1048576}
                value={limitsDraft.firebaseStorageLimitMb}
                onChange={(e) =>
                  setLimitsDraft((p) => ({
                    ...p,
                    firebaseStorageLimitMb: Number(e.target.value),
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Batas Baca Firestore / Hari
              <input
                type="number"
                min={1000}
                max={100000000}
                value={limitsDraft.firebaseDailyReadLimit}
                onChange={(e) =>
                  setLimitsDraft((p) => ({
                    ...p,
                    firebaseDailyReadLimit: Number(e.target.value),
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Batas Tulis Firestore / Hari
              <input
                type="number"
                min={1000}
                max={100000000}
                value={limitsDraft.firebaseDailyWriteLimit}
                onChange={(e) =>
                  setLimitsDraft((p) => ({
                    ...p,
                    firebaseDailyWriteLimit: Number(e.target.value),
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Kuota Storage Cloud SQL (MB)
              <input
                type="number"
                min={64}
                max={10485760}
                value={limitsDraft.googleCloudStorageLimitMb}
                onChange={(e) =>
                  setLimitsDraft((p) => ({
                    ...p,
                    googleCloudStorageLimitMb: Number(e.target.value),
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Kuota Storage Neon (MB)
              <input
                type="number"
                min={64}
                max={1048576}
                value={limitsDraft.neonStorageLimitMb}
                onChange={(e) =>
                  setLimitsDraft((p) => ({
                    ...p,
                    neonStorageLimitMb: Number(e.target.value),
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Kuota Compute Neon (CU-jam/bln)
              <input
                type="number"
                min={10}
                max={100000}
                value={limitsDraft.neonComputeHoursLimit}
                onChange={(e) =>
                  setLimitsDraft((p) => ({
                    ...p,
                    neonComputeHoursLimit: Number(e.target.value),
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Ambang Peringatan (%)
              <input
                type="number"
                min={40}
                max={95}
                value={limitsDraft.warningThresholdPercent}
                onChange={(e) =>
                  setLimitsDraft((p) => ({
                    ...p,
                    warningThresholdPercent: Number(e.target.value),
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Ambang Kritis (%)
              <input
                type="number"
                min={50}
                max={99}
                value={limitsDraft.criticalThresholdPercent}
                onChange={(e) =>
                  setLimitsDraft((p) => ({
                    ...p,
                    criticalThresholdPercent: Number(e.target.value),
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setLimitsDraft(DEFAULT_DATA_MONITOR_LIMITS)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              Reset Default Free Tier
            </button>
            <button
              type="submit"
              disabled={savingLimits}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              {savingLimits ? 'Menyimpan...' : 'Simpan Batas Kuota'}
            </button>
          </div>
        </form>
      )}

      {/* 3 Cloud Provider Cards */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {providerList.map((prov) => {
          const badge = healthBadgeStyle(prov.health);
          const isFirebase = prov.provider === 'firebase';
          const effectiveUsedBytes =
            isFirebase && fbProbe?.signalDocBytes
              ? Math.max(prov.usedBytes, fbProbe.signalDocBytes)
              : prov.usedBytes;
          const pct = computeUsagePercent(effectiveUsedBytes, prov.limitBytes);

          return (
            <div
              key={prov.provider}
              data-testid={`provider-card-${prov.provider}`}
              className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <ProviderIcon provider={prov.provider} />
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      {prov.displayName}
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {prov.subtitle}
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-bold ${badge.bgClass} ${badge.textClass}`}
                >
                  {badge.label}
                </span>
              </div>

              <div className="mt-3 flex items-center gap-2 text-xs">
                <span className={`h-2 w-2 rounded-full ${statusDotClass(prov.status)}`} />
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {prov.statusLabel}
                </span>
              </div>
              <p className="mt-1 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {prov.hostOrProjectLabel}
              </p>

              {/* Storage Progress Bar */}
              <div className="mt-4">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {formatBytes(effectiveUsedBytes)}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    dari {formatBytes(prov.limitBytes)} ({pct.toFixed(pct < 1 ? 2 : 1)}%)
                  </span>
                </div>
                <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${badge.barClass}`}
                    style={{ width: `${Math.max(effectiveUsedBytes > 0 ? 1.5 : 0, Math.min(100, pct))}%` }}
                  />
                </div>
              </div>

              {prov.errorMessage && (
                <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/30 dark:text-rose-300">
                  {prov.errorMessage}
                </div>
              )}

              {/* Provider Details */}
              <dl className="mt-4 space-y-1.5 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                {prov.details.map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">{row.label}</dt>
                    <dd className="truncate font-semibold text-slate-800 dark:text-slate-200">
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>

              {/* Firebase Live Client Daily Operations Probe */}
              {isFirebase && fbProbe && (
                <div className="mt-3 space-y-2 rounded-xl border border-amber-200/70 bg-amber-50/50 p-3 dark:border-amber-900/50 dark:bg-amber-950/20">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                      Aktivitas Perangkat Hari Ini ({fbProbe.dateKey})
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleResetDailyFbCounter()}
                      className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 hover:underline dark:text-amber-400"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-white/80 px-2 py-1.5 dark:bg-slate-900/70">
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        {fbProbe.reads.toLocaleString('id-ID')}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">Baca</p>
                    </div>
                    <div className="rounded-lg bg-white/80 px-2 py-1.5 dark:bg-slate-900/70">
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        {fbProbe.writes.toLocaleString('id-ID')}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">Tulis</p>
                    </div>
                    <div className="rounded-lg bg-white/80 px-2 py-1.5 dark:bg-slate-900/70">
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        {fbProbe.realtimeUpdates.toLocaleString('id-ID')}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">Sinyal</p>
                    </div>
                  </div>
                  {fbProbe.browserIndexedDbUsedBytes !== null && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Cache IndexedDB Browser:{' '}
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {formatBytes(fbProbe.browserIndexedDbUsedBytes)}
                      </span>
                    </p>
                  )}
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Sinyal Global: {fbProbe.firestoreConnected ? 'Terhubung' : 'Offline'} ·{' '}
                    {formatDateTimeId(fbProbe.lastSignalUpdatedAt)}
                  </p>
                </div>
              )}

              {/* Postgres Table Breakdown when live connected */}
              {!isFirebase && prov.tables && prov.tables.length > 0 && (
                <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <p className="mb-2 text-[11px] font-bold text-slate-700 dark:text-slate-300">
                    Rincian Tabel Database
                  </p>
                  <div className="space-y-1.5">
                    {prov.tables.map((t) => (
                      <div
                        key={t.tableName}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="truncate font-mono text-slate-600 dark:text-slate-400">
                          {t.tableName}
                        </span>
                        <span className="shrink-0 font-semibold text-slate-800 dark:text-slate-200">
                          {t.rowCount.toLocaleString('id-ID')} baris · {formatBytes(t.totalBytes)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-auto pt-4">
                {prov.consoleUrl && (
                  <a
                    href={prov.consoleUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Buka Console {prov.provider === 'firebase' ? 'Firebase' : prov.provider === 'google_cloud' ? 'Google Cloud' : 'Neon'}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Selective Data Reset */}
      <section
        data-testid="selective-cleanup-section"
        className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Trash2 className="h-4 w-4 text-rose-600 dark:text-rose-400" />
              Reset Data Selektif (Beri Ruang Penyimpanan)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Pilih kategori data yang ingin dibersihkan. Akun sekolah, akun guru/pengawas, siswa terdaftar, dan bank soal selalu dilindungi.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={selectSafeManualCategories}
              className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-400"
            >
              Pilih Aman
            </button>
            <button
              type="button"
              onClick={selectAllManualCategories}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              Pilih Semua
            </button>
            <button
              type="button"
              onClick={clearManualSelection}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              Kosongkan
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
            Filter Usia Data:
            <select
              value={manualAgeDays}
              onChange={(e) => {
                setConfirmCleanupOpen(false);
                setManualAgeDays(Number(e.target.value));
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-950"
            >
              {RETENTION_AGE_PRESETS.map((opt) => (
                <option key={opt.days} value={opt.days}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Terpilih:{' '}
            <span className="font-bold text-slate-900 dark:text-white">
              {selectedCategories.length} kategori
            </span>{' '}
            · Total saat ini{' '}
            <span className="font-bold text-slate-900 dark:text-white">
              {selectedEstimatedItems.toLocaleString('id-ID')} item ({formatBytes(selectedEstimatedBytes)})
            </span>
          </p>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {DATA_CLEANUP_CATEGORIES.map((def) => {
            const stat = categoryMap.get(def.id);
            const checked = selectedCategories.includes(def.id);
            return (
              <label
                key={def.id}
                data-testid={`cleanup-cat-${def.id}`}
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
                  checked
                    ? def.risk === 'caution'
                      ? 'border-amber-300 bg-amber-50/60 dark:border-amber-800 dark:bg-amber-950/25'
                      : 'border-indigo-300 bg-indigo-50/50 dark:border-indigo-800 dark:bg-indigo-950/25'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950/40 dark:hover:bg-slate-800/40'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleManualCategory(def.id)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {def.label}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        def.risk === 'caution'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                          : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'
                      }`}
                    >
                      {def.risk === 'caution' ? 'Hati-hati' : 'Aman'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    {def.description}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px]">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {(stat?.itemCount || 0).toLocaleString('id-ID')} item ·{' '}
                      {formatBytes(stat?.bytes || 0)}
                    </span>
                    <span className="text-slate-400">
                      {def.affectsProviders.join(', ')}
                    </span>
                  </div>
                </div>
              </label>
            );
          })}
        </div>

        {/* Result Banner */}
        {lastCleanupResult && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-bold">
                Pembersihan selesai ({formatDateTimeId(lastCleanupResult.executedAt)})
              </p>
              <p className="mt-0.5">
                {lastCleanupResult.totalDeletedItems.toLocaleString('id-ID')} item dihapus ·{' '}
                {formatBytes(lastCleanupResult.freedBytes)} ruang penyimpanan dibebaskan.
              </p>
            </div>
          </div>
        )}

        {/* Inline Confirmation Action Bar (No browser confirm()) */}
        <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          {!confirmCleanupOpen ? (
            <>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Disarankan mengunduh Backup Pusat (JSON) pada menu Audit terlebih dahulu jika memilih kategori berlabel <strong className="font-semibold text-amber-700 dark:text-amber-400">Hati-hati</strong>.
              </p>
              <button
                type="button"
                data-testid="open-confirm-cleanup-btn"
                disabled={selectedCategories.length === 0 || runningCleanup}
                onClick={() => setConfirmCleanupOpen(true)}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Bersihkan Data Terpilih
              </button>
            </>
          ) : (
            <div className="flex w-full flex-col gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-rose-900 dark:bg-rose-950/40">
              <div className="flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Konfirmasi: bersihkan <strong>{selectedCategories.length} kategori</strong>{' '}
                  ({manualAgeDays === 0 ? 'semua usia data' : `lebih lama dari ${manualAgeDays} hari`})? Tindakan ini tidak dapat dibatalkan.
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  disabled={runningCleanup}
                  onClick={() => setConfirmCleanupOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  Batal
                </button>
                <button
                  type="button"
                  data-testid="confirm-cleanup-execute-btn"
                  disabled={runningCleanup}
                  onClick={() => void handleExecuteManualCleanup()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-60"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {runningCleanup ? 'Membersihkan...' : 'Ya, Bersihkan Sekarang'}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Optional Periodic Scheduled Auto-Cleanup */}
      <section
        data-testid="scheduled-cleanup-section"
        className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
      >
        <form onSubmit={handleSaveRetentionPolicy} className="space-y-4">
          <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <CalendarClock className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                Pembersihan Data Berkala Otomatis (Opsional)
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Sistem dapat membersihkan log dan cache lama secara otomatis sesuai interval waktu yang Anda tentukan.
              </p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2.5">
              <input
                type="checkbox"
                data-testid="auto-cleanup-toggle"
                checked={autoEnabled}
                onChange={(e) => setAutoEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                {autoEnabled ? 'Aktifkan Otomatis' : 'Nonaktif'}
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <p className="mb-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                Interval Pembersihan Berkala
              </p>
              <div className="flex flex-wrap gap-1.5">
                {INTERVAL_DAY_PRESETS.map((preset) => (
                  <button
                    key={preset.days}
                    type="button"
                    onClick={() => setIntervalDays(preset.days)}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                      intervalDays === preset.days
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {preset.days} Hari
                  </button>
                ))}
              </div>
              <label className="mt-2.5 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                Atau isi manual (hari):
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={intervalDays}
                  onChange={(e) => setIntervalDays(Number(e.target.value))}
                  className="w-24 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </label>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Batas Usia Data yang Dibersihkan
                <select
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-950"
                >
                  {RETENTION_AGE_PRESETS.map((opt) => (
                    <option key={opt.days} value={opt.days}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/50">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Terakhir berjalan:</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {formatDateTimeId(snapshot?.retentionPolicy.lastRunAt)}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Jadwal berikutnya:</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {autoEnabled && snapshot?.retentionPolicy.enabled
                      ? formatDateTimeId(snapshot.retentionPolicy.nextRunAt)
                      : autoEnabled
                        ? 'Dihitung saat disimpan'
                        : 'Nonaktif'}
                  </span>
                </div>
                {snapshot?.retentionPolicy.lastRunSummary && (
                  <p className="mt-1.5 border-t border-slate-200 pt-1.5 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    Hasil terakhir ({snapshot.retentionPolicy.lastRunSummary.trigger === 'scheduled' ? 'Otomatis' : 'Manual'}):{' '}
                    {snapshot.retentionPolicy.lastRunSummary.totalDeletedItems.toLocaleString('id-ID')} item ·{' '}
                    {formatBytes(snapshot.retentionPolicy.lastRunSummary.freedBytes)}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
              Kategori Data untuk Jadwal Otomatis ({autoCategories.length} dipilih)
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {DATA_CLEANUP_CATEGORIES.map((def) => {
                const checked = autoCategories.includes(def.id);
                return (
                  <label
                    key={def.id}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs transition ${
                      checked
                        ? 'border-indigo-300 bg-indigo-50/50 font-semibold text-slate-900 dark:border-indigo-800 dark:bg-indigo-950/30 dark:text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleAutoCategory(def.id)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                    />
                    <span className="truncate">{def.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
            <button
              type="button"
              data-testid="run-scheduled-now-btn"
              disabled={runningScheduledNow || autoCategories.length === 0}
              onClick={() => void handleRunScheduledPolicyNow()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Play className="h-3.5 w-3.5" />
              {runningScheduledNow ? 'Menjalankan...' : 'Jalankan Sekarang'}
            </button>
            <button
              type="submit"
              data-testid="save-retention-policy-btn"
              disabled={savingPolicy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              {savingPolicy ? 'Menyimpan...' : 'Simpan Jadwal Berkala'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
