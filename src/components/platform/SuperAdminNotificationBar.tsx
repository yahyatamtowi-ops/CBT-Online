import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Building2,
  CheckCheck,
  Clock,
  Crown,
  RefreshCw,
  X,
} from 'lucide-react';
import type {
  ManagedSchoolRecord,
  PlatformAuditEntry,
  ProUpgradeRequest,
} from '../../types/platform';
import { formatIdr } from '../../utils/multiSchool';

const SA_NOTIF_LAST_READ_KEY = 'cerdasexam_sa_notif_last_read_v1';

export type SuperAdminNotifFilter = 'all' | 'schools' | 'pro' | 'activity';

interface SuperAdminNotificationBarProps {
  pendingSchools: ManagedSchoolRecord[];
  pendingProRequests: ProUpgradeRequest[];
  auditLogs: PlatformAuditEntry[];
  loading?: boolean;
  onRefresh: () => void;
  onNavigateToApprovals: () => void;
  onNavigateToProRequests: () => void;
  onNavigateToAuditLogs: () => void;
}

function readStoredLastReadMs(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(SA_NOTIF_LAST_READ_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveStoredLastReadMs(ts: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SA_NOTIF_LAST_READ_KEY, String(ts));
  } catch {
    // ignore storage quota errors
  }
}

function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Baru saja';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Baru saja';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} mnt lalu`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} jam lalu`;
  return new Date(ms).toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function SuperAdminNotificationBar({
  pendingSchools,
  pendingProRequests,
  auditLogs,
  loading = false,
  onRefresh,
  onNavigateToApprovals,
  onNavigateToProRequests,
  onNavigateToAuditLogs,
}: SuperAdminNotificationBarProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<SuperAdminNotifFilter>('all');
  const [lastReadMs, setLastReadMs] = useState<number>(() => readStoredLastReadMs());
  const containerRef = useRef<HTMLDivElement | null>(null);

  const recentAuditLogs = useMemo(() => auditLogs.slice(0, 15), [auditLogs]);

  const unreadAuditCount = useMemo(() => {
    if (lastReadMs <= 0) {
      return Math.min(recentAuditLogs.length, 5);
    }
    return recentAuditLogs.filter((entry) => {
      const ts = Date.parse(entry.timestamp);
      return Number.isFinite(ts) && ts > lastReadMs;
    }).length;
  }, [lastReadMs, recentAuditLogs]);

  const urgentCount = pendingSchools.length + pendingProRequests.length;
  const totalBadgeCount = urgentCount + unreadAuditCount;

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleMarkAllRead = () => {
    const now = Date.now();
    setLastReadMs(now);
    saveStoredLastReadMs(now);
  };

  const showSchools = filter === 'all' || filter === 'schools';
  const showPro = filter === 'all' || filter === 'pro';
  const showActivity = filter === 'all' || filter === 'activity';

  const hasVisibleItems =
    (showSchools && pendingSchools.length > 0) ||
    (showPro && pendingProRequests.length > 0) ||
    (showActivity && recentAuditLogs.length > 0);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-testid="superadmin-notif-bell-btn"
        aria-label={
          totalBadgeCount > 0
            ? `Bilah Notifikasi Super Admin (${totalBadgeCount} pemberitahuan)`
            : 'Bilah Notifikasi Super Admin'
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
        className={`relative inline-flex items-center justify-center rounded-lg border p-1.5 text-xs font-semibold transition ${
          open
            ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-500 dark:bg-indigo-950/60 dark:text-indigo-300'
            : urgentCount > 0
              ? 'border-amber-300 bg-amber-50/90 text-amber-800 hover:bg-amber-100/80 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/60'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700/70'
        }`}
      >
        <Bell className="h-4 w-4" />
        {totalBadgeCount > 0 && (
          <span
            data-testid="superadmin-notif-badge"
            className={`absolute -top-1.5 -right-1.5 inline-flex min-w-[18px] items-center justify-center rounded-full px-1 py-0.5 text-[10px] font-bold leading-none text-white shadow-sm ${
              urgentCount > 0 ? 'bg-rose-600' : 'bg-indigo-600'
            }`}
          >
            {totalBadgeCount > 99 ? '99+' : totalBadgeCount}
          </span>
        )}
      </button>

      {/* Notification content is NEVER rendered unless the bell button is explicitly clicked */}
      {open && (
        <div
          role="dialog"
          aria-label="Pusat Notifikasi Super Admin"
          data-testid="superadmin-notif-panel"
          className="fixed inset-x-3 top-16 z-50 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[400px] dark:border-slate-700 dark:bg-slate-900"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                <h2 className="text-xs font-bold text-slate-900 dark:text-white">
                  Notifikasi Pusat
                </h2>
                {urgentCount > 0 && (
                  <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                    {urgentCount} perlu tindakan
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Pendaftaran sekolah, pengajuan Mode Pro & log aktivitas terbaru
              </p>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onRefresh}
                disabled={loading}
                aria-label="Segarkan notifikasi"
                title="Segarkan data"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={handleMarkAllRead}
                aria-label="Tandai semua aktivitas dibaca"
                title="Tandai dibaca"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <CheckCheck className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Tutup panel notifikasi"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Filter tabs */}
          <div className="grid grid-cols-4 gap-1 border-b border-slate-200 bg-slate-50 p-1.5 dark:border-slate-800 dark:bg-slate-950/60">
            {(
              [
                { id: 'all', label: 'Semua', count: pendingSchools.length + pendingProRequests.length + recentAuditLogs.length },
                { id: 'schools', label: 'Sekolah', count: pendingSchools.length },
                { id: 'pro', label: 'Mode Pro', count: pendingProRequests.length },
                { id: 'activity', label: 'Aktivitas', count: unreadAuditCount },
              ] as const
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                    active
                      ? 'bg-slate-900 text-white dark:bg-indigo-600'
                      : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.count > 0 && (
                    <span
                      className={`rounded px-1 text-[10px] font-bold ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Notification list */}
          <div className="max-h-[380px] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
            {!hasVisibleItems ? (
              <div className="px-4 py-8 text-center">
                <Bell className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600" />
                <p className="mt-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Belum ada notifikasi pada kategori ini
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
                  Pendaftaran sekolah dan pengajuan Mode Pro baru akan muncul otomatis secara realtime.
                </p>
              </div>
            ) : (
              <>
                {showSchools &&
                  pendingSchools.map((school) => (
                    <button
                      key={`notif-school-${school.id}`}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onNavigateToApprovals();
                      }}
                      className="flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-amber-50/70 dark:hover:bg-amber-950/20"
                    >
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                        <Building2 className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                            Pendaftaran Sekolah Baru
                          </span>
                          <span className="shrink-0 text-[10px] font-medium text-slate-400">
                            {formatRelativeTime(school.createdAt)}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-slate-700 dark:text-slate-300">
                          {school.schoolName} · NPSN {school.npsn}
                        </p>
                        <p className="mt-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                          Menunggu konfirmasi aktivasi →
                        </p>
                      </div>
                    </button>
                  ))}

                {showPro &&
                  pendingProRequests.map((req) => (
                    <button
                      key={`notif-pro-${req.id}`}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onNavigateToProRequests();
                      }}
                      className="flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-indigo-50/70 dark:hover:bg-indigo-950/20"
                    >
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                        <Crown className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                            Pengajuan Mode Pro ({req.planName})
                          </span>
                          <span className="shrink-0 text-[10px] font-medium text-slate-400">
                            {formatRelativeTime(req.submittedAt)}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-slate-700 dark:text-slate-300">
                          {req.schoolName} · {formatIdr(req.amountIdr)} ({req.paymentMethod})
                        </p>
                        <p className="mt-0.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-400">
                          Tinjau bukti pembayaran & konfirmasi →
                        </p>
                      </div>
                    </button>
                  ))}

                {showActivity &&
                  recentAuditLogs.map((entry) => {
                    const entryMs = Date.parse(entry.timestamp);
                    const isUnread =
                      lastReadMs <= 0
                        ? false
                        : Number.isFinite(entryMs) && entryMs > lastReadMs;
                    return (
                      <button
                        key={`notif-audit-${entry.id}`}
                        type="button"
                        onClick={() => {
                          handleMarkAllRead();
                          setOpen(false);
                          onNavigateToAuditLogs();
                        }}
                        className={`flex w-full items-start gap-3 px-4 py-2.5 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                          isUnread ? 'bg-indigo-50/40 dark:bg-indigo-950/20' : ''
                        }`}
                      >
                        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          <Activity className="h-3.5 w-3.5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                              {entry.action}
                            </span>
                            <span className="inline-flex shrink-0 items-center gap-0.5 text-[10px] text-slate-400">
                              <Clock className="h-2.5 w-2.5" />
                              {formatRelativeTime(entry.timestamp)}
                            </span>
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                            {entry.detail}
                          </p>
                        </div>
                      </button>
                    );
                  })}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
