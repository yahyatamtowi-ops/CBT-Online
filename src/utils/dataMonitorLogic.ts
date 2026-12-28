import type {
  DataCleanupCategoryDefinition,
  DataCleanupCategoryId,
  DataMonitorQuotaLimits,
  DataRetentionPolicy,
  QuotaHealthStatus,
} from '../types/platform';

export const DATA_CLEANUP_CATEGORIES: readonly DataCleanupCategoryDefinition[] = [
  {
    id: 'audit_logs',
    label: 'Log Aktivitas & Audit Sistem',
    description:
      'Membersihkan catatan riwayat audit pada konsol pusat maupun masing-masing sekolah tanpa memengaruhi data ujian atau akun.',
    risk: 'safe',
    defaultScheduled: true,
    affectsProviders: ['Google Cloud', 'Neon', 'Firebase'],
  },
  {
    id: 'violation_logs',
    label: 'Riwayat Log Pelanggaran Ujian',
    description:
      'Menghapus catatan riwayat pelanggaran anti-curang lama dari basis data sekolah dan panel monitoring.',
    risk: 'safe',
    defaultScheduled: true,
    affectsProviders: ['Google Cloud', 'Neon'],
  },
  {
    id: 'toilet_requests',
    label: 'Riwayat Izin Keluar / Toilet Siswa',
    description:
      'Menghapus antrean dan riwayat izin keluar siswa yang telah selesai diproses pada sesi ujian sebelumnya.',
    risk: 'safe',
    defaultScheduled: true,
    affectsProviders: ['Google Cloud', 'Neon'],
  },
  {
    id: 'live_events_cache',
    label: 'Cache Sinyal & Event Live Monitoring',
    description:
      'Mengosongkan buffer riwayat sinyal realtime (SSE/polling) dan daftar kunci reset lama agar memori & storage tetap ringan.',
    risk: 'safe',
    defaultScheduled: true,
    affectsProviders: ['Google Cloud', 'Firebase'],
  },
  {
    id: 'hybrid_tombstones',
    label: 'Jejak Hapus (Tombstone) Sinkronisasi SQL',
    description:
      'Menghapus permanen baris berstatus soft-delete pada tabel sinkronisasi PostgreSQL (Cloud SQL / Neon) untuk membebaskan ruang tabel.',
    risk: 'safe',
    defaultScheduled: true,
    affectsProviders: ['Google Cloud', 'Neon'],
  },
  {
    id: 'inactive_sessions',
    label: 'Sesi Login & Token Kedaluwarsa',
    description:
      'Menghapus token sesi login Admin Sekolah dan Super Admin yang sudah kedaluwarsa dari penyimpanan pusat.',
    risk: 'safe',
    defaultScheduled: true,
    affectsProviders: ['Google Cloud', 'Neon'],
  },
  {
    id: 'support_messages',
    label: 'Riwayat Pesan Pengaduan Pelanggan',
    description:
      'Menghapus percakapan lama antara Admin Sekolah dan Super Admin pada menu Pengaduan Pelanggan.',
    risk: 'caution',
    defaultScheduled: false,
    affectsProviders: ['Google Cloud', 'Neon'],
  },
  {
    id: 'pro_payment_proofs',
    label: 'Lampiran Gambar Bukti Pembayaran Mode Pro (Selesai)',
    description:
      'Membersihkan file gambar/PDF bukti bayar berukuran besar pada pengajuan Mode Pro yang sudah disetujui/ditolak/dibatalkan (riwayat transaksi tetap tersimpan).',
    risk: 'caution',
    defaultScheduled: false,
    affectsProviders: ['Google Cloud', 'Neon'],
  },
  {
    id: 'completed_attempts',
    label: 'Riwayat Jawaban & Nilai Ujian Siswa (Selesai)',
    description:
      'Menghapus data lembar jawaban & hasil ujian siswa yang sudah selesai dikumpulkan. Pastikan nilai sudah diekspor/dicadangkan sebelum memilih opsi ini.',
    risk: 'caution',
    defaultScheduled: false,
    affectsProviders: ['Google Cloud', 'Neon'],
  },
] as const;

export const ALLOWED_CLEANUP_CATEGORY_IDS: readonly DataCleanupCategoryId[] =
  DATA_CLEANUP_CATEGORIES.map((c) => c.id);

const CLEANUP_CATEGORY_SET = new Set<string>(ALLOWED_CLEANUP_CATEGORY_IDS);

export function isValidCleanupCategoryId(value: unknown): value is DataCleanupCategoryId {
  return typeof value === 'string' && CLEANUP_CATEGORY_SET.has(value);
}

export function sanitizeCleanupCategoryList(
  raw: unknown,
  fallback: DataCleanupCategoryId[] = []
): DataCleanupCategoryId[] {
  if (!Array.isArray(raw)) return [...fallback];
  const seen = new Set<DataCleanupCategoryId>();
  const out: DataCleanupCategoryId[] = [];
  for (const item of raw) {
    if (isValidCleanupCategoryId(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

export const INTERVAL_DAY_PRESETS: ReadonlyArray<{ days: number; label: string }> = [
  { days: 1, label: 'Setiap Hari (1 Hari)' },
  { days: 7, label: 'Mingguan (7 Hari)' },
  { days: 14, label: '2 Mingguan (14 Hari)' },
  { days: 30, label: 'Bulanan (30 Hari)' },
  { days: 90, label: 'Per Kuartal (90 Hari)' },
];

export const RETENTION_AGE_PRESETS: ReadonlyArray<{ days: number; label: string }> = [
  { days: 0, label: 'Semua data pada kategori terpilih' },
  { days: 7, label: 'Lebih lama dari 7 hari' },
  { days: 14, label: 'Lebih lama dari 14 hari' },
  { days: 30, label: 'Lebih lama dari 30 hari' },
  { days: 60, label: 'Lebih lama dari 60 hari' },
  { days: 90, label: 'Lebih lama dari 90 hari' },
];

export const DEFAULT_DATA_MONITOR_LIMITS: DataMonitorQuotaLimits = {
  firebaseStorageLimitMb: 1024, // 1 GiB Spark / Enterprise Free Tier
  firebaseDailyReadLimit: 50_000,
  firebaseDailyWriteLimit: 40_000,
  firebaseDailyRealtimeLimit: 50_000,
  googleCloudStorageLimitMb: 10_240, // 10 GiB Cloud SQL Developer / Starter
  neonStorageLimitMb: 512, // 512 MB Neon Free Tier
  neonComputeHoursLimit: 190, // 190 CU-hours / month Neon Free Tier
  warningThresholdPercent: 75,
  criticalThresholdPercent: 90,
};

export const DEFAULT_DATA_RETENTION_POLICY: DataRetentionPolicy = {
  enabled: false,
  intervalDays: 30,
  retentionDays: 30,
  categories: DATA_CLEANUP_CATEGORIES.filter((c) => c.defaultScheduled).map((c) => c.id),
};

export function clampInteger(
  raw: unknown,
  fallback: number,
  min: number,
  max: number
): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function sanitizeDataMonitorLimits(raw: unknown): DataMonitorQuotaLimits {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const warning = clampInteger(
    src.warningThresholdPercent,
    DEFAULT_DATA_MONITOR_LIMITS.warningThresholdPercent,
    40,
    95
  );
  const critical = clampInteger(
    src.criticalThresholdPercent,
    DEFAULT_DATA_MONITOR_LIMITS.criticalThresholdPercent,
    Math.min(99, warning + 5),
    99
  );
  return {
    firebaseStorageLimitMb: clampInteger(
      src.firebaseStorageLimitMb,
      DEFAULT_DATA_MONITOR_LIMITS.firebaseStorageLimitMb,
      64,
      1_048_576
    ),
    firebaseDailyReadLimit: clampInteger(
      src.firebaseDailyReadLimit,
      DEFAULT_DATA_MONITOR_LIMITS.firebaseDailyReadLimit,
      1_000,
      100_000_000
    ),
    firebaseDailyWriteLimit: clampInteger(
      src.firebaseDailyWriteLimit,
      DEFAULT_DATA_MONITOR_LIMITS.firebaseDailyWriteLimit,
      1_000,
      100_000_000
    ),
    firebaseDailyRealtimeLimit: clampInteger(
      src.firebaseDailyRealtimeLimit,
      DEFAULT_DATA_MONITOR_LIMITS.firebaseDailyRealtimeLimit,
      1_000,
      100_000_000
    ),
    googleCloudStorageLimitMb: clampInteger(
      src.googleCloudStorageLimitMb,
      DEFAULT_DATA_MONITOR_LIMITS.googleCloudStorageLimitMb,
      64,
      10_485_760
    ),
    neonStorageLimitMb: clampInteger(
      src.neonStorageLimitMb,
      DEFAULT_DATA_MONITOR_LIMITS.neonStorageLimitMb,
      64,
      1_048_576
    ),
    neonComputeHoursLimit: clampInteger(
      src.neonComputeHoursLimit,
      DEFAULT_DATA_MONITOR_LIMITS.neonComputeHoursLimit,
      10,
      100_000
    ),
    warningThresholdPercent: warning,
    criticalThresholdPercent: critical,
  };
}

export function computeNextScheduledRunAt(
  lastRunAt: string | undefined,
  intervalDays: number,
  nowMs: number = Date.now()
): string {
  const safeInterval = clampInteger(intervalDays, 30, 1, 365);
  const intervalMs = safeInterval * 24 * 60 * 60 * 1000;
  const parsedLast = lastRunAt ? Date.parse(lastRunAt) : Number.NaN;
  const baseMs = Number.isFinite(parsedLast) ? parsedLast : nowMs;
  return new Date(baseMs + intervalMs).toISOString();
}

export function sanitizeDataRetentionPolicy(
  raw: unknown,
  nowMs: number = Date.now()
): DataRetentionPolicy {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const enabled = Boolean(src.enabled);
  const intervalDays = clampInteger(
    src.intervalDays,
    DEFAULT_DATA_RETENTION_POLICY.intervalDays,
    1,
    365
  );
  const retentionDays = clampInteger(
    src.retentionDays,
    DEFAULT_DATA_RETENTION_POLICY.retentionDays,
    0,
    365
  );
  const categories = sanitizeCleanupCategoryList(
    src.categories,
    DEFAULT_DATA_RETENTION_POLICY.categories
  );

  const lastRunAt =
    typeof src.lastRunAt === 'string' && Number.isFinite(Date.parse(src.lastRunAt))
      ? new Date(Date.parse(src.lastRunAt)).toISOString()
      : undefined;

  let nextRunAt: string | undefined;
  if (enabled) {
    if (typeof src.nextRunAt === 'string' && Number.isFinite(Date.parse(src.nextRunAt))) {
      nextRunAt = new Date(Date.parse(src.nextRunAt)).toISOString();
    } else {
      nextRunAt = computeNextScheduledRunAt(lastRunAt, intervalDays, nowMs);
    }
  }

  let lastRunSummary: DataRetentionPolicy['lastRunSummary'];
  if (src.lastRunSummary && typeof src.lastRunSummary === 'object') {
    const sum = src.lastRunSummary as Record<string, unknown>;
    if (typeof sum.executedAt === 'string' && Number.isFinite(Date.parse(sum.executedAt))) {
      const rawBreakdown =
        sum.breakdown && typeof sum.breakdown === 'object'
          ? (sum.breakdown as Record<string, unknown>)
          : {};
      const breakdown: Record<string, number> = {};
      for (const [k, v] of Object.entries(rawBreakdown)) {
        if (isValidCleanupCategoryId(k) && typeof v === 'number' && Number.isFinite(v)) {
          breakdown[k] = Math.max(0, Math.round(v));
        }
      }
      lastRunSummary = {
        executedAt: new Date(Date.parse(sum.executedAt)).toISOString(),
        trigger: sum.trigger === 'scheduled' ? 'scheduled' : 'manual',
        totalDeletedItems: Math.max(0, Math.round(Number(sum.totalDeletedItems) || 0)),
        freedBytes: Math.max(0, Math.round(Number(sum.freedBytes) || 0)),
        breakdown,
      };
    }
  }

  return {
    enabled,
    intervalDays,
    retentionDays,
    categories,
    ...(lastRunAt ? { lastRunAt } : {}),
    ...(nextRunAt ? { nextRunAt } : {}),
    ...(lastRunSummary ? { lastRunSummary } : {}),
  };
}

export function isScheduledCleanupDue(
  policy: DataRetentionPolicy | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!policy || !policy.enabled) return false;
  if (!Array.isArray(policy.categories) || policy.categories.length === 0) return false;

  if (policy.nextRunAt) {
    const nextMs = Date.parse(policy.nextRunAt);
    if (Number.isFinite(nextMs)) {
      return nowMs >= nextMs;
    }
  }

  if (policy.lastRunAt) {
    const lastMs = Date.parse(policy.lastRunAt);
    if (Number.isFinite(lastMs)) {
      const intervalMs = clampInteger(policy.intervalDays, 30, 1, 365) * 24 * 60 * 60 * 1000;
      return nowMs >= lastMs + intervalMs;
    }
  }

  return false;
}

export function computeUsagePercent(used: number, limit: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return 0;
  if (used <= 0) return 0;
  const pct = (used / limit) * 100;
  return Math.min(100, Math.round(pct * 100) / 100);
}

export function classifyQuotaHealth(
  usagePercent: number,
  warningThresholdPercent = DEFAULT_DATA_MONITOR_LIMITS.warningThresholdPercent,
  criticalThresholdPercent = DEFAULT_DATA_MONITOR_LIMITS.criticalThresholdPercent
): QuotaHealthStatus {
  if (!Number.isFinite(usagePercent) || usagePercent < warningThresholdPercent) {
    return 'healthy';
  }
  if (usagePercent < criticalThresholdPercent) {
    return 'warning';
  }
  return 'critical';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 1 : 2)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function estimateJsonByteSize(value: unknown): number {
  if (value === null || value === undefined) return 0;
  try {
    const str = JSON.stringify(value);
    if (!str) return 0;
    if (typeof Buffer !== 'undefined') {
      return Buffer.byteLength(str, 'utf8');
    }
    return new TextEncoder().encode(str).length;
  } catch {
    return 0;
  }
}

/**
 * Checks whether a timestamp (ISO string or epoch ms) is older than `olderThanDays`.
 * When `olderThanDays <= 0`, always returns true (delete all matching items).
 */
export function isOlderThanRetentionDays(
  timestampValue: unknown,
  olderThanDays: number,
  nowMs: number = Date.now()
): boolean {
  if (!Number.isFinite(olderThanDays) || olderThanDays <= 0) return true;
  const cutoffMs = nowMs - olderThanDays * 24 * 60 * 60 * 1000;
  let itemMs = Number.NaN;
  if (typeof timestampValue === 'number') {
    itemMs = timestampValue;
  } else if (typeof timestampValue === 'string' && timestampValue.trim()) {
    itemMs = Date.parse(timestampValue);
  }
  if (!Number.isFinite(itemMs)) {
    return false;
  }
  return itemMs < cutoffMs;
}
