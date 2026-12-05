import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Eye,
  FileText,
  Image as ImageIcon,
  Lock,
  QrCode,
  RefreshCw,
  Send,
  Tag,
  Upload,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import { usePlatform } from '../../context/PlatformContext';
import type {
  ProPaymentProofMeta,
  ProPlanTier,
  SchoolProOverviewPayload,
} from '../../types/platform';
import {
  ALLOWED_PRO_PROOF_MIMES,
  MAX_PRO_PROOF_BYTES,
  PRO_PLAN_OPTIONS,
  calculateTierPromoPricing,
  formatIdr,
} from '../../utils/multiSchool';
import {
  PRO_COMPARISON_MATRIX,
  isSchoolProActive,
  resolveRegularLimits,
} from '../../utils/proEntitlements';
import { ProProofPreviewModal } from '../platform/ProProofPreviewModal';

type PaymentChannelId = 'bank' | 'qris' | 'dana';

const CHANNEL_TO_METHOD_LABEL: Record<PaymentChannelId, string> = {
  bank: 'Transfer Rekening Bank',
  qris: 'QRIS',
  dana: 'DANA (E-Wallet)',
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ProUpgradePanel() {
  const { publicStatus, fetchSchoolProOverview, submitProUpgradeRequest } = usePlatform();
  const regularLimits = resolveRegularLimits(publicStatus?.settings);

  const [overview, setOverview] = useState<SchoolProOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [selectedChannel, setSelectedChannel] = useState<PaymentChannelId>('bank');

  // Request form state
  const [selectedPlanId, setSelectedPlanId] = useState<ProPlanTier>('pro_semester');
  const [selectedTierId, setSelectedTierId] = useState<string>('');
  const [promoCodeInput, setPromoCodeInput] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<string>(CHANNEL_TO_METHOD_LABEL.bank);
  const [senderName, setSenderName] = useState('');
  const [transferNote, setTransferNote] = useState('');
  const [proofFile, setProofFile] = useState<{
    fileName: string;
    mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
    sizeBytes: number;
    dataUrl: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Modal preview
  const [previewProof, setPreviewProof] = useState<{
    proof: ProPaymentProofMeta;
    title: string;
    subtitle: string;
  } | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await fetchSchoolProOverview();
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.error || 'Gagal memuat informasi Mode Pro.');
      return;
    }
    setOverview(res.data);
  }, [fetchSchoolProOverview]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const enabledChannels = useMemo<PaymentChannelId[]>(() => {
    const info = overview?.paymentInfo;
    if (!info) return ['bank', 'qris', 'dana'];
    const list: PaymentChannelId[] = [];
    if (info.bankEnabled !== false) list.push('bank');
    if (info.qrisEnabled) list.push('qris');
    if (info.danaEnabled) list.push('dana');
    return list.length > 0 ? list : ['bank'];
  }, [overview?.paymentInfo]);

  useEffect(() => {
    if (!enabledChannels.includes(selectedChannel)) {
      const fallback = enabledChannels[0] || 'bank';
      setSelectedChannel(fallback);
      setPaymentMethod(CHANNEL_TO_METHOD_LABEL[fallback]);
    }
  }, [enabledChannels, selectedChannel]);

  const handleSelectChannel = (ch: PaymentChannelId) => {
    setSelectedChannel(ch);
    setPaymentMethod(CHANNEL_TO_METHOD_LABEL[ch]);
  };

  const plans = overview?.plans?.length ? overview.plans : PRO_PLAN_OPTIONS;
  const promos = overview?.promos || [];
  const activePlan = plans.find((p) => p.id === selectedPlanId) || plans[0];
  const activePlanTiers = activePlan?.tiers || [];
  const activeTier =
    activePlanTiers.find((t) => t.id === selectedTierId) ||
    activePlanTiers.find((t) => Boolean(t.badge)) ||
    activePlanTiers[0] || {
      id: `${activePlan.id}_default`,
      planId: activePlan.id,
      label: `Kuota ${activePlan.maxStudentsQuota.toLocaleString('id-ID')} Siswa`,
      maxStudentsQuota: activePlan.maxStudentsQuota,
      priceIdr: activePlan.priceIdr,
    };

  useEffect(() => {
    if (activePlanTiers.length > 0 && !activePlanTiers.some((t) => t.id === selectedTierId)) {
      const preferred = activePlanTiers.find((t) => Boolean(t.badge)) || activePlanTiers[0];
      setSelectedTierId(preferred.id);
    }
  }, [activePlanTiers, selectedTierId]);

  const trimmedPromoCode = promoCodeInput.trim().toUpperCase();
  const activePricing = useMemo(
    () =>
      calculateTierPromoPricing(activeTier, promos, {
        ...(trimmedPromoCode ? { promoCode: trimmedPromoCode } : {}),
      }),
    [activeTier, promos, trimmedPromoCode]
  );
  const invalidManualPromo = Boolean(trimmedPromoCode && !activePricing.appliedPromo);

  const handleCopyText = (key: string, value: string) => {
    if (!value) return;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value);
    }
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleProofFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setStatusMsg(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const mime = file.type as 'image/jpeg' | 'image/png' | 'application/pdf';
    if (!ALLOWED_PRO_PROOF_MIMES.includes(mime)) {
      setStatusMsg({
        type: 'err',
        text: 'Format berkas tidak didukung. Unggah bukti pembayaran dalam format JPEG, PNG, atau PDF.',
      });
      return;
    }
    if (file.size > MAX_PRO_PROOF_BYTES) {
      setStatusMsg({
        type: 'err',
        text: 'Ukuran berkas melebihi batas maksimal 5 MB. Silakan kompres berkas terlebih dahulu.',
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProofFile({
          fileName: file.name,
          mimeType: mime,
          sizeBytes: file.size,
          dataUrl: reader.result,
        });
      }
    };
    reader.onerror = () => {
      setStatusMsg({ type: 'err', text: 'Gagal membaca berkas bukti pembayaran.' });
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    if (!proofFile) {
      setStatusMsg({
        type: 'err',
        text: 'Unggah bukti pembayaran (JPEG, PNG, atau PDF) terlebih dahulu sebelum mengirim.',
      });
      return;
    }

    setSubmitting(true);
    const res = await submitProUpgradeRequest({
      planId: selectedPlanId,
      tierId: activeTier.id,
      promoId: activePricing.appliedPromo?.id,
      promoCode: trimmedPromoCode || undefined,
      paymentMethod,
      senderName: senderName.trim(),
      transferNote: transferNote.trim() || undefined,
      proof: {
        fileName: proofFile.fileName,
        mimeType: proofFile.mimeType,
        dataUrl: proofFile.dataUrl,
      },
    });
    setSubmitting(false);

    if (!res.ok) {
      setStatusMsg({
        type: 'err',
        text: res.error || 'Gagal mengirim permintaan akses Mode Pro.',
      });
      return;
    }

    setSenderName('');
    setTransferNote('');
    setProofFile(null);
    setStatusMsg({
      type: 'ok',
      text: 'Permintaan akses Mode Pro beserta bukti pembayaran berhasil dikirim. Menunggu konfirmasi Super Admin Pusat.',
    });
    await loadOverview();
  };

  const school = overview?.school;
  const proStatus = school?.proStatus || 'free';
  const proIsActive = isSchoolProActive(school || undefined);
  const effectiveQuota = proIsActive
    ? school?.maxStudents || 5000
    : regularLimits.maxStudents;
  const requests = overview?.requests || [];
  const payInfo = overview?.paymentInfo;

  const paymentMethodOptions = useMemo(() => {
    const opts = enabledChannels.map((c) => CHANNEL_TO_METHOD_LABEL[c]);
    if (!opts.includes(paymentMethod)) {
      opts.push(paymentMethod);
    }
    return opts;
  }, [enabledChannels, paymentMethod]);

  return (
    <div className="space-y-5 pb-20">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-bold tracking-tight text-slate-900 sm:text-2xl dark:text-slate-100">
            <Crown className="h-5 w-5 text-amber-500" />
            <span>Mode Pro Platform Berbayar</span>
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
            Buka seluruh fitur ujian, cetak laporan PDF, tema &amp; font premium, pengawas khusus, serta kuota peserta besar.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Muat Ulang Status</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {statusMsg && (
        <div
          role="status"
          data-testid="admin-pro-status-msg"
          className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            statusMsg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300'
          }`}
        >
          {statusMsg.type === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* Current Subscription Status Card */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Status Langganan Sekolah Saat Ini
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2.5">
              <span className="text-lg font-bold text-slate-900 dark:text-white">
                {proIsActive
                  ? school?.proPlanName || 'Mode Pro Aktif'
                  : proStatus === 'pending'
                    ? 'Mode Reguler · Menunggu Verifikasi Pro'
                    : 'Mode Reguler (Gratis · Fitur Terbatas)'}
              </span>
              {proIsActive && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Semua Fitur Terbuka
                </span>
              )}
              {proStatus === 'pending' && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
                  <Clock className="h-3.5 w-3.5" />
                  Menunggu Konfirmasi Super Admin
                </span>
              )}
              {proStatus === 'rejected' && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 dark:text-rose-400">
                  <XCircle className="h-3.5 w-3.5" />
                  Pengajuan Terakhir Ditolak
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {school?.schoolName} · NPSN{' '}
              <span className="font-mono tabular-nums">{school?.npsn || '—'}</span>
              {school?.proExpiresAt && proIsActive && (
                <>
                  {' '}
                  · Berlaku hingga{' '}
                  <strong className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {new Date(school.proExpiresAt).toLocaleDateString('id-ID', {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}
                  </strong>
                </>
              )}
            </p>
          </div>

          <div className="flex items-center gap-4 border-t border-slate-100 pt-3 sm:border-t-0 sm:pt-0 dark:border-slate-800">
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Batas Kuota Peserta Aktif
              </div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums dark:text-white">
                {effectiveQuota.toLocaleString('id-ID')}{' '}
                <span className="font-sans text-xs font-medium text-slate-500">siswa</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Comparison Matrix: Mode Reguler vs Mode Pro */}
      <section
        data-testid="pro-comparison-matrix"
        className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Perbandingan Fitur Mode Reguler vs Mode Pro
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Mode Reguler dibatasi untuk uji coba skala kecil. Mode Pro membuka akses penuh seluruh fitur operasional sekolah.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Fitur / Kapasitas</th>
                <th className="px-4 py-2.5 font-semibold">Mode Reguler</th>
                <th className="px-4 py-2.5 font-semibold text-indigo-700 dark:text-indigo-300">
                  Mode Pro (Akses Penuh)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {PRO_COMPARISON_MATRIX.map((row) => {
                const proQuotas = plans.map((p) => p.maxStudentsQuota).filter((q) => q > 0);
                const minProQuota = proQuotas.length > 0 ? Math.min(...proQuotas) : 2000;
                const maxProQuota = proQuotas.length > 0 ? Math.max(...proQuotas) : 5000;
                let regularText = row.regular;
                let proText = row.pro;
                if (row.feature === 'Manajemen Siswa & Kelas') {
                  regularText = `Maks. ${regularLimits.maxStudents.toLocaleString('id-ID')} Siswa (setara ${regularLimits.maxClasses} Kelas)`;
                  proText =
                    minProQuota === maxProQuota
                      ? `Hingga ${maxProQuota.toLocaleString('id-ID')} Siswa & kelas tanpa batas`
                      : `Hingga ${minProQuota.toLocaleString('id-ID')} – ${maxProQuota.toLocaleString('id-ID')}+ Siswa & kelas tanpa batas`;
                } else if (row.feature === 'Manajemen Akun Guru') {
                  regularText = `Maks. ${regularLimits.maxTeachers} Guru`;
                } else if (row.feature === 'Sesi & Jadwal Ujian') {
                  regularText = `Maks. ${regularLimits.maxSchedulesPerTeacher} Jadwal per Guru`;
                }
                return (
                  <tr key={row.feature} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-slate-100">
                      {row.feature}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5">
                        <Lock className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
                        <span>{regularText}</span>
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-emerald-700 dark:text-emerald-400">
                      <span className="inline-flex items-center gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>{proText}</span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Active Promos Highlight Banner */}
      {promos.length > 0 && (
        <section
          data-testid="admin-pro-active-promos-banner"
          className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/30"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white">
              <Tag className="h-3.5 w-3.5" />
              Promo Aktif Tersedia
            </span>
            <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
              Potongan harga otomatis diterapkan pada paket kuota yang memenuhi syarat!
            </span>
          </div>
          <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {promos.map((p) => (
              <div
                key={p.id}
                className="flex items-start justify-between gap-2 rounded-lg border border-emerald-200/90 bg-white px-3 py-2 text-xs dark:border-emerald-900/50 dark:bg-slate-900/90"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                      {p.code}
                    </span>
                    <span className="truncate font-bold text-slate-900 dark:text-white">
                      {p.title}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {p.scope === 'all'
                      ? 'Berlaku untuk seluruh paket Mode Pro'
                      : `Berlaku untuk ${p.targetTierIds.length} paket pilihan`}
                  </div>
                </div>
                <span className="shrink-0 rounded-md bg-emerald-100 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                  {p.discountType === 'percent'
                    ? `-${p.discountValue}%`
                    : `-${formatIdr(p.discountValue)}`}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Plan & Quota Tier Selection Grid */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            1. Pilih Durasi &amp; Kuota Maksimal Siswa Mode Pro
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Aktivasi diverifikasi langsung oleh Super Admin Pusat
          </span>
        </div>

        {/* Step 1A: Mode Pro Duration Tabs */}
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
          {plans.map((plan) => {
            const selected = selectedPlanId === plan.id;
            const planTiers = plan.tiers || [];
            const tierPricings = planTiers.map((t) => calculateTierPromoPricing(t, promos));
            const lowestFinal =
              tierPricings.length > 0
                ? Math.min(...tierPricings.map((tp) => tp.finalPriceIdr))
                : plan.priceIdr;
            const hasAnyPromo = tierPricings.some((tp) => tp.appliedPromo !== null);
            return (
              <button
                key={plan.id}
                type="button"
                data-testid={`pro-plan-${plan.id}`}
                onClick={() => setSelectedPlanId(plan.id)}
                className={`flex flex-col justify-between rounded-xl border p-4 text-left transition ${
                  selected
                    ? 'border-indigo-600 bg-indigo-50/40 ring-2 ring-indigo-600/20 dark:border-indigo-400 dark:bg-indigo-950/30'
                    : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      {plan.name}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {hasAnyPromo && (
                        <span className="rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                          PROMO
                        </span>
                      )}
                      <span
                        className={`h-4 w-4 rounded-full border-2 ${
                          selected
                            ? 'border-indigo-600 bg-indigo-600'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      />
                    </div>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Mulai
                    </span>
                    <span className="font-mono text-xl font-bold text-indigo-700 tabular-nums dark:text-indigo-300">
                      {formatIdr(lowestFinal)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Masa aktif {plan.durationMonths} bulan · {planTiers.length} pilihan kuota (s/d{' '}
                    <span className="font-mono font-semibold tabular-nums">
                      {plan.maxStudentsQuota.toLocaleString('id-ID')}
                    </span>{' '}
                    siswa)
                  </div>

                  <ul className="mt-3 space-y-1.5 border-t border-slate-100 pt-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
                    {plan.highlights.map((item) => (
                      <li key={item} className="flex items-start gap-1.5">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </button>
            );
          })}
        </div>

        {/* Step 1B: Quota Tiers for Selected Mode Pro */}
        <div
          data-testid="admin-pro-quota-tiers"
          className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                Pilih Kuota Maksimal Siswa — {activePlan.name}
              </h3>
            </div>
            {promos.length > 0 && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={promoCodeInput}
                  onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                  data-testid="admin-promo-code-input"
                  placeholder="Kode promo (opsional)"
                  className="w-44 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs uppercase outline-none focus:border-indigo-500 focus:bg-white dark:border-slate-700 dark:bg-slate-950"
                />
                {promoCodeInput && (
                  <button
                    type="button"
                    onClick={() => setPromoCodeInput('')}
                    className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400"
                  >
                    Reset
                  </button>
                )}
              </div>
            )}
          </div>

          {invalidManualPromo && (
            <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
              Kode promo <strong>{trimmedPromoCode}</strong> tidak aktif atau tidak berlaku untuk pilihan kuota ini. Kosongkan untuk menerapkan promo otomatis (jika tersedia).
            </div>
          )}

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {activePlanTiers.map((tier) => {
              const tierSelected = activeTier.id === tier.id;
              const tp = calculateTierPromoPricing(tier, promos, {
                ...(trimmedPromoCode ? { promoCode: trimmedPromoCode } : {}),
              });
              return (
                <button
                  key={tier.id}
                  type="button"
                  data-testid={`pro-tier-${tier.id}`}
                  onClick={() => setSelectedTierId(tier.id)}
                  className={`relative flex flex-col justify-between rounded-xl border p-3.5 text-left transition ${
                    tierSelected
                      ? 'border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-600/20 dark:border-indigo-400 dark:bg-indigo-950/50'
                      : 'border-slate-200 bg-slate-50/60 hover:border-indigo-300 hover:bg-white dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-slate-700'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {tier.label}
                      </span>
                      {tier.badge && (
                        <span className="shrink-0 rounded-md bg-indigo-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          {tier.badge}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Maks. {tier.maxStudentsQuota.toLocaleString('id-ID')} Siswa
                    </div>
                  </div>

                  <div className="mt-3 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
                    {tp.appliedPromo ? (
                      <>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] text-slate-400 line-through">
                            {formatIdr(tp.originalPriceIdr)}
                          </span>
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                            {tp.appliedPromo.discountType === 'percent'
                              ? `-${tp.appliedPromo.discountValue}%`
                              : `-${formatIdr(tp.discountAmountIdr)}`}
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-base font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
                          {formatIdr(tp.finalPriceIdr)}
                        </div>
                        <div className="mt-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                          Kode: {tp.appliedPromo.code}
                        </div>
                      </>
                    ) : (
                      <div className="font-mono text-base font-bold text-indigo-700 tabular-nums dark:text-indigo-300">
                        {formatIdr(tp.originalPriceIdr)}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Payment Channels (Bank / QRIS / DANA) + Request Submission Form */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Payment Destination Info */}
        <section
          data-testid="admin-pro-payment-channels"
          className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900 space-y-4"
        >
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Building2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <span>2. Cara Pembayaran Resmi</span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {payInfo?.instruction ||
                'Pilih kanal pembayaran resmi di bawah (Rekening Bank, QRIS, atau DANA), lakukan transfer sesuai nominal paket, lalu unggah bukti pembayaran.'}
            </p>
          </div>

          {/* Channel Selector Tabs */}
          <div
            role="tablist"
            aria-label="Pilih kanal pembayaran Mode Pro"
            className="grid grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-950"
          >
            {enabledChannels.includes('bank') && (
              <button
                type="button"
                role="tab"
                aria-selected={selectedChannel === 'bank'}
                data-testid="payment-channel-tab-bank"
                onClick={() => handleSelectChannel('bank')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition ${
                  selectedChannel === 'bank'
                    ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-800 dark:text-indigo-300'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <Building2 className="h-3.5 w-3.5 shrink-0" />
                <span>Bank</span>
              </button>
            )}
            {enabledChannels.includes('qris') && (
              <button
                type="button"
                role="tab"
                aria-selected={selectedChannel === 'qris'}
                data-testid="payment-channel-tab-qris"
                onClick={() => handleSelectChannel('qris')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition ${
                  selectedChannel === 'qris'
                    ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-800 dark:text-indigo-300'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <QrCode className="h-3.5 w-3.5 shrink-0" />
                <span>QRIS</span>
              </button>
            )}
            {enabledChannels.includes('dana') && (
              <button
                type="button"
                role="tab"
                aria-selected={selectedChannel === 'dana'}
                data-testid="payment-channel-tab-dana"
                onClick={() => handleSelectChannel('dana')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition ${
                  selectedChannel === 'dana'
                    ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-800 dark:text-indigo-300'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <Wallet className="h-3.5 w-3.5 shrink-0" />
                <span>DANA</span>
              </button>
            )}
          </div>

          {/* Selected Channel Details */}
          {selectedChannel === 'bank' && (
            <dl
              data-testid="payment-channel-detail-bank"
              className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-950"
            >
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Nama Bank</dt>
                <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                  {payInfo?.bankName || 'Bank BRI / BSI / Mandiri'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Nomor Rekening</dt>
                <dd className="mt-0.5 flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-slate-900 tabular-nums dark:text-white">
                    {payInfo?.accountNumber || '1234-01-009876-50-1'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyText('bank', payInfo?.accountNumber || '1234-01-009876-50-1')
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 dark:border-slate-700 dark:bg-slate-900 dark:text-indigo-300"
                  >
                    {copiedKey === 'bank' ? (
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
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Atas Nama</dt>
                <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                  {payInfo?.accountHolder || 'Pengelola Pusat CerdasExam CBT'}
                </dd>
              </div>
              <div className="border-t border-slate-200 pt-2.5 dark:border-slate-800">
                <dt className="text-slate-500 dark:text-slate-400">
                  Nominal Paket Dipilih ({activeTier.label})
                </dt>
                <dd className="mt-0.5 flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-base font-bold text-indigo-700 tabular-nums dark:text-indigo-300">
                    {formatIdr(activePricing.finalPriceIdr)}
                  </span>
                  {activePricing.appliedPromo && (
                    <span className="font-mono text-xs text-slate-400 line-through">
                      {formatIdr(activePricing.originalPriceIdr)}
                    </span>
                  )}
                  {activePricing.appliedPromo && (
                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                      Promo {activePricing.appliedPromo.code}
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          )}

          {selectedChannel === 'qris' && (
            <div
              data-testid="payment-channel-detail-qris"
              className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-950"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Merchant QRIS</div>
                  <div className="mt-0.5 font-bold text-slate-900 dark:text-white">
                    {payInfo?.qrisMerchantName || 'CerdasExam CBT Official'}
                  </div>
                  {payInfo?.qrisNmid && (
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      NMID: {payInfo.qrisNmid}
                    </div>
                  )}
                </div>
                <div className="text-right">
                  <span className="font-mono text-sm font-bold text-indigo-700 tabular-nums dark:text-indigo-300">
                    {formatIdr(activePricing.finalPriceIdr)}
                  </span>
                  {activePricing.appliedPromo && (
                    <div className="font-mono text-[10px] text-slate-400 line-through">
                      {formatIdr(activePricing.originalPriceIdr)}
                    </div>
                  )}
                </div>
              </div>

              {payInfo?.qrisImageUrl ? (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                  <img
                    src={payInfo.qrisImageUrl}
                    alt="QR Code Pembayaran QRIS Resmi"
                    data-testid="admin-qris-code-img"
                    className="max-h-52 w-auto rounded-lg object-contain"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewProof({
                        proof: {
                          fileName: 'QRIS-Resmi-CerdasExam.png',
                          mimeType: payInfo.qrisImageUrl.startsWith('data:image/jpeg')
                            ? 'image/jpeg'
                            : 'image/png',
                          sizeBytes: payInfo.qrisImageUrl.length,
                          dataUrl: payInfo.qrisImageUrl,
                          uploadedAt: new Date().toISOString(),
                        },
                        title: `Kode QRIS — ${payInfo.qrisMerchantName || 'CerdasExam CBT'}`,
                        subtitle: payInfo.qrisNmid ? `NMID: ${payInfo.qrisNmid}` : 'Scan melalui aplikasi bank/e-wallet',
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 dark:border-slate-700 dark:bg-slate-800 dark:text-indigo-300"
                  >
                    <Eye className="h-3 w-3" />
                    <span>Perbesar QRIS</span>
                  </button>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 bg-white p-4 text-center text-[11px] text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
                  <QrCode className="mx-auto mb-1.5 h-7 w-7 text-slate-400" />
                  Gambar kode QRIS belum diunggah oleh Super Admin Pusat. Gunakan NMID di atas atau pilih kanal Bank / DANA.
                </div>
              )}

              {payInfo?.qrisNote && (
                <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                  {payInfo.qrisNote}
                </p>
              )}
            </div>
          )}

          {selectedChannel === 'dana' && (
            <dl
              data-testid="payment-channel-detail-dana"
              className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-950"
            >
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Dompet Digital</dt>
                <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                  DANA (Transfer Sesama DANA / Bank ke DANA)
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Nomor DANA Resmi</dt>
                <dd className="mt-0.5 flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-slate-900 tabular-nums dark:text-white">
                    {payInfo?.danaNumber || '0812-3456-7890'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyText('dana', payInfo?.danaNumber || '0812-3456-7890')
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 dark:border-slate-700 dark:bg-slate-900 dark:text-indigo-300"
                  >
                    {copiedKey === 'dana' ? (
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
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Atas Nama Akun DANA</dt>
                <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                  {payInfo?.danaHolder || 'Pengelola Pusat CerdasExam CBT'}
                </dd>
              </div>
              <div className="border-t border-slate-200 pt-2.5 dark:border-slate-800">
                <dt className="text-slate-500 dark:text-slate-400">
                  Nominal Paket Dipilih ({activeTier.label})
                </dt>
                <dd className="mt-0.5 flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-base font-bold text-indigo-700 tabular-nums dark:text-indigo-300">
                    {formatIdr(activePricing.finalPriceIdr)}
                  </span>
                  {activePricing.appliedPromo && (
                    <span className="font-mono text-xs text-slate-400 line-through">
                      {formatIdr(activePricing.originalPriceIdr)}
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          )}
        </section>

        {/* Submission Form with Proof Upload (JPEG / PNG / PDF) */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            3. Permintaan Akses Pro &amp; Unggah Bukti Pembayaran
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Lengkapi data pengirim dan lampirkan bukti pembayaran dalam format{' '}
            <strong>JPEG, PNG, atau PDF</strong> (maks. 5 MB).
          </p>

          <form onSubmit={handleSubmitRequest} className="mt-4 space-y-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="pro-payment-method"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Metode Pembayaran
                </label>
                <select
                  id="pro-payment-method"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                >
                  {paymentMethodOptions.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="pro-sender-name"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Nama Pengirim / Pemilik Akun
                </label>
                <input
                  id="pro-sender-name"
                  type="text"
                  required
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                  placeholder="Contoh: Bendahara SMAN 1 Kabun"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="pro-transfer-note"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Catatan / No. Referensi Pembayaran{' '}
                <span className="font-normal text-slate-400">(opsional)</span>
              </label>
              <input
                id="pro-transfer-note"
                type="text"
                value={transferNote}
                onChange={(e) => setTransferNote(e.target.value)}
                placeholder="Contoh: Ref 88291044 — Pembayaran Semester Ganjil"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            {/* Proof Upload Bar (JPEG / PNG / PDF) */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Bukti Pembayaran (JPEG / PNG / PDF · Maks. 5 MB)
              </label>
              <div className="mt-1.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-950/60">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3 min-w-0">
                    {proofFile ? (
                      proofFile.mimeType === 'application/pdf' ? (
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-400">
                          <FileText className="h-6 w-6" />
                        </div>
                      ) : (
                        <img
                          src={proofFile.dataUrl}
                          alt="Pratinjau bukti transfer"
                          className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 object-cover dark:border-slate-700"
                        />
                      )
                    ) : (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 dark:border-slate-700 dark:bg-slate-900">
                        <Upload className="h-5 w-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {proofFile ? proofFile.fileName : 'Belum ada berkas bukti pembayaran dipilih'}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {proofFile
                          ? `${proofFile.mimeType} · ${formatBytes(proofFile.sizeBytes)}`
                          : 'Format diterima: .jpg, .jpeg, .png, .pdf'}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {proofFile && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewProof({
                            proof: {
                              ...proofFile,
                              uploadedAt: new Date().toISOString(),
                            },
                            title: 'Pratinjau Bukti Pembayaran',
                            subtitle: `${proofFile.fileName} · ${formatBytes(proofFile.sizeBytes)}`,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Pratinjau</span>
                      </button>
                    )}
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500">
                      <Upload className="h-3.5 w-3.5" />
                      <span>{proofFile ? 'Ganti Berkas' : 'Pilih Berkas'}</span>
                      <input
                        type="file"
                        data-testid="pro-proof-file-input"
                        accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                        onChange={handleProofFileChange}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              data-testid="submit-pro-request-btn"
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
            >
              <Send className="h-4 w-4" />
              <span>
                {submitting
                  ? 'Mengirim Permintaan Akses Pro...'
                  : `Kirim Permintaan ${activePlan?.name || 'Mode Pro'} — ${activeTier.label} (${formatIdr(activePricing.finalPriceIdr)})`}
              </span>
            </button>
          </form>
        </section>
      </div>

      {/* Request History */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Riwayat Pengajuan Mode Pro ({requests.length})
          </h2>
        </div>

        {requests.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Belum ada riwayat pengajuan Mode Pro untuk sekolah ini.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {requests.map((reqItem) => (
              <div
                key={reqItem.id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      {reqItem.planName}
                      {reqItem.tierLabel ? ` — ${reqItem.tierLabel}` : ''}
                    </span>
                    {reqItem.maxStudentsQuota && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        Maks. {reqItem.maxStudentsQuota.toLocaleString('id-ID')} siswa
                      </span>
                    )}
                    <span className="font-mono text-xs font-semibold text-indigo-700 tabular-nums dark:text-indigo-300">
                      {formatIdr(reqItem.amountIdr)}
                    </span>
                    {reqItem.appliedPromoCode && (
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                        Promo {reqItem.appliedPromoCode}
                      </span>
                    )}
                    {reqItem.status === 'approved' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Disetujui &amp; Aktif
                      </span>
                    ) : reqItem.status === 'rejected' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 dark:text-rose-400">
                        <XCircle className="h-3.5 w-3.5" />
                        Ditolak
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
                        <Clock className="h-3.5 w-3.5" />
                        Menunggu Konfirmasi
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Pengirim: <strong className="text-slate-700 dark:text-slate-200">{reqItem.senderName}</strong>{' '}
                    · {reqItem.paymentMethod} ·{' '}
                    <span className="font-mono tabular-nums">
                      {new Date(reqItem.submittedAt).toLocaleString('id-ID')}
                    </span>
                  </div>

                  {reqItem.transferNote && (
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Catatan: {reqItem.transferNote}
                    </div>
                  )}

                  {reqItem.status === 'rejected' && reqItem.rejectionReason && (
                    <div className="mt-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                      <strong>Alasan Penolakan:</strong> {reqItem.rejectionReason}
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewProof({
                        proof: reqItem.proof,
                        title: `Bukti Pembayaran — ${reqItem.planName}`,
                        subtitle: `${reqItem.senderName} · ${reqItem.proof.fileName}`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {reqItem.proof.mimeType === 'application/pdf' ? (
                      <FileText className="h-3.5 w-3.5 text-rose-600" />
                    ) : (
                      <ImageIcon className="h-3.5 w-3.5 text-indigo-600" />
                    )}
                    <span>Lihat Bukti</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ProProofPreviewModal
        proof={previewProof?.proof || null}
        title={previewProof?.title}
        subtitle={previewProof?.subtitle}
        onClose={() => setPreviewProof(null)}
      />
    </div>
  );
}
