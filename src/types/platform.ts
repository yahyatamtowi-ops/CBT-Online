export type SchoolApprovalStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export type SchoolLevel =
  | 'SD / MI'
  | 'SMP / MTs'
  | 'SMA / MA'
  | 'SMK'
  | 'Madrasah / Pesantren'
  | 'Lainnya';

export type ProPlanTier = 'pro_monthly' | 'pro_semester' | 'pro_annual';

export type ProSubscriptionStatus = 'free' | 'pending' | 'active' | 'rejected';

export interface ProQuotaTierOption {
  id: string;
  planId: ProPlanTier;
  label: string;
  maxStudentsQuota: number;
  priceIdr: number;
  badge?: string;
}

export interface ProPromoOffer {
  id: string;
  code: string;
  title: string;
  description?: string;
  discountType: 'percent' | 'fixed';
  discountValue: number;
  scope: 'all' | 'selected';
  targetTierIds: string[];
  active: boolean;
  startsAt?: string;
  endsAt?: string;
  createdAt: string;
}

export interface ProTierPricingResult {
  tier: ProQuotaTierOption;
  originalPriceIdr: number;
  discountAmountIdr: number;
  finalPriceIdr: number;
  appliedPromo: ProPromoOffer | null;
}

export interface ProPlanOption {
  id: ProPlanTier;
  name: string;
  tagline: string;
  priceIdr: number;
  durationMonths: number;
  maxStudentsQuota: number;
  highlights: string[];
  tiers: ProQuotaTierOption[];
}

export interface ProPaymentReceiptData {
  receiptNumber: string;
  requestId: string;
  issuedAt: string;
  approvedBy: string;
  schoolId: string;
  schoolName: string;
  npsn: string;
  schoolSlug?: string;
  planName: string;
  tierLabel?: string;
  durationMonths: number;
  maxStudentsQuota: number;
  originalAmountIdr: number;
  discountAmountIdr: number;
  finalAmountIdr: number;
  appliedPromoCode?: string;
  appliedPromoTitle?: string;
  paymentMethod: string;
  senderName: string;
  proActivatedAt: string;
  proExpiresAt: string;
  platformName: string;
  platformLogoUrl?: string;
  superAdminSignaturePng?: string;
  superAdminSignatureName?: string;
}

export type IncomingMessageSoundPreset =
  | 'chime'
  | 'bell'
  | 'crystal'
  | 'soft_pop'
  | 'custom'
  | 'mute';

export type SupportMessageDeleteMode = 'self' | 'everyone';
export type SupportThreadClearMode = 'self' | 'sent' | 'everyone';

export interface SupportChatMessage {
  id: string;
  schoolId: string;
  schoolName: string;
  npsn: string;
  senderRole: 'school_admin' | 'super_admin';
  senderName: string;
  body: string;
  createdAt: string;
  readBySuperAdmin: boolean;
  readBySchoolAdmin: boolean;
  deletedForSchoolAdmin?: boolean;
  deletedForSuperAdmin?: boolean;
  receipt?: ProPaymentReceiptData;
}

export interface SupportChatThreadSummary {
  schoolId: string;
  schoolName: string;
  schoolSlug: string;
  npsn: string;
  city: string;
  adminDisplayName: string;
  status: SchoolApprovalStatus;
  proStatus?: ProSubscriptionStatus;
  lastMessage: SupportChatMessage | null;
  unreadForSuperAdmin: number;
  unreadForSchoolAdmin: number;
  totalMessages: number;
}

export interface SchoolSupportChatPayload {
  schoolId: string;
  schoolName: string;
  messages: SupportChatMessage[];
  unreadCount: number;
}

export interface SuperAdminSupportInboxPayload {
  threads: SupportChatThreadSummary[];
  messagesBySchool: Record<string, SupportChatMessage[]>;
  totalUnread: number;
}

export interface ProPaymentProofMeta {
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  sizeBytes: number;
  dataUrl: string;
  uploadedAt: string;
}

export interface ProUpgradeRequest {
  id: string;
  schoolId: string;
  schoolName: string;
  npsn: string;
  schoolSlug: string;
  requestedBy: string;
  planId: ProPlanTier;
  planName: string;
  tierId?: string;
  tierLabel?: string;
  maxStudentsQuota?: number;
  originalAmountIdr?: number;
  discountAmountIdr?: number;
  appliedPromoId?: string;
  appliedPromoCode?: string;
  appliedPromoTitle?: string;
  amountIdr: number;
  durationMonths: number;
  paymentMethod: string;
  senderName: string;
  transferNote?: string;
  proof: ProPaymentProofMeta;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  rejectionReason?: string;
  cancelledAt?: string;
  cancelledBy?: string;
  cancelReason?: string;
}

export interface PublicSchoolInfo {
  id: string;
  slug: string;
  npsn: string;
  schoolName: string;
  level: SchoolLevel;
  city: string;
  province: string;
  academicYear: string;
  logoUrl: string;
  status: SchoolApprovalStatus;
  rejectionReason?: string;
  maxStudents: number;
  createdAt: string;
  approvedAt?: string;
  isDefaultSchool?: boolean;
  proStatus?: ProSubscriptionStatus;
  proPlanId?: ProPlanTier;
  proPlanName?: string;
  proActivatedAt?: string;
  proExpiresAt?: string;
}

export interface ManagedSchoolRecord extends PublicSchoolInfo {
  principalName: string;
  contactEmail: string;
  contactPhone: string;
  adminUsername: string;
  adminDisplayName: string;
  notes?: string;
  updatedAt: string;
}

export interface PlatformSettings {
  platformName: string;
  tagline: string;
  platformLogoUrl?: string;
  allowSelfRegistration: boolean;
  defaultMaxStudents: number;
  announcementActive: boolean;
  announcementTitle: string;
  announcementText: string;
  // Pengaturan Harga Paket Mode Pro (Rupiah - legacy & ringkasan)
  proPriceMonthlyIdr?: number;
  proPriceSemesterIdr?: number;
  proPriceAnnualIdr?: number;
  // Pengatur Kuota Siswa Paket Mode Pro (legacy & ringkasan)
  proQuotaMonthly?: number;
  proQuotaSemester?: number;
  proQuotaAnnual?: number;
  // Paket Multi-Kuota per Mode Pro (Bulanan, Semester, Tahunan)
  proQuotaTiers?: ProQuotaTierOption[];
  // Pengaturan Promo Potongan Harga Mode Pro
  proPromos?: ProPromoOffer[];
  // Pengatur Kuota Mode Reguler (Bawaan)
  regularMaxStudents?: number;
  regularMaxClasses?: number;
  regularMaxTeachers?: number;
  regularMaxSchedulesPerTeacher?: number;
  // Cara Pembayaran Mode Pro — Rekening Bank
  proPaymentBankEnabled?: boolean;
  proPaymentBankName?: string;
  proPaymentAccountNumber?: string;
  proPaymentAccountHolder?: string;
  // Cara Pembayaran Mode Pro — QRIS
  proPaymentQrisEnabled?: boolean;
  proPaymentQrisMerchantName?: string;
  proPaymentQrisNmid?: string;
  proPaymentQrisImageUrl?: string;
  proPaymentQrisNote?: string;
  // Cara Pembayaran Mode Pro — DANA
  proPaymentDanaEnabled?: boolean;
  proPaymentDanaNumber?: string;
  proPaymentDanaHolder?: string;
  // Instruksi umum pembayaran
  proPaymentInstruction?: string;
  // Pengaturan Tema & Font Super Admin / Default Platform
  platformThemeMode?: 'light' | 'dark';
  platformThemeAccent?:
    | 'indigo'
    | 'blue'
    | 'emerald'
    | 'teal'
    | 'amber'
    | 'rose'
    | 'violet'
    | 'cyan'
    | 'crimson'
    | 'slate';
  platformFontFamily?:
    | 'plus-jakarta'
    | 'outfit'
    | 'manrope'
    | 'dm-sans'
    | 'bricolage'
    | 'lexend'
    | 'lora';
  platformBackgroundAnimation?:
    | 'none'
    | 'aurora'
    | 'particles'
    | 'geometric'
    | 'waves'
    | 'constellation';
  // Tanda Tangan Super Admin (PNG) untuk Struk Bukti Pembayaran Mode Pro
  superAdminSignaturePng?: string;
  superAdminSignatureName?: string;
  // Pengaturan Nada Notifikasi Pesan Masuk (preset atau file audio unggahan)
  incomingMessageSoundPreset?: IncomingMessageSoundPreset;
  incomingMessageSoundDataUrl?: string;
  incomingMessageSoundName?: string;
  // Pengaturan Pantau Data, Batas Kuota Cloud & Pembersihan Berkala Opsional
  dataRetentionPolicy?: DataRetentionPolicy;
  dataMonitorLimits?: DataMonitorQuotaLimits;
}

export interface PlatformAuditEntry {
  id: string;
  timestamp: string;
  actorRole: 'super_admin' | 'school_admin' | 'public';
  actorName: string;
  action: string;
  detail: string;
  schoolId?: string;
}

export interface PlatformPublicStatus {
  superAdminConfigured: boolean;
  superAdminEnvManaged: boolean;
  superAdminGoogleAuthEnabled?: boolean;
  settings: PlatformSettings;
  stats: {
    totalSchools: number;
    approvedSchools: number;
    pendingSchools: number;
  };
}

export interface SchoolProPaymentInfo {
  bankEnabled: boolean;
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  qrisEnabled: boolean;
  qrisMerchantName: string;
  qrisNmid: string;
  qrisImageUrl: string;
  qrisNote: string;
  danaEnabled: boolean;
  danaNumber: string;
  danaHolder: string;
  instruction: string;
}

export interface SchoolProOverviewPayload {
  school: PublicSchoolInfo;
  plans: ProPlanOption[];
  promos: ProPromoOffer[];
  paymentInfo: SchoolProPaymentInfo;
  requests: ProUpgradeRequest[];
}

export interface SuperAdminOverviewPayload {
  superAdmin: {
    username: string;
    displayName: string;
    envManaged: boolean;
    email?: string;
    photoUrl?: string | null;
    authProvider?: 'google' | 'password';
    authorizedGoogleEmails?: string[];
  };
  settings: PlatformSettings;
  schools: ManagedSchoolRecord[];
  proRequests: ProUpgradeRequest[];
  auditLogs: PlatformAuditEntry[];
  stats: {
    totalSchools: number;
    approvedSchools: number;
    pendingSchools: number;
    suspendedSchools: number;
    rejectedSchools: number;
    totalStudentQuota: number;
    proActiveSchools: number;
    pendingProRequests: number;
    supportUnreadCount?: number;
  };
}

export interface SchoolRegistrationInput {
  schoolName: string;
  npsn: string;
  level: SchoolLevel;
  city: string;
  province: string;
  principalName: string;
  contactEmail: string;
  contactPhone: string;
  adminUsername: string;
  adminDisplayName: string;
  adminPassword: string;
  academicYear?: string;
}

export interface ProRequestSubmitInput {
  planId: ProPlanTier;
  tierId?: string;
  promoId?: string;
  promoCode?: string;
  paymentMethod: string;
  senderName: string;
  transferNote?: string;
  proof: {
    fileName: string;
    mimeType: string;
    dataUrl: string;
  };
}

export type PlatformRoute =
  | { kind: 'gateway'; initialTab?: 'school_admin' | 'register' | 'status' }
  | { kind: 'school_admin_login'; prefillSlug?: string }
  | { kind: 'super_admin' }
  | {
      kind: 'school_portal';
      slug: string;
      initialStaffRole?: 'teacher' | 'proctor' | null;
    };

export interface SuperAdminAuthSession {
  role: 'super_admin';
  username: string;
  displayName: string;
  email?: string;
  photoUrl?: string | null;
  authProvider?: 'google' | 'password';
  token: string;
}

export interface SchoolAdminAuthSession {
  role: 'school_admin';
  schoolId: string;
  schoolSlug: string;
  schoolName: string;
  username: string;
  displayName: string;
  token: string;
}

// =============================================================================
// Pantau Data (Firebase, Google Cloud, Neon) & Pembersihan Data Selektif/Berkala
// =============================================================================

export type DataCleanupCategoryId =
  | 'audit_logs'
  | 'violation_logs'
  | 'toilet_requests'
  | 'live_events_cache'
  | 'hybrid_tombstones'
  | 'inactive_sessions'
  | 'support_messages'
  | 'pro_payment_proofs'
  | 'completed_attempts';

export type QuotaHealthStatus = 'healthy' | 'warning' | 'critical';

export interface DataCleanupCategoryDefinition {
  id: DataCleanupCategoryId;
  label: string;
  description: string;
  risk: 'safe' | 'caution';
  defaultScheduled: boolean;
  affectsProviders: Array<'Firebase' | 'Google Cloud' | 'Neon'>;
}

export interface DataMonitorQuotaLimits {
  firebaseStorageLimitMb: number;
  firebaseDailyReadLimit: number;
  firebaseDailyWriteLimit: number;
  firebaseDailyRealtimeLimit: number;
  googleCloudStorageLimitMb: number;
  neonStorageLimitMb: number;
  neonComputeHoursLimit: number;
  warningThresholdPercent: number;
  criticalThresholdPercent: number;
}

export interface DataCleanupRunSummary {
  executedAt: string;
  trigger: 'manual' | 'scheduled';
  totalDeletedItems: number;
  freedBytes: number;
  breakdown: Record<string, number>;
}

export interface DataRetentionPolicy {
  enabled: boolean;
  intervalDays: number;
  retentionDays: number;
  categories: DataCleanupCategoryId[];
  lastRunAt?: string;
  nextRunAt?: string;
  lastRunSummary?: DataCleanupRunSummary;
}

export interface PostgresTableMetric {
  tableName: string;
  rowCount: number;
  deadOrDeletedRows: number;
  totalBytes: number;
}

export type CloudProviderConnectionStatus =
  | 'connected_live'
  | 'local_fallback'
  | 'not_configured'
  | 'error';

export interface ProviderStorageSnapshot {
  provider: 'firebase' | 'google_cloud' | 'neon';
  displayName: string;
  subtitle: string;
  status: CloudProviderConnectionStatus;
  statusLabel: string;
  hostOrProjectLabel: string;
  usedBytes: number;
  limitBytes: number;
  usagePercent: number;
  health: QuotaHealthStatus;
  activeConnections?: number;
  tables?: PostgresTableMetric[];
  details: Array<{ label: string; value: string }>;
  consoleUrl?: string;
  errorMessage?: string;
}

export interface DataCategoryUsageStat {
  id: DataCleanupCategoryId;
  label: string;
  description: string;
  risk: 'safe' | 'caution';
  affectsProviders: Array<'Firebase' | 'Google Cloud' | 'Neon'>;
  itemCount: number;
  bytes: number;
}

export interface DataMonitorSnapshot {
  generatedAt: string;
  runtimeEnvironment: 'netlify' | 'local_server';
  primaryStorageBackend: 'google_cloud_sql' | 'neon_postgres' | 'local_or_blobs';
  totalManagedBytes: number;
  totalSchoolsCount: number;
  schoolSnapshotsCount: number;
  overallHealth: QuotaHealthStatus;
  providers: {
    firebase: ProviderStorageSnapshot;
    googleCloud: ProviderStorageSnapshot;
    neon: ProviderStorageSnapshot;
  };
  categories: DataCategoryUsageStat[];
  limits: DataMonitorQuotaLimits;
  retentionPolicy: DataRetentionPolicy;
  autoCleanupJustRan?: DataCleanupRunSummary | null;
}

export interface DataCleanupRequestPayload {
  categories: DataCleanupCategoryId[];
  olderThanDays?: number;
  trigger?: 'manual' | 'scheduled';
}

export interface DataCleanupResultPayload {
  executedAt: string;
  trigger: 'manual' | 'scheduled';
  categoriesRequested: DataCleanupCategoryId[];
  olderThanDays: number;
  totalDeletedItems: number;
  freedBytes: number;
  breakdown: Record<string, number>;
  snapshot: DataMonitorSnapshot;
}
