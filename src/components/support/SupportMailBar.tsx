import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Building2, Mail, MessageSquare, Shield, X } from 'lucide-react';
import { usePlatform } from '../../context/PlatformContext';
import type {
  SchoolSupportChatPayload,
  SuperAdminSupportInboxPayload,
} from '../../types/platform';

interface SupportMailBarProps {
  role: 'school_admin' | 'super_admin';
  onOpenChat: (schoolId?: string) => void;
  onUnreadCountChange?: (count: number) => void;
}

function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function SupportMailBar({
  role,
  onOpenChat,
  onUnreadCountChange,
}: SupportMailBarProps) {
  const {
    supportChatSyncTick,
    fetchSchoolSupportChat,
    fetchSuperAdminSupportInbox,
  } = usePlatform();

  const [open, setOpen] = useState(false);
  const [schoolChat, setSchoolChat] = useState<SchoolSupportChatPayload | null>(null);
  const [inbox, setInbox] = useState<SuperAdminSupportInboxPayload | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const refresh = useCallback(async () => {
    if (role === 'school_admin') {
      const res = await fetchSchoolSupportChat();
      if (res.ok && res.data) {
        setSchoolChat(res.data);
        onUnreadCountChange?.(res.data.unreadCount);
      }
    } else {
      const res = await fetchSuperAdminSupportInbox();
      if (res.ok && res.data) {
        setInbox(res.data);
        onUnreadCountChange?.(res.data.totalUnread);
      }
    }
  }, [fetchSchoolSupportChat, fetchSuperAdminSupportInbox, onUnreadCountChange, role]);

  useEffect(() => {
    void refresh();
  }, [refresh, supportChatSyncTick]);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void refresh();
    }, 18_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const unreadCount =
    role === 'school_admin' ? schoolChat?.unreadCount || 0 : inbox?.totalUnread || 0;

  const recentSchoolMessages =
    role === 'school_admin'
      ? (schoolChat?.messages || []).slice(-5).reverse()
      : [];

  const recentAdminThreads =
    role === 'super_admin'
      ? (inbox?.threads || []).filter((t) => t.lastMessage).slice(0, 6)
      : [];

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          void refresh();
        }}
        data-testid={
          role === 'super_admin'
            ? 'super-admin-mail-btn'
            : 'school-admin-mail-btn'
        }
        aria-label={
          role === 'super_admin'
            ? `Pesan Pengaduan Pelanggan (${unreadCount} belum dibaca)`
            : `Pesan Developer (${unreadCount} belum dibaca)`
        }
        title={
          role === 'super_admin'
            ? 'Pesan Pengaduan Pelanggan'
            : 'Pesan Hubungi Developer'
        }
        className={`relative inline-flex h-9 w-9 items-center justify-center rounded-lg border text-sm transition ${
          open
            ? 'border-indigo-400 bg-indigo-50 text-indigo-700 dark:border-indigo-500 dark:bg-indigo-950/60 dark:text-indigo-300'
            : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:bg-slate-50 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:text-indigo-300'
        }`}
      >
        <Mail className="h-4 w-4" />
        {unreadCount > 0 && (
          <span
            data-testid={
              role === 'super_admin'
                ? 'super-admin-mail-badge'
                : 'school-admin-mail-badge'
            }
            className="absolute -top-1.5 -right-1.5 inline-flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white shadow-xs ring-2 ring-white dark:ring-slate-900"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          data-testid={
            role === 'super_admin'
              ? 'super-admin-mail-popover'
              : 'school-admin-mail-popover'
          }
          className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:w-96 dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/70">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white">
                {role === 'super_admin' ? 'Pesan Pengaduan Pelanggan' : 'Pesan dari Developer'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {unreadCount > 0
                  ? `${unreadCount} pesan belum dibaca`
                  : 'Semua pesan sudah dibaca'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 dark:hover:bg-slate-800"
              aria-label="Tutup bilah pesan"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
            {role === 'school_admin' ? (
              recentSchoolMessages.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  <MessageSquare className="mx-auto mb-2 h-6 w-6 text-slate-300 dark:text-slate-600" />
                  Belum ada riwayat pesan bersama Developer.
                </div>
              ) : (
                recentSchoolMessages.map((msg) => {
                  const isUnread = msg.senderRole === 'super_admin' && !msg.readBySchoolAdmin;
                  return (
                    <button
                      key={msg.id}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenChat();
                      }}
                      className={`flex w-full items-start gap-2.5 px-4 py-3 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                        isUnread ? 'bg-indigo-50/70 dark:bg-indigo-950/30' : ''
                      }`}
                    >
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                        {msg.senderRole === 'super_admin' ? (
                          <Shield className="h-3.5 w-3.5" />
                        ) : (
                          <Building2 className="h-3.5 w-3.5" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                            {msg.senderName}
                          </span>
                          <span className="shrink-0 text-[10px] text-slate-400">
                            {formatShortTime(msg.createdAt)}
                          </span>
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
                          {msg.body}
                        </p>
                      </div>
                      {isUnread && (
                        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-rose-600" />
                      )}
                    </button>
                  );
                })
              )
            ) : recentAdminThreads.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                <MessageSquare className="mx-auto mb-2 h-6 w-6 text-slate-300 dark:text-slate-600" />
                Belum ada pengaduan atau pesan masuk dari Admin Sekolah.
              </div>
            ) : (
              recentAdminThreads.map((t) => (
                <button
                  key={t.schoolId}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenChat(t.schoolId);
                  }}
                  className={`flex w-full items-start gap-2.5 px-4 py-3 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                    t.unreadForSuperAdmin > 0 ? 'bg-indigo-50/70 dark:bg-indigo-950/30' : ''
                  }`}
                >
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                    <Building2 className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                        {t.schoolName}
                      </span>
                      {t.unreadForSuperAdmin > 0 ? (
                        <span className="inline-flex h-4.5 min-w-[18px] shrink-0 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                          {t.unreadForSuperAdmin}
                        </span>
                      ) : (
                        t.lastMessage && (
                          <span className="shrink-0 text-[10px] text-slate-400">
                            {formatShortTime(t.lastMessage.createdAt)}
                          </span>
                        )
                      )}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
                      {t.lastMessage?.body}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="border-t border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950/70">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenChat();
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700"
            >
              <span>
                {role === 'super_admin'
                  ? 'Buka Pengaduan Pelanggan'
                  : 'Buka Menu Hubungi Developer'}
              </span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
