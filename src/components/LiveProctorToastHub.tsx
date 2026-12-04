import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  CheckCheck,
  CheckCircle2,
  Clock,
  DoorOpen,
  Lock,
  ShieldAlert,
  Siren,
  Unlock,
  X,
} from 'lucide-react';
import { useCBT } from '../context/CBTContext';
import type {
  ExamAttempt,
  Role,
  ToiletPermissionRequest,
  ViolationLog,
} from '../types/cbt';
import { filterActiveToiletRequests } from '../utils/cbtLogic';
import { speakToiletRequestAlert } from '../utils/audioAlert';
import {
  filterScopedLockedAttempts,
  filterScopedViolations,
} from '../utils/realtimeSync';
import {
  classifyViolation,
  evaluateIncomingCriticalAlerts,
  formatViolationClock,
} from '../utils/violationAnalytics';

function playStaffChime(kind: 'violation' | 'toilet' | 'critical') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();

    if (kind === 'critical') {
      [0, 0.18, 0.36].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1046, ctx.currentTime + offset);
        osc.frequency.setValueAtTime(784, ctx.currentTime + offset + 0.08);
        gain.gain.setValueAtTime(0.11, ctx.currentTime + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.15);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + offset);
        osc.stop(ctx.currentTime + offset + 0.16);
      });
      window.setTimeout(() => {
        ctx.close().catch(() => {});
      }, 650);
      return;
    }

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    if (kind === 'toilet') {
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
    } else {
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.16);
    }
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 340);
  } catch {
    // Ignore autoplay or Web Audio restrictions
  }
}

function dispatchBrowserNotification(
  title: string,
  body: string,
  tag: string,
  onClickFocus?: () => void
) {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return;
  }
  if (Notification.permission !== 'granted') return;
  try {
    const notification = new Notification(title, {
      body,
      tag,
      requireInteraction: true,
    });
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore window focus errors
      }
      onClickFocus?.();
      notification.close();
    };
  } catch {
    // Ignore browser notification errors
  }
}

function formatElapsedDuration(requestedAt: string, nowMs: number): string {
  const start = Date.parse(requestedAt);
  if (!Number.isFinite(start)) return '00:00';
  const totalSec = Math.max(0, Math.floor((nowMs - start) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface StaffNotificationBarProps {
  role: Extract<Role, 'admin' | 'teacher' | 'proctor'>;
  buttonTestId: string;
  allowedPackageIds?: string[];
  allowedClasses?: string[];
  unreadViolationIds?: Set<string>;
  soundEnabled?: boolean;
  desktopPushEnabled?: boolean;
  onMarkAllRead?: () => void;
  onOpenViolations?: () => void;
  onOpenMonitoring?: (packageId?: string) => void;
}

type NotificationFilter = 'all' | 'locked' | 'toilet' | 'violations';

/**
 * Click-to-open real-time Notification Center mounted in Super Admin, Teacher, and Proctor headers.
 * - While closed (default), ZERO notification data, banners, or floating popups are shown on the page.
 * - Badge counts update automatically in real time via SSE/BroadcastChannel without requiring refresh.
 * - Clicking the Notifikasi button reveals all active locked exams, toilet permission requests,
 *   and recent violations with inline actions (Buka Kunci & Konfirmasi Izin).
 */
export function StaffNotificationBar({
  role,
  buttonTestId,
  allowedPackageIds,
  allowedClasses,
  unreadViolationIds,
  soundEnabled = true,
  desktopPushEnabled = true,
  onMarkAllRead,
  onOpenViolations,
  onOpenMonitoring,
}: StaffNotificationBarProps) {
  const { db, confirmToiletLeave, unlockOrResetAttempt } = useCBT();
  const [isOpen, setIsOpen] = useState(false);
  const [activeFilter, setActiveFilter] = useState<NotificationFilter>('all');
  const [unlockingId, setUnlockingId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const containerRef = useRef<HTMLDivElement | null>(null);

  const scopedViolations = useMemo(
    () =>
      filterScopedViolations({
        violations: db.violations || [],
        role,
        allowedPackageIds,
        allowedClasses,
      }),
    [db.violations, role, allowedPackageIds, allowedClasses]
  );

  const scopedLockedAttempts = useMemo(
    () =>
      filterScopedLockedAttempts({
        attempts: db.attempts || [],
        maxViolationTolerance: db.security.maxViolationTolerance,
        role,
        allowedPackageIds,
        allowedClasses,
      }),
    [
      db.attempts,
      db.security.maxViolationTolerance,
      role,
      allowedPackageIds,
      allowedClasses,
    ]
  );

  const activeToiletRequests = useMemo(
    () =>
      filterActiveToiletRequests({
        requests: db.toiletRequests || [],
        role,
        allowedPackageIds,
        allowedClasses,
      }),
    [db.toiletRequests, role, allowedPackageIds, allowedClasses]
  );

  const pendingToiletCount = useMemo(
    () => activeToiletRequests.filter((r) => r.status === 'pending').length,
    [activeToiletRequests]
  );

  const unreadViolationsCount = useMemo(() => {
    if (unreadViolationIds) return unreadViolationIds.size;
    return scopedViolations.length;
  }, [scopedViolations.length, unreadViolationIds]);

  const totalBadgeCount =
    scopedLockedAttempts.length + pendingToiletCount + unreadViolationsCount;

  const hasUrgentAction = scopedLockedAttempts.length > 0 || pendingToiletCount > 0;

  // Track known IDs so newly arriving real-time events trigger optional audio/push alerts
  // WITHOUT ever injecting floating toasts or inline cards onto the page.
  const knownViolationIdsRef = useRef<Set<string> | null>(null);
  const knownLockedKeysRef = useRef<Set<string> | null>(null);
  const knownToiletIdsRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (knownViolationIdsRef.current === null) {
      knownViolationIdsRef.current = new Set(scopedViolations.map((v) => v.id));
      return;
    }
    const newlyArrived = scopedViolations.filter(
      (v) => !knownViolationIdsRef.current!.has(v.id)
    );
    if (newlyArrived.length === 0) return;
    for (const v of newlyArrived) knownViolationIdsRef.current.add(v.id);

    const criticalAlerts = evaluateIncomingCriticalAlerts({
      allTeacherViolations: scopedViolations,
      newlyArrivedViolations: newlyArrived,
    });
    if (criticalAlerts.length > 0) {
      const top = criticalAlerts[0];
      if (soundEnabled) playStaffChime('critical');
      if (desktopPushEnabled) {
        const tags = top.categories.map((c) => c.englishTag).join(', ');
        dispatchBrowserNotification(
          `CRITICAL VIOLATION — ${top.studentName} (${top.className})`,
          `${top.countInWindow}x pelanggaran berat dalam ${top.windowSeconds} detik (${tags}).`,
          `${role}-critical-${top.studentNisn}-${top.packageId}`,
          () => setIsOpen(true)
        );
      }
      return;
    }
    if (soundEnabled) playStaffChime('violation');
  }, [scopedViolations, soundEnabled, desktopPushEnabled, role]);

  useEffect(() => {
    const makeLockKey = (a: ExamAttempt) =>
      `${a.id}:${a.submittedAt || a.updatedAt || a.violationCount}`;
    if (knownLockedKeysRef.current === null) {
      knownLockedKeysRef.current = new Set(scopedLockedAttempts.map(makeLockKey));
      return;
    }
    const newlyLocked = scopedLockedAttempts.filter(
      (a) => !knownLockedKeysRef.current!.has(makeLockKey(a))
    );
    if (newlyLocked.length === 0) return;
    for (const a of newlyLocked) knownLockedKeysRef.current.add(makeLockKey(a));
    const newest = newlyLocked[0];
    if (soundEnabled) playStaffChime('critical');
    if (desktopPushEnabled) {
      const pkgTitle =
        db.packages.find((p) => p.id === newest.packageId)?.title || 'Paket Ujian';
      dispatchBrowserNotification(
        `UJIAN TERKUNCI — ${newest.studentName} (${newest.className})`,
        `Ujian "${pkgTitle}" terkunci otomatis (${newest.violationCount}x pelanggaran).`,
        `${role}-locked-${newest.id}`,
        () => setIsOpen(true)
      );
    }
  }, [scopedLockedAttempts, soundEnabled, desktopPushEnabled, db.packages, role]);

  useEffect(() => {
    const pendingReqs = activeToiletRequests.filter((r) => r.status === 'pending');
    if (knownToiletIdsRef.current === null) {
      knownToiletIdsRef.current = new Set(pendingReqs.map((r) => r.id));
      return;
    }
    const newlyArrived = pendingReqs.filter(
      (r) => !knownToiletIdsRef.current!.has(r.id)
    );
    if (newlyArrived.length === 0) return;
    for (const r of newlyArrived) knownToiletIdsRef.current.add(r.id);
    const newest = newlyArrived[0];
    if (soundEnabled) {
      speakToiletRequestAlert(newest.studentName, newest.id);
    }
    if (desktopPushEnabled) {
      dispatchBrowserNotification(
        `IZIN SISWA — ${newest.studentName} (${newest.className})`,
        `${newest.reason} pada ${newest.packageTitle}.`,
        `${role}-toilet-${newest.id}`,
        () => setIsOpen(true)
      );
    }
  }, [activeToiletRequests, soundEnabled, desktopPushEnabled, role]);

  // Tick elapsed duration for active toilet requests only while drawer is open
  useEffect(() => {
    if (!isOpen || activeToiletRequests.length === 0) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isOpen, activeToiletRequests.length]);

  // Close drawer on outside click or Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const recentViolations = useMemo(
    () => scopedViolations.slice(0, 15),
    [scopedViolations]
  );

  const showLockedSection =
    (activeFilter === 'all' || activeFilter === 'locked') &&
    scopedLockedAttempts.length > 0;
  const showToiletSection =
    (activeFilter === 'all' || activeFilter === 'toilet') &&
    activeToiletRequests.length > 0;
  const showViolationsSection =
    (activeFilter === 'all' || activeFilter === 'violations') &&
    recentViolations.length > 0;
  const hasVisibleItems =
    showLockedSection || showToiletSection || showViolationsSection;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-testid={buttonTestId}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={
          totalBadgeCount > 0
            ? `Buka Notifikasi (${totalBadgeCount} notifikasi aktif)`
            : 'Buka Notifikasi'
        }
        className={`relative inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
          isOpen
            ? 'border-indigo-400 dark:border-indigo-600 bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300'
            : hasUrgentAction || totalBadgeCount > 0
              ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50'
              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
        }`}
      >
        <BellRing
          className={`h-3.5 w-3.5 ${
            hasUrgentAction
              ? 'text-rose-600 dark:text-rose-400 animate-pulse'
              : totalBadgeCount > 0
                ? 'text-rose-600 dark:text-rose-400'
                : ''
          }`}
        />
        <span className="hidden sm:inline">Notifikasi</span>
        {totalBadgeCount > 0 && (
          <span
            data-testid={`${role}-notification-badge`}
            className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white font-mono tabular-nums leading-none"
          >
            {totalBadgeCount > 99 ? '99+' : totalBadgeCount}
          </span>
        )}
      </button>

      {/* Notification Data is ONLY rendered when the user explicitly clicks the Notifikasi button */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="Pusat Notifikasi Real-Time"
          data-testid="staff-notification-drawer"
          className="fixed sm:absolute right-2 sm:right-0 top-14 sm:top-full sm:mt-2 z-50 w-[calc(100vw-1rem)] sm:w-[420px] max-h-[80vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
        >
          {/* Drawer Header */}
          <div className="shrink-0 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 px-4 py-3">
            <div className="flex items-center gap-2 min-w-0">
              <BellRing className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <div className="min-w-0">
                <h2 className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                  Pusat Notifikasi Real-Time
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {scopedLockedAttempts.length} terkunci · {pendingToiletCount} izin menunggu · {scopedViolations.length} pelanggaran
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {onMarkAllRead && unreadViolationsCount > 0 && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                  title="Tandai semua pelanggaran telah dibaca"
                >
                  <CheckCheck className="h-3 w-3" />
                  <span>Dibaca</span>
                </button>
              )}
              <button
                type="button"
                aria-label="Tutup panel notifikasi"
                data-testid="close-notification-drawer-btn"
                onClick={() => setIsOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Filter Tabs */}
          <div className="shrink-0 grid grid-cols-4 gap-1 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-[11px] font-semibold">
            {(
              [
                { id: 'all', label: 'Semua', count: scopedLockedAttempts.length + activeToiletRequests.length + scopedViolations.length },
                { id: 'locked', label: 'Terkunci', count: scopedLockedAttempts.length },
                { id: 'toilet', label: 'Izin', count: activeToiletRequests.length },
                { id: 'violations', label: 'Pelanggaran', count: scopedViolations.length },
              ] as Array<{ id: NotificationFilter; label: string; count: number }>
            ).map((tab) => {
              const active = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveFilter(tab.id)}
                  className={`rounded-lg px-2 py-1.5 text-center transition-colors ${
                    active
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.count > 0 && (
                    <span className="ml-1 font-mono text-[10px] opacity-90">
                      ({tab.count})
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {!hasVisibleItems ? (
              <div className="px-6 py-10 text-center space-y-2">
                <BellRing className="h-7 w-7 mx-auto text-slate-300 dark:text-slate-600" />
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Tidak ada notifikasi pada kategori ini.
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Notifikasi pelanggaran, izin toilet, dan ujian terkunci akan masuk otomatis tanpa perlu menyegarkan halaman.
                </p>
              </div>
            ) : (
              <>
                {/* 1. Locked Student Exams */}
                {showLockedSection && (
                  <section
                    aria-label="Ujian Siswa Terkunci"
                    data-testid="drawer-locked-section"
                    className="p-3 space-y-2 bg-rose-50/40 dark:bg-rose-950/15"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400">
                      <Lock className="h-3.5 w-3.5" />
                      <span>Ujian Terkunci Pelanggaran ({scopedLockedAttempts.length})</span>
                    </div>
                    <div className="space-y-2">
                      {scopedLockedAttempts.map((att) => {
                        const pkgTitle =
                          db.packages.find((p) => p.id === att.packageId)?.title ||
                          'Paket Ujian';
                        return (
                          <div
                            key={att.id}
                            data-testid={`drawer-locked-card-${att.id}`}
                            className="rounded-lg border border-rose-200 dark:border-rose-800/80 bg-white dark:bg-slate-900 p-2.5 text-xs space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                                  {att.studentName}{' '}
                                  <span className="font-mono font-normal text-slate-500">
                                    ({att.className})
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                                  {pkgTitle} ·{' '}
                                  <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                                    {att.violationCount}x pelanggaran
                                  </span>
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                data-testid="drawer-unlock-attempt-btn"
                                disabled={unlockingId === att.id}
                                onClick={async () => {
                                  setUnlockingId(att.id);
                                  try {
                                    await unlockOrResetAttempt(att.id, 'unlock');
                                  } finally {
                                    setUnlockingId(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                              >
                                <Unlock className="h-3 w-3" />
                                <span>
                                  {unlockingId === att.id ? 'Membuka...' : 'Buka Kunci'}
                                </span>
                              </button>
                              {onOpenMonitoring && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onOpenMonitoring(att.packageId);
                                    setIsOpen(false);
                                  }}
                                  className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                                >
                                  Live Monitoring
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* 2. Toilet Permission Requests */}
                {showToiletSection && (
                  <section
                    aria-label="Permintaan Izin Siswa"
                    data-testid="drawer-toilet-section"
                    className="p-3 space-y-2 bg-amber-50/40 dark:bg-amber-950/15"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-400">
                      <DoorOpen className="h-3.5 w-3.5" />
                      <span>Permintaan Izin Siswa ({activeToiletRequests.length})</span>
                    </div>
                    <div className="space-y-2">
                      {activeToiletRequests.map((req: ToiletPermissionRequest) => {
                        const isPending = req.status === 'pending';
                        return (
                          <div
                            key={req.id}
                            data-testid={`drawer-toilet-card-${req.id}`}
                            className="rounded-lg border border-amber-200 dark:border-amber-800/80 bg-white dark:bg-slate-900 p-2.5 text-xs space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                                  {req.studentName}{' '}
                                  <span className="font-mono font-normal text-slate-500">
                                    ({req.className})
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                                  {req.reason} · {req.packageTitle}
                                </div>
                                <div className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] text-slate-500 tabular-nums">
                                  <Clock className="h-3 w-3" />
                                  <span>Durasi: {formatElapsedDuration(req.requestedAt, nowMs)}</span>
                                </div>
                              </div>
                              {isPending ? (
                                <button
                                  type="button"
                                  data-testid="drawer-confirm-toilet-btn"
                                  onClick={() => confirmToiletLeave(req.id)}
                                  className="shrink-0 inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  <span>Konfirmasi Izin</span>
                                </button>
                              ) : (
                                <span
                                  data-testid="drawer-toilet-confirmed-badge"
                                  className="shrink-0 inline-flex items-center gap-1 rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  <span>Dikonfirmasi</span>
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* 3. Recent Violations */}
                {showViolationsSection && (
                  <section
                    aria-label="Notifikasi Pelanggaran Terbaru"
                    data-testid="drawer-violations-section"
                    className="p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                        <ShieldAlert className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
                        <span>Pelanggaran Terbaru ({scopedViolations.length})</span>
                      </span>
                      {onOpenViolations && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenViolations();
                            setIsOpen(false);
                          }}
                          className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          Lihat Semua
                        </button>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      {recentViolations.map((v: ViolationLog) => {
                        const cat = classifyViolation(v.type, v.detail);
                        const clk = formatViolationClock(v.timestamp);
                        const isUnread = unreadViolationIds
                          ? unreadViolationIds.has(v.id)
                          : false;
                        return (
                          <div
                            key={v.id}
                            data-testid={`drawer-violation-item-${v.id}`}
                            className={`rounded-lg border p-2.5 text-xs ${
                              cat.severity === 'high'
                                ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50/50 dark:bg-rose-950/20'
                                : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {cat.severity === 'high' ? (
                                  <Siren className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                                ) : (
                                  <ShieldAlert className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                                )}
                                <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                                  {v.studentName} ({v.className})
                                </span>
                                {isUnread && (
                                  <span className="h-1.5 w-1.5 rounded-full bg-rose-600 shrink-0" />
                                )}
                              </div>
                              <span className="font-mono text-[10px] text-slate-500 shrink-0 tabular-nums">
                                {clk.time}
                              </span>
                            </div>
                            <div className="mt-1 text-[11px] font-semibold text-rose-700 dark:text-rose-400">
                              {cat.label}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                              {v.detail}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>

          {/* Footer Action */}
          {onOpenViolations && (
            <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3 py-2 flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Pembaruan real-time aktif
              </span>
              <button
                type="button"
                onClick={() => {
                  onOpenViolations();
                  setIsOpen(false);
                }}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-700"
              >
                Buka Log Pelanggaran
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
