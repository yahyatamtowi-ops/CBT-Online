import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Ban,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Database,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Link2,
  LogOut,
  Palette,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Smartphone,
  Tag,
  Trash2,
  Upload,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { CBTProvider } from '../../context/CBTContext';
import { usePlatform } from '../../context/PlatformContext';
import type {
  BackgroundAnimationStyle,
  ThemeAccent,
  ThemeFont,
  ThemeMode,
} from '../../types/cbt';
import type {
  ManagedSchoolRecord,
  PlatformSettings,
  ProPaymentProofMeta,
  ProUpgradeRequest,
  PublicSchoolInfo,
  SchoolApprovalStatus,
  SchoolLevel,
  SuperAdminOverviewPayload,
} from '../../types/platform';
import {
  DEFAULT_PRO_PRICES,
  DEFAULT_PRO_QUOTAS,
  buildAbsoluteUrl,
  buildSchoolAdminLoginPath,
  buildSchoolPortalPath,
  buildSuperAdminPath,
  formatIdr,
} from '../../utils/multiSchool';
import {
  DEFAULT_BACKGROUND_ANIMATION,
  DEFAULT_THEME_ACCENT,
  DEFAULT_THEME_FONT,
  DEFAULT_THEME_MODE,
  REGULAR_LIMITS,
  applyThemeAndFontToDocument,
  validatePlatformLogoDataUrl,
  validateQrisImageDataUrl,
} from '../../utils/proEntitlements';
import { AuditBackupPanel } from '../admin/AuditBackupPanel';
import { FullscreenToggleButton } from '../FullscreenToggleButton';
import { ScrollToTopButton } from '../ScrollToTopButton';
import { ThemeFontSelector } from '../ThemeFontSelector';
import { PlatformBrandLogo } from './PlatformBrandLogo';
import { ProProofPreviewModal } from './ProProofPreviewModal';
import { SuperAdminNotificationBar } from './SuperAdminNotificationBar';

type SuperAdminTab = 'overview' | 'approvals' | 'schools' | 'pro' | 'audit_backup' | 'settings';

const SCHOOL_LEVELS: SchoolLevel[] = [
  'SD / MI',
  'SMP / MTs',
  'SMA / MA',
  'SMK',
  'Madrasah / Pesantren',
  'Lainnya',
];

function StatusText({ status }: { status: SchoolApprovalStatus }) {
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Aktif
      </span>
    );
  }
  if (status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
        <Clock className="h-3.5 w-3.5" />
        Menunggu
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 dark:text-rose-400">
        <XCircle className="h-3.5 w-3.5" />
        Ditolak
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-400">
      <Ban className="h-3.5 w-3.5" />
      Ditangguhkan
    </span>
  );
}

export function SuperAdminPortal() {
  const {
    publicStatus,
    platformSyncTick,
    superAdminSession,
    navigate,
    logoutSuperAdmin,
    fetchSuperAdminOverview,
    createSchoolDirect,
    updateSchoolStatus,
    updateSchoolDetails,
    resetSchoolAdminPassword,
    deleteSchool,
    reviewProUpgradeRequest,
    downloadPlatformBackup,
    updatePlatformSettings,
    changeSuperAdminPassword,
  } = usePlatform();

  const [activeTab, setActiveTab] = useState<SuperAdminTab>('overview');
  const [overviewSubTab, setOverviewSubTab] = useState<'summary' | 'links'>('summary');
  const [proSubTab, setProSubTab] = useState<'requests' | 'pricing' | 'payments'>('requests');
  const [auditSubTab, setAuditSubTab] = useState<'platform_backup' | 'school_audit'>('platform_backup');
  const [settingsSubTab, setSettingsSubTab] = useState<'platform' | 'theme' | 'account' | 'logs'>('platform');
  const [overview, setOverview] = useState<SuperAdminOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | SchoolApprovalStatus>('all');

  // Mode Pro review state
  const [proFilter, setProFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [rejectingProId, setRejectingProId] = useState<string | null>(null);
  const [rejectProReason, setRejectProReason] = useState('');
  const [previewProProof, setPreviewProProof] = useState<{
    proof: ProPaymentProofMeta;
    title: string;
    subtitle: string;
  } | null>(null);

  // Audit & Backup school scope selector
  const [selectedAuditSchoolId, setSelectedAuditSchoolId] = useState<string>('');
  const [downloadingBackup, setDownloadingBackup] = useState(false);

  // Inline Reject State
  const [rejectingSchoolId, setRejectingSchoolId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Approval quota overrides
  const [quotaDrafts, setQuotaDrafts] = useState<Record<string, string>>({});

  // Add School Direct Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({
    schoolName: '',
    npsn: '',
    level: 'SMA / MA' as SchoolLevel,
    city: '',
    province: '',
    academicYear: '2026/2027 — Semester Ganjil',
    principalName: '',
    contactEmail: '',
    contactPhone: '',
    adminUsername: '',
    adminPassword: '',
  });

  // Edit School Modal
  const [editingSchool, setEditingSchool] = useState<ManagedSchoolRecord | null>(null);
  const [editForm, setEditForm] = useState({
    schoolName: '',
    npsn: '',
    academicYear: '',
    city: '',
    province: '',
    maxStudents: 1000,
    notes: '',
    adminDisplayName: '',
  });

  // Reset Password Modal
  const [resettingSchool, setResettingSchool] = useState<ManagedSchoolRecord | null>(null);
  const [resetForm, setResetForm] = useState({
    newUsername: '',
    newPassword: '',
  });

  // Delete Confirm Inline
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Settings form
  const [settingsForm, setSettingsForm] = useState<PlatformSettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  // Super Admin password change form
  const [saPassForm, setSaPassForm] = useState({
    currentPassword: '',
    newUsername: '',
    newDisplayName: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [savingSaPass, setSavingSaPass] = useState(false);

  const showToast = useCallback((kind: 'success' | 'error', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  }, []);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    const res = await fetchSuperAdminOverview();
    setLoading(false);
    if (!res.ok || !res.data) {
      showToast('error', res.error || 'Gagal memuat data konsol pusat.');
      return;
    }
    setOverview(res.data);
    setSettingsForm({
      ...res.data.settings,
      proPriceMonthlyIdr:
        typeof res.data.settings.proPriceMonthlyIdr === 'number' &&
        res.data.settings.proPriceMonthlyIdr >= 1000
          ? res.data.settings.proPriceMonthlyIdr
          : DEFAULT_PRO_PRICES.pro_monthly,
      proPriceSemesterIdr:
        typeof res.data.settings.proPriceSemesterIdr === 'number' &&
        res.data.settings.proPriceSemesterIdr >= 1000
          ? res.data.settings.proPriceSemesterIdr
          : DEFAULT_PRO_PRICES.pro_semester,
      proPriceAnnualIdr:
        typeof res.data.settings.proPriceAnnualIdr === 'number' &&
        res.data.settings.proPriceAnnualIdr >= 1000
          ? res.data.settings.proPriceAnnualIdr
          : DEFAULT_PRO_PRICES.pro_annual,
      proQuotaMonthly:
        typeof res.data.settings.proQuotaMonthly === 'number' &&
        res.data.settings.proQuotaMonthly >= 100
          ? res.data.settings.proQuotaMonthly
          : DEFAULT_PRO_QUOTAS.pro_monthly,
      proQuotaSemester:
        typeof res.data.settings.proQuotaSemester === 'number' &&
        res.data.settings.proQuotaSemester >= 100
          ? res.data.settings.proQuotaSemester
          : DEFAULT_PRO_QUOTAS.pro_semester,
      proQuotaAnnual:
        typeof res.data.settings.proQuotaAnnual === 'number' &&
        res.data.settings.proQuotaAnnual >= 100
          ? res.data.settings.proQuotaAnnual
          : DEFAULT_PRO_QUOTAS.pro_annual,
      regularMaxStudents:
        typeof res.data.settings.regularMaxStudents === 'number' &&
        res.data.settings.regularMaxStudents >= 10
          ? res.data.settings.regularMaxStudents
          : REGULAR_LIMITS.maxStudents,
      regularMaxClasses:
        typeof res.data.settings.regularMaxClasses === 'number' &&
        res.data.settings.regularMaxClasses >= 1
          ? res.data.settings.regularMaxClasses
          : REGULAR_LIMITS.maxClasses,
      regularMaxTeachers:
        typeof res.data.settings.regularMaxTeachers === 'number' &&
        res.data.settings.regularMaxTeachers >= 1
          ? res.data.settings.regularMaxTeachers
          : REGULAR_LIMITS.maxTeachers,
      regularMaxSchedulesPerTeacher:
        typeof res.data.settings.regularMaxSchedulesPerTeacher === 'number' &&
        res.data.settings.regularMaxSchedulesPerTeacher >= 1
          ? res.data.settings.regularMaxSchedulesPerTeacher
          : REGULAR_LIMITS.maxSchedulesPerTeacher,
    });
    setSaPassForm((prev) => ({
      ...prev,
      newUsername: prev.newUsername || res.data!.superAdmin.username,
      newDisplayName: prev.newDisplayName || res.data!.superAdmin.displayName,
    }));
  }, [fetchSuperAdminOverview, showToast]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Real-time auto-refresh whenever another device or school mutates platform state (including Netlify)
  useEffect(() => {
    if (platformSyncTick === 0 || savingSettings) return;
    void loadOverview();
  }, [loadOverview, platformSyncTick, savingSettings]);

  // Keep Master Admin's chosen theme, font, mode, and background animation strictly locked on <html>
  // across every tab transition (including Menu Audit -> Cloud & Audit Sekolah).
  useEffect(() => {
    const src = settingsForm || publicStatus?.settings;
    if (!src) return;
    applyThemeAndFontToDocument({
      mode: src.platformThemeMode || DEFAULT_THEME_MODE,
      accent: src.platformThemeAccent || DEFAULT_THEME_ACCENT,
      font: src.platformFontFamily || DEFAULT_THEME_FONT,
      backgroundAnimation: src.platformBackgroundAnimation || DEFAULT_BACKGROUND_ANIMATION,
    });
  }, [
    activeTab,
    auditSubTab,
    selectedAuditSchoolId,
    settingsForm?.platformThemeMode,
    settingsForm?.platformThemeAccent,
    settingsForm?.platformFontFamily,
    settingsForm?.platformBackgroundAnimation,
    publicStatus?.settings?.platformThemeMode,
    publicStatus?.settings?.platformThemeAccent,
    publicStatus?.settings?.platformFontFamily,
    publicStatus?.settings?.platformBackgroundAnimation,
  ]);

  const pendingSchools = useMemo(
    () => (overview?.schools || []).filter((s) => s.status === 'pending'),
    [overview?.schools]
  );

  const pendingProRequests = useMemo(
    () => (overview?.proRequests || []).filter((r) => r.status === 'pending'),
    [overview?.proRequests]
  );

  const filteredProRequests = useMemo(
    () =>
      (overview?.proRequests || []).filter((r) =>
        proFilter === 'all' ? true : r.status === proFilter
      ),
    [overview?.proRequests, proFilter]
  );

  const selectedAuditSchool = useMemo<PublicSchoolInfo | null>(() => {
    const schools = overview?.schools || [];
    if (schools.length === 0) return null;
    const found =
      schools.find((s) => s.id === selectedAuditSchoolId) ||
      schools.find((s) => s.isDefaultSchool) ||
      schools[0];
    return {
      id: found.id,
      slug: found.slug,
      schoolName: found.schoolName,
      npsn: found.npsn,
      level: found.level,
      city: found.city,
      province: found.province,
      academicYear: found.academicYear,
      logoUrl: found.logoUrl,
      status: found.status,
      rejectionReason: found.rejectionReason,
      maxStudents: found.maxStudents,
      proStatus: found.proStatus,
      proPlanId: found.proPlanId,
      proPlanName: found.proPlanName,
      proActivatedAt: found.proActivatedAt,
      proExpiresAt: found.proExpiresAt,
      createdAt: found.createdAt,
      approvedAt: found.approvedAt,
      isDefaultSchool: found.isDefaultSchool,
    };
  }, [overview?.schools, selectedAuditSchoolId]);

  const filteredSchools = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (overview?.schools || []).filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.schoolName.toLowerCase().includes(q) ||
        s.npsn.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        s.city.toLowerCase().includes(q) ||
        s.adminUsername.toLowerCase().includes(q)
      );
    });
  }, [overview?.schools, searchQuery, statusFilter]);

  const handleCopyUrl = (id: string, path: string) => {
    const url = buildAbsoluteUrl(path);
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url);
    }
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 2000);
  };

  const handleApproveSchool = async (school: ManagedSchoolRecord) => {
    setBusyId(school.id);
    const parsedQuota = Number(quotaDrafts[school.id] || school.maxStudents || 1000);
    const res = await updateSchoolStatus(school.id, {
      status: 'approved',
      maxStudents: Number.isFinite(parsedQuota) ? parsedQuota : school.maxStudents,
    });
    setBusyId(null);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal mengonfirmasi sekolah.');
      return;
    }
    showToast(
      'success',
      `${school.schoolName} berhasil dikonfirmasi & diaktifkan. Admin Sekolah kini dapat masuk.`
    );
    await loadOverview();
  };

  const handleRejectSchool = async (school: ManagedSchoolRecord) => {
    setBusyId(school.id);
    const res = await updateSchoolStatus(school.id, {
      status: 'rejected',
      rejectionReason:
        rejectReason.trim() || 'Data pendaftaran belum memenuhi persyaratan verifikasi pusat.',
    });
    setBusyId(null);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal menolak pendaftaran sekolah.');
      return;
    }
    setRejectingSchoolId(null);
    setRejectReason('');
    showToast('success', `Pendaftaran ${school.schoolName} ditolak.`);
    await loadOverview();
  };

  const handleToggleSuspend = async (school: ManagedSchoolRecord) => {
    const nextStatus: SchoolApprovalStatus =
      school.status === 'approved' ? 'suspended' : 'approved';
    setBusyId(school.id);
    const res = await updateSchoolStatus(school.id, { status: nextStatus });
    setBusyId(null);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal mengubah status sekolah.');
      return;
    }
    showToast(
      'success',
      nextStatus === 'approved'
        ? `${school.schoolName} diaktifkan kembali.`
        : `Akses ${school.schoolName} ditangguhkan sementara.`
    );
    await loadOverview();
  };

  const handleCreateDirect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('create-direct');
    const res = await createSchoolDirect({
      ...addForm,
      adminDisplayName: `Admin Sekolah ${addForm.schoolName.trim()}`.trim(),
    });
    setBusyId(null);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal menambahkan sekolah baru.');
      return;
    }
    setShowAddModal(false);
    setAddForm({
      schoolName: '',
      npsn: '',
      level: 'SMA / MA',
      city: '',
      province: '',
      academicYear: '2026/2027 — Semester Ganjil',
      principalName: '',
      contactEmail: '',
      contactPhone: '',
      adminUsername: '',
      adminPassword: '',
    });
    showToast('success', 'Sekolah baru berhasil ditambahkan dan langsung aktif.');
    await loadOverview();
  };

  const openEditModal = (school: ManagedSchoolRecord) => {
    setEditingSchool(school);
    setEditForm({
      schoolName: school.schoolName,
      npsn: school.npsn,
      academicYear: school.academicYear,
      city: school.city,
      province: school.province,
      maxStudents: school.maxStudents,
      notes: school.notes || '',
      adminDisplayName: school.adminDisplayName,
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSchool) return;
    setBusyId(editingSchool.id);
    const res = await updateSchoolDetails(editingSchool.id, editForm);
    setBusyId(null);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal menyimpan perubahan sekolah.');
      return;
    }
    setEditingSchool(null);
    showToast('success', `Profil ${editForm.schoolName} diperbarui.`);
    await loadOverview();
  };

  const handleSaveResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resettingSchool) return;
    setBusyId(resettingSchool.id);
    const res = await resetSchoolAdminPassword(resettingSchool.id, {
      newUsername: resetForm.newUsername,
      newPassword: resetForm.newPassword,
    });
    setBusyId(null);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal memperbarui kredensial Admin Sekolah.');
      return;
    }
    setResettingSchool(null);
    setResetForm({ newUsername: '', newPassword: '' });
    showToast('success', `Kredensial Admin Sekolah ${resettingSchool.schoolName} berhasil direset.`);
    await loadOverview();
  };

  const handleDeleteSchool = async (school: ManagedSchoolRecord) => {
    setBusyId(school.id);
    const res = await deleteSchool(school.id);
    setBusyId(null);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal menghapus sekolah.');
      return;
    }
    setConfirmDeleteId(null);
    showToast('success', `${school.schoolName} dihapus dari daftar platform.`);
    await loadOverview();
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsForm) return;
    setSavingSettings(true);
    const res = await updatePlatformSettings(settingsForm);
    setSavingSettings(false);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal menyimpan pengaturan pusat.');
      return;
    }
    showToast('success', 'Pengaturan pusat platform berhasil disimpan.');
    await loadOverview();
  };

  const handlePlatformLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !settingsForm) return;
    const allowedMimes = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowedMimes.includes(file.type)) {
      showToast('error', 'Format logo aplikasi harus berupa PNG, JPEG, atau WebP.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      showToast('error', 'Ukuran file logo aplikasi maksimal 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const check = validatePlatformLogoDataUrl(dataUrl);
      if (!check.ok) {
        showToast('error', check.error || 'File logo aplikasi tidak valid.');
        return;
      }
      setSettingsForm((prev) => (prev ? { ...prev, platformLogoUrl: dataUrl } : prev));
      setSavingSettings(true);
      const res = await updatePlatformSettings({ platformLogoUrl: dataUrl });
      setSavingSettings(false);
      if (!res.ok) {
        showToast('error', res.error || 'Gagal menyimpan logo aplikasi.');
        return;
      }
      showToast(
        'success',
        'Logo utama aplikasi diperbarui (tidak mempengaruhi logo masing-masing sekolah).'
      );
      await loadOverview();
    };
    reader.readAsDataURL(file);
  };

  const handleResetPlatformLogo = async () => {
    if (!settingsForm) return;
    setSettingsForm((prev) => (prev ? { ...prev, platformLogoUrl: '' } : prev));
    setSavingSettings(true);
    const res = await updatePlatformSettings({ platformLogoUrl: '' });
    setSavingSettings(false);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal mengembalikan logo aplikasi ke bawaan.');
      return;
    }
    showToast('success', 'Logo utama aplikasi dikembalikan ke ikon bawaan.');
    await loadOverview();
  };

  const handleSaveProPricing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsForm) return;
    const monthly = Math.round(Number(settingsForm.proPriceMonthlyIdr ?? DEFAULT_PRO_PRICES.pro_monthly));
    const semester = Math.round(Number(settingsForm.proPriceSemesterIdr ?? DEFAULT_PRO_PRICES.pro_semester));
    const annual = Math.round(Number(settingsForm.proPriceAnnualIdr ?? DEFAULT_PRO_PRICES.pro_annual));
    const quotaMonthly = Math.round(Number(settingsForm.proQuotaMonthly ?? DEFAULT_PRO_QUOTAS.pro_monthly));
    const quotaSemester = Math.round(Number(settingsForm.proQuotaSemester ?? DEFAULT_PRO_QUOTAS.pro_semester));
    const quotaAnnual = Math.round(Number(settingsForm.proQuotaAnnual ?? DEFAULT_PRO_QUOTAS.pro_annual));
    const regStudents = Math.round(Number(settingsForm.regularMaxStudents ?? REGULAR_LIMITS.maxStudents));
    const regClasses = Math.round(Number(settingsForm.regularMaxClasses ?? REGULAR_LIMITS.maxClasses));
    const regTeachers = Math.round(Number(settingsForm.regularMaxTeachers ?? REGULAR_LIMITS.maxTeachers));
    const regSchedules = Math.round(
      Number(settingsForm.regularMaxSchedulesPerTeacher ?? REGULAR_LIMITS.maxSchedulesPerTeacher)
    );

    if (
      !Number.isFinite(monthly) || monthly < 1000 || monthly > 100_000_000 ||
      !Number.isFinite(semester) || semester < 1000 || semester > 100_000_000 ||
      !Number.isFinite(annual) || annual < 1000 || annual > 100_000_000
    ) {
      showToast('error', 'Harga setiap paket Mode Pro harus berada di antara Rp 1.000 hingga Rp 100.000.000.');
      return;
    }
    if (
      !Number.isFinite(quotaMonthly) || quotaMonthly < 100 || quotaMonthly > 50_000 ||
      !Number.isFinite(quotaSemester) || quotaSemester < 100 || quotaSemester > 50_000 ||
      !Number.isFinite(quotaAnnual) || quotaAnnual < 100 || quotaAnnual > 50_000
    ) {
      showToast('error', 'Kuota siswa paket Mode Pro harus berada di antara 100 hingga 50.000 siswa.');
      return;
    }
    if (
      !Number.isFinite(regStudents) || regStudents < 10 || regStudents > 5_000 ||
      !Number.isFinite(regClasses) || regClasses < 1 || regClasses > 200 ||
      !Number.isFinite(regTeachers) || regTeachers < 1 || regTeachers > 200 ||
      !Number.isFinite(regSchedules) || regSchedules < 1 || regSchedules > 50
    ) {
      showToast('error', 'Nilai pengatur kuota Mode Reguler berada di luar batas yang diperbolehkan.');
      return;
    }

    setSavingSettings(true);
    const res = await updatePlatformSettings({
      proPriceMonthlyIdr: monthly,
      proPriceSemesterIdr: semester,
      proPriceAnnualIdr: annual,
      proQuotaMonthly: quotaMonthly,
      proQuotaSemester: quotaSemester,
      proQuotaAnnual: quotaAnnual,
      regularMaxStudents: regStudents,
      regularMaxClasses: regClasses,
      regularMaxTeachers: regTeachers,
      regularMaxSchedulesPerTeacher: regSchedules,
      defaultMaxStudents: regStudents,
    });
    setSavingSettings(false);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal menyimpan pengaturan harga & kuota.');
      return;
    }
    showToast('success', 'Pengaturan harga & kuota berhasil diperbarui untuk seluruh sekolah.');
    await loadOverview();
  };

  const handleQrisFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
      showToast('error', 'Gambar QRIS harus berformat PNG atau JPEG.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      showToast('error', 'Ukuran gambar QRIS maksimal 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const check = validateQrisImageDataUrl(reader.result);
        if (!check.ok) {
          showToast('error', check.error || 'Berkas QRIS tidak valid.');
          return;
        }
        setSettingsForm((prev) =>
          prev ? { ...prev, proPaymentQrisImageUrl: reader.result as string } : prev
        );
        showToast('success', 'Gambar QR Code QRIS berhasil dimuat. Klik "Simpan Cara Pembayaran" untuk menerapkan.');
      }
    };
    reader.onerror = () => {
      showToast('error', 'Gagal membaca file gambar QRIS.');
    };
    reader.readAsDataURL(file);
  };

  const handlePlatformThemeFontChange = (next: {
    mode: ThemeMode;
    accent: ThemeAccent;
    font: ThemeFont;
    backgroundAnimation?: BackgroundAnimationStyle;
  }) => {
    const resolvedAnim =
      next.backgroundAnimation ??
      settingsForm?.platformBackgroundAnimation ??
      DEFAULT_BACKGROUND_ANIMATION;
    applyThemeAndFontToDocument({
      mode: next.mode,
      accent: next.accent,
      font: next.font,
      backgroundAnimation: resolvedAnim,
    });
    setSettingsForm((prev) =>
      prev
        ? {
            ...prev,
            platformThemeMode: next.mode,
            platformThemeAccent: next.accent,
            platformFontFamily: next.font,
            platformBackgroundAnimation: resolvedAnim,
          }
        : prev
    );
  };

  const handleSaveThemeFontOnly = async () => {
    if (!settingsForm) return;
    const payload = {
      platformThemeMode: settingsForm.platformThemeMode || DEFAULT_THEME_MODE,
      platformThemeAccent: settingsForm.platformThemeAccent || DEFAULT_THEME_ACCENT,
      platformFontFamily: settingsForm.platformFontFamily || DEFAULT_THEME_FONT,
      platformBackgroundAnimation:
        settingsForm.platformBackgroundAnimation || DEFAULT_BACKGROUND_ANIMATION,
    };
    setSavingSettings(true);
    const res = await updatePlatformSettings(payload);
    setSavingSettings(false);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal menyimpan pengaturan Tema, Font & Animasi Latar.');
      return;
    }
    const saved = res.data || { ...settingsForm, ...payload };
    applyThemeAndFontToDocument({
      mode: saved.platformThemeMode || DEFAULT_THEME_MODE,
      accent: saved.platformThemeAccent || DEFAULT_THEME_ACCENT,
      font: saved.platformFontFamily || DEFAULT_THEME_FONT,
      backgroundAnimation: saved.platformBackgroundAnimation || DEFAULT_BACKGROUND_ANIMATION,
    });
    setSettingsForm((prev) => (prev ? { ...prev, ...saved } : prev));
    setOverview((prev) => (prev ? { ...prev, settings: { ...prev.settings, ...saved } } : prev));
    showToast('success', 'Pengaturan Tema, Font & Animasi Latar Super Admin berhasil disimpan.');
  };

  const handleSaveSaPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saPassForm.newPassword !== saPassForm.confirmPassword) {
      showToast('error', 'Konfirmasi password baru Super Admin tidak cocok.');
      return;
    }
    setSavingSaPass(true);
    const res = await changeSuperAdminPassword({
      currentPassword: saPassForm.currentPassword,
      newUsername: saPassForm.newUsername,
      newDisplayName: saPassForm.newDisplayName,
      newPassword: saPassForm.newPassword,
    });
    setSavingSaPass(false);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal mengubah kredensial Super Admin.');
      return;
    }
    setSaPassForm((prev) => ({
      ...prev,
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    }));
    showToast('success', 'Kredensial Super Admin Pusat berhasil diperbarui.');
    await loadOverview();
  };

  const handleApproveProRequest = async (reqItem: ProUpgradeRequest) => {
    setBusyId(reqItem.id);
    const res = await reviewProUpgradeRequest(reqItem.id, { status: 'approved' });
    setBusyId(null);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal mengonfirmasi Mode Pro.');
      return;
    }
    showToast(
      'success',
      `Mode Pro (${reqItem.planName}) untuk ${reqItem.schoolName} berhasil dikonfirmasi & diaktifkan.`
    );
    await loadOverview();
  };

  const handleRejectProRequest = async (reqItem: ProUpgradeRequest) => {
    setBusyId(reqItem.id);
    const res = await reviewProUpgradeRequest(reqItem.id, {
      status: 'rejected',
      rejectionReason:
        rejectProReason.trim() || 'Bukti pembayaran belum valid atau nominal tidak sesuai.',
    });
    setBusyId(null);
    if (!res.ok) {
      showToast('error', res.error || 'Gagal menolak pengajuan Mode Pro.');
      return;
    }
    setRejectingProId(null);
    setRejectProReason('');
    showToast('success', `Pengajuan Mode Pro ${reqItem.schoolName} ditolak.`);
    await loadOverview();
  };

  const handleDownloadPlatformBackup = async () => {
    setDownloadingBackup(true);
    const res = await downloadPlatformBackup();
    setDownloadingBackup(false);
    if (!res.ok || !res.data) {
      showToast('error', res.error || 'Gagal mengunduh cadangan registry pusat.');
      return;
    }
    const blob = new Blob([res.data.json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.data.fileName;
    a.click();
    URL.revokeObjectURL(url);
    showToast('success', `Backup registry multi-sekolah (${res.data.fileName}) berhasil diunduh.`);
  };

  const navItems: {
    id: SuperAdminTab;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] = [
    { id: 'overview', label: 'Ringkasan Pusat', shortLabel: 'Ringkasan', icon: LayoutDashboard },
    {
      id: 'approvals',
      label: 'Konfirmasi Sekolah',
      shortLabel: 'Konfirmasi',
      icon: CheckCircle2,
      badge: pendingSchools.length > 0 ? pendingSchools.length : undefined,
    },
    { id: 'schools', label: 'Direktori Sekolah', shortLabel: 'Sekolah', icon: Building2 },
    {
      id: 'pro',
      label: 'Mode Pro',
      shortLabel: 'Mode Pro',
      icon: Crown,
      badge: pendingProRequests.length > 0 ? pendingProRequests.length : undefined,
    },
    {
      id: 'audit_backup',
      label: 'Audit & Backup Data',
      shortLabel: 'Audit',
      icon: Database,
    },
    { id: 'settings', label: 'Pengaturan Pusat', shortLabel: 'Pengaturan', icon: Settings },
  ];

  const stats = overview?.stats || {
    totalSchools: 0,
    approvedSchools: 0,
    pendingSchools: 0,
    suspendedSchools: 0,
    rejectedSchools: 0,
    totalStudentQuota: 0,
    proActiveSchools: 0,
    pendingProRequests: 0,
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="flex min-h-screen">
        {/* Desktop Sidebar (240px) */}
        <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:sticky lg:top-0 lg:flex lg:h-screen dark:border-slate-800 dark:bg-slate-900">
          <div className="flex h-14 items-center gap-2.5 border-b border-slate-200 px-4 dark:border-slate-800">
            <PlatformBrandLogo
              logoUrl={settingsForm?.platformLogoUrl || overview?.settings.platformLogoUrl}
              platformName={settingsForm?.platformName || overview?.settings.platformName}
              variant="master"
              size="sm"
            />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-bold text-slate-900 dark:text-white">
                Super Admin Pusat
              </div>
              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                Master Admin Multi-Sekolah
              </div>
            </div>
          </div>

          <nav className="flex-1 space-y-1 p-3" aria-label="Menu Super Admin Pusat">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`superadmin-nav-${item.id}`}
                  onClick={() => setActiveTab(item.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-semibold transition ${
                    isActive
                      ? 'bg-slate-900 text-white dark:bg-indigo-600'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon
                      className={`h-4 w-4 ${
                        item.id === 'pro' && !isActive ? 'text-amber-500' : ''
                      }`}
                    />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="border-t border-slate-200 p-3 dark:border-slate-800">
            <div className="mb-2 px-2">
              <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                {superAdminSession?.displayName || 'Super Admin Pusat'}
              </div>
              <div className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                @{superAdminSession?.username || 'superadmin'}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => navigate('/')}
                className="flex w-full items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Gerbang Awal</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void logoutSuperAdmin();
                }}
                className="flex w-full items-center gap-2 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900/50 dark:text-rose-400 dark:hover:bg-rose-950/40"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Keluar Konsol</span>
              </button>
            </div>
          </div>
        </aside>

        {/* Main Workspace */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top Header */}
          <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6 dark:border-slate-800 dark:bg-slate-900/95">
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold text-slate-900 sm:text-base dark:text-white">
                {navItems.find((n) => n.id === activeTab)?.label}
              </h1>
            </div>

            <div className="flex items-center gap-2">
              <FullscreenToggleButton variant="header" />
              <button
                type="button"
                onClick={() => void loadOverview()}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Segarkan</span>
              </button>
              <SuperAdminNotificationBar
                pendingSchools={pendingSchools}
                pendingProRequests={pendingProRequests}
                auditLogs={overview?.auditLogs || []}
                loading={loading}
                onRefresh={() => void loadOverview()}
                onNavigateToApprovals={() => setActiveTab('approvals')}
                onNavigateToProRequests={() => {
                  setActiveTab('pro');
                  setProSubTab('requests');
                }}
                onNavigateToAuditLogs={() => {
                  setActiveTab('settings');
                  setSettingsSubTab('logs');
                }}
              />
              <button
                type="button"
                onClick={() => setShowAddModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah Sekolah</span>
              </button>
              <button
                type="button"
                onClick={() => void logoutSuperAdmin()}
                aria-label="Keluar"
                className="inline-flex items-center rounded-lg border border-rose-200 p-1.5 text-rose-700 hover:bg-rose-50 lg:hidden dark:border-rose-900/50 dark:text-rose-400"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </header>

          {/* Mobile Compact Sub-Nav */}
          <div className="grid grid-cols-3 gap-1 border-b border-slate-200 bg-white p-1.5 sm:grid-cols-6 lg:hidden dark:border-slate-800 dark:bg-slate-900">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative flex flex-col items-center justify-center gap-0.5 rounded-md px-1 py-1.5 text-[10px] font-semibold transition ${
                    isActive
                      ? 'bg-slate-900 text-white dark:bg-indigo-600'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="truncate">{item.shortLabel}</span>
                  {item.badge !== undefined && (
                    <span className="absolute top-0.5 right-1 rounded bg-amber-500 px-1 text-[9px] font-bold text-white tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 p-4 sm:p-6">
            {toast && (
              <div
                role="status"
                className={`flex items-center justify-between gap-2 rounded-lg border px-4 py-2.5 text-xs font-medium ${
                  toast.kind === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300'
                }`}
              >
                <span>{toast.text}</span>
                <button type="button" onClick={() => setToast(null)} aria-label="Tutup notifikasi">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* TAB 1: OVERVIEW (Compact Sub Menu) */}
            {activeTab === 'overview' && (
              <div className="space-y-5">
                <div
                  data-testid="superadmin-overview-subnav"
                  className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900"
                >
                  {(
                    [
                      { id: 'summary', label: 'Ringkasan & Antrean', icon: LayoutDashboard },
                      { id: 'links', label: 'Arsitektur Tautan', icon: Link2 },
                    ] as const
                  ).map((sub) => {
                    const SubIcon = sub.icon;
                    const active = overviewSubTab === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        data-testid={`superadmin-overview-subtab-${sub.id}`}
                        onClick={() => setOverviewSubTab(sub.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                          active
                            ? 'bg-slate-900 text-white dark:bg-indigo-600'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                        }`}
                      >
                        <SubIcon className="h-3.5 w-3.5" />
                        <span>{sub.label}</span>
                      </button>
                    );
                  })}
                </div>

                {overviewSubTab === 'summary' && (
                  <div className="space-y-5">
                    {/* KPI Strip */}
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
                      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          Total Sekolah Terdaftar
                        </div>
                        <div className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-white">
                          {stats.totalSchools}
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          {stats.suspendedSchools} ditangguhkan · {stats.rejectedSchools} ditolak
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          Menunggu Konfirmasi
                        </div>
                        <div className="mt-1.5 text-2xl font-bold tracking-tight text-amber-600 tabular-nums dark:text-amber-400">
                          {stats.pendingSchools}
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('approvals')}
                          className="mt-1 text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          Tinjau antrean →
                        </button>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          Sekolah Aktif
                        </div>
                        <div className="mt-1.5 text-2xl font-bold tracking-tight text-emerald-600 tabular-nums dark:text-emerald-400">
                          {stats.approvedSchools}
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          {stats.proActiveSchools} Mode Pro aktif
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          Total Kuota Siswa Aktif
                        </div>
                        <div className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-white">
                          {stats.totalStudentQuota.toLocaleString('id-ID')}
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          Akumulasi batas peserta
                        </div>
                      </div>
                    </div>

                    {/* Pending Approval Quick Queue */}
                    <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                            Antrean Konfirmasi Pendaftaran Sekolah
                          </h2>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Sekolah baru tidak dapat masuk sebagai Admin Sekolah sebelum Anda
                            konfirmasi.
                          </p>
                        </div>
                        {pendingSchools.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setActiveTab('approvals')}
                            className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                          >
                            Lihat semua ({pendingSchools.length})
                          </button>
                        )}
                      </div>

                      {pendingSchools.length === 0 ? (
                        <div className="mt-4 rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                          Tidak ada pendaftaran sekolah baru yang menunggu konfirmasi saat ini.
                        </div>
                      ) : (
                        <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                          {pendingSchools.slice(0, 5).map((school) => (
                            <div
                              key={school.id}
                              className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="min-w-0">
                                <div className="text-sm font-bold text-slate-900 dark:text-white">
                                  {school.schoolName}
                                </div>
                                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                                  NPSN <span className="font-mono tabular-nums">{school.npsn}</span> ·{' '}
                                  {school.level} · {school.city}, {school.province} · Admin:{' '}
                                  <span className="font-mono">{school.adminUsername}</span>
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <button
                                  type="button"
                                  disabled={busyId === school.id}
                                  onClick={() => void handleApproveSchool(school)}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  <span>Konfirmasi & Aktifkan</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveTab('approvals');
                                    setRejectingSchoolId(school.id);
                                  }}
                                  className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400"
                                >
                                  Tolak
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>
                )}

                {overviewSubTab === 'links' && (
                  <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Pemisahan Tautan Akses Platform
                    </h2>
                    <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                      <div className="rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          Super Admin Pusat
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-indigo-700 dark:text-indigo-300">
                          {buildSuperAdminPath()}
                        </div>
                        <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                          Khusus konfirmasi pendaftaran, pengelolaan tenant sekolah, kuota, dan
                          pengaturan global.
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          Login Admin Sekolah & Daftar
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-indigo-700 dark:text-indigo-300">
                          / dan {buildSchoolAdminLoginPath()}
                        </div>
                        <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                          Khusus operator/admin sekolah terdaftar untuk mengelola ujian di sekolahnya.
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          Portal Murid, Guru & Pengawas
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-indigo-700 dark:text-indigo-300">
                          /sekolah/&lt;kode-sekolah&gt;
                        </div>
                        <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                          Tautan unik per sekolah tanpa tombol Super Admin maupun Admin Sekolah.
                        </p>
                      </div>
                    </div>
                  </section>
                )}
              </div>
            )}

            {/* TAB 2: APPROVALS */}
            {activeTab === 'approvals' && (
              <div className="space-y-4">
                {pendingSchools.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center dark:border-slate-800 dark:bg-slate-900">
                    <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500" />
                    <h2 className="mt-3 text-sm font-bold text-slate-900 dark:text-white">
                      Semua Pendaftaran Sudah Diproses
                    </h2>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Belum ada pengajuan sekolah baru yang menunggu konfirmasi.
                    </p>
                  </div>
                ) : (
                  pendingSchools.map((school) => {
                    const isRejecting = rejectingSchoolId === school.id;
                    return (
                      <div
                        key={school.id}
                        className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2.5">
                              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                                {school.schoolName}
                              </h3>
                              <StatusText status={school.status} />
                            </div>
                            <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                              NPSN <span className="font-mono tabular-nums">{school.npsn}</span> ·{' '}
                              {school.level} · {school.city}, {school.province}
                            </div>
                          </div>
                          <div className="text-right text-[11px] text-slate-500 dark:text-slate-400">
                            Mendaftar:{' '}
                            {new Date(school.createdAt).toLocaleString('id-ID', {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })}
                          </div>
                        </div>

                        <dl className="mt-4 grid grid-cols-1 gap-3 rounded-lg border border-slate-100 bg-slate-50/70 p-3.5 text-xs sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-950/60">
                          <div>
                            <dt className="text-slate-500 dark:text-slate-400">Kepala Sekolah / PIC</dt>
                            <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                              {school.principalName}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-500 dark:text-slate-400">Kontak Resmi</dt>
                            <dd className="mt-0.5 font-medium text-slate-900 dark:text-white">
                              {school.contactEmail} · {school.contactPhone}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-500 dark:text-slate-400">Username Admin Sekolah</dt>
                            <dd className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-white">
                              {school.adminUsername}
                            </dd>
                          </div>
                          <div className="sm:col-span-2">
                            <dt className="text-slate-500 dark:text-slate-400">
                              Calon Link Portal Murid & Guru
                            </dt>
                            <dd className="mt-0.5 font-mono text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                              {buildAbsoluteUrl(buildSchoolPortalPath(school.slug))}
                            </dd>
                          </div>
                          <div>
                            <label className="block text-slate-500 dark:text-slate-400">
                              Kuota Maks. Siswa
                            </label>
                            <input
                              type="number"
                              min={50}
                              max={50000}
                              value={quotaDrafts[school.id] ?? String(school.maxStudents)}
                              onChange={(e) =>
                                setQuotaDrafts((prev) => ({
                                  ...prev,
                                  [school.id]: e.target.value,
                                }))
                              }
                              className="mt-0.5 w-28 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900"
                            />
                          </div>
                        </dl>

                        {isRejecting ? (
                          <div className="mt-4 space-y-2.5 rounded-lg border border-rose-200 bg-rose-50/70 p-3.5 dark:border-rose-900/60 dark:bg-rose-950/30">
                            <label className="block text-xs font-semibold text-rose-900 dark:text-rose-200">
                              Alasan Penolakan (ditampilkan saat sekolah cek status)
                            </label>
                            <input
                              type="text"
                              value={rejectReason}
                              onChange={(e) => setRejectReason(e.target.value)}
                              placeholder="Contoh: NPSN tidak sesuai data Dapodik, silakan hubungi pusat."
                              className="w-full rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none dark:border-rose-800 dark:bg-slate-950 dark:text-white"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busyId === school.id}
                                onClick={() => void handleRejectSchool(school)}
                                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                              >
                                Konfirmasi Tolak
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectingSchoolId(null);
                                  setRejectReason('');
                                }}
                                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                              >
                                Batal
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-4 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={busyId === school.id}
                              onClick={() => void handleApproveSchool(school)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                            >
                              <CheckCircle2 className="h-4 w-4" />
                              <span>Konfirmasi & Aktifkan Sekolah</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectingSchoolId(school.id);
                                setRejectReason('');
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400"
                            >
                              <XCircle className="h-4 w-4" />
                              <span>Tolak Pendaftaran</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* TAB 3: SCHOOLS DIRECTORY */}
            {activeTab === 'schools' && (
              <div className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Cari nama sekolah, NPSN, kota, atau username Admin..."
                      className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 text-xs focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/80">
                    {(
                      [
                        ['all', 'Semua'],
                        ['approved', 'Aktif'],
                        ['pending', 'Menunggu'],
                        ['suspended', 'Ditangguhkan'],
                        ['rejected', 'Ditolak'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setStatusFilter(key)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                          statusFilter === key
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  {filteredSchools.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                      Tidak ada sekolah yang cocok dengan pencarian atau filter.
                    </div>
                  ) : (
                    filteredSchools.map((school) => {
                      const portalPath = buildSchoolPortalPath(school.slug);
                      return (
                        <div
                          key={school.id}
                          className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                        >
                          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                                  {school.schoolName}
                                </h3>
                                <StatusText status={school.status} />
                                {school.proStatus === 'active' && (
                                  <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                                    <Crown className="h-3 w-3" />
                                    Mode Pro
                                  </span>
                                )}
                                {school.isDefaultSchool && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                    Bawaan
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                NPSN <span className="font-mono tabular-nums">{school.npsn}</span> ·{' '}
                                {school.level} · {school.city}, {school.province} · Kuota{' '}
                                <span className="font-semibold tabular-nums">
                                  {school.maxStudents.toLocaleString('id-ID')}
                                </span>{' '}
                                siswa
                              </div>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                                <span>
                                  Admin Sekolah:{' '}
                                  <code className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                                    {school.adminUsername}
                                  </code>
                                </span>
                                <span className="inline-flex items-center gap-1 font-mono text-indigo-700 dark:text-indigo-300">
                                  <Link2 className="h-3 w-3" />
                                  {portalPath}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleCopyUrl(school.id, portalPath)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                {copiedId === school.id ? (
                                  <>
                                    <Check className="h-3 w-3 text-emerald-600" />
                                    <span>Tersalin</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3 w-3" />
                                    <span>Salin Link</span>
                                  </>
                                )}
                              </button>
                              {school.status === 'approved' && (
                                <button
                                  type="button"
                                  onClick={() => navigate(portalPath)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  <span>Buka Portal</span>
                                </button>
                              )}
                              {school.status === 'pending' ? (
                                <button
                                  type="button"
                                  disabled={busyId === school.id}
                                  onClick={() => void handleApproveSchool(school)}
                                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  <span>Aktifkan</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busyId === school.id}
                                  onClick={() => void handleToggleSuspend(school)}
                                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold ${
                                    school.status === 'approved'
                                      ? 'border-amber-200 text-amber-700 hover:bg-amber-50 dark:border-amber-900/60 dark:text-amber-400'
                                      : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900/60 dark:text-emerald-400'
                                  }`}
                                >
                                  {school.status === 'approved' ? (
                                    <>
                                      <Ban className="h-3 w-3" />
                                      <span>Tangguhkan</span>
                                    </>
                                  ) : (
                                    <>
                                      <CheckCircle2 className="h-3 w-3" />
                                      <span>Aktifkan</span>
                                    </>
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditModal(school)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                <Edit3 className="h-3 w-3" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setResettingSchool(school);
                                  setResetForm({
                                    newUsername: school.adminUsername,
                                    newPassword: '',
                                  });
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                <KeyRound className="h-3 w-3" />
                                <span>Reset Akun</span>
                              </button>
                              {!school.isDefaultSchool &&
                                (confirmDeleteId === school.id ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={busyId === school.id}
                                      onClick={() => void handleDeleteSchool(school)}
                                      className="rounded-md bg-rose-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-700"
                                    >
                                      Hapus Permanen
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="rounded-md border border-slate-200 px-2 py-1.5 text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300"
                                    >
                                      Batal
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(school.id)}
                                    aria-label={`Hapus ${school.schoolName}`}
                                    className="inline-flex items-center rounded-md border border-rose-200 p-1.5 text-rose-700 hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                ))}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* TAB 4: MODE PRO (Compact Sub Menu: Pengajuan, Pengaturan Harga, Cara Pembayaran) */}
            {activeTab === 'pro' && (
              <div className="space-y-5">
                <div
                  data-testid="superadmin-pro-subnav"
                  className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900"
                >
                  {(
                    [
                      {
                        id: 'requests',
                        label: 'Pengajuan & Konfirmasi',
                        icon: Crown,
                        badge: pendingProRequests.length > 0 ? pendingProRequests.length : undefined,
                      },
                      {
                        id: 'pricing',
                        label: 'Pengaturan Harga & Kuota',
                        icon: Tag,
                      },
                      {
                        id: 'payments',
                        label: 'Cara Pembayaran',
                        icon: Wallet,
                      },
                    ] as const
                  ).map((sub) => {
                    const SubIcon = sub.icon;
                    const active = proSubTab === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        data-testid={`superadmin-pro-subtab-${sub.id}`}
                        onClick={() => setProSubTab(sub.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                          active
                            ? 'bg-slate-900 text-white dark:bg-indigo-600'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                        }`}
                      >
                        <SubIcon className="h-3.5 w-3.5" />
                        <span>{sub.label}</span>
                        {'badge' in sub && sub.badge !== undefined && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                              active
                                ? 'bg-white/20 text-white'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                            }`}
                          >
                            {sub.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* SUB-TAB 4A: PENGAJUAN & KONFIRMASI */}
                {proSubTab === 'requests' && (
                  <div className="space-y-5">
                    {/* Summary KPIs */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          Menunggu Konfirmasi Pro
                        </div>
                        <div className="mt-1 font-mono text-2xl font-bold text-amber-600 tabular-nums dark:text-amber-400">
                          {stats.pendingProRequests}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          Perlu verifikasi bukti pembayaran
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          Sekolah Mode Pro Aktif
                        </div>
                        <div className="mt-1 font-mono text-2xl font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                          {stats.proActiveSchools}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          Langganan platform berbayar aktif
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          Total Pengajuan Tercatat
                        </div>
                        <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-white">
                          {(overview?.proRequests || []).length}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          Termasuk riwayat disetujui & ditolak
                        </div>
                      </div>
                    </div>

                    {/* Filter Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                        <Crown className="h-4 w-4 text-amber-500" />
                        <span>Permintaan Akses Mode Pro & Bukti Pembayaran</span>
                      </h2>
                      <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/80">
                        {(
                          [
                            ['all', 'Semua'],
                            ['pending', 'Menunggu'],
                            ['approved', 'Disetujui'],
                            ['rejected', 'Ditolak'],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setProFilter(key)}
                            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                              proFilter === key
                                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Requests List */}
                    {filteredProRequests.length === 0 ? (
                      <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center dark:border-slate-800 dark:bg-slate-900">
                        <Crown className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
                        <div className="mt-2 text-sm font-bold text-slate-800 dark:text-slate-200">
                          Belum ada pengajuan Mode Pro pada filter ini
                        </div>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          Permintaan akses Mode Pro yang diajukan oleh Admin Sekolah akan muncul di sini
                          beserta bukti pembayaran yang dapat dipratinjau.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {filteredProRequests.map((reqItem) => {
                          const isRejecting = rejectingProId === reqItem.id;
                          return (
                            <div
                              key={reqItem.id}
                              data-testid={`pro-request-card-${reqItem.id}`}
                              className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                            >
                              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                                      {reqItem.schoolName}
                                    </h3>
                                    <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                                      NPSN {reqItem.npsn}
                                    </span>
                                    {reqItem.status === 'approved' ? (
                                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                        <CheckCircle2 className="h-3.5 w-3.5" />
                                        Disetujui & Aktif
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

                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                                    <span className="font-semibold text-indigo-700 dark:text-indigo-300">
                                      {reqItem.planName} ({reqItem.durationMonths} bln)
                                    </span>
                                    <span className="font-mono font-bold text-slate-900 tabular-nums dark:text-white">
                                      {formatIdr(reqItem.amountIdr)}
                                    </span>
                                    <span>· Pengirim: {reqItem.senderName}</span>
                                    <span>· {reqItem.paymentMethod}</span>
                                  </div>

                                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                    Diajukan oleh {reqItem.requestedBy} pada{' '}
                                    <span className="font-mono tabular-nums">
                                      {new Date(reqItem.submittedAt).toLocaleString('id-ID')}
                                    </span>
                                    {reqItem.transferNote ? ` · Catatan: ${reqItem.transferNote}` : ''}
                                  </div>

                                  {reqItem.status === 'rejected' && reqItem.rejectionReason && (
                                    <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                                      <strong>Alasan Penolakan:</strong> {reqItem.rejectionReason}
                                    </div>
                                  )}
                                </div>

                                {/* Proof thumbnail & preview button */}
                                <div className="flex shrink-0 flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    data-testid="preview-pro-proof-btn"
                                    onClick={() =>
                                      setPreviewProProof({
                                        proof: reqItem.proof,
                                        title: `Bukti Pembayaran — ${reqItem.schoolName}`,
                                        subtitle: `${reqItem.planName} (${formatIdr(reqItem.amountIdr)}) · Pengirim: ${reqItem.senderName}`,
                                      })
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300"
                                  >
                                    {reqItem.proof.mimeType === 'application/pdf' ? (
                                      <FileText className="h-3.5 w-3.5 text-rose-600" />
                                    ) : (
                                      <ImageIcon className="h-3.5 w-3.5" />
                                    )}
                                    <Eye className="h-3.5 w-3.5" />
                                    <span>Pratinjau Bukti</span>
                                  </button>
                                </div>
                              </div>

                              {/* Approval / Rejection Action Row */}
                              {reqItem.status === 'pending' && (
                                <div className="mt-4 border-t border-slate-100 pt-3.5 dark:border-slate-800">
                                  {isRejecting ? (
                                    <div className="space-y-2.5 rounded-lg border border-rose-200 bg-rose-50/70 p-3 dark:border-rose-900/60 dark:bg-rose-950/30">
                                      <label className="block text-xs font-semibold text-rose-900 dark:text-rose-200">
                                        Alasan Penolakan Pembayaran
                                      </label>
                                      <input
                                        type="text"
                                        value={rejectProReason}
                                        onChange={(e) => setRejectProReason(e.target.value)}
                                        placeholder="Contoh: Nominal transfer kurang atau bukti belum terbaca jelas."
                                        className="w-full rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none dark:border-rose-800 dark:bg-slate-950 dark:text-white"
                                      />
                                      <div className="flex items-center gap-2">
                                        <button
                                          type="button"
                                          disabled={busyId === reqItem.id}
                                          onClick={() => void handleRejectProRequest(reqItem)}
                                          className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                                        >
                                          Konfirmasi Tolak
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setRejectingProId(null);
                                            setRejectProReason('');
                                          }}
                                          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                                        >
                                          Batal
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        data-testid="approve-pro-request-btn"
                                        disabled={busyId === reqItem.id}
                                        onClick={() => void handleApproveProRequest(reqItem)}
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                                      >
                                        <CheckCircle2 className="h-4 w-4" />
                                        <span>Konfirmasi & Aktifkan Mode Pro</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setRejectingProId(reqItem.id);
                                          setRejectProReason('');
                                        }}
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400"
                                      >
                                        <XCircle className="h-4 w-4" />
                                        <span>Tolak</span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* SUB-TAB 4B: PENGATURAN HARGA & KUOTA */}
                {proSubTab === 'pricing' && settingsForm && (
                  <form
                    onSubmit={handleSaveProPricing}
                    data-testid="superadmin-pro-pricing-form"
                    className="space-y-6 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="border-b border-slate-100 pb-3.5 dark:border-slate-800">
                      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                        <Tag className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                        <span>Pengaturan Harga & Kuota Paket Mode Pro</span>
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        Nominal harga dan kuota maksimal siswa di bawah ini langsung tampil pada
                        halaman Mode Pro seluruh Admin Sekolah dan diterapkan otomatis saat paket
                        disetujui.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                      <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                        <div>
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            Mode Pro Bulanan
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Masa aktif 1 bulan · Kuota s.d.{' '}
                            {(
                              Number(settingsForm.proQuotaMonthly ?? DEFAULT_PRO_QUOTAS.pro_monthly) ||
                              DEFAULT_PRO_QUOTAS.pro_monthly
                            ).toLocaleString('id-ID')}{' '}
                            siswa
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            Harga (IDR / Rupiah)
                          </label>
                          <input
                            type="number"
                            min={1000}
                            max={100000000}
                            step={1000}
                            required
                            data-testid="pro-price-monthly-input"
                            value={settingsForm.proPriceMonthlyIdr ?? DEFAULT_PRO_PRICES.pro_monthly}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proPriceMonthlyIdr: Number(e.target.value) || 0,
                              })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            Kuota Maksimal Siswa
                          </label>
                          <input
                            type="number"
                            min={100}
                            max={50000}
                            step={50}
                            required
                            data-testid="pro-quota-monthly-input"
                            value={settingsForm.proQuotaMonthly ?? DEFAULT_PRO_QUOTAS.pro_monthly}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proQuotaMonthly: Number(e.target.value) || 0,
                              })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div className="rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
                          <div className="text-[10px] text-slate-500">Pratinjau Tampil</div>
                          <div className="font-mono text-base font-extrabold text-indigo-700 tabular-nums dark:text-indigo-300">
                            {formatIdr(
                              Number(settingsForm.proPriceMonthlyIdr ?? DEFAULT_PRO_PRICES.pro_monthly) || 0
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Maks.{' '}
                            <span className="font-mono font-semibold tabular-nums">
                              {(
                                Number(settingsForm.proQuotaMonthly ?? DEFAULT_PRO_QUOTAS.pro_monthly) || 0
                              ).toLocaleString('id-ID')}
                            </span>{' '}
                            siswa
                          </div>
                        </div>
                      </div>

                      <div className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/30 p-4 dark:border-indigo-900/60 dark:bg-indigo-950/20">
                        <div>
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            Mode Pro Semester
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Masa aktif 6 bulan · Kuota s.d.{' '}
                            {(
                              Number(settingsForm.proQuotaSemester ?? DEFAULT_PRO_QUOTAS.pro_semester) ||
                              DEFAULT_PRO_QUOTAS.pro_semester
                            ).toLocaleString('id-ID')}{' '}
                            siswa
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            Harga (IDR / Rupiah)
                          </label>
                          <input
                            type="number"
                            min={1000}
                            max={100000000}
                            step={1000}
                            required
                            data-testid="pro-price-semester-input"
                            value={settingsForm.proPriceSemesterIdr ?? DEFAULT_PRO_PRICES.pro_semester}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proPriceSemesterIdr: Number(e.target.value) || 0,
                              })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            Kuota Maksimal Siswa
                          </label>
                          <input
                            type="number"
                            min={100}
                            max={50000}
                            step={50}
                            required
                            data-testid="pro-quota-semester-input"
                            value={settingsForm.proQuotaSemester ?? DEFAULT_PRO_QUOTAS.pro_semester}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proQuotaSemester: Number(e.target.value) || 0,
                              })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div className="rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
                          <div className="text-[10px] text-slate-500">
                            Pratinjau Tampil (≈{' '}
                            {formatIdr(
                              Math.round(
                                (Number(
                                  settingsForm.proPriceSemesterIdr ?? DEFAULT_PRO_PRICES.pro_semester
                                ) || 0) / 6
                              )
                            )}
                            /bln)
                          </div>
                          <div className="font-mono text-base font-extrabold text-indigo-700 tabular-nums dark:text-indigo-300">
                            {formatIdr(
                              Number(
                                settingsForm.proPriceSemesterIdr ?? DEFAULT_PRO_PRICES.pro_semester
                              ) || 0
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Maks.{' '}
                            <span className="font-mono font-semibold tabular-nums">
                              {(
                                Number(settingsForm.proQuotaSemester ?? DEFAULT_PRO_QUOTAS.pro_semester) || 0
                              ).toLocaleString('id-ID')}
                            </span>{' '}
                            siswa
                          </div>
                        </div>
                      </div>

                      <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                        <div>
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            Mode Pro Tahunan
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Masa aktif 12 bulan · Kuota s.d.{' '}
                            {(
                              Number(settingsForm.proQuotaAnnual ?? DEFAULT_PRO_QUOTAS.pro_annual) ||
                              DEFAULT_PRO_QUOTAS.pro_annual
                            ).toLocaleString('id-ID')}{' '}
                            siswa
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            Harga (IDR / Rupiah)
                          </label>
                          <input
                            type="number"
                            min={1000}
                            max={100000000}
                            step={1000}
                            required
                            data-testid="pro-price-annual-input"
                            value={settingsForm.proPriceAnnualIdr ?? DEFAULT_PRO_PRICES.pro_annual}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proPriceAnnualIdr: Number(e.target.value) || 0,
                              })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            Kuota Maksimal Siswa
                          </label>
                          <input
                            type="number"
                            min={100}
                            max={50000}
                            step={50}
                            required
                            data-testid="pro-quota-annual-input"
                            value={settingsForm.proQuotaAnnual ?? DEFAULT_PRO_QUOTAS.pro_annual}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proQuotaAnnual: Number(e.target.value) || 0,
                              })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div className="rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
                          <div className="text-[10px] text-slate-500">
                            Pratinjau Tampil (≈{' '}
                            {formatIdr(
                              Math.round(
                                (Number(
                                  settingsForm.proPriceAnnualIdr ?? DEFAULT_PRO_PRICES.pro_annual
                                ) || 0) / 12
                              )
                            )}
                            /bln)
                          </div>
                          <div className="font-mono text-base font-extrabold text-indigo-700 tabular-nums dark:text-indigo-300">
                            {formatIdr(
                              Number(settingsForm.proPriceAnnualIdr ?? DEFAULT_PRO_PRICES.pro_annual) || 0
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Maks.{' '}
                            <span className="font-mono font-semibold tabular-nums">
                              {(
                                Number(settingsForm.proQuotaAnnual ?? DEFAULT_PRO_QUOTAS.pro_annual) || 0
                              ).toLocaleString('id-ID')}
                            </span>{' '}
                            siswa
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Pengatur Kuota Mode Reguler */}
                    <div
                      data-testid="regular-quota-settings-section"
                      className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h4 className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                            <Users className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                            <span>Pengatur Kuota Mode Reguler (Bawaan Sekolah Gratis)</span>
                          </h4>
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            Atur batas kapasitas siswa, kelas, guru, dan jadwal untuk sekolah dengan
                            Mode Reguler serta batas otomatis saat masa aktif Mode Pro habis.
                          </p>
                        </div>
                        <button
                          type="button"
                          data-testid="reset-default-quotas-btn"
                          onClick={() =>
                            setSettingsForm({
                              ...settingsForm,
                              proQuotaMonthly: DEFAULT_PRO_QUOTAS.pro_monthly,
                              proQuotaSemester: DEFAULT_PRO_QUOTAS.pro_semester,
                              proQuotaAnnual: DEFAULT_PRO_QUOTAS.pro_annual,
                              regularMaxStudents: REGULAR_LIMITS.maxStudents,
                              regularMaxClasses: REGULAR_LIMITS.maxClasses,
                              regularMaxTeachers: REGULAR_LIMITS.maxTeachers,
                              regularMaxSchedulesPerTeacher: REGULAR_LIMITS.maxSchedulesPerTeacher,
                            })
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          Kembalikan Default Kuota
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                            Maks. Siswa (Reguler)
                          </label>
                          <input
                            type="number"
                            min={10}
                            max={5000}
                            step={1}
                            required
                            data-testid="regular-quota-students-input"
                            value={settingsForm.regularMaxStudents ?? REGULAR_LIMITS.maxStudents}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                regularMaxStudents: Number(e.target.value) || 0,
                              })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                          <div className="mt-1 text-[10px] text-slate-500">Default: 72 siswa</div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                            Maks. Kelas (Reguler)
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={200}
                            step={1}
                            required
                            data-testid="regular-quota-classes-input"
                            value={settingsForm.regularMaxClasses ?? REGULAR_LIMITS.maxClasses}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                regularMaxClasses: Number(e.target.value) || 0,
                              })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                          <div className="mt-1 text-[10px] text-slate-500">Default: 2 kelas</div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                            Maks. Guru (Reguler)
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={200}
                            step={1}
                            required
                            data-testid="regular-quota-teachers-input"
                            value={settingsForm.regularMaxTeachers ?? REGULAR_LIMITS.maxTeachers}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                regularMaxTeachers: Number(e.target.value) || 0,
                              })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                          <div className="mt-1 text-[10px] text-slate-500">Default: 2 guru</div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                            Maks. Jadwal / Guru
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            step={1}
                            required
                            data-testid="regular-quota-schedules-input"
                            value={
                              settingsForm.regularMaxSchedulesPerTeacher ??
                              REGULAR_LIMITS.maxSchedulesPerTeacher
                            }
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                regularMaxSchedulesPerTeacher: Number(e.target.value) || 0,
                              })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                          <div className="mt-1 text-[10px] text-slate-500">Default: 1 jadwal/guru</div>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Saat masa aktif Mode Pro berakhir, sistem otomatis mengembalikan sekolah ke
                        Mode Reguler (
                        {(
                          Number(settingsForm.regularMaxStudents ?? REGULAR_LIMITS.maxStudents) ||
                          REGULAR_LIMITS.maxStudents
                        ).toLocaleString('id-ID')}{' '}
                        siswa /{' '}
                        {Number(settingsForm.regularMaxClasses ?? REGULAR_LIMITS.maxClasses) ||
                          REGULAR_LIMITS.maxClasses}{' '}
                        kelas) dan mengatur ulang pengaturan Pro ke bawaan.
                      </p>
                      <button
                        type="submit"
                        data-testid="save-pro-pricing-btn"
                        disabled={savingSettings}
                        className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                      >
                        {savingSettings ? 'Menyimpan...' : 'Simpan Harga & Kuota'}
                      </button>
                    </div>
                  </form>
                )}

                {/* SUB-TAB 4C: CARA PEMBAYARAN (Rekening Bank, QRIS, dan DANA) */}
                {proSubTab === 'payments' && settingsForm && (
                  <form
                    onSubmit={handleSaveSettings}
                    data-testid="superadmin-pro-payment-form"
                    className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="border-b border-slate-100 pb-3.5 dark:border-slate-800">
                      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                        <Wallet className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                        <span>Pengaturan Cara Pembayaran Mode Pro (Rekening Bank, QRIS & DANA)</span>
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        Atur kanal pembayaran resmi yang ditampilkan di halaman Mode Pro Admin Sekolah.
                      </p>
                    </div>

                    {/* 1. Rekening Bank */}
                    <div className="space-y-3 rounded-xl border border-slate-200/90 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                          <Building2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                          <span>1. Transfer Rekening Bank</span>
                        </div>
                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            data-testid="pro-pay-bank-enabled"
                            checked={settingsForm.proPaymentBankEnabled !== false}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proPaymentBankEnabled: e.target.checked,
                              })
                            }
                            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                          />
                          <span>Aktifkan Rekening Bank</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Nama Bank
                          </label>
                          <input
                            type="text"
                            data-testid="pro-pay-bank-name"
                            value={settingsForm.proPaymentBankName || ''}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proPaymentBankName: e.target.value,
                              })
                            }
                            placeholder="Contoh: Bank BRI / BSI / Mandiri"
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Nomor Rekening
                          </label>
                          <input
                            type="text"
                            data-testid="pro-pay-bank-number"
                            value={settingsForm.proPaymentAccountNumber || ''}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proPaymentAccountNumber: e.target.value,
                              })
                            }
                            placeholder="Contoh: 1234-01-009876-50-1"
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Atas Nama Rekening
                          </label>
                          <input
                            type="text"
                            data-testid="pro-pay-bank-holder"
                            value={settingsForm.proPaymentAccountHolder || ''}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proPaymentAccountHolder: e.target.value,
                              })
                            }
                            placeholder="Nama pemilik rekening"
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                      </div>
                    </div>

                    {/* 2. QRIS */}
                    <div className="space-y-3 rounded-xl border border-slate-200/90 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                          <QrCode className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                          <span>2. Pembayaran QRIS</span>
                        </div>
                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            data-testid="pro-pay-qris-enabled"
                            checked={settingsForm.proPaymentQrisEnabled !== false}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proPaymentQrisEnabled: e.target.checked,
                              })
                            }
                            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                          />
                          <span>Aktifkan QRIS</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                        <div className="space-y-3 lg:col-span-8">
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                Nama Merchant QRIS
                              </label>
                              <input
                                type="text"
                                data-testid="pro-pay-qris-merchant"
                                value={settingsForm.proPaymentQrisMerchantName || ''}
                                onChange={(e) =>
                                  setSettingsForm({
                                    ...settingsForm,
                                    proPaymentQrisMerchantName: e.target.value,
                                  })
                                }
                                placeholder="Contoh: CerdasExam CBT Nusantara"
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                NMID / ID Merchant (opsional)
                              </label>
                              <input
                                type="text"
                                data-testid="pro-pay-qris-nmid"
                                value={settingsForm.proPaymentQrisNmid || ''}
                                onChange={(e) =>
                                  setSettingsForm({
                                    ...settingsForm,
                                    proPaymentQrisNmid: e.target.value,
                                  })
                                }
                                placeholder="Contoh: ID102026000891234"
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-900"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Catatan QRIS
                            </label>
                            <input
                              type="text"
                              value={settingsForm.proPaymentQrisNote || ''}
                              onChange={(e) =>
                                setSettingsForm({
                                  ...settingsForm,
                                  proPaymentQrisNote: e.target.value,
                                })
                              }
                              placeholder="Contoh: Scan QRIS menggunakan aplikasi bank atau e-wallet."
                              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500">
                              <Upload className="h-3.5 w-3.5" />
                              <span>
                                {settingsForm.proPaymentQrisImageUrl
                                  ? 'Ganti Gambar QRIS'
                                  : 'Unggah Gambar QRIS (PNG/JPEG)'}
                              </span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                                data-testid="pro-pay-qris-file-input"
                                onChange={handleQrisFileUpload}
                                className="hidden"
                              />
                            </label>
                            {settingsForm.proPaymentQrisImageUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  setSettingsForm({
                                    ...settingsForm,
                                    proPaymentQrisImageUrl: '',
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900/60 dark:bg-slate-900 dark:text-rose-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Hapus QRIS</span>
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-3 text-center lg:col-span-4 dark:border-slate-700 dark:bg-slate-900">
                          {settingsForm.proPaymentQrisImageUrl ? (
                            <img
                              src={settingsForm.proPaymentQrisImageUrl}
                              alt="Pratinjau QRIS Pembayaran Mode Pro"
                              referrerPolicy="no-referrer"
                              data-testid="superadmin-qris-preview-img"
                              className="h-36 w-36 rounded-lg object-contain border border-slate-100 bg-white p-1"
                            />
                          ) : (
                            <div className="flex flex-col items-center gap-1.5 py-4 text-slate-400">
                              <QrCode className="h-10 w-10" />
                              <span className="text-[11px] font-medium">
                                Belum ada gambar QRIS diunggah
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* 3. DANA (E-Wallet) */}
                    <div className="space-y-3 rounded-xl border border-slate-200/90 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                          <Smartphone className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                          <span>3. Dompet Digital DANA</span>
                        </div>
                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            data-testid="pro-pay-dana-enabled"
                            checked={settingsForm.proPaymentDanaEnabled !== false}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proPaymentDanaEnabled: e.target.checked,
                              })
                            }
                            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                          />
                          <span>Aktifkan DANA</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Nomor DANA
                          </label>
                          <input
                            type="text"
                            data-testid="pro-pay-dana-number"
                            value={settingsForm.proPaymentDanaNumber || ''}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proPaymentDanaNumber: e.target.value,
                              })
                            }
                            placeholder="Contoh: 0812-3456-7890"
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Atas Nama Akun DANA
                          </label>
                          <input
                            type="text"
                            data-testid="pro-pay-dana-holder"
                            value={settingsForm.proPaymentDanaHolder || ''}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                proPaymentDanaHolder: e.target.value,
                              })
                            }
                            placeholder="Contoh: Pengelola Pusat CerdasExam CBT"
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Instruksi Umum */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Instruksi Umum Pembayaran
                      </label>
                      <textarea
                        rows={2}
                        value={settingsForm.proPaymentInstruction || ''}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            proPaymentInstruction: e.target.value,
                          })
                        }
                        className="mt-1 w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs leading-relaxed dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>

                    <button
                      type="submit"
                      data-testid="save-pro-payment-methods-btn"
                      disabled={savingSettings}
                      className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                    >
                      {savingSettings ? 'Menyimpan...' : 'Simpan Cara Pembayaran Mode Pro'}
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* TAB 5: EXCLUSIVE SUPER ADMIN AUDIT & BACKUP DATA (Compact Sub Menu) */}
            {activeTab === 'audit_backup' && (
              <div className="space-y-5">
                <div
                  data-testid="superadmin-audit-subnav"
                  className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900"
                >
                  {(
                    [
                      { id: 'platform_backup', label: 'Backup Pusat (JSON)', icon: Download },
                      { id: 'school_audit', label: 'Cloud & Audit Sekolah', icon: Database },
                    ] as const
                  ).map((sub) => {
                    const SubIcon = sub.icon;
                    const active = auditSubTab === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        data-testid={`superadmin-audit-subtab-${sub.id}`}
                        onClick={() => setAuditSubTab(sub.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                          active
                            ? 'bg-slate-900 text-white dark:bg-indigo-600'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                        }`}
                      >
                        <SubIcon className="h-3.5 w-3.5" />
                        <span>{sub.label}</span>
                      </button>
                    );
                  })}
                </div>

                {auditSubTab === 'platform_backup' && (
                  <section className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-start gap-3">
                      <Database className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                      <div>
                        <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                          Backup Registry Pusat Multi-Sekolah (Khusus Super Admin)
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          Unduh arsip daftar sekolah, status persetujuan, pengajuan Mode Pro, dan
                          audit log pusat dalam format JSON.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={downloadingBackup}
                      onClick={() => void handleDownloadPlatformBackup()}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>
                        {downloadingBackup ? 'Mengunduh...' : 'Unduh Backup Pusat (JSON)'}
                      </span>
                    </button>
                  </section>
                )}

                {auditSubTab === 'school_audit' && selectedAuditSchool && (
                  <div className="space-y-4">
                    <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          Cakupan Sekolah untuk Sinkronisasi Cloud, Spreadsheet & Backup
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Akses penuh Firebase & Cloud serta Spreadsheet & Script hanya tersedia
                          bagi Super Admin Pusat.
                        </div>
                      </div>
                      <select
                        aria-label="Pilih sekolah untuk Audit dan Backup Data"
                        value={selectedAuditSchool.id}
                        onChange={(e) => setSelectedAuditSchoolId(e.target.value)}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                      >
                        {(overview?.schools || []).map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.schoolName} (NPSN {s.npsn})
                          </option>
                        ))}
                      </select>
                    </div>

                    <CBTProvider
                      key={`sa-audit-${selectedAuditSchool.id}`}
                      school={selectedAuditSchool}
                      platformSettings={publicStatus?.settings}
                      preserveDocumentTheme={true}
                    >
                      <AuditBackupPanel mode="super_admin" initialSubMenu="cloud" />
                    </CBTProvider>
                  </div>
                )}
              </div>
            )}

            {/* TAB 6: SETTINGS & AUDIT LOG (Compact Sub Menu) */}
            {activeTab === 'settings' && (
              <div className="space-y-5">
                <div
                  data-testid="superadmin-settings-subnav"
                  className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900"
                >
                  {(
                    [
                      { id: 'platform', label: 'Platform & Kuota', icon: Settings },
                      { id: 'theme', label: 'Tema, Warna & Font', icon: Palette },
                      { id: 'account', label: 'Akun Master Admin', icon: KeyRound },
                      { id: 'logs', label: 'Log Aktivitas Pusat', icon: Activity },
                    ] as const
                  ).map((sub) => {
                    const SubIcon = sub.icon;
                    const active = settingsSubTab === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        data-testid={`superadmin-settings-subtab-${sub.id}`}
                        onClick={() => setSettingsSubTab(sub.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                          active
                            ? 'bg-slate-900 text-white dark:bg-indigo-600'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                        }`}
                      >
                        <SubIcon className="h-3.5 w-3.5" />
                        <span>{sub.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* SUB-TAB 6A: PLATFORM & KUOTA */}
                {settingsSubTab === 'platform' && settingsForm && (
                  <form
                    onSubmit={handleSaveSettings}
                    className="max-w-2xl space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Pengaturan Pusat Platform
                    </h2>

                    {/* Ubah Logo Aplikasi Utama (terpisah dari logo sekolah) */}
                    <div
                      data-testid="superadmin-platform-logo-card"
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                        <PlatformBrandLogo
                          logoUrl={settingsForm.platformLogoUrl}
                          platformName={settingsForm.platformName}
                          variant="platform"
                          size="xl"
                        />
                        <div className="min-w-0 flex-1 space-y-2">
                          <div>
                            <div className="text-xs font-bold text-slate-900 dark:text-white">
                              Ubah Logo Aplikasi Utama
                            </div>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                              Mengubah logo pada halaman utama aplikasi (Gerbang Multi-Sekolah,
                              Login Super Admin, dan animasi opening pusat).{' '}
                              <strong className="font-semibold text-slate-700 dark:text-slate-300">
                                Tidak mempengaruhi logo masing-masing sekolah.
                              </strong>
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <label
                              data-testid="upload-platform-logo-label"
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-900/60"
                            >
                              <Upload className="h-3.5 w-3.5" />
                              <span>
                                {settingsForm.platformLogoUrl
                                  ? 'Ganti Logo Aplikasi'
                                  : 'Unggah Logo Aplikasi'}
                              </span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                data-testid="upload-platform-logo-input"
                                onChange={handlePlatformLogoUpload}
                                disabled={savingSettings}
                                className="sr-only"
                              />
                            </label>
                            {settingsForm.platformLogoUrl && (
                              <button
                                type="button"
                                data-testid="reset-platform-logo-btn"
                                disabled={savingSettings}
                                onClick={() => void handleResetPlatformLogo()}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                                <span>Kembalikan Default</span>
                              </button>
                            )}
                            <span className="text-[10px] text-slate-500 dark:text-slate-400">
                              PNG / JPEG / WebP · Maks. 2 MB
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Nama Platform
                      </label>
                      <input
                        type="text"
                        value={settingsForm.platformName}
                        onChange={(e) =>
                          setSettingsForm({ ...settingsForm, platformName: e.target.value })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Tagline Gerbang Awal
                      </label>
                      <input
                        type="text"
                        value={settingsForm.tagline}
                        onChange={(e) =>
                          setSettingsForm({ ...settingsForm, tagline: e.target.value })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Kuota Siswa Bawaan untuk Sekolah Baru (Mode Reguler: 72 siswa / 2 kelas)
                      </label>
                      <input
                        type="number"
                        min={10}
                        max={50000}
                        value={settingsForm.defaultMaxStudents}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            defaultMaxStudents: Number(e.target.value) || 72,
                          })
                        }
                        className="mt-1 w-40 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>

                    <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
                      <input
                        type="checkbox"
                        checked={settingsForm.allowSelfRegistration}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            allowSelfRegistration: e.target.checked,
                          })
                        }
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600"
                      />
                      <span>
                        <strong className="block text-slate-900 dark:text-white">
                          Buka Pendaftaran Sekolah Mandiri
                        </strong>
                        <span className="text-slate-500 dark:text-slate-400">
                          Izinkan sekolah baru mengajukan pendaftaran di halaman awal (tetap wajib
                          konfirmasi Super Admin Pusat).
                        </span>
                      </span>
                    </label>

                    <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
                      <input
                        type="checkbox"
                        checked={settingsForm.announcementActive}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            announcementActive: e.target.checked,
                          })
                        }
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600"
                      />
                      <span>
                        <strong className="block text-slate-900 dark:text-white">
                          Tampilkan Pengumuman di Gerbang Awal
                        </strong>
                        <span className="text-slate-500 dark:text-slate-400">
                          Menampilkan informasi pusat kepada semua sekolah pada halaman gerbang.
                        </span>
                      </span>
                    </label>

                    {settingsForm.announcementActive && (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={settingsForm.announcementTitle}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              announcementTitle: e.target.value,
                            })
                          }
                          placeholder="Judul pengumuman"
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                        <textarea
                          rows={2}
                          value={settingsForm.announcementText}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              announcementText: e.target.value,
                            })
                          }
                          placeholder="Isi pengumuman pusat"
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                    >
                      {savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan Pusat'}
                    </button>
                  </form>
                )}

                {/* SUB-TAB 6B: TEMA, WARNA & FONT */}
                {settingsSubTab === 'theme' && settingsForm && (
                  <section
                    data-testid="superadmin-theme-font-section"
                    className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <ThemeFontSelector
                      mode={settingsForm.platformThemeMode || DEFAULT_THEME_MODE}
                      accent={settingsForm.platformThemeAccent || DEFAULT_THEME_ACCENT}
                      font={settingsForm.platformFontFamily || DEFAULT_THEME_FONT}
                      backgroundAnimation={
                        settingsForm.platformBackgroundAnimation || DEFAULT_BACKGROUND_ANIMATION
                      }
                      canUsePro={true}
                      scopeNote="Super Admin memiliki akses penuh ke seluruh 10 tema, Mode Gelap, 7 jenis font, dan 6 animasi latar belakang bergerak. Untuk sekolah Mode Reguler, hanya tampilan statis Terang — Indigo Profesional yang aktif; sisanya terkunci sebagai Fitur Pro."
                      onChange={handlePlatformThemeFontChange}
                      saving={savingSettings}
                      onSaveClick={() => void handleSaveThemeFontOnly()}
                      saveButtonLabel="Simpan Tema, Font & Animasi Pusat"
                    />
                  </section>
                )}

                {/* SUB-TAB 6C: AKUN MASTER ADMIN */}
                {settingsSubTab === 'account' && (
                  <div className="max-w-xl rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Akun Master Admin (Super Admin Pusat)
                    </h2>
                    {(superAdminSession?.authProvider === 'google' ||
                      overview?.superAdmin.authProvider === 'google') ? (
                      <div className="mt-4 space-y-4">
                        <div className="flex items-center gap-3.5 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                          {superAdminSession?.photoUrl || overview?.superAdmin.photoUrl ? (
                            <img
                              src={
                                superAdminSession?.photoUrl ||
                                overview?.superAdmin.photoUrl ||
                                undefined
                              }
                              alt={superAdminSession?.displayName || 'Super Admin'}
                              referrerPolicy="no-referrer"
                              className="h-12 w-12 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                            />
                          ) : (
                            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-600 text-base font-bold text-white">
                              {(superAdminSession?.displayName || 'SA').slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-bold text-slate-900 dark:text-white">
                              {superAdminSession?.displayName || overview?.superAdmin.displayName}
                            </div>
                            <div className="truncate text-xs text-slate-600 dark:text-slate-400">
                              {superAdminSession?.email ||
                                overview?.superAdmin.email ||
                                overview?.superAdmin.username}
                            </div>
                            <div className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>Terautentikasi via Akun Google (OAuth 2.0 Terverifikasi Server)</span>
                            </div>
                          </div>
                        </div>

                        <div className="rounded-lg border border-slate-200 bg-white p-3.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            Daftar Email Super Admin Berwenang
                          </div>
                          <div className="mt-1.5 flex flex-wrap gap-2">
                            {(overview?.superAdmin.authorizedGoogleEmails || []).map((em) => (
                              <code
                                key={em}
                                className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                              >
                                {em}
                              </code>
                            ))}
                          </div>
                          <p className="mt-2 text-[11px] leading-relaxed">
                            Untuk mengubah atau menambah email Google Super Admin Pusat, atur variabel{' '}
                            <code className="font-mono">SUPER_ADMIN_EMAIL</code> pada Secrets/Env server
                            (pisahkan dengan koma bila lebih dari satu email).
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => void logoutSuperAdmin()}
                          className="inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          <span>Keluar dari Sesi Akun Google</span>
                        </button>
                      </div>
                    ) : overview?.superAdmin.envManaged ? (
                      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                        <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                          <AlertCircle className="h-4 w-4 text-indigo-600" />
                          <span>Dikelola oleh Environment Variable Server</span>
                        </div>
                        <p className="mt-1.5 leading-relaxed">
                          Username dan password Super Admin Pusat saat ini diambil dari konfigurasi{' '}
                          <code className="font-mono">SUPER_ADMIN_PASSWORD</code> di Secrets/Env
                          server. Ubah langsung pada pengaturan Secrets untuk menggantinya.
                        </p>
                      </div>
                    ) : (
                      <form onSubmit={handleSaveSaPassword} className="mt-3 space-y-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Nama Tampilan
                          </label>
                          <input
                            type="text"
                            value={saPassForm.newDisplayName}
                            onChange={(e) =>
                              setSaPassForm({ ...saPassForm, newDisplayName: e.target.value })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Username Super Admin Pusat
                          </label>
                          <input
                            type="text"
                            required
                            value={saPassForm.newUsername}
                            onChange={(e) =>
                              setSaPassForm({ ...saPassForm, newUsername: e.target.value })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Password Saat Ini
                          </label>
                          <input
                            type="password"
                            required
                            value={saPassForm.currentPassword}
                            onChange={(e) =>
                              setSaPassForm({ ...saPassForm, currentPassword: e.target.value })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Password Baru (min. 8)
                            </label>
                            <input
                              type="password"
                              required
                              minLength={8}
                              value={saPassForm.newPassword}
                              onChange={(e) =>
                                setSaPassForm({ ...saPassForm, newPassword: e.target.value })
                              }
                              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Konfirmasi Password
                            </label>
                            <input
                              type="password"
                              required
                              minLength={8}
                              value={saPassForm.confirmPassword}
                              onChange={(e) =>
                                setSaPassForm({ ...saPassForm, confirmPassword: e.target.value })
                              }
                              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                            />
                          </div>
                        </div>
                        <button
                          type="submit"
                          disabled={savingSaPass}
                          className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-indigo-600 dark:hover:bg-indigo-500"
                        >
                          {savingSaPass ? 'Memperbarui...' : 'Perbarui Kredensial Pusat'}
                        </button>
                      </form>
                    )}
                  </div>
                )}

                {/* SUB-TAB 6D: LOG AKTIVITAS PUSAT */}
                {settingsSubTab === 'logs' && (
                  <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center gap-2">
                      <Activity className="h-4 w-4 text-slate-500" />
                      <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                        Log Aktivitas Pusat
                      </h2>
                    </div>
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                            <th className="py-2 pr-3 font-semibold">Waktu</th>
                            <th className="py-2 pr-3 font-semibold">Aktor</th>
                            <th className="py-2 pr-3 font-semibold">Aksi</th>
                            <th className="py-2 font-semibold">Keterangan</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {(overview?.auditLogs || []).slice(0, 30).map((log) => (
                            <tr key={log.id}>
                              <td className="py-2 pr-3 whitespace-nowrap text-slate-500 tabular-nums dark:text-slate-400">
                                {new Date(log.timestamp).toLocaleString('id-ID', {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                })}
                              </td>
                              <td className="py-2 pr-3 font-semibold text-slate-800 dark:text-slate-200">
                                {log.actorName}
                              </td>
                              <td className="py-2 pr-3 font-medium text-slate-900 dark:text-white">
                                {log.action}
                              </td>
                              <td className="py-2 text-slate-600 dark:text-slate-400">{log.detail}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Modal: Tambah Sekolah Langsung */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Tambah & Aktifkan Sekolah Baru
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateDirect} className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700 dark:text-slate-300">
                    Nama Sekolah
                  </label>
                  <input
                    type="text"
                    required
                    value={addForm.schoolName}
                    onChange={(e) => setAddForm({ ...addForm, schoolName: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">NPSN</label>
                  <input
                    type="text"
                    required
                    value={addForm.npsn}
                    onChange={(e) =>
                      setAddForm({ ...addForm, npsn: e.target.value.replace(/\D/g, '') })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">Jenjang</label>
                  <select
                    value={addForm.level}
                    onChange={(e) =>
                      setAddForm({ ...addForm, level: e.target.value as SchoolLevel })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    {SCHOOL_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">
                    Kabupaten / Kota
                  </label>
                  <input
                    type="text"
                    required
                    value={addForm.city}
                    onChange={(e) => setAddForm({ ...addForm, city: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">Provinsi</label>
                  <input
                    type="text"
                    required
                    value={addForm.province}
                    onChange={(e) => setAddForm({ ...addForm, province: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">
                    Kepala Sekolah / PIC
                  </label>
                  <input
                    type="text"
                    required
                    value={addForm.principalName}
                    onChange={(e) => setAddForm({ ...addForm, principalName: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">
                    No. Telepon / WA
                  </label>
                  <input
                    type="text"
                    required
                    value={addForm.contactPhone}
                    onChange={(e) => setAddForm({ ...addForm, contactPhone: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700 dark:text-slate-300">
                    Email Resmi
                  </label>
                  <input
                    type="email"
                    required
                    value={addForm.contactEmail}
                    onChange={(e) => setAddForm({ ...addForm, contactEmail: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">
                    Username Admin Sekolah
                  </label>
                  <input
                    type="text"
                    required
                    value={addForm.adminUsername}
                    onChange={(e) => setAddForm({ ...addForm, adminUsername: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">
                    Password Admin Sekolah (min. 8)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={addForm.adminPassword}
                    onChange={(e) => setAddForm({ ...addForm, adminPassword: e.target.value })}
                    placeholder="Minimal 8 karakter"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busyId === 'create-direct'}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {busyId === 'create-direct' ? 'Menyimpan...' : 'Simpan & Aktifkan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit School Details */}
      {editingSchool && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Edit Profil & Kuota Sekolah
              </h2>
              <button
                type="button"
                onClick={() => setEditingSchool(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="font-semibold">Nama Sekolah</label>
                  <input
                    type="text"
                    required
                    value={editForm.schoolName}
                    onChange={(e) => setEditForm({ ...editForm, schoolName: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="font-semibold">NPSN Sekolah (6–16 Digit)</label>
                  <input
                    type="text"
                    required
                    inputMode="numeric"
                    data-testid="edit-school-npsn-input"
                    value={editForm.npsn}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        npsn: e.target.value.replace(/\D/g, '').slice(0, 16),
                      })
                    }
                    placeholder="Contoh: 10402920"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold">Kota / Kabupaten</label>
                  <input
                    type="text"
                    value={editForm.city}
                    onChange={(e) => setEditForm({ ...editForm, city: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="font-semibold">Provinsi</label>
                  <input
                    type="text"
                    value={editForm.province}
                    onChange={(e) => setEditForm({ ...editForm, province: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold">Kuota Maks. Siswa</label>
                  <input
                    type="number"
                    min={50}
                    max={50000}
                    value={editForm.maxStudents}
                    onChange={(e) =>
                      setEditForm({ ...editForm, maxStudents: Number(e.target.value) || 500 })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="font-semibold">Tahun Ajaran</label>
                  <input
                    type="text"
                    value={editForm.academicYear}
                    onChange={(e) => setEditForm({ ...editForm, academicYear: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div>
                <label className="font-semibold">Catatan Pusat</label>
                <textarea
                  rows={2}
                  value={editForm.notes}
                  onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingSchool(null)}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busyId === editingSchool.id}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  Simpan Perubahan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Reset School Admin Password */}
      {resettingSchool && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Reset Akun Admin Sekolah
              </h2>
              <button
                type="button"
                onClick={() => setResettingSchool(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {resettingSchool.schoolName} (NPSN {resettingSchool.npsn})
            </p>
            <form onSubmit={handleSaveResetPassword} className="mt-4 space-y-3 text-xs">
              <div>
                <label className="font-semibold">Username Admin Sekolah</label>
                <input
                  type="text"
                  required
                  value={resetForm.newUsername}
                  onChange={(e) => setResetForm({ ...resetForm, newUsername: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="font-semibold">Password Baru (min. 8 karakter)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={resetForm.newPassword}
                  onChange={(e) => setResetForm({ ...resetForm, newPassword: e.target.value })}
                  placeholder="Minimal 8 karakter"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setResettingSchool(null)}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busyId === resettingSchool.id}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  Simpan Kredensial
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ProProofPreviewModal
        proof={previewProProof?.proof || null}
        title={previewProProof?.title}
        subtitle={previewProProof?.subtitle}
        onClose={() => setPreviewProProof(null)}
      />

      <ScrollToTopButton />
    </div>
  );
}
