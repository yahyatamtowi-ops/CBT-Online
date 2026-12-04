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

export interface ProPlanOption {
  id: ProPlanTier;
  name: string;
  tagline: string;
  priceIdr: number;
  durationMonths: number;
  maxStudentsQuota: number;
  highlights: string[];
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
  amountIdr: number;
  durationMonths: number;
  paymentMethod: string;
  senderName: string;
  transferNote?: string;
  proof: ProPaymentProofMeta;
  status: 'pending' | 'approved' | 'rejected';
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  rejectionReason?: string;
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
  // Pengaturan Harga Paket Mode Pro (Rupiah)
  proPriceMonthlyIdr?: number;
  proPriceSemesterIdr?: number;
  proPriceAnnualIdr?: number;
  // Pengatur Kuota Siswa Paket Mode Pro
  proQuotaMonthly?: number;
  proQuotaSemester?: number;
  proQuotaAnnual?: number;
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
