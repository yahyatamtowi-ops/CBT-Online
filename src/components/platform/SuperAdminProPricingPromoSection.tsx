import React, { useMemo, useState } from 'react';
import {
  Check,
  Edit3,
  Loader2,
  Percent,
  Plus,
  RotateCcw,
  Save,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  PlatformSettings,
  ProPlanTier,
  ProPromoOffer,
  ProQuotaTierOption,
} from '../../types/platform';
import {
  calculateTierPromoPricing,
  DEFAULT_PRO_QUOTA_TIERS,
  formatIdr,
  isPromoCurrentlyActive,
  sanitizeProPromos,
  sanitizeProQuotaTiers,
} from '../../utils/multiSchool';
import { REGULAR_LIMITS } from '../../utils/proEntitlements';

interface SuperAdminProPricingPromoSectionProps {
  mode: 'pricing' | 'promo';
  settings: PlatformSettings;
  saving: boolean;
  onSaveSettings: (patch: Partial<PlatformSettings>, successMsg: string) => Promise<void>;
}

const PLAN_META: {
  id: ProPlanTier;
  name: string;
  durationLabel: string;
  accent: string;
}[] = [
  {
    id: 'pro_monthly',
    name: 'Mode Pro Bulanan',
    durationLabel: 'Aktif 1 Bulan',
    accent: 'border-indigo-200 dark:border-indigo-900/60',
  },
  {
    id: 'pro_semester',
    name: 'Mode Pro Semester',
    durationLabel: 'Aktif 6 Bulan',
    accent: 'border-emerald-200 dark:border-emerald-900/60',
  },
  {
    id: 'pro_annual',
    name: 'Mode Pro Tahunan',
    durationLabel: 'Aktif 12 Bulan',
    accent: 'border-amber-200 dark:border-amber-900/60',
  },
];

export function SuperAdminProPricingPromoSection({
  mode,
  settings,
  saving,
  onSaveSettings,
}: SuperAdminProPricingPromoSectionProps) {
  // Pricing & Multi-Quota Tiers state
  const [tiers, setTiers] = useState<ProQuotaTierOption[]>(() =>
    sanitizeProQuotaTiers(settings.proQuotaTiers, settings)
  );
  const [activePlanEditor, setActivePlanEditor] = useState<ProPlanTier>('pro_monthly');
  const [regMaxStudents, setRegMaxStudents] = useState<string>(
    String(settings.regularMaxStudents ?? REGULAR_LIMITS.maxStudents)
  );
  const [regMaxClasses, setRegMaxClasses] = useState<string>(
    String(settings.regularMaxClasses ?? REGULAR_LIMITS.maxClasses)
  );
  const [regMaxTeachers, setRegMaxTeachers] = useState<string>(
    String(settings.regularMaxTeachers ?? REGULAR_LIMITS.maxTeachers)
  );
  const [regMaxSchedules, setRegMaxSchedules] = useState<string>(
    String(settings.regularMaxSchedulesPerTeacher ?? REGULAR_LIMITS.maxSchedulesPerTeacher)
  );

  // Promo Management state
  const [promos, setPromos] = useState<ProPromoOffer[]>(() =>
    sanitizeProPromos(settings.proPromos)
  );
  const [editingPromoId, setEditingPromoId] = useState<string | null>(null);
  const [promoCode, setPromoCode] = useState('');
  const [promoTitle, setPromoTitle] = useState('');
  const [promoDesc, setPromoDesc] = useState('');
  const [promoType, setPromoType] = useState<'percent' | 'fixed'>('percent');
  const [promoValue, setPromoValue] = useState('20');
  const [promoScope, setPromoScope] = useState<'all' | 'selected'>('all');
  const [promoTargetTierIds, setPromoTargetTierIds] = useState<string[]>([]);
  const [promoStartsAt, setPromoStartsAt] = useState('');
  const [promoEndsAt, setPromoEndsAt] = useState('');
  const [promoActive, setPromoActive] = useState(true);
  const [promoFormError, setPromoFormError] = useState('');

  // Sync local draft if server settings update externally
  React.useEffect(() => {
    setTiers(sanitizeProQuotaTiers(settings.proQuotaTiers, settings));
    setPromos(sanitizeProPromos(settings.proPromos));
    setRegMaxStudents(String(settings.regularMaxStudents ?? REGULAR_LIMITS.maxStudents));
    setRegMaxClasses(String(settings.regularMaxClasses ?? REGULAR_LIMITS.maxClasses));
    setRegMaxTeachers(String(settings.regularMaxTeachers ?? REGULAR_LIMITS.maxTeachers));
    setRegMaxSchedules(
      String(settings.regularMaxSchedulesPerTeacher ?? REGULAR_LIMITS.maxSchedulesPerTeacher)
    );
  }, [settings]);

  const tiersByPlan = useMemo(() => {
    const grouped: Record<ProPlanTier, ProQuotaTierOption[]> = {
      pro_monthly: [],
      pro_semester: [],
      pro_annual: [],
    };
    for (const t of tiers) {
      grouped[t.planId].push(t);
    }
    return grouped;
  }, [tiers]);

  const handleUpdateTierField = (
    tierId: string,
    field: keyof ProQuotaTierOption,
    value: string | number
  ) => {
    setTiers((prev) =>
      prev.map((t) => (t.id === tierId ? { ...t, [field]: value } : t))
    );
  };

  const handleAddTier = (planId: ProPlanTier) => {
    const existing = tiers.filter((t) => t.planId === planId);
    if (existing.length >= 12) return;
    const maxExistingQuota = existing.reduce((m, t) => Math.max(m, t.maxStudentsQuota), 100);
    const maxExistingPrice = existing.reduce((m, t) => Math.max(m, t.priceIdr), 100000);
    const nextQuota = Math.min(50000, maxExistingQuota + 500);
    const nextPrice = Math.min(100000000, maxExistingPrice + 100000);
    const newTier: ProQuotaTierOption = {
      id: `${planId}_${nextQuota}_${Date.now().toString(36).slice(-4)}`,
      planId,
      label: `Paket ${nextQuota.toLocaleString('id-ID')} Siswa`,
      maxStudentsQuota: nextQuota,
      priceIdr: nextPrice,
    };
    setTiers((prev) => [...prev, newTier]);
  };

  const handleDeleteTier = (planId: ProPlanTier, tierId: string) => {
    const countForPlan = tiers.filter((t) => t.planId === planId).length;
    if (countForPlan <= 1) return;
    setTiers((prev) => prev.filter((t) => t.id !== tierId));
  };

  const handleResetDefaultTiers = () => {
    setTiers(DEFAULT_PRO_QUOTA_TIERS.map((t) => ({ ...t })));
  };

  const handleSavePricingAndQuotas = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedTiers = sanitizeProQuotaTiers(tiers, settings);
    const rStudents = Math.max(
      10,
      Math.min(5000, Math.round(Number(regMaxStudents) || REGULAR_LIMITS.maxStudents))
    );
    const rClasses = Math.max(
      1,
      Math.min(200, Math.round(Number(regMaxClasses) || REGULAR_LIMITS.maxClasses))
    );
    const rTeachers = Math.max(
      1,
      Math.min(200, Math.round(Number(regMaxTeachers) || REGULAR_LIMITS.maxTeachers))
    );
    const rSchedules = Math.max(
      1,
      Math.min(50, Math.round(Number(regMaxSchedules) || REGULAR_LIMITS.maxSchedulesPerTeacher))
    );

    await onSaveSettings(
      {
        proQuotaTiers: cleanedTiers,
        regularMaxStudents: rStudents,
        regularMaxClasses: rClasses,
        regularMaxTeachers: rTeachers,
        regularMaxSchedulesPerTeacher: rSchedules,
        defaultMaxStudents: rStudents,
      },
      'Pilihan kuota paket Mode Pro (Bulanan, Semester, Tahunan) & kuota Mode Reguler berhasil disimpan.'
    );
  };

  const resetPromoForm = () => {
    setEditingPromoId(null);
    setPromoCode('');
    setPromoTitle('');
    setPromoDesc('');
    setPromoType('percent');
    setPromoValue('20');
    setPromoScope('all');
    setPromoTargetTierIds([]);
    setPromoStartsAt('');
    setPromoEndsAt('');
    setPromoActive(true);
    setPromoFormError('');
  };

  const startEditPromo = (promo: ProPromoOffer) => {
    setEditingPromoId(promo.id);
    setPromoCode(promo.code);
    setPromoTitle(promo.title);
    setPromoDesc(promo.description || '');
    setPromoType(promo.discountType);
    setPromoValue(String(promo.discountValue));
    setPromoScope(promo.scope);
    setPromoTargetTierIds(promo.targetTierIds || []);
    setPromoStartsAt(promo.startsAt ? promo.startsAt.slice(0, 10) : '');
    setPromoEndsAt(promo.endsAt ? promo.endsAt.slice(0, 10) : '');
    setPromoActive(promo.active);
    setPromoFormError('');
  };

  const toggleTargetTierId = (tierId: string) => {
    setPromoTargetTierIds((prev) =>
      prev.includes(tierId) ? prev.filter((id) => id !== tierId) : [...prev, tierId]
    );
  };

  const toggleAllPlanTiers = (planId: ProPlanTier) => {
    const ids = tiersByPlan[planId].map((t) => t.id);
    const allSelected = ids.every((id) => promoTargetTierIds.includes(id));
    if (allSelected) {
      setPromoTargetTierIds((prev) => prev.filter((id) => !ids.includes(id)));
    } else {
      setPromoTargetTierIds((prev) => Array.from(new Set([...prev, ...ids])));
    }
  };

  const handleSavePromoForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setPromoFormError('');
    const cleanCode = promoCode
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    const cleanTitle = promoTitle.trim();
    const numericVal = Math.round(Number(promoValue));

    if (cleanCode.length < 3) {
      setPromoFormError('Kode promo minimal 3 karakter (huruf/angka tanpa spasi).');
      return;
    }
    if (cleanTitle.length < 3) {
      setPromoFormError('Judul promo wajib diisi minimal 3 karakter.');
      return;
    }
    if (promoType === 'percent' && (!Number.isFinite(numericVal) || numericVal < 1 || numericVal > 95)) {
      setPromoFormError('Potongan persentase harus antara 1% sampai 95%.');
      return;
    }
    if (promoType === 'fixed' && (!Number.isFinite(numericVal) || numericVal < 1000)) {
      setPromoFormError('Potongan nominal minimal Rp 1.000.');
      return;
    }
    if (promoScope === 'selected' && promoTargetTierIds.length === 0) {
      setPromoFormError('Pilih minimal satu paket kuota tujuan promo atau pilih "Seluruh Paket".');
      return;
    }

    const nextOffer: ProPromoOffer = {
      id: editingPromoId || `promo_${cleanCode.toLowerCase()}_${Date.now().toString(36).slice(-4)}`,
      code: cleanCode,
      title: cleanTitle,
      description: promoDesc.trim() || undefined,
      discountType: promoType,
      discountValue: numericVal,
      scope: promoScope,
      targetTierIds: promoScope === 'selected' ? promoTargetTierIds : [],
      active: promoActive,
      startsAt: promoStartsAt || undefined,
      endsAt: promoEndsAt || undefined,
      createdAt:
        (editingPromoId && promos.find((p) => p.id === editingPromoId)?.createdAt) ||
        new Date().toISOString(),
    };

    const nextList = editingPromoId
      ? promos.map((p) => (p.id === editingPromoId ? nextOffer : p))
      : [nextOffer, ...promos];

    setPromos(nextList);
    await onSaveSettings(
      { proPromos: nextList },
      editingPromoId
        ? `Promo "${cleanTitle}" (${cleanCode}) berhasil diperbarui.`
        : `Promo baru "${cleanTitle}" (${cleanCode}) berhasil ditambahkan dan aktif.`
    );
    resetPromoForm();
  };

  const handleTogglePromoActive = async (promoId: string) => {
    const nextList = promos.map((p) =>
      p.id === promoId ? { ...p, active: !p.active } : p
    );
    setPromos(nextList);
    await onSaveSettings({ proPromos: nextList }, 'Status promo berhasil diperbarui.');
  };

  const handleDeletePromo = async (promoId: string) => {
    const nextList = promos.filter((p) => p.id !== promoId);
    setPromos(nextList);
    if (editingPromoId === promoId) resetPromoForm();
    await onSaveSettings({ proPromos: nextList }, 'Promo berhasil dihapus.');
  };

  if (mode === 'pricing') {
    const currentPlanMeta = PLAN_META.find((p) => p.id === activePlanEditor) || PLAN_META[0];
    const currentTiers = tiersByPlan[activePlanEditor];

    return (
      <form onSubmit={handleSavePricingAndQuotas} className="space-y-6">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Pengaturan Paket Harga & Pilihan Kuota Maksimal Siswa (Mode Pro)
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Atur beberapa pilihan paket kuota siswa beserta harganya untuk masing-masing Mode Pro Bulanan, Semester, dan Tahunan.
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetDefaultTiers}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Kembalikan Paket Default
            </button>
          </div>

          {/* Mode Pro Selector Tabs */}
          <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
            {PLAN_META.map((plan) => {
              const planTiers = tiersByPlan[plan.id];
              const minPrice = planTiers.length > 0 ? Math.min(...planTiers.map((t) => t.priceIdr)) : 0;
              const maxQuota =
                planTiers.length > 0 ? Math.max(...planTiers.map((t) => t.maxStudentsQuota)) : 0;
              const active = activePlanEditor === plan.id;
              return (
                <button
                  key={plan.id}
                  type="button"
                  data-testid={`pricing-mode-tab-${plan.id}`}
                  onClick={() => setActivePlanEditor(plan.id)}
                  className={`rounded-xl border p-3.5 text-left transition ${
                    active
                      ? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500/30 dark:border-indigo-500 dark:bg-indigo-950/40'
                      : 'border-slate-200 bg-slate-50/60 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      {plan.name}
                    </span>
                    <span className="rounded-md bg-white px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 shadow-2xs dark:bg-slate-900 dark:text-indigo-300">
                      {planTiers.length} paket
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {plan.durationLabel} · Mulai {formatIdr(minPrice)} · s/d{' '}
                    {maxQuota.toLocaleString('id-ID')} siswa
                  </div>
                </button>
              );
            })}
          </div>

          {/* Tier Editor Table for Selected Mode */}
          <div className={`mt-5 rounded-xl border bg-slate-50/60 p-4 dark:bg-slate-950/50 ${currentPlanMeta.accent}`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Daftar Pilihan Kuota — {currentPlanMeta.name}
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Admin Sekolah akan melihat seluruh pilihan kuota di bawah ini saat memilih {currentPlanMeta.name}.
                </p>
              </div>
              <button
                type="button"
                data-testid={`add-tier-btn-${activePlanEditor}`}
                onClick={() => handleAddTier(activePlanEditor)}
                disabled={currentTiers.length >= 12}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Pilihan Kuota
              </button>
            </div>

            <div className="space-y-3">
              {currentTiers.map((tier, idx) => {
                const pricing = calculateTierPromoPricing(tier, promos);
                return (
                  <div
                    key={tier.id}
                    data-testid={`tier-row-${tier.id}`}
                    className="grid gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs sm:grid-cols-12 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="sm:col-span-4">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Nama Pilihan #{idx + 1}
                      </label>
                      <input
                        type="text"
                        value={tier.label}
                        onChange={(e) => handleUpdateTierField(tier.id, 'label', e.target.value)}
                        placeholder="Contoh: Standar 500 Siswa"
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Maksimal Siswa
                      </label>
                      <input
                        type="number"
                        min={50}
                        max={50000}
                        step={50}
                        value={tier.maxStudentsQuota}
                        onChange={(e) =>
                          handleUpdateTierField(
                            tier.id,
                            'maxStudentsQuota',
                            Math.max(50, Number(e.target.value) || 50)
                          )
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-bold outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Harga Normal (Rp)
                      </label>
                      <input
                        type="number"
                        min={1000}
                        max={100000000}
                        step={1000}
                        value={tier.priceIdr}
                        onChange={(e) =>
                          handleUpdateTierField(
                            tier.id,
                            'priceIdr',
                            Math.max(1000, Number(e.target.value) || 1000)
                          )
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-bold outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                      />
                      {pricing.appliedPromo && (
                        <div className="mt-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                          Promo {pricing.appliedPromo.code}: {formatIdr(pricing.finalPriceIdr)}
                        </div>
                      )}
                    </div>

                    <div className="flex items-end justify-between gap-2 sm:col-span-2">
                      <div className="flex-1">
                        <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          Label
                        </label>
                        <input
                          type="text"
                          value={tier.badge || ''}
                          onChange={(e) => handleUpdateTierField(tier.id, 'badge', e.target.value)}
                          placeholder="Populer"
                          maxLength={24}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteTier(activePlanEditor, tier.id)}
                        disabled={currentTiers.length <= 1}
                        title="Hapus pilihan kuota"
                        className="rounded-lg border border-rose-200 p-2 text-rose-600 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-30 dark:border-rose-900/50 dark:text-rose-400 dark:hover:bg-rose-950/50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Regular Mode Quota Settings */}
          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-slate-600 dark:text-slate-300" />
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Pengatur Kuota Mode Reguler (Bawaan)
              </h4>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Batas kuota default untuk sekolah Mode Reguler atau sekolah yang masa aktif Mode Pro-nya telah berakhir.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Maks. Siswa Reguler
                </label>
                <input
                  type="number"
                  min={10}
                  max={5000}
                  value={regMaxStudents}
                  onChange={(e) => setRegMaxStudents(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-semibold outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Maks. Kelas Reguler
                </label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={regMaxClasses}
                  onChange={(e) => setRegMaxClasses(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-semibold outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Maks. Guru Reguler
                </label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={regMaxTeachers}
                  onChange={(e) => setRegMaxTeachers(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-semibold outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Maks. Jadwal / Guru
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={regMaxSchedules}
                  onChange={(e) => setRegMaxSchedules(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-semibold outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            </div>
          </div>

          <div className="mt-5 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              data-testid="save-pro-pricing-tiers-btn"
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Simpan Harga & Pilihan Kuota
            </button>
          </div>
        </div>
      </form>
    );
  }

  // Sub Menu Promo Mode
  return (
    <div data-testid="super-admin-promo-panel" className="space-y-6">
      {/* Create / Edit Promo Form */}
      <form
        onSubmit={handleSavePromoForm}
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
              <Tag className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingPromoId ? 'Ubah Pengaturan Promo' : 'Buat Promo Potongan Harga Mode Pro'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Terapkan potongan harga otomatis atau kode promo untuk seluruh paket maupun beberapa paket pilihan saja.
              </p>
            </div>
          </div>
          {editingPromoId && (
            <button
              type="button"
              onClick={resetPromoForm}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            >
              <X className="h-3.5 w-3.5" />
              Batal Ubah
            </button>
          )}
        </div>

        {promoFormError && (
          <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
            {promoFormError}
          </div>
        )}

        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Kode Promo
            </label>
            <input
              type="text"
              required
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
              data-testid="promo-code-input"
              placeholder="Contoh: HEMAT25"
              maxLength={32}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-bold uppercase outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div className="sm:col-span-1 lg:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Nama / Judul Promo
            </label>
            <input
              type="text"
              required
              value={promoTitle}
              onChange={(e) => setPromoTitle(e.target.value)}
              data-testid="promo-title-input"
              placeholder="Contoh: Promo Spesial Ujian Semester 2026"
              maxLength={100}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Tipe Potongan Harga
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setPromoType('percent');
                  setPromoValue('20');
                }}
                className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  promoType === 'percent'
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                Persentase (%)
              </button>
              <button
                type="button"
                onClick={() => {
                  setPromoType('fixed');
                  setPromoValue('50000');
                }}
                className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  promoType === 'fixed'
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                Nominal (Rp)
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {promoType === 'percent' ? 'Besaran Diskon (%)' : 'Nominal Potongan (Rp)'}
            </label>
            <input
              type="number"
              required
              min={promoType === 'percent' ? 1 : 1000}
              max={promoType === 'percent' ? 95 : 50000000}
              step={promoType === 'percent' ? 1 : 1000}
              value={promoValue}
              onChange={(e) => setPromoValue(e.target.value)}
              data-testid="promo-value-input"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-bold outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Deskripsi Singkat (Opsional)
            </label>
            <input
              type="text"
              value={promoDesc}
              onChange={(e) => setPromoDesc(e.target.value)}
              placeholder="Potongan khusus untuk sekolah pendaftar baru"
              maxLength={220}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Mulai Berlaku (Opsional)
            </label>
            <input
              type="date"
              value={promoStartsAt}
              onChange={(e) => setPromoStartsAt(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Berakhir Pada (Opsional)
            </label>
            <input
              type="date"
              value={promoEndsAt}
              onChange={(e) => setPromoEndsAt(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div className="flex items-end">
            <label className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
              <span>Aktifkan Promo Sekarang</span>
              <input
                type="checkbox"
                checked={promoActive}
                onChange={(e) => setPromoActive(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>
          </div>
        </div>

        {/* Scope Selector: All Packages vs Selected Packages */}
        <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
            Cakupan Paket Promo
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="promo-scope-all"
              onClick={() => setPromoScope('all')}
              className={`rounded-lg border px-3.5 py-2 text-xs font-semibold transition ${
                promoScope === 'all'
                  ? 'border-indigo-500 bg-indigo-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              Berlaku untuk Seluruh Paket
            </button>
            <button
              type="button"
              data-testid="promo-scope-selected"
              onClick={() => setPromoScope('selected')}
              className={`rounded-lg border px-3.5 py-2 text-xs font-semibold transition ${
                promoScope === 'selected'
                  ? 'border-indigo-500 bg-indigo-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              Hanya Beberapa Paket Terpilih ({promoTargetTierIds.length})
            </button>
          </div>

          {promoScope === 'selected' && (
            <div className="mt-4 grid gap-3 lg:grid-cols-3">
              {PLAN_META.map((plan) => {
                const planTiers = tiersByPlan[plan.id];
                const allPlanChecked =
                  planTiers.length > 0 &&
                  planTiers.every((t) => promoTargetTierIds.includes(t.id));
                return (
                  <div
                    key={plan.id}
                    className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {plan.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleAllPlanTiers(plan.id)}
                        className="text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        {allPlanChecked ? 'Hapus Semua' : 'Pilih Semua'}
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {planTiers.map((tier) => {
                        const checked = promoTargetTierIds.includes(tier.id);
                        return (
                          <label
                            key={tier.id}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                              checked
                                ? 'border-indigo-400 bg-indigo-50/70 text-indigo-900 dark:border-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-100'
                                : 'border-slate-200 text-slate-700 dark:border-slate-800 dark:text-slate-300'
                            }`}
                          >
                            <span className="flex items-center gap-2 truncate">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleTargetTierId(tier.id)}
                                className="h-3.5 w-3.5 accent-indigo-600"
                              />
                              <span className="truncate font-medium">{tier.label}</span>
                            </span>
                            <span className="shrink-0 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {formatIdr(tier.priceIdr)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            data-testid="save-promo-btn"
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            {editingPromoId ? 'Simpan Perubahan Promo' : 'Tambah & Simpan Promo'}
          </button>
        </div>
      </form>

      {/* Existing Promos List */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Daftar Promo Mode Pro ({promos.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Promo aktif langsung muncul sebagai potongan harga di halaman Mode Pro Admin Sekolah.
            </p>
          </div>
        </div>

        {promos.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-slate-300 px-4 py-10 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
            <Percent className="mx-auto mb-2 h-7 w-7 text-slate-300 dark:text-slate-600" />
            Belum ada promo yang dibuat. Tambahkan promo di atas untuk memberikan keringanan harga bagi sekolah.
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {promos.map((promo) => {
              const liveActive = isPromoCurrentlyActive(promo);
              return (
                <div
                  key={promo.id}
                  data-testid={`promo-card-${promo.code}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-indigo-600 px-2 py-0.5 font-mono text-xs font-bold text-white">
                        {promo.code}
                      </span>
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {promo.title}
                      </span>
                      <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                        {promo.discountType === 'percent'
                          ? `Diskon ${promo.discountValue}%`
                          : `Potongan ${formatIdr(promo.discountValue)}`}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                          liveActive
                            ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900'
                            : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {liveActive ? 'Aktif' : promo.active ? 'Di Luar Jadwal' : 'Nonaktif'}
                      </span>
                    </div>
                    {promo.description && (
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                        {promo.description}
                      </p>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        Cakupan:{' '}
                        <strong className="text-slate-700 dark:text-slate-200">
                          {promo.scope === 'all'
                            ? 'Seluruh Paket Mode Pro'
                            : `${promo.targetTierIds.length} Paket Pilihan`}
                        </strong>
                      </span>
                      {(promo.startsAt || promo.endsAt) && (
                        <span>
                          Periode: {promo.startsAt ? promo.startsAt.slice(0, 10) : 'Sekarang'} s/d{' '}
                          {promo.endsAt ? promo.endsAt.slice(0, 10) : 'Tanpa Batas'}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleTogglePromoActive(promo.id)}
                      disabled={saving}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      {promo.active ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                    <button
                      type="button"
                      onClick={() => startEditPromo(promo)}
                      className="rounded-lg border border-indigo-200 bg-indigo-50 p-1.5 text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300"
                      title="Ubah promo"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeletePromo(promo.id)}
                      disabled={saving}
                      className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 transition hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-400"
                      title="Hapus promo"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
