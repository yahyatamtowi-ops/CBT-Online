import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  Check,
  CheckCheck,
  Headset,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Shield,
} from 'lucide-react';
import { usePlatform } from '../../context/PlatformContext';
import type {
  SchoolSupportChatPayload,
  SuperAdminSupportInboxPayload,
  SupportChatMessage,
  SupportChatThreadSummary,
} from '../../types/platform';

interface SupportChatPanelProps {
  role: 'school_admin' | 'super_admin';
  initialSchoolId?: string | null;
  onUnreadCountChange?: (count: number) => void;
}

function formatChatTime(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) {
      return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function SupportChatPanel({
  role,
  initialSchoolId = null,
  onUnreadCountChange,
}: SupportChatPanelProps) {
  const {
    supportChatSyncTick,
    activeSchoolAdminSchool,
    fetchSchoolSupportChat,
    sendSchoolSupportMessage,
    markSchoolSupportRead,
    fetchSuperAdminSupportInbox,
    sendSuperAdminSupportMessage,
    markSuperAdminSupportRead,
  } = usePlatform();

  // School Admin state
  const [schoolChat, setSchoolChat] = useState<SchoolSupportChatPayload | null>(null);
  // Super Admin state
  const [inbox, setInbox] = useState<SuperAdminSupportInboxPayload | null>(null);
  const [selectedSchoolId, setSelectedSchoolId] = useState<string | null>(initialSchoolId);
  const [threadSearch, setThreadSearch] = useState('');
  const [threadFilter, setThreadFilter] = useState<'all' | 'unread' | 'active'>('all');
  const [mobileShowChat, setMobileShowChat] = useState(Boolean(initialSchoolId));

  // Shared composer & feedback state
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastMsgCountRef = useRef<number>(0);

  useEffect(() => {
    if (initialSchoolId && role === 'super_admin') {
      setSelectedSchoolId(initialSchoolId);
      setMobileShowChat(true);
    }
  }, [initialSchoolId, role]);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError('');
      if (role === 'school_admin') {
        const res = await fetchSchoolSupportChat();
        if (res.ok && res.data) {
          setSchoolChat(res.data);
          onUnreadCountChange?.(res.data.unreadCount);
          if (res.data.unreadCount > 0) {
            void markSchoolSupportRead();
          }
        } else if (!silent) {
          setError(res.error || 'Gagal memuat percakapan.');
        }
      } else {
        const res = await fetchSuperAdminSupportInbox();
        if (res.ok && res.data) {
          setInbox(res.data);
          onUnreadCountChange?.(res.data.totalUnread);
          setSelectedSchoolId((prev) => {
            if (prev && res.data!.threads.some((t) => t.schoolId === prev)) return prev;
            if (initialSchoolId && res.data!.threads.some((t) => t.schoolId === initialSchoolId)) {
              return initialSchoolId;
            }
            return res.data!.threads[0]?.schoolId || null;
          });
        } else if (!silent) {
          setError(res.error || 'Gagal memuat daftar pengaduan.');
        }
      }
      if (!silent) setLoading(false);
    },
    [
      fetchSchoolSupportChat,
      fetchSuperAdminSupportInbox,
      initialSchoolId,
      markSchoolSupportRead,
      onUnreadCountChange,
      role,
    ]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  // Realtime sync on SSE / BroadcastChannel tick
  useEffect(() => {
    if (supportChatSyncTick === 0) return;
    void loadData(true);
  }, [loadData, supportChatSyncTick]);

  // Lightweight safety poll when visible (ensures resilience across sleep/wake)
  useEffect(() => {
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadData(true);
    }, 12_000);
    return () => window.clearInterval(id);
  }, [loadData]);

  // Mark selected thread as read when Super Admin views it
  const selectedThread: SupportChatThreadSummary | null = useMemo(() => {
    if (role !== 'super_admin' || !inbox || !selectedSchoolId) return null;
    return inbox.threads.find((t) => t.schoolId === selectedSchoolId) || null;
  }, [inbox, role, selectedSchoolId]);

  useEffect(() => {
    if (
      role === 'super_admin' &&
      selectedThread &&
      selectedThread.unreadForSuperAdmin > 0
    ) {
      void markSuperAdminSupportRead(selectedThread.schoolId);
    }
  }, [markSuperAdminSupportRead, role, selectedThread]);

  const activeMessages: SupportChatMessage[] = useMemo(() => {
    if (role === 'school_admin') {
      return schoolChat?.messages || [];
    }
    if (!inbox || !selectedSchoolId) return [];
    return inbox.messagesBySchool[selectedSchoolId] || [];
  }, [inbox, role, schoolChat?.messages, selectedSchoolId]);

  useEffect(() => {
    if (activeMessages.length !== lastMsgCountRef.current) {
      lastMsgCountRef.current = activeMessages.length;
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeMessages.length, selectedSchoolId]);

  const filteredThreads = useMemo(() => {
    if (!inbox) return [];
    const q = threadSearch.trim().toLowerCase();
    return inbox.threads.filter((t) => {
      if (threadFilter === 'unread' && t.unreadForSuperAdmin === 0) return false;
      if (threadFilter === 'active' && t.totalMessages === 0) return false;
      if (!q) return true;
      return (
        t.schoolName.toLowerCase().includes(q) ||
        t.npsn.toLowerCase().includes(q) ||
        t.city.toLowerCase().includes(q) ||
        t.adminDisplayName.toLowerCase().includes(q)
      );
    });
  }, [inbox, threadFilter, threadSearch]);

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError('');
    if (role === 'school_admin') {
      const res = await sendSchoolSupportMessage(text);
      if (res.ok && res.data) {
        setSchoolChat(res.data.chat);
        setDraft('');
      } else {
        setError(res.error || 'Gagal mengirim pesan.');
      }
    } else if (selectedSchoolId) {
      const res = await sendSuperAdminSupportMessage(selectedSchoolId, text);
      if (res.ok && res.data) {
        setInbox(res.data.inbox);
        onUnreadCountChange?.(res.data.inbox.totalUnread);
        setDraft('');
      } else {
        setError(res.error || 'Gagal mengirim balasan.');
      }
    }
    setSending(false);
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const renderMessageList = () => {
    if (activeMessages.length === 0) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
            <MessageSquare className="h-6 w-6" />
          </div>
          <h4 className="mt-3 text-sm font-bold text-slate-900 dark:text-white">
            {role === 'school_admin'
              ? 'Belum Ada Percakapan dengan Developer'
              : 'Belum Ada Pesan dengan Sekolah Ini'}
          </h4>
          <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
            {role === 'school_admin'
              ? 'Kirim pertanyaan, kendala teknis, permintaan bantuan Mode Pro, atau saran langsung ke Super Admin / Developer secara realtime.'
              : 'Anda dapat memulai percakapan lebih dulu atau menunggu pengaduan masuk dari Admin Sekolah ini.'}
          </p>
        </div>
      );
    }

    return (
      <div
        data-testid="support-chat-messages"
        className="flex-1 space-y-3 overflow-y-auto px-4 py-4 sm:px-5"
      >
        {activeMessages.map((msg) => {
          const isMine = msg.senderRole === role;
          const isReadByOther =
            role === 'school_admin' ? msg.readBySuperAdmin : msg.readBySchoolAdmin;

          return (
            <div
              key={msg.id}
              data-testid={`support-msg-${msg.senderRole}`}
              className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 shadow-2xs sm:max-w-[75%] ${
                  isMine
                    ? 'rounded-br-sm bg-indigo-600 text-white'
                    : 'rounded-bl-sm border border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                }`}
              >
                <div
                  className={`mb-1 flex items-center gap-1.5 text-[11px] font-semibold ${
                    isMine
                      ? 'text-indigo-100'
                      : 'text-indigo-600 dark:text-indigo-400'
                  }`}
                >
                  {msg.senderRole === 'super_admin' ? (
                    <Shield className="h-3 w-3 shrink-0" />
                  ) : (
                    <Building2 className="h-3 w-3 shrink-0" />
                  )}
                  <span>{msg.senderName}</span>
                </div>
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                  {msg.body}
                </p>
                <div
                  className={`mt-1.5 flex items-center justify-end gap-1 text-[10px] ${
                    isMine ? 'text-indigo-200' : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  <span>{formatChatTime(msg.createdAt)}</span>
                  {isMine &&
                    (isReadByOther ? (
                      <CheckCheck className="h-3.5 w-3.5 text-emerald-300" aria-label="Dibaca" />
                    ) : (
                      <Check className="h-3.5 w-3.5 opacity-80" aria-label="Terkirim" />
                    ))}
                </div>
              </div>
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>
    );
  };

  // School Admin single-thread view ("Hubungi Developer")
  if (role === 'school_admin') {
    return (
      <div
        data-testid="school-support-chat-panel"
        className="flex h-[calc(100vh-14rem)] min-h-[500px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
              <Headset className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Hubungi Developer & Super Admin Pusat
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Obrolan langsung realtime untuk bantuan teknis, kuota, dan Mode Pro ·{' '}
                {activeSchoolAdminSchool?.schoolName || schoolChat?.schoolName || 'Sekolah Anda'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadData(false)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Segarkan
          </button>
        </div>

        {error && (
          <div className="border-b border-rose-200 bg-rose-50 px-5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="flex flex-1 flex-col overflow-hidden bg-slate-50/60 dark:bg-slate-950/40">
          {loading && !schoolChat ? (
            <div className="flex flex-1 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
            </div>
          ) : (
            renderMessageList()
          )}
        </div>

        <form
          onSubmit={handleSend}
          className="border-t border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-end gap-2.5">
            <textarea
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              maxLength={2000}
              data-testid="support-chat-input"
              placeholder="Tulis pesan, keluhan, atau pertanyaan ke Developer... (Enter untuk kirim)"
              className="flex-1 resize-none rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-900"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              data-testid="support-chat-send-btn"
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              <span className="hidden sm:inline">Kirim</span>
            </button>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400">
            <span>Tekan Enter untuk kirim · Shift+Enter untuk baris baru</span>
            <span className="font-mono">{draft.length}/2000</span>
          </div>
        </form>
      </div>
    );
  }

  // Super Admin multi-school inbox view ("Pengaduan Pelanggan")
  return (
    <div
      data-testid="super-admin-support-panel"
      className="flex h-[calc(100vh-14rem)] min-h-[540px] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Left column: School threads list */}
      <div
        className={`w-full shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 lg:flex lg:w-80 xl:w-96 ${
          mobileShowChat ? 'hidden' : 'flex'
        }`}
      >
        <div className="border-b border-slate-200 p-4 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Pengaduan Pelanggan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Chat realtime bersama Admin Sekolah
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadData(false)}
              disabled={loading}
              aria-label="Segarkan daftar pengaduan"
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="relative mt-3">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={threadSearch}
              onChange={(e) => setThreadSearch(e.target.value)}
              placeholder="Cari nama sekolah, NPSN, kota..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="mt-2.5 flex gap-1.5">
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'unread', label: `Belum Dibaca (${inbox?.totalUnread || 0})` },
                { id: 'active', label: 'Ada Pesan' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setThreadFilter(f.id)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  threadFilter === f.id
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
          {loading && !inbox ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
            </div>
          ) : filteredThreads.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              {inbox && inbox.threads.length === 0
                ? 'Belum ada sekolah terdaftar untuk diajak berdiskusi.'
                : 'Tidak ada percakapan sekolah yang cocok dengan filter.'}
            </div>
          ) : (
            filteredThreads.map((t) => {
              const isSelected = t.schoolId === selectedSchoolId;
              return (
                <button
                  key={t.schoolId}
                  type="button"
                  data-testid={`support-thread-${t.schoolId}`}
                  onClick={() => {
                    setSelectedSchoolId(t.schoolId);
                    setMobileShowChat(true);
                  }}
                  className={`flex w-full items-start gap-3 px-4 py-3 text-left transition ${
                    isSelected
                      ? 'bg-indigo-50/90 dark:bg-indigo-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div
                    className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                      t.unreadForSuperAdmin > 0
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    <Building2 className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-bold text-slate-900 dark:text-white">
                        {t.schoolName}
                      </span>
                      {t.unreadForSuperAdmin > 0 && (
                        <span className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-rose-600 px-1.5 text-[10px] font-bold text-white">
                          {t.unreadForSuperAdmin}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono">{t.npsn}</span>
                      <span>·</span>
                      <span className="truncate">{t.city}</span>
                    </div>
                    <p className="mt-1 truncate text-xs text-slate-600 dark:text-slate-300">
                      {t.lastMessage ? (
                        <>
                          {t.lastMessage.senderRole === 'super_admin' && (
                            <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                              Anda:{' '}
                            </span>
                          )}
                          {t.lastMessage.body}
                        </>
                      ) : (
                        <span className="italic text-slate-400">Belum ada pesan</span>
                      )}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right column: Active chat room */}
      <div
        className={`min-w-0 flex-1 flex-col ${
          mobileShowChat ? 'flex' : 'hidden lg:flex'
        }`}
      >
        {selectedThread ? (
          <>
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-3.5 dark:border-slate-800 dark:bg-slate-950/60 sm:px-5">
              <div className="flex min-w-0 items-center gap-3">
                <button
                  type="button"
                  onClick={() => setMobileShowChat(false)}
                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 lg:hidden dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  aria-label="Kembali ke daftar sekolah"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                      {selectedThread.schoolName}
                    </h3>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        selectedThread.proStatus === 'active'
                          ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                          : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {selectedThread.proStatus === 'active' ? 'PRO' : 'Reguler'}
                    </span>
                  </div>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                    Admin: {selectedThread.adminDisplayName} · NPSN {selectedThread.npsn} ·{' '}
                    {selectedThread.city}
                  </p>
                </div>
              </div>
              <div className="shrink-0 text-right text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                Realtime Aktif
              </div>
            </div>

            {error && (
              <div className="border-b border-rose-200 bg-rose-50 px-5 py-2 text-xs font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
              </div>
            )}

            <div className="flex flex-1 flex-col overflow-hidden bg-slate-50/60 dark:bg-slate-950/40">
              {renderMessageList()}
            </div>

            <form
              onSubmit={handleSend}
              className="border-t border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-end gap-2.5">
                <textarea
                  rows={2}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  maxLength={2000}
                  data-testid="support-chat-input"
                  placeholder={`Balas ${selectedThread.schoolName}... (Enter untuk kirim)`}
                  className="flex-1 resize-none rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-900"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  data-testid="support-chat-send-btn"
                  className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  <span className="hidden sm:inline">Balas</span>
                </button>
              </div>
            </form>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <MessageSquare className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-300">
              Pilih sekolah di sebelah kiri untuk membuka percakapan
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
