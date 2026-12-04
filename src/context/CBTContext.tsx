import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  createBlankSchoolDatabase,
  createInitialSeedDatabase,
  DEFAULT_SCHOOL_LOGO,
} from '../data/seedData';
import type {
  PlatformSettings,
  PublicSchoolInfo,
  SchoolAdminAuthSession,
} from '../types/platform';
import { DEFAULT_SCHOOL_ID, getTenantStorageKeys } from '../utils/multiSchool';
import { speakToiletApprovedAlert } from '../utils/audioAlert';
import {
  applyThemeAndFontToDocument,
  canChangeSchoolLogo,
  canUseThemeSelection,
  checkClassAdditionAllowed,
  checkStudentAdditionAllowed,
  checkTeacherAdditionAllowed,
  checkTeacherScheduleAllowed,
  enforceRegularModeDefaults,
  isSchoolProActive,
  resolveEffectiveTheme,
  resolveRegularLimits,
  sanitizeSecurityForMode,
  type ResolvedRegularLimits,
} from '../utils/proEntitlements';
import type {
  ActiveSession,
  AuditLogEntry,
  CBTDatabase,
  EssayGradeResult,
  ExamAttempt,
  ExamPackage,
  GlobalSecurityConfig,
  ProctorAccount,
  ProctorConfig,
  Question,
  Role,
  SchoolIdentity,
  SelectiveDeleteOptions,
  SessionScheduleConfig,
  SpreadsheetSyncConfig,
  SpreadsheetSyncRuntime,
  StudentAnswerValue,
  StudentRecord,
  SuperAdminAccount,
  TeacherAccount,
  ThemeConfig,
  ToiletPermissionRequest,
  ViolationLog,
} from '../types/cbt';
import {
  applyBulkDeleteById,
  applyBulkUserStatus,
  applyCollectiveQuestionEdits,
  applySelectiveDelete,
  autoDistributePackagePoints,
  calculateExamScore,
  computeUnlockExtraMinutes,
  distributeQuestionWeights,
  evaluateViolationEscalation,
  findStudentPackageAttempt,
  getAttemptCompositeKey,
  getQuestionsForPackage,
  isAttemptSupersededByReset,
  isAttemptViolationLocked,
  isCorruptedPrematureTimeoutAttempt,
  mergeAttemptAnswers,
  mergeAttemptResetMaps,
  mergeExamAttempts,
  mergeSchoolCBTDatabases,
  normalizeExamAttempt,
  normalizePackageId,
  parseBulkClassNames,
  resolveEffectiveAttemptStatus,
  sanitizeExamPackage,
  seededShuffle,
  shouldApplyRemotePull,
  shouldRefreshExpiredZeroAnswerAttempt,
  validateAppsScriptUrl,
  validateProctorLogin,
  validateStudentLogin,
  type CollectiveQuestionPatch,
  type WeightDistributionMode,
} from '../utils/cbtLogic';
import { getIDBItem, setIDBItem } from '../utils/idbStorage';
import {
  clearOfflineSyncQueue,
  readOfflineSyncQueue,
  recordOfflineExamMutation,
} from '../utils/offlineExamCache';
import {
  applyLiveEventToSlices,
  fetchLiveExamSnapshotOnce,
  mergeLiveAttempts,
  mergeLiveToiletRequests,
  mergeLiveViolations,
  publishLiveExamEvent,
  subscribeToLiveExamEvents,
  type LiveSnapshotPayload,
} from '../utils/realtimeSync';
import type { ParsedExamScheduleRow } from '../utils/examScheduleImport';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { firebaseAuth, isFirestoreQuotaError } from '../lib/firebase';
import {
  mergeSpreadsheetSyncWithDefaults,
  resolveAutoSyncDefaults,
  type ServerAutoSyncStatus,
} from '../config/autoSyncConfig';
import {
  computeFirestoreMetadataFingerprint,
  isFirestoreWriteQuotaPaused,
  loadStudentsFromFirestoreSnapshot,
  saveCbtSnapshotToFirestore,
  subscribeToPublicSchoolPortal,
  subscribeToUserSnapshot,
  type CloudSnapshotSummary,
} from '../services/firestoreSyncService';
import type {
  TransitionLoaderKind,
  TransitionOverlayState,
} from '../components/TransitionLoader';

const DB_STORAGE_KEY = 'cerdasexam_cbt_db_v2';
const SESSION_STORAGE_KEY = 'cerdasexam_cbt_session_v2';
const UNPUSHED_STORAGE_KEY = 'cerdasexam_cbt_unpushed_v2';
const ANSWERS_BACKUP_STORAGE_KEY = 'cerdasexam_attempt_answers_v1';

type AnswerBackupStore = Record<
  string,
  {
    answers: Record<string, StudentAnswerValue>;
    currentQuestionIndex?: number;
    updatedAt: string;
  }
>;

function readAnswerBackupStore(backupKey = ANSWERS_BACKUP_STORAGE_KEY): AnswerBackupStore {
  try {
    const raw = localStorage.getItem(backupKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as AnswerBackupStore)
      : {};
  } catch {
    return {};
  }
}

function getAttemptBackupKeys(attempt: Pick<ExamAttempt, 'id' | 'packageId' | 'studentNisn' | 'studentId'>): string[] {
  const keys: string[] = [];
  if (attempt.id) keys.push(`id:${attempt.id}`);
  const studentKey = (attempt.studentNisn || '').trim() || attempt.studentId;
  if (attempt.packageId && studentKey) {
    keys.push(`pair:${attempt.packageId}::${studentKey}`);
  }
  return keys;
}

function backupAttemptAnswers(attempt: ExamAttempt, backupKey = ANSWERS_BACKUP_STORAGE_KEY): void {
  try {
    const store = readAnswerBackupStore(backupKey);
    const existing = readBackedUpAttemptData(attempt, backupKey);
    const mergedAnswers = mergeAttemptAnswers(attempt.answers, existing.answers);
    const entry = {
      answers: mergedAnswers,
      currentQuestionIndex:
        attempt.currentQuestionIndex > 0
          ? attempt.currentQuestionIndex
          : existing.currentQuestionIndex ?? 0,
      updatedAt: attempt.updatedAt || new Date().toISOString(),
    };
    for (const key of getAttemptBackupKeys(attempt)) {
      store[key] = entry;
    }
    // Keep store bounded to latest 100 entries
    const entries = Object.entries(store);
    if (entries.length > 120) {
      entries.sort(
        (a, b) => (Date.parse(b[1]?.updatedAt || '') || 0) - (Date.parse(a[1]?.updatedAt || '') || 0)
      );
      const trimmed: AnswerBackupStore = {};
      for (const [k, v] of entries.slice(0, 100)) {
        trimmed[k] = v;
      }
      localStorage.setItem(backupKey, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(backupKey, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

function readBackedUpAttemptData(
  attempt: Pick<ExamAttempt, 'id' | 'packageId' | 'studentNisn' | 'studentId'>,
  backupKey = ANSWERS_BACKUP_STORAGE_KEY
): { answers: Record<string, StudentAnswerValue>; currentQuestionIndex?: number } {
  const store = readAnswerBackupStore(backupKey);
  let answers: Record<string, StudentAnswerValue> = {};
  let currentQuestionIndex: number | undefined;
  for (const key of getAttemptBackupKeys(attempt)) {
    const entry = store[key];
    if (entry && entry.answers) {
      answers = mergeAttemptAnswers(entry.answers, answers);
      if (
        typeof entry.currentQuestionIndex === 'number' &&
        entry.currentQuestionIndex > (currentQuestionIndex ?? 0)
      ) {
        currentQuestionIndex = entry.currentQuestionIndex;
      }
    }
  }
  return { answers, currentQuestionIndex };
}

function clearBackedUpAttemptAnswers(
  attempt: Pick<ExamAttempt, 'id' | 'packageId' | 'studentNisn' | 'studentId'>,
  backupKey = ANSWERS_BACKUP_STORAGE_KEY
): void {
  try {
    const store = readAnswerBackupStore(backupKey);
    let changed = false;
    for (const key of getAttemptBackupKeys(attempt)) {
      if (key in store) {
        delete store[key];
        changed = true;
      }
    }
    if (changed) {
      localStorage.setItem(backupKey, JSON.stringify(store));
    }
  } catch {
    // ignore storage errors
  }
}

function readUnpushedFlag(unpushedKey = UNPUSHED_STORAGE_KEY): boolean {
  try {
    return localStorage.getItem(unpushedKey) === '1';
  } catch {
    return false;
  }
}

function writeUnpushedFlag(val: boolean, unpushedKey = UNPUSHED_STORAGE_KEY): void {
  try {
    if (val) {
      localStorage.setItem(unpushedKey, '1');
    } else {
      localStorage.removeItem(unpushedKey);
    }
  } catch {
    // ignore storage errors
  }
}

function persistDbToLocalStorage(next: CBTDatabase, dbKey = DB_STORAGE_KEY): boolean {
  // Always mirror asynchronously to IndexedDB so large question banks with images never vanish on localStorage quota
  void setIDBItem(dbKey, next);
  try {
    localStorage.setItem(dbKey, JSON.stringify(next));
    return true;
  } catch {
    // Retry with trimmed auditLogs in case localStorage quota is tight
    try {
      const compact: CBTDatabase = {
        ...next,
        auditLogs: next.auditLogs.slice(0, 25),
      };
      localStorage.setItem(dbKey, JSON.stringify(compact));
      return true;
    } catch {
      return false;
    }
  }
}

interface CBTContextValue {
  db: CBTDatabase;
  schoolInfo?: PublicSchoolInfo;
  isProActive: boolean;
  regularLimits: ResolvedRegularLimits;
  session: ActiveSession | null;
  transitionOverlay: TransitionOverlayState | null;
  // Auth
  loginAdmin: (username: string, password: string) => { ok: boolean; error?: string };
  loginTeacher: (usernameOrNip: string, password: string) => { ok: boolean; error?: string };
  loginProctor: (usernameOrNip: string, password: string) => { ok: boolean; error?: string };
  loginStudent: (payload: {
    nisn: string;
    token: string;
    name?: string;
    className?: string;
  }) => { ok: boolean; error?: string };
  logout: () => void;
  // Admin: Account, Theme, School, Security, Schedule, Proctor
  updateAdminAccount: (
    currentPassword: string,
    nextAccount: SuperAdminAccount
  ) => { ok: boolean; error?: string };
  updateThemeConfig: (theme: ThemeConfig) => void;
  updateSchoolIdentity: (school: SchoolIdentity) => void;
  updateSecurityConfig: (security: GlobalSecurityConfig) => void;
  updateScheduleConfig: (schedule: SessionScheduleConfig) => void;
  updateProctorConfig: (config: ProctorConfig) => void;
  upsertProctor: (proctor: Omit<ProctorAccount, 'id'> & { id?: string }) => void;
  toggleProctorActive: (proctorId: string) => void;
  deleteProctor: (proctorId: string) => void;
  forceFinishAllExams: () => number;
  // Admin: Users & Classes
  upsertTeacher: (teacher: Omit<TeacherAccount, 'id'> & { id?: string }) => void;
  importTeachersBatch: (teachers: Omit<TeacherAccount, 'id'>[]) => { added: number; updated: number };
  toggleTeacherActive: (teacherId: string) => void;
  bulkSetTeachersActive: (teacherIds: string[], active: boolean) => number;
  deleteTeacher: (teacherId: string) => void;
  bulkDeleteTeachers: (teacherIds: string[]) => number;
  upsertStudent: (student: Omit<StudentRecord, 'id'> & { id?: string }) => { ok: boolean; error?: string };
  importStudentsBatch: (students: Omit<StudentRecord, 'id'>[]) => { added: number; updated: number };
  toggleStudentActive: (studentId: string, blockReason?: string) => void;
  bulkSetStudentsActive: (studentIds: string[], active: boolean, blockReason?: string) => number;
  deleteStudent: (studentId: string) => void;
  bulkDeleteStudents: (studentIds: string[]) => number;
  addClassRoom: (className: string) => { ok: boolean; error?: string };
  addClassRoomsBatch: (rawInput: string) => {
    added: string[];
    duplicates: string[];
    error?: string;
  };
  deleteClassRoom: (className: string) => void;
  bulkDeleteClassRooms: (classNames: string[]) => number;
  // Admin: Backup, Restore, Reset, Selective Delete & Google Spreadsheet Sync
  exportDatabaseJSON: () => string;
  importDatabaseJSON: (jsonStr: string) => { ok: boolean; error?: string };
  resetAllData: () => void;
  deleteSelectedData: (options: SelectiveDeleteOptions) => { deletedCategories: string[] };
  deleteViolationLogs: (options: { ids?: string[]; keepLatest?: number; clearAll?: boolean }) => number;
  deleteAuditLogs: (options: { ids?: string[]; keepLatest?: number; clearAll?: boolean }) => number;
  syncRuntime: SpreadsheetSyncRuntime;
  serverAutoSyncStatus: ServerAutoSyncStatus;
  firestoreAutoSync: {
    connected: boolean;
    mode: 'admin' | 'shared' | 'offline';
    status: 'idle' | 'syncing' | 'synced' | 'error' | 'quota_exceeded';
    lastSyncedAt: string | null;
    email: string | null;
    portalSummary: CloudSnapshotSummary | null;
  };
  updateSpreadsheetSyncConfig: (config: SpreadsheetSyncConfig) => void;
  testSpreadsheetConnection: (
    configOverride?: SpreadsheetSyncConfig
  ) => Promise<{ ok: boolean; message: string; spreadsheetName?: string; spreadsheetUrl?: string }>;
  pushDatabaseToSpreadsheet: (
    configOverride?: SpreadsheetSyncConfig
  ) => Promise<{ ok: boolean; message: string }>;
  pullDatabaseFromSpreadsheet: (
    configOverride?: SpreadsheetSyncConfig,
    options?: { manual?: boolean }
  ) => Promise<{ ok: boolean; message: string }>;
  refreshSchoolDataFromServer: () => Promise<boolean>;
  // Teacher & Admin: Packages, Schedules & Questions
  upsertExamPackage: (pkg: Omit<ExamPackage, 'id' | 'createdAt'> & { id?: string }) => string;
  importExamSchedulesBatch: (
    rows: ParsedExamScheduleRow[]
  ) => { added: number; updated: number; newClassesAdded: number };
  togglePackagePublished: (packageId: string) => void;
  deleteExamPackage: (packageId: string) => void;
  upsertQuestion: (
    q: Omit<Question, 'id'> & { id?: string },
    options?: { autoBalancePoints?: boolean }
  ) => void;
  deleteQuestion: (
    questionId: string,
    options?: { autoBalancePoints?: boolean }
  ) => void;
  autoBalancePackagePoints: (packageId: string, targetTotal?: number) => void;
  bulkAddQuestions: (questions: Question[]) => void;
  bulkUpdateQuestions: (patches: CollectiveQuestionPatch[]) => number;
  applyQuestionWeightDistribution: (
    packageId: string,
    config: WeightDistributionMode,
    targetIds?: string[]
  ) => number;
  bulkDeleteQuestions: (questionIds: string[]) => number;
  copyOrMoveQuestionsToPackage: (
    questionIds: string[],
    targetPackageId: string,
    mode: 'copy' | 'move'
  ) => number;
  // Teacher: Proctoring Actions
  unlockOrResetAttempt: (
    attemptId: string,
    mode: 'unlock' | 'reset'
  ) => Promise<{ ok: boolean; synced: boolean; message: string }>;
  addExtraTimeToAttempt: (attemptId: string, minutes: number) => void;
  // Student: Attempt Lifecycle
  startOrResumeAttempt: (studentId: string, packageId: string) => ExamAttempt | null;
  saveStudentAnswer: (attemptId: string, questionId: string, answer: StudentAnswerValue) => void;
  toggleFlagQuestion: (attemptId: string, questionId: string) => void;
  updateCurrentQuestionIndex: (attemptId: string, index: number) => void;
  recordStudentViolation: (
    attemptId: string,
    type: string,
    detail: string
  ) => { nextCount: number; locked: boolean; remainingBeforeLock: number };
  requestToiletLeave: (attemptId: string, reason?: string) => ToiletPermissionRequest | null;
  confirmToiletLeave: (requestId: string) => boolean;
  returnFromToiletLeave: (requestId: string) => boolean;
  refreshLiveMonitoringSnapshot: () => Promise<boolean>;
  submitStudentExam: (
    attemptId: string,
    lockReason?: string,
    options?: { autoSubmittedByTimeout?: boolean }
  ) => ExamAttempt | null;
}

const CBTContext = createContext<CBTContextValue | null>(null);

function normalizeDB(
  parsed: Partial<CBTDatabase>,
  seedOverride?: CBTDatabase,
  backupKey = ANSWERS_BACKUP_STORAGE_KEY
): CBTDatabase {
  const seed = seedOverride || createInitialSeedDatabase();
  return {
    ...seed,
    ...parsed,
    adminAccount: parsed.adminAccount?.username
      ? parsed.adminAccount
      : seed.adminAccount,
    theme: parsed.theme?.accent ? parsed.theme : seed.theme,
    school: { ...seed.school, ...(parsed.school || {}) },
    security: { ...seed.security, ...(parsed.security || {}) },
    schedule: { ...seed.schedule, ...(parsed.schedule || {}) },
    proctorConfig: {
      ...seed.proctorConfig,
      ...(parsed.proctorConfig || {}),
      teacherAssignments: {
        ...(parsed.proctorConfig?.teacherAssignments || {}),
      },
    },
    spreadsheetSync: {
      ...seed.spreadsheetSync,
      ...(parsed.spreadsheetSync || {}),
    },
    classes: Array.isArray(parsed.classes) ? parsed.classes : [],
    teachers: Array.isArray(parsed.teachers) ? parsed.teachers : [],
    proctors: Array.isArray(parsed.proctors) ? parsed.proctors : [],
    students: Array.isArray(parsed.students) ? parsed.students : [],
    packages: Array.isArray(parsed.packages)
      ? parsed.packages.map((p) =>
          sanitizeExamPackage({ ...p, id: normalizePackageId(p.id) || p.id })
        )
      : [],
    questions: Array.isArray(parsed.questions)
      ? parsed.questions.map((q) => ({
          ...q,
          packageId: normalizePackageId(q.packageId),
        }))
      : [],
    attemptResetMap: mergeAttemptResetMaps(parsed.attemptResetMap),
    attempts: Array.isArray(parsed.attempts)
      ? parsed.attempts
          .map((a) => {
            const normalizedAttempt = normalizeExamAttempt(a);
            const backup = readBackedUpAttemptData(normalizedAttempt, backupKey);
            const mergedAnswers = mergeAttemptAnswers(
              normalizedAttempt.answers,
              backup.answers
            );
            const mergedIndex =
              normalizedAttempt.currentQuestionIndex > 0
                ? normalizedAttempt.currentQuestionIndex
                : backup.currentQuestionIndex ?? 0;
            const hydratedAttempt: ExamAttempt = {
              ...normalizedAttempt,
              answers: mergedAnswers,
              currentQuestionIndex: mergedIndex,
            };
            return {
              ...hydratedAttempt,
              status: resolveEffectiveAttemptStatus(
                hydratedAttempt,
                parsed.security?.maxViolationTolerance ?? seed.security.maxViolationTolerance
              ),
            };
          })
          .filter(
            (a) =>
              !isAttemptSupersededByReset(a, parsed.attemptResetMap) &&
              !isCorruptedPrematureTimeoutAttempt(a)
          )
      : [],
    violations: Array.isArray(parsed.violations) ? parsed.violations : [],
    toiletRequests: Array.isArray(parsed.toiletRequests) ? parsed.toiletRequests : [],
    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
  };
}

function buildTenantSeed(
  school?: PublicSchoolInfo,
  externalAdminSession?: SchoolAdminAuthSession | null
): CBTDatabase {
  if (!school || school.id === DEFAULT_SCHOOL_ID) {
    return createInitialSeedDatabase();
  }
  return createBlankSchoolDatabase(
    school,
    externalAdminSession
      ? {
          username: externalAdminSession.username,
          displayName: externalAdminSession.displayName,
        }
      : undefined
  );
}

function loadInitialDB(
  school?: PublicSchoolInfo,
  externalAdminSession?: SchoolAdminAuthSession | null
): CBTDatabase {
  const schoolId = school?.id || DEFAULT_SCHOOL_ID;
  const isDefault = schoolId === DEFAULT_SCHOOL_ID;
  const keys = getTenantStorageKeys(schoolId);
  const seed = buildTenantSeed(school, externalAdminSession);
  const envDefaults = isDefault ? resolveAutoSyncDefaults() : null;
  try {
    const raw = localStorage.getItem(keys.dbKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CBTDatabase>;
      if (parsed && typeof parsed === 'object' && parsed.school) {
        const normalized = normalizeDB(parsed, seed, keys.answersBackupKey);
        return {
          ...normalized,
          spreadsheetSync: envDefaults
            ? mergeSpreadsheetSyncWithDefaults(normalized.spreadsheetSync, envDefaults)
            : normalized.spreadsheetSync,
        };
      }
    }
  } catch {
    // fallback to clean seed
  }
  const hydratedSeed: CBTDatabase = {
    ...seed,
    spreadsheetSync: envDefaults
      ? mergeSpreadsheetSyncWithDefaults(seed.spreadsheetSync, envDefaults)
      : seed.spreadsheetSync,
  };
  try {
    localStorage.setItem(keys.dbKey, JSON.stringify(hydratedSeed));
  } catch {
    // ignore storage quota
  }
  return hydratedSeed;
}

function loadInitialSession(
  schoolId: string,
  externalAdminSession?: SchoolAdminAuthSession | null
): ActiveSession | null {
  if (externalAdminSession) {
    return {
      role: 'admin',
      userId: 'school-admin',
      name: externalAdminSession.displayName || 'Admin Sekolah',
    };
  }
  const keys = getTenantStorageKeys(schoolId);
  try {
    const raw = localStorage.getItem(keys.sessionKey);
    if (raw) {
      const parsed = JSON.parse(raw) as ActiveSession;
      // Never auto-restore an unauthenticated local admin session on a student/teacher school portal
      if (parsed && parsed.role !== 'admin') {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function makeAudit(
  actorRole: Role,
  actorName: string,
  action: string,
  category: AuditLogEntry['category'],
  detail: string
): AuditLogEntry {
  return {
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    actorRole,
    actorName,
    action,
    category,
    detail,
  };
}

export interface CBTProviderProps {
  children: React.ReactNode;
  school?: PublicSchoolInfo;
  platformSettings?: PlatformSettings | null;
  preserveDocumentTheme?: boolean;
  externalAdminSession?: SchoolAdminAuthSession | null;
  onExternalAdminLogout?: () => void;
  onSyncSchoolAdminCredentials?: (payload: {
    newUsername?: string;
    newPassword: string;
    newDisplayName?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export function CBTProvider({
  children,
  school,
  platformSettings = null,
  preserveDocumentTheme = false,
  externalAdminSession = null,
  onExternalAdminLogout,
  onSyncSchoolAdminCredentials,
}: CBTProviderProps) {
  const tenantSchoolId = school?.id || DEFAULT_SCHOOL_ID;
  const isDefaultTenant = tenantSchoolId === DEFAULT_SCHOOL_ID;
  const [proClockMs, setProClockMs] = useState<number>(() => Date.now());
  const isProActive = isSchoolProActive(school, proClockMs);
  const regularLimits = resolveRegularLimits(platformSettings);
  const tenantKeys = getTenantStorageKeys(tenantSchoolId);
  const defaultSchoolLogoUrl = isDefaultTenant
    ? DEFAULT_SCHOOL_LOGO
    : school?.logoUrl || '';

  const [db, setDb] = useState<CBTDatabase>(() =>
    loadInitialDB(school, externalAdminSession)
  );
  const [session, setSession] = useState<ActiveSession | null>(() =>
    loadInitialSession(tenantSchoolId, externalAdminSession)
  );
  const [transitionOverlay, setTransitionOverlay] =
    useState<TransitionOverlayState | null>(null);
  const [syncRuntime, setSyncRuntime] = useState<SpreadsheetSyncRuntime>({
    status: 'idle',
  });
  const [serverAutoSyncStatus, setServerAutoSyncStatus] = useState<ServerAutoSyncStatus>({
    serverConfigured: false,
    hasWebAppUrl: false,
    hasSecret: false,
    spreadsheetUrl: '',
    spreadsheetId: '',
  });
  const [firestoreAutoSync, setFirestoreAutoSync] = useState<{
    connected: boolean;
    mode: 'admin' | 'shared' | 'offline';
    status: 'idle' | 'syncing' | 'synced' | 'error' | 'quota_exceeded';
    lastSyncedAt: string | null;
    email: string | null;
    portalSummary: CloudSnapshotSummary | null;
  }>({
    connected: false,
    mode: 'offline',
    status: 'idle',
    lastSyncedAt: null,
    email: null,
    portalSummary: null,
  });
  const [mutationVersion, setMutationVersion] = useState(0);
  const dbRef = useRef<CBTDatabase>(db);
  const serverAutoSyncRef = useRef<ServerAutoSyncStatus>(serverAutoSyncStatus);
  const firebaseUserRef = useRef<User | null>(null);
  const firestoreHydratedRef = useRef(false);
  const portalInitialPullDoneRef = useRef(false);
  const firestorePushInFlightRef = useRef(false);
  const syncInFlightRef = useRef(false);
  const mutationVersionRef = useRef(0);
  const hasUnpushedChangesRef = useRef<boolean>(readUnpushedFlag(tenantKeys.unpushedKey));
  const pendingPushRef = useRef(false);
  const transitionTimerRef = useRef<number | null>(null);
  const transitionSeqRef = useRef(0);

  const emitLiveEvent = useCallback(
    (payload: Parameters<typeof publishLiveExamEvent>[0]) =>
      publishLiveExamEvent({
        ...payload,
        schoolId: tenantSchoolId,
      }),
    [tenantSchoolId]
  );

  useEffect(() => {
    dbRef.current = db;
  }, [db]);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
    };
  }, []);

  const showTransitionLoader = useCallback(
    (
      kind: TransitionLoaderKind,
      title: string,
      subtitle: string,
      durationMs = 700
    ) => {
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const effectiveMs = prefersReducedMotion ? Math.min(durationMs, 320) : durationMs;

      transitionSeqRef.current += 1;
      setTransitionOverlay({
        id: transitionSeqRef.current,
        kind,
        title,
        subtitle,
      });

      transitionTimerRef.current = window.setTimeout(() => {
        setTransitionOverlay(null);
        transitionTimerRef.current = null;
      }, effectiveMs);
    },
    []
  );

  // Sync global theme accent, font family, background animation, and light/dark mode onto <html> (strictly enforcing Default in Mode Reguler)
  // Skipped when mounted inside Super Admin Cloud & Audit inspection so Master Admin's chosen theme is never overwritten.
  useEffect(() => {
    if (preserveDocumentTheme) return;
    const effective = resolveEffectiveTheme(db.theme, isProActive);
    applyThemeAndFontToDocument(effective);
  }, [
    preserveDocumentTheme,
    db.theme.accent,
    db.theme.mode,
    db.theme.font,
    db.theme.backgroundAnimation,
    isProActive,
  ]);

  // Live expiration watcher: flips isProActive automatically the moment proExpiresAt passes
  useEffect(() => {
    if (school?.proStatus !== 'active' || !school?.proExpiresAt) return;
    const expMs = Date.parse(school.proExpiresAt);
    if (!Number.isFinite(expMs)) return;
    const remaining = expMs - Date.now();
    if (remaining <= 0) {
      setProClockMs(Date.now());
      return;
    }
    // Cap timeout delay to 24h chunks to avoid 32-bit setTimeout overflow
    const delay = Math.min(remaining + 250, 24 * 60 * 60 * 1000);
    const timer = window.setTimeout(() => {
      setProClockMs(Date.now());
    }, delay);
    return () => window.clearTimeout(timer);
  }, [school?.proStatus, school?.proExpiresAt, proClockMs]);

  const serverLastUpdatedAtRef = useRef<number>(0);
  const serverHydrationPromiseRef = useRef<Promise<boolean> | null>(null);
  const serverPushTimerRef = useRef<number | null>(null);
  const serverForceNextPushRef = useRef<boolean>(false);

  const pushSchoolDataToServer = useCallback(
    async (snapshotDb: CBTDatabase, forceOverwrite = false) => {
      try {
        const resp = await fetch(
          `/api/school-cbt/${encodeURIComponent(tenantSchoolId)}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              data: snapshotDb,
              forceOverwrite,
              clientUpdatedAt: Date.now(),
            }),
          }
        );
        const ct = resp.headers.get('content-type') || '';
        if (resp.ok && ct.includes('application/json')) {
          const json = (await resp.json()) as { ok?: boolean; updatedAt?: number };
          if (json.ok && typeof json.updatedAt === 'number') {
            serverLastUpdatedAtRef.current = Math.max(
              serverLastUpdatedAtRef.current,
              json.updatedAt
            );
            emitLiveEvent({ kind: 'cbt_content_updated' });
          }
        }
      } catch {
        // Offline or static-only mode; localStorage & IndexedDB remain authoritative locally
      }
    },
    [emitLiveEvent, tenantSchoolId]
  );

  const refreshSchoolDataFromServer = useCallback(async (): Promise<boolean> => {
    try {
      const resp = await fetch(
        `/api/school-cbt/${encodeURIComponent(tenantSchoolId)}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        }
      );
      const ct = resp.headers.get('content-type') || '';
      if (!resp.ok || !ct.includes('application/json')) return false;
      const json = (await resp.json()) as {
        ok?: boolean;
        found?: boolean;
        snapshot?: {
          updatedAt?: number;
          data?: Partial<CBTDatabase>;
        } | null;
      };
      if (!json.ok || !json.found || !json.snapshot?.data) {
        return false;
      }
      const remoteUpdatedAt = Number(json.snapshot.updatedAt) || 0;
      if (
        remoteUpdatedAt > 0 &&
        remoteUpdatedAt <= serverLastUpdatedAtRef.current
      ) {
        return false;
      }
      const normalizedRemote = normalizeDB(
        json.snapshot.data,
        buildTenantSeed(school, externalAdminSession),
        tenantKeys.answersBackupKey
      );
      serverLastUpdatedAtRef.current = Math.max(
        serverLastUpdatedAtRef.current,
        remoteUpdatedAt
      );
      const prev = dbRef.current;
      const merged = mergeSchoolCBTDatabases(prev, normalizedRemote);
      dbRef.current = merged;
      persistDbToLocalStorage(merged, tenantKeys.dbKey);
      setDb(merged);
      return true;
    } catch {
      return false;
    }
  }, [externalAdminSession, school, tenantKeys.answersBackupKey, tenantKeys.dbKey, tenantSchoolId]);

  // Hydrate from IndexedDB (if localStorage missed large question banks) AND from server /api/school-cbt/:schoolId
  useEffect(() => {
    let cancelled = false;
    // Start server snapshot fetch immediately so it doesn't wait behind IndexedDB
    const serverPromise = refreshSchoolDataFromServer();
    serverHydrationPromiseRef.current = serverPromise;

    const hydrateIdb = async () => {
      try {
        const idbDb = await getIDBItem<Partial<CBTDatabase>>(tenantKeys.dbKey);
        if (!cancelled && idbDb && typeof idbDb === 'object' && idbDb.school) {
          const idbQs = Array.isArray(idbDb.questions) ? idbDb.questions.length : 0;
          const localQs = dbRef.current.questions.length;
          if (idbQs > localQs) {
            const normalized = normalizeDB(
              idbDb,
              buildTenantSeed(school, externalAdminSession),
              tenantKeys.answersBackupKey
            );
            const merged = mergeSchoolCBTDatabases(dbRef.current, normalized);
            dbRef.current = merged;
            persistDbToLocalStorage(merged, tenantKeys.dbKey);
            setDb(merged);
          }
        }
      } catch {
        // ignore IDB errors
      }
    };
    void hydrateIdb();
    void serverPromise;

    const onWindowFocus = () => {
      void refreshSchoolDataFromServer();
    };
    window.addEventListener('focus', onWindowFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onWindowFocus);
      if (serverPushTimerRef.current !== null) {
        window.clearTimeout(serverPushTimerRef.current);
      }
    };
  }, [
    externalAdminSession,
    refreshSchoolDataFromServer,
    school,
    tenantKeys.answersBackupKey,
    tenantKeys.dbKey,
  ]);

  const commitDb = useCallback(
    (
      updater: (prev: CBTDatabase) => CBTDatabase,
      options?: { triggerAutoSync?: boolean; forceServerOverwrite?: boolean }
    ) => {
      const prev = dbRef.current;
      const next = updater(prev);
      if (next === prev) return;

      dbRef.current = next;
      persistDbToLocalStorage(next, tenantKeys.dbKey);
      setDb(next);

      if (options?.triggerAutoSync !== false) {
        mutationVersionRef.current += 1;
        hasUnpushedChangesRef.current = true;
        writeUnpushedFlag(true, tenantKeys.unpushedKey);
        setMutationVersion(mutationVersionRef.current);

        // Schedule debounced push to tenant server store so all student devices get teacher updates automatically
        if (options?.forceServerOverwrite) {
          serverForceNextPushRef.current = true;
        }
        if (serverPushTimerRef.current !== null) {
          window.clearTimeout(serverPushTimerRef.current);
        }
        serverPushTimerRef.current = window.setTimeout(() => {
          serverPushTimerRef.current = null;
          const force = serverForceNextPushRef.current;
          serverForceNextPushRef.current = false;
          void pushSchoolDataToServer(dbRef.current, force);
        }, 320);
      }
    },
    [pushSchoolDataToServer, tenantKeys.dbKey, tenantKeys.unpushedKey]
  );

  // Automatic rollback: whenever Mode Pro is inactive or expired, revert all Pro-only settings back to Mode Reguler defaults
  useEffect(() => {
    if (isProActive) return;
    const { nextDb, changed } = enforceRegularModeDefaults(dbRef.current, defaultSchoolLogoUrl);
    if (!changed) return;
    commitDb(
      (prev) => {
        const res = enforceRegularModeDefaults(prev, defaultSchoolLogoUrl);
        if (!res.changed) return prev;
        return {
          ...res.nextDb,
          auditLogs: [
            makeAudit(
              'admin',
              'Sistem Otomatis',
              'Reset Otomatis Pengaturan Mode Reguler',
              'security',
              'Pengaturan fitur Mode Pro (Tema/Font, Kamera AI, Watermark, Nilai Otomatis, Toleransi > 3x, Pengawas Ujian & Logo Kustom) dikembalikan ke mode default secara otomatis.'
            ),
            ...res.nextDb.auditLogs,
          ].slice(0, 200),
        };
      },
      { triggerAutoSync: false }
    );
    void nextDb;
  }, [commitDb, defaultSchoolLogoUrl, isProActive]);

  const commitSession = useCallback(
    (nextSession: ActiveSession | null) => {
      setSession(nextSession);
      if (externalAdminSession) return;
      try {
        if (nextSession) {
          localStorage.setItem(tenantKeys.sessionKey, JSON.stringify(nextSession));
        } else {
          localStorage.removeItem(tenantKeys.sessionKey);
        }
      } catch {
        // ignore
      }
    },
    [externalAdminSession, tenantKeys.sessionKey]
  );

  // Keep session synchronized whenever external School Admin auth is active
  useEffect(() => {
    if (externalAdminSession) {
      setSession({
        role: 'admin',
        userId: 'school-admin',
        name: externalAdminSession.displayName || 'Admin Sekolah',
      });
    }
  }, [externalAdminSession]);

  const applyLiveSnapshotToDb = useCallback(
    (snapshot: LiveSnapshotPayload) => {
      const hasResetKeys = Boolean(
        snapshot.deletedAttemptKeys && Object.keys(snapshot.deletedAttemptKeys).length > 0
      );
      if (
        snapshot.violations.length === 0 &&
        snapshot.toiletRequests.length === 0 &&
        snapshot.attempts.length === 0 &&
        snapshot.deletedAttemptIds.length === 0 &&
        !hasResetKeys &&
        !snapshot.clearedAt
      ) {
        return;
      }
      commitDb(
        (prev) => {
          const mergedResetMap = mergeAttemptResetMaps(
            prev.attemptResetMap,
            snapshot.deletedAttemptKeys
          );
          const nextViolations = mergeLiveViolations(prev.violations, snapshot.violations);
          const nextToilets = mergeLiveToiletRequests(
            prev.toiletRequests,
            snapshot.toiletRequests
          );
          const nextAttempts = mergeLiveAttempts(
            prev.attempts,
            snapshot.attempts,
            prev.security.maxViolationTolerance,
            snapshot.deletedAttemptIds,
            mergedResetMap,
            snapshot.clearedAt
          );
          if (
            nextViolations === prev.violations &&
            nextToilets === prev.toiletRequests &&
            nextAttempts === prev.attempts
          ) {
            return prev;
          }
          return {
            ...prev,
            violations: nextViolations,
            toiletRequests: nextToilets,
            attempts: nextAttempts,
            attemptResetMap: mergedResetMap,
          };
        },
        { triggerAutoSync: false }
      );
    },
    [commitDb]
  );

  const refreshLiveMonitoringSnapshot = useCallback(async (): Promise<boolean> => {
    const hydrated = await fetchLiveExamSnapshotOnce(tenantSchoolId);
    if (!hydrated) return false;
    applyLiveSnapshotToDb(hydrated.snapshot);
    return true;
  }, [applyLiveSnapshotToDb, tenantSchoolId]);

  // Cross-tab localStorage sync + Real-Time BroadcastChannel & Server-Sent Events (/api/live-events)
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === tenantKeys.dbKey && e.newValue) {
        try {
          const parsed = normalizeDB(
            JSON.parse(e.newValue) as Partial<CBTDatabase>,
            buildTenantSeed(school, externalAdminSession),
            tenantKeys.answersBackupKey
          );
          const prev = dbRef.current;
          const merged: CBTDatabase = {
            ...parsed,
            violations: mergeLiveViolations(prev.violations, parsed.violations),
            toiletRequests: mergeLiveToiletRequests(
              prev.toiletRequests,
              parsed.toiletRequests
            ),
          };
          dbRef.current = merged;
          setDb(merged);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', onStorage);

    const unsubLive = subscribeToLiveExamEvents({
      schoolId: tenantSchoolId,
      onEvent: (event) => {
        if (event.kind === 'cbt_content_updated') {
          void refreshSchoolDataFromServer();
          return;
        }
        commitDb(
          (prev) => {
            const merged = applyLiveEventToSlices(
              {
                violations: prev.violations,
                toiletRequests: prev.toiletRequests,
                attempts: prev.attempts,
              },
              event,
              prev.security.maxViolationTolerance
            );
            const nextResetMap =
              event.kind === 'attempt_reset' && event.deletedAttemptKey
                ? mergeAttemptResetMaps(prev.attemptResetMap, {
                    [event.deletedAttemptKey]: event.sentAt,
                  })
                : prev.attemptResetMap;
            if (!merged.changed && nextResetMap === prev.attemptResetMap) return prev;
            return {
              ...prev,
              violations: merged.violations,
              toiletRequests: merged.toiletRequests,
              attempts: merged.attempts,
              attemptResetMap: nextResetMap,
            };
          },
          { triggerAutoSync: false }
        );
      },
      onSnapshot: (snapshot) => {
        applyLiveSnapshotToDb(snapshot);
      },
    });

    return () => {
      window.removeEventListener('storage', onStorage);
      unsubLive();
    };
  }, [applyLiveSnapshotToDb, commitDb, externalAdminSession, refreshSchoolDataFromServer, school, tenantKeys.answersBackupKey, tenantKeys.dbKey, tenantSchoolId]);

  const loginAdmin = useCallback(
    (username: string, password: string) => {
      const u = username.trim();
      const p = password;
      if (!u || !p) {
        return { ok: false, error: 'Username dan password Admin Sekolah wajib diisi.' };
      }
      const adminAcc = dbRef.current.adminAccount;
      if (u === adminAcc.username && p === adminAcc.password) {
        const nextSess: ActiveSession = {
          role: 'admin',
          userId: 'school-admin',
          name: adminAcc.displayName || 'Admin Sekolah',
        };
        showTransitionLoader(
          'login',
          'Membuka Portal Admin Sekolah...',
          `Selamat datang, ${nextSess.name}. Menyiapkan ruang kendali sekolah.`,
          720
        );
        commitSession(nextSess);
        commitDb((prev) => ({
          ...prev,
          auditLogs: [
            makeAudit(
              'admin',
              nextSess.name,
              'Login Portal Admin Sekolah',
              'auth',
              `Admin Sekolah (${u}) masuk ke ruang pengelolaan ujian sekolah.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        }));
        return { ok: true };
      }
      return { ok: false, error: 'Username atau password Admin Sekolah tidak valid.' };
    },
    [commitDb, commitSession, showTransitionLoader]
  );

  const loginTeacher = useCallback(
    (usernameOrNip: string, password: string) => {
      const key = usernameOrNip.trim();
      const pass = password.trim();
      if (!key || !pass) {
        return { ok: false, error: 'Username/NIP dan password wajib diisi.' };
      }
      const teacher = dbRef.current.teachers.find(
        (t) =>
          (t.username.toLowerCase() === key.toLowerCase() || t.nip === key) &&
          t.password === pass
      );
      if (!teacher) {
        return { ok: false, error: 'Username/NIP atau password guru tidak cocok.' };
      }
      if (!teacher.active) {
        return { ok: false, error: 'Akun guru ini sedang dinonaktifkan oleh Administrator.' };
      }
      showTransitionLoader(
        'login',
        'Membuka Portal Guru...',
        `Selamat datang, ${teacher.name}. Menyiapkan paket ujian & bank soal.`,
        720
      );
      commitSession({
        role: 'teacher',
        userId: teacher.id,
        name: teacher.name,
      });
      commitDb((prev) => ({
        ...prev,
        auditLogs: [
          makeAudit('teacher', teacher.name, 'Login Portal Guru', 'auth', `Guru (${teacher.username}) masuk ke dashboard akademik.`),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));
      return { ok: true };
    },
    [commitDb, commitSession, showTransitionLoader]
  );

  const loginProctor = useCallback(
    (usernameOrNip: string, password: string) => {
      const latest = dbRef.current;
      const result = validateProctorLogin({
        username: usernameOrNip,
        password,
        proctorConfig: latest.proctorConfig,
        proctors: latest.proctors,
        teachers: latest.teachers,
      });
      if (!result.ok || !result.userId || !result.name) {
        return { ok: false, error: result.error || 'Gagal masuk ke Portal Pengawas.' };
      }

      showTransitionLoader(
        'login',
        'Membuka Portal Pengawas...',
        `Selamat datang, ${result.name}. Menyiapkan ruang pemantauan ujian.`,
        720
      );
      commitSession({
        role: 'proctor',
        userId: result.userId,
        name: result.name,
        proctorSource: result.proctorSource,
        assignedPackageIds: result.assignedPackageIds,
        assignedClasses: result.assignedClasses,
      });
      commitDb((prev) => ({
        ...prev,
        auditLogs: [
          makeAudit(
            'proctor',
            result.name!,
            'Login Portal Pengawas',
            'auth',
            `Pengawas (${usernameOrNip.trim()}) masuk menggunakan akun ${
              result.proctorSource === 'teacher' ? 'Guru' : 'Pengawas Khusus'
            }.`
          ),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));
      return { ok: true };
    },
    [commitDb, commitSession, showTransitionLoader]
  );

  const updateProctorConfig = useCallback(
    (config: ProctorConfig) => {
      if (!isProActive) {
        return;
      }
      commitDb((prev) => ({
        ...prev,
        proctorConfig: config,
        auditLogs: [
          makeAudit(
            session?.role || 'admin',
            session?.name || 'Admin Sekolah',
            'Perbarui Pengaturan Pengawas',
            'security',
            `Mode Pengawas: ${config.enabled ? 'Aktif' : 'Nonaktif'} · Akun Guru sbg Pengawas: ${
              config.allowTeacherAccountsAsProctor ? 'Diizinkan' : 'Dinonaktifkan'
            }.`
          ),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));
    },
    [commitDb, isProActive, session]
  );

  const upsertProctor = useCallback(
    (proctor: Omit<ProctorAccount, 'id'> & { id?: string }) => {
      const id = proctor.id || `prc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const entry: ProctorAccount = {
        id,
        username: proctor.username.trim(),
        nip: proctor.nip?.trim() || '',
        name: proctor.name.trim(),
        password: proctor.password.trim(),
        assignedPackageIds: [...new Set((proctor.assignedPackageIds || []).filter(Boolean))],
        assignedClasses: [...new Set((proctor.assignedClasses || []).filter(Boolean))],
        active: proctor.active,
      };
      commitDb((prev) => {
        const exists = prev.proctors.some((p) => p.id === id);
        return {
          ...prev,
          proctors: exists
            ? prev.proctors.map((p) => (p.id === id ? entry : p))
            : [entry, ...prev.proctors],
          auditLogs: [
            makeAudit(
              session?.role || 'admin',
              session?.name || 'Admin Sekolah',
              exists ? 'Perbarui Akun Pengawas' : 'Tambah Akun Pengawas',
              'users',
              `Pengawas ${entry.name} (${entry.username}) — ${
                entry.assignedClasses.length > 0 ? entry.assignedClasses.join(', ') : 'Semua Kelas'
              }.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
    },
    [commitDb, session]
  );

  const toggleProctorActive = useCallback(
    (proctorId: string) => {
      commitDb((prev) => ({
        ...prev,
        proctors: prev.proctors.map((p) =>
          p.id === proctorId ? { ...p, active: !p.active } : p
        ),
      }));
    },
    [commitDb]
  );

  const deleteProctor = useCallback(
    (proctorId: string) => {
      commitDb((prev) => {
        const target = prev.proctors.find((p) => p.id === proctorId);
        return {
          ...prev,
          proctors: prev.proctors.filter((p) => p.id !== proctorId),
          auditLogs: [
            makeAudit(
              session?.role || 'admin',
              session?.name || 'Admin Sekolah',
              'Hapus Akun Pengawas',
              'users',
              `Akun pengawas ${target?.name || proctorId} dihapus.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
    },
    [commitDb, session]
  );

  const requestToiletLeave = useCallback(
    (attemptId: string, reason = 'Izin ke Toilet'): ToiletPermissionRequest | null => {
      const latest = dbRef.current;
      const attempt = latest.attempts.find((a) => a.id === attemptId);
      if (!attempt || attempt.status !== 'in_progress') return null;

      // Reuse active request if student already has one open
      const existingActive = latest.toiletRequests.find(
        (r) => r.attemptId === attemptId && (r.status === 'pending' || r.status === 'confirmed')
      );
      if (existingActive) return existingActive;

      const pkg = latest.packages.find((p) => p.id === attempt.packageId);
      const nowIso = new Date().toISOString();
      const backup = readBackedUpAttemptData(attempt, tenantKeys.answersBackupKey);
      const preservedAnswers = mergeAttemptAnswers(attempt.answers, backup.answers);
      const updatedAttempt: ExamAttempt = {
        ...normalizeExamAttempt(attempt),
        answers: preservedAnswers,
        updatedAt: nowIso,
      };
      backupAttemptAnswers(updatedAttempt, tenantKeys.answersBackupKey);

      const req: ToiletPermissionRequest = {
        id: `tlt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        attemptId: attempt.id,
        studentId: attempt.studentId,
        studentNisn: attempt.studentNisn,
        studentName: attempt.studentName,
        className: attempt.className,
        packageId: attempt.packageId,
        packageTitle: pkg?.title || 'Paket Ujian',
        reason: reason.trim() || 'Izin ke Toilet',
        status: 'pending',
        requestedAt: nowIso,
      };

      commitDb((prev) => ({
        ...prev,
        attempts: prev.attempts.map((a) =>
          a.id === attempt.id
            ? {
                ...normalizeExamAttempt(a),
                answers: mergeAttemptAnswers(a.answers, preservedAnswers),
                updatedAt: nowIso,
              }
            : a
        ),
        toiletRequests: [req, ...prev.toiletRequests].slice(0, 150),
        auditLogs: [
          makeAudit(
            'student',
            attempt.studentName,
            'Permintaan Izin Toilet',
            'exam',
            `${attempt.studentName} (${attempt.className}) mengajukan izin ke toilet saat "${
              pkg?.title || 'Ujian'
            }". Deteksi pelanggaran dijeda sementara.`
          ),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));

      emitLiveEvent({
        kind: 'toilet_request',
        toiletRequest: req,
        attempt: updatedAttempt,
      });

      return req;
    },
    [commitDb, emitLiveEvent, tenantKeys.answersBackupKey]
  );

  const confirmToiletLeave = useCallback(
    (requestId: string): boolean => {
      const latest = dbRef.current;
      const target = latest.toiletRequests.find((r) => r.id === requestId);
      if (!target) return false;
      const now = new Date().toISOString();
      const actorName = session?.name || 'Pengawas';
      const actorRole = session?.role || 'proctor';
      const updatedReq: ToiletPermissionRequest = {
        ...target,
        status: 'confirmed',
        confirmedAt: now,
        confirmedByName: actorName,
        confirmedByRole: actorRole,
      };

      commitDb((prev) => ({
        ...prev,
        toiletRequests: prev.toiletRequests.map((r) =>
          r.id === requestId ? updatedReq : r
        ),
        auditLogs: [
          makeAudit(
            actorRole,
            actorName,
            'Konfirmasi Izin Toilet',
            'exam',
            `${actorName} mengonfirmasi izin ke toilet untuk ${target.studentName} (${target.className}).`
          ),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));

      emitLiveEvent({
        kind: 'toilet_updated',
        toiletRequest: updatedReq,
      });

      // Immediately persist updated confirmation to server snapshot so mobile/Netlify clients never read stale pending state
      void pushSchoolDataToServer(dbRef.current, false);
      speakToiletApprovedAlert(requestId);
      return true;
    },
    [commitDb, emitLiveEvent, pushSchoolDataToServer, session]
  );

  const returnFromToiletLeave = useCallback(
    (requestId: string): boolean => {
      const latest = dbRef.current;
      const target = latest.toiletRequests.find((r) => r.id === requestId);
      if (!target) return false;
      const now = new Date().toISOString();
      const updatedReq: ToiletPermissionRequest = {
        ...target,
        status: 'returned',
        returnedAt: now,
      };

      let preservedAttempt: ExamAttempt | undefined;

      commitDb((prev) => {
        const nextAttempts = prev.attempts.map((a) => {
          if (a.id !== target.attemptId) return a;
          const norm = normalizeExamAttempt(a);
          const backup = readBackedUpAttemptData(norm, tenantKeys.answersBackupKey);
          const merged: ExamAttempt = {
            ...norm,
            answers: mergeAttemptAnswers(norm.answers, backup.answers),
            currentQuestionIndex:
              norm.currentQuestionIndex > 0
                ? norm.currentQuestionIndex
                : backup.currentQuestionIndex ?? 0,
            updatedAt: now,
          };
          preservedAttempt = merged;
          backupAttemptAnswers(merged, tenantKeys.answersBackupKey);
          return merged;
        });

        return {
          ...prev,
          attempts: nextAttempts,
          toiletRequests: prev.toiletRequests.map((r) =>
            r.id === requestId ? updatedReq : r
          ),
          auditLogs: [
            makeAudit(
              'student',
              target.studentName,
              'Kembali Melanjutkan Ujian',
              'exam',
              `${target.studentName} (${target.className}) kembali dari izin toilet. Deteksi pelanggaran aktif kembali.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });

      emitLiveEvent({
        kind: 'toilet_updated',
        toiletRequest: updatedReq,
        ...(preservedAttempt ? { attempt: preservedAttempt } : {}),
      });
      return true;
    },
    [commitDb, emitLiveEvent, tenantKeys.answersBackupKey]
  );

  const loginStudent = useCallback(
    (payload: { nisn: string; token: string; name?: string; className?: string }) => {
      const latest = dbRef.current;
      const validation = validateStudentLogin({
        ...payload,
        students: latest.students,
        packages: latest.packages,
        questions: latest.questions,
        schedule: latest.schedule,
      });
      if (!validation.ok || !validation.student || !validation.examPackage) {
        return { ok: false, error: validation.error || 'Gagal memverifikasi peserta ujian.' };
      }

      const stu = validation.student;
      const pkg = validation.examPackage;

      // Enforce Mode Reguler max exam participants per package (50 distinct participants)
      if (!isProActive) {
        const existingAttempt = latest.attempts.find(
          (a) =>
            a.packageId === pkg.id &&
            (a.studentId === stu.id || a.studentNisn === stu.nisn)
        );
        if (!existingAttempt) {
          const distinctParticipants = new Set(
            latest.attempts
              .filter((a) => a.packageId === pkg.id)
              .map((a) => a.studentNisn || a.studentId)
          );
          if (distinctParticipants.size >= regularLimits.maxStudents) {
            return {
              ok: false,
              error: `Kuota peserta ujian Mode Reguler (${regularLimits.maxStudents.toLocaleString('id-ID')} peserta per paket) telah penuh. Hubungi Admin Sekolah untuk mengaktifkan Mode Pro.`,
            };
          }
        }
      }

      showTransitionLoader(
        'login',
        'Memverifikasi Peserta Ujian...',
        `${stu.name} (${stu.className}) · Membuka "${pkg.title}".`,
        750
      );

      commitSession({
        role: 'student',
        userId: stu.id,
        name: stu.name,
        nisn: stu.nisn,
        className: stu.className,
        packageId: pkg.id,
      });

      commitDb((prev) => ({
        ...prev,
        auditLogs: [
          makeAudit(
            'student',
            stu.name,
            'Verifikasi Portal Siswa',
            'auth',
            `NISN ${stu.nisn} (${stu.className}) terverifikasi untuk paket "${pkg.title}".`
          ),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));

      return { ok: true };
    },
    [commitDb, commitSession, isProActive, showTransitionLoader]
  );

  const logout = useCallback(() => {
    showTransitionLoader(
      'logout',
      'Mengakhiri Sesi...',
      'Menyimpan status sesi dan keluar dengan aman.',
      650
    );
    if (session) {
      commitDb((prev) => ({
        ...prev,
        auditLogs: [
          makeAudit(session.role, session.name, 'Logout Sesi', 'auth', `${session.name} keluar dari portal ${session.role}.`),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));
    }
    commitSession(null);
    if (externalAdminSession && onExternalAdminLogout) {
      onExternalAdminLogout();
    }
  }, [commitDb, commitSession, externalAdminSession, onExternalAdminLogout, session, showTransitionLoader]);

  const updateAdminAccount = useCallback(
    (currentPassword: string, nextAccount: SuperAdminAccount) => {
      if (db.adminAccount.password && currentPassword !== db.adminAccount.password) {
        return { ok: false, error: 'Password saat ini tidak sesuai.' };
      }
      if (!db.adminAccount.password && !currentPassword.trim()) {
        return { ok: false, error: 'Masukkan password saat ini untuk konfirmasi.' };
      }
      if (!nextAccount.username.trim() || nextAccount.username.trim().length < 4) {
        return { ok: false, error: 'Username Admin Sekolah minimal 4 karakter.' };
      }
      if (!nextAccount.password || nextAccount.password.length < 6) {
        return { ok: false, error: 'Password baru minimal 6 karakter.' };
      }
      const cleaned: SuperAdminAccount = {
        username: nextAccount.username.trim(),
        password: nextAccount.password,
        displayName: nextAccount.displayName.trim() || 'Admin Sekolah',
      };
      commitDb((prev) => ({
        ...prev,
        adminAccount: cleaned,
        auditLogs: [
          makeAudit(
            'admin',
            cleaned.displayName,
            'Perbarui Akun Admin Sekolah',
            'security',
            `Kredensial Admin Sekolah diperbarui (Username: ${cleaned.username}).`
          ),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));
      if (session?.role === 'admin') {
        commitSession({ ...session, name: cleaned.displayName });
      }
      if (onSyncSchoolAdminCredentials) {
        void onSyncSchoolAdminCredentials({
          newUsername: cleaned.username,
          newPassword: cleaned.password,
          newDisplayName: cleaned.displayName,
        });
      }
      return { ok: true };
    },
    [commitDb, commitSession, db.adminAccount.password, onSyncSchoolAdminCredentials, session]
  );

  const updateThemeConfig = useCallback(
    (theme: ThemeConfig) => {
      const check = canUseThemeSelection(isProActive, theme);
      if (!check.allowed) {
        return;
      }
      const nextTheme = resolveEffectiveTheme(theme, isProActive);
      commitDb((prev) => ({
        ...prev,
        theme: nextTheme,
        auditLogs: [
          makeAudit(
            'admin',
            session?.name || 'Admin Sekolah',
            'Ubah Tema & Font Aplikasi',
            'system',
            `Mode: ${nextTheme.mode === 'dark' ? 'Gelap' : 'Terang'}, Tema: ${nextTheme.accent}, Font: ${nextTheme.font}.`
          ),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));
    },
    [commitDb, isProActive, session]
  );

  const updateSchoolIdentity = useCallback(
    (nextIdentity: SchoolIdentity) => {
      commitDb((prev) => {
        const sanitizedIdentity: SchoolIdentity = canChangeSchoolLogo(isProActive)
          ? nextIdentity
          : {
              ...nextIdentity,
              logoUrl: prev.school.logoUrl,
            };
        return {
          ...prev,
          school: sanitizedIdentity,
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              'Perbarui Identitas & Pengumuman Sekolah',
              'system',
              `Sekolah: ${sanitizedIdentity.schoolName} (${sanitizedIdentity.academicYear}).`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
    },
    [commitDb, isProActive, session]
  );

  const updateSecurityConfig = useCallback(
    (security: GlobalSecurityConfig) => {
      const sanitized = sanitizeSecurityForMode(security, isProActive);
      commitDb((prev) => ({
        ...prev,
        security: sanitized,
        auditLogs: [
          makeAudit(
            'admin',
            session?.name || 'Admin Sekolah',
            'Ubah Pengaturan Keamanan Global',
            'security',
            `Fullscreen: ${sanitized.requireFullscreen ? 'ON' : 'OFF'}, Kamera: ${
              sanitized.requireCameraMonitoring ? 'ON' : 'OFF'
            }, Nilai Otomatis: ${
              sanitized.showScoreAndExplanationAuto ? 'ON' : 'OFF'
            }, Tab/Split: ${
              sanitized.detectTabSwitchAndSplitScreen ? 'ON' : 'OFF'
            }, Watermark: ${sanitized.enableDynamicWatermark ? 'ON' : 'OFF'}, Toleransi: ${
              sanitized.maxViolationTolerance
            }x.`
          ),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));
    },
    [commitDb, isProActive, session]
  );

  const updateScheduleConfig = useCallback(
    (schedule: SessionScheduleConfig) => {
      commitDb((prev) => ({
        ...prev,
        schedule,
        auditLogs: [
          makeAudit(
            'admin',
            session?.name || 'Admin Sekolah',
            'Perbarui Jadwal & Rilis Token',
            'security',
            `Mode: ${schedule.tokenReleaseMode}, Rilis: ${
              schedule.tokensReleased ? 'Aktif' : 'Ditahan'
            }, Jam Akses: ${
              schedule.enforceTimeWindow
                ? `${schedule.accessStartTime}-${schedule.accessEndTime}`
                : 'Bebas'
            }.`
          ),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));
    },
    [commitDb, session]
  );

  const forceFinishAllExams = useCallback(() => {
    let affectedCount = 0;
    const finishedAttempts: ExamAttempt[] = [];
    commitDb((prev) => {
      const now = new Date().toISOString();
      const updatedAttempts = prev.attempts.map((att) => {
        if (att.status !== 'in_progress') return att;
        affectedCount += 1;
        const pkg = prev.packages.find((p) => p.id === att.packageId);
        const qs = prev.questions.filter((q) => q.packageId === att.packageId);
        const summary = calculateExamScore(qs, att.answers, pkg?.kkm ?? 75);
        const completed: ExamAttempt = {
          ...att,
          status: 'completed' as const,
          submittedAt: now,
          updatedAt: now,
          score: summary.score,
          correctCount: summary.correctCount,
          totalQuestions: summary.totalQuestions,
          passed: summary.passed,
          essayGrades: summary.essayGrades,
        };
        finishedAttempts.push(completed);
        return completed;
      });

      return {
        ...prev,
        attempts: updatedAttempts,
        schedule: {
          ...prev.schedule,
          tokensReleased: false,
          emergencyForceFinishedAt: now,
        },
        auditLogs: [
          makeAudit(
            'admin',
            session?.name || 'Admin Sekolah',
            'DARURAT: Force Finish All',
            'security',
            `Menghentikan seluruh ujian aktif secara serentak (${affectedCount} peserta diselesaikan paksa) dan mengunci rilis token.`
          ),
          ...prev.auditLogs,
        ].slice(0, 200),
      };
    });
    for (const att of finishedAttempts) {
      emitLiveEvent({
        kind: 'attempt_updated',
        attempt: att,
      });
    }
    return affectedCount;
  }, [commitDb, emitLiveEvent, session]);

  const upsertTeacher = useCallback(
    (teacher: Omit<TeacherAccount, 'id'> & { id?: string }) => {
      commitDb((prev) => {
        const exists = teacher.id ? prev.teachers.some((t) => t.id === teacher.id) : false;
        if (!exists) {
          const check = checkTeacherAdditionAllowed({
            isPro: isProActive,
            currentCount: prev.teachers.length,
            addingCount: 1,
            regularLimits,
          });
          if (!check.allowed) {
            return prev;
          }
        }
        const id = teacher.id || `teacher-${Date.now()}`;
        const nextTeacher: TeacherAccount = { ...teacher, id };
        const teachers = exists
          ? prev.teachers.map((t) => (t.id === id ? nextTeacher : t))
          : [...prev.teachers, nextTeacher];
        return {
          ...prev,
          teachers,
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              exists ? 'Perbarui Data Guru' : 'Tambah Akun Guru',
              'users',
              `Guru: ${teacher.name} (${teacher.username}) — Mapel: ${teacher.subjects.join(', ')}.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
    },
    [commitDb, isProActive, session]
  );

  const importTeachersBatch = useCallback(
    (incoming: Omit<TeacherAccount, 'id'>[]) => {
      if (!isProActive) {
        return { added: 0, updated: 0 };
      }
      let added = 0;
      let updated = 0;
      commitDb((prev) => {
        const byUser = new Map<string, TeacherAccount>(
          prev.teachers.map((t) => [t.username.toLowerCase(), t])
        );
        const classSet = new Set(prev.classes);

        incoming.forEach((row, idx) => {
          const key = row.username.toLowerCase();
          row.classes.forEach((c) => classSet.add(c));
          const existing = byUser.get(key);
          if (existing) {
            updated += 1;
            byUser.set(key, { ...existing, ...row });
          } else {
            added += 1;
            byUser.set(key, {
              ...row,
              id: `teacher-csv-${Date.now()}-${idx}`,
            });
          }
        });

        return {
          ...prev,
          teachers: Array.from(byUser.values()),
          classes: Array.from(classSet),
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              'Import Massal Guru CSV',
              'users',
              `Berhasil mengimpor ${added} guru baru dan memperbarui ${updated} akun guru.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
      return { added, updated };
    },
    [commitDb, isProActive, session]
  );

  const toggleTeacherActive = useCallback(
    (teacherId: string) => {
      commitDb((prev) => {
        const target = prev.teachers.find((t) => t.id === teacherId);
        if (!target) return prev;
        const nextActive = !target.active;
        return {
          ...prev,
          teachers: prev.teachers.map((t) =>
            t.id === teacherId ? { ...t, active: nextActive } : t
          ),
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              nextActive ? 'Aktifkan Akun Guru' : 'Blokir Akun Guru',
              'users',
              `Akun guru "${target.name}" (${target.username}) ${
                nextActive ? 'diaktifkan kembali' : 'diblokir sementara'
              }.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
    },
    [commitDb, session]
  );

  const bulkSetTeachersActive = useCallback(
    (teacherIds: string[], active: boolean) => {
      if (teacherIds.length === 0) return 0;
      let affected = 0;
      commitDb((prev) => {
        const idSet = new Set(teacherIds);
        const nextTeachers = prev.teachers.map((t) => {
          if (!idSet.has(t.id)) return t;
          affected += 1;
          return { ...t, active };
        });
        if (affected === 0) return prev;
        return {
          ...prev,
          teachers: nextTeachers,
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              active ? 'Aktifkan Massal Akun Guru' : 'Blokir Massal Akun Guru',
              'users',
              `${affected} akun guru ${active ? 'diaktifkan kembali' : 'diblokir secara kolektif'}.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
      return affected;
    },
    [commitDb, session]
  );

  const deleteTeacher = useCallback(
    (teacherId: string) => {
      commitDb((prev) => {
        const target = prev.teachers.find((t) => t.id === teacherId);
        return {
          ...prev,
          teachers: prev.teachers.filter((t) => t.id !== teacherId),
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              'Hapus Akun Guru',
              'users',
              `Akun guru "${target?.name || teacherId}" dihapus.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
    },
    [commitDb, session]
  );

  const bulkDeleteTeachers = useCallback(
    (teacherIds: string[]) => {
      if (teacherIds.length === 0) return 0;
      let removed = 0;
      commitDb((prev) => {
        const res = applyBulkDeleteById(prev.teachers, teacherIds);
        removed = res.removedCount;
        if (removed === 0) return prev;
        return {
          ...prev,
          teachers: res.nextItems,
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              'Hapus Massal Akun Guru',
              'users',
              `Menghapus ${removed} akun guru terpilih dari database.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
      return removed;
    },
    [commitDb, session]
  );

  const upsertStudent = useCallback(
    (student: Omit<StudentRecord, 'id'> & { id?: string }) => {
      const cleanNisn = student.nisn.trim();
      const duplicate = db.students.find(
        (s) => s.nisn === cleanNisn && s.id !== student.id
      );
      if (duplicate) {
        return { ok: false, error: `NISN ${cleanNisn} sudah terdaftar untuk ${duplicate.name}.` };
      }
      const isExisting = student.id ? db.students.some((s) => s.id === student.id) : false;
      if (!isExisting) {
        const limitCheck = checkStudentAdditionAllowed({
          isPro: isProActive,
          currentCount: db.students.length,
          addingCount: 1,
          proQuota: school?.maxStudents,
          regularLimits,
        });
        if (!limitCheck.allowed) {
          return { ok: false, error: limitCheck.reason };
        }
      }
      commitDb((prev) => {
        const exists = student.id ? prev.students.some((s) => s.id === student.id) : false;
        const id = student.id || `stu-${Date.now()}`;
        const record: StudentRecord = { ...student, id, nisn: cleanNisn };
        const students = exists
          ? prev.students.map((s) => (s.id === id ? record : s))
          : [...prev.students, record];
        const canGrowClass =
          isProActive || prev.classes.length < regularLimits.maxClasses;
        const classes =
          prev.classes.includes(record.className) || !canGrowClass
            ? prev.classes
            : [...prev.classes, record.className];
        return {
          ...prev,
          students,
          classes,
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              exists ? 'Perbarui Data Siswa' : 'Tambah Data Siswa',
              'users',
              `${record.name} (NISN: ${record.nisn}, Kelas: ${record.className}).`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
      return { ok: true };
    },
    [commitDb, db.students, isProActive, school?.maxStudents, session]
  );

  const importStudentsBatch = useCallback(
    (incoming: Omit<StudentRecord, 'id'>[]) => {
      if (!isProActive) {
        return { added: 0, updated: 0 };
      }
      let added = 0;
      let updated = 0;
      commitDb((prev) => {
        const byNisn = new Map<string, StudentRecord>(
          prev.students.map((s) => [s.nisn, s])
        );
        const classSet = new Set(prev.classes);

        incoming.forEach((row, idx) => {
          const existing = byNisn.get(row.nisn);
          classSet.add(row.className);
          if (existing) {
            updated += 1;
            byNisn.set(row.nisn, { ...existing, ...row });
          } else {
            added += 1;
            byNisn.set(row.nisn, {
              ...row,
              id: `stu-csv-${Date.now()}-${idx}`,
            });
          }
        });

        return {
          ...prev,
          students: Array.from(byNisn.values()),
          classes: Array.from(classSet),
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              'Import Massal Siswa CSV',
              'users',
              `Berhasil mengimpor ${added} siswa baru dan memperbarui ${updated} siswa.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
      return { added, updated };
    },
    [commitDb, isProActive, session]
  );

  const toggleStudentActive = useCallback(
    (studentId: string, blockReason?: string) => {
      commitDb((prev) => {
        const target = prev.students.find((s) => s.id === studentId);
        if (!target) return prev;
        const nextActive = !target.active;
        return {
          ...prev,
          students: prev.students.map((s) =>
            s.id === studentId
              ? {
                  ...s,
                  active: nextActive,
                  blockReason: nextActive ? undefined : blockReason || 'Diblokir oleh Administrator',
                }
              : s
          ),
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              nextActive ? 'Aktifkan Akses Siswa' : 'Blokir Akses Siswa',
              'users',
              `Siswa ${target.name} (${target.nisn}) ${
                nextActive ? 'diaktifkan kembali' : `dinonaktifkan (${blockReason || 'Administrasi'})`
              }.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
    },
    [commitDb, session]
  );

  const bulkSetStudentsActive = useCallback(
    (studentIds: string[], active: boolean, blockReason?: string) => {
      if (studentIds.length === 0) return 0;
      let affected = 0;
      commitDb((prev) => {
        const res = applyBulkUserStatus(
          prev.students,
          studentIds,
          active,
          blockReason || 'Diblokir massal oleh Administrator'
        );
        affected = res.affectedCount;
        if (affected === 0) return prev;
        return {
          ...prev,
          students: res.nextItems,
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              active ? 'Aktifkan Massal Akses Siswa' : 'Blokir Massal Akses Siswa',
              'users',
              `${affected} siswa ${
                active ? 'diaktifkan kembali' : `diblokir massal (${blockReason || 'Administrasi'})`
              }.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
      return affected;
    },
    [commitDb, session]
  );

  const deleteStudent = useCallback(
    (studentId: string) => {
      commitDb((prev) => {
        const target = prev.students.find((s) => s.id === studentId);
        return {
          ...prev,
          students: prev.students.filter((s) => s.id !== studentId),
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              'Hapus Data Siswa',
              'users',
              `Siswa ${target?.name || studentId} dihapus dari database.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
    },
    [commitDb, session]
  );

  const bulkDeleteStudents = useCallback(
    (studentIds: string[]) => {
      if (studentIds.length === 0) return 0;
      let removed = 0;
      commitDb((prev) => {
        const res = applyBulkDeleteById(prev.students, studentIds);
        removed = res.removedCount;
        if (removed === 0) return prev;
        return {
          ...prev,
          students: res.nextItems,
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              'Hapus Massal Data Siswa',
              'users',
              `Menghapus ${removed} data siswa terpilih dari database.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
      return removed;
    },
    [commitDb, session]
  );

  const addClassRoom = useCallback(
    (className: string) => {
      const clean = className.trim().toUpperCase();
      if (!clean) return { ok: false, error: 'Nama kelas tidak boleh kosong.' };
      if (db.classes.includes(clean)) {
        return { ok: false, error: `Kelas "${clean}" sudah ada.` };
      }
      const classLimit = checkClassAdditionAllowed({
        isPro: isProActive,
        currentCount: db.classes.length,
        addingCount: 1,
        regularLimits,
      });
      if (!classLimit.allowed) {
        return { ok: false, error: classLimit.reason };
      }
      commitDb((prev) => ({
        ...prev,
        classes: [...prev.classes, clean],
        auditLogs: [
          makeAudit('admin', session?.name || 'Admin Sekolah', 'Tambah Kelas', 'users', `Kelas ${clean} ditambahkan.`),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));
      return { ok: true };
    },
    [commitDb, db.classes, isProActive, regularLimits, session]
  );

  const addClassRoomsBatch = useCallback(
    (rawInput: string) => {
      const { toAdd, duplicates } = parseBulkClassNames(rawInput, dbRef.current.classes);
      if (toAdd.length === 0) {
        return {
          added: [],
          duplicates,
          error:
            duplicates.length > 0
              ? `Semua kelas yang dimasukkan sudah terdaftar (${duplicates.join(', ')}).`
              : 'Masukkan minimal satu nama kelas.',
        };
      }
      const classLimit = checkClassAdditionAllowed({
        isPro: isProActive,
        currentCount: dbRef.current.classes.length,
        addingCount: toAdd.length,
        regularLimits,
      });
      if (!classLimit.allowed) {
        return {
          added: [],
          duplicates,
          error: classLimit.reason,
        };
      }
      commitDb((prev) => {
        const merged = parseBulkClassNames(rawInput, prev.classes);
        if (merged.toAdd.length === 0) return prev;
        return {
          ...prev,
          classes: [...prev.classes, ...merged.toAdd],
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              merged.toAdd.length > 1 ? 'Tambah Banyak Kelas Sekaligus' : 'Tambah Kelas',
              'users',
              `Menambahkan ${merged.toAdd.length} kelas baru: ${merged.toAdd.join(', ')}.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
      return { added: toAdd, duplicates };
    },
    [commitDb, isProActive, session]
  );

  const deleteClassRoom = useCallback(
    (className: string) => {
      commitDb((prev) => ({
        ...prev,
        classes: prev.classes.filter((c) => c !== className),
        auditLogs: [
          makeAudit('admin', session?.name || 'Admin Sekolah', 'Hapus Kelas', 'users', `Kelas ${className} dihapus.`),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));
    },
    [commitDb, session]
  );

  const bulkDeleteClassRooms = useCallback(
    (classNames: string[]) => {
      if (classNames.length === 0) return 0;
      const nameSet = new Set(classNames);
      let removed = 0;
      commitDb((prev) => {
        const nextClasses = prev.classes.filter((c) => !nameSet.has(c));
        removed = prev.classes.length - nextClasses.length;
        if (removed === 0) return prev;
        return {
          ...prev,
          classes: nextClasses,
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              'Hapus Massal Daftar Kelas',
              'users',
              `Menghapus ${removed} kelas terpilih (${classNames.join(', ')}).`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
      return removed;
    },
    [commitDb, session]
  );

  const exportDatabaseJSON = useCallback(() => {
    return JSON.stringify(db, null, 2);
  }, [db]);

  const importDatabaseJSON = useCallback(
    (jsonStr: string) => {
      try {
        const parsed = JSON.parse(jsonStr) as Partial<CBTDatabase>;
        if (!parsed || typeof parsed !== 'object' || !parsed.school) {
          return { ok: false, error: 'Struktur file JSON backup tidak valid.' };
        }
        const normalized = normalizeDB(parsed);
        commitDb(() => ({
          ...normalized,
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              'Restore Database JSON',
              'system',
              `Berhasil memulihkan database (${normalized.students.length} siswa, ${normalized.packages.length} paket, ${normalized.questions.length} soal).`
            ),
            ...normalized.auditLogs,
          ].slice(0, 200),
        }));
        return { ok: true };
      } catch {
        return { ok: false, error: 'File JSON tidak dapat dibaca. Pastikan format JSON valid.' };
      }
    },
    [commitDb, session]
  );

  const resetAllData = useCallback(() => {
    const fresh = buildTenantSeed(school, externalAdminSession);
    try {
      localStorage.removeItem(tenantKeys.answersBackupKey);
    } catch {
      // ignore
    }
    commitDb(() => fresh);
    emitLiveEvent({
      kind: 'attempts_cleared',
      clearedAt: new Date().toISOString(),
    });
  }, [commitDb, emitLiveEvent, externalAdminSession, school, tenantKeys.answersBackupKey]);

  const deleteSelectedData = useCallback(
    (options: SelectiveDeleteOptions) => {
      let deletedCategories: string[] = [];
      const clearedAtIso = new Date().toISOString();
      commitDb((prev) => {
        const res = applySelectiveDelete(prev, options);
        deletedCategories = res.deletedCategories;
        if (deletedCategories.length === 0) return prev;
        let nextResetMap = prev.attemptResetMap;
        if (options.attempts) {
          const mapPatch: Record<string, string> = {};
          for (const att of prev.attempts) {
            clearBackedUpAttemptAnswers(att, tenantKeys.answersBackupKey);
            mapPatch[getAttemptCompositeKey(att)] = clearedAtIso;
          }
          nextResetMap = mergeAttemptResetMaps(prev.attemptResetMap, mapPatch);
        }
        return {
          ...res.nextDb,
          attemptResetMap: nextResetMap,
          auditLogs: options.auditLogs
            ? []
            : [
                makeAudit(
                  'admin',
                  session?.name || 'Admin Sekolah',
                  'Hapus Data Terpilih',
                  'system',
                  `Menghapus kategori: ${deletedCategories.join(', ')}.`
                ),
                ...res.nextDb.auditLogs,
              ].slice(0, 200),
        };
      });
      if (options.attempts) {
        try {
          localStorage.removeItem(tenantKeys.answersBackupKey);
        } catch {
          // ignore
        }
        emitLiveEvent({
          kind: 'attempts_cleared',
          clearedAt: clearedAtIso,
        });
      }
      return { deletedCategories };
    },
    [commitDb, emitLiveEvent, session, tenantKeys.answersBackupKey]
  );

  const deleteViolationLogs = useCallback(
    (options: { ids?: string[]; keepLatest?: number; clearAll?: boolean }) => {
      let removed = 0;
      commitDb((prev) => {
        let nextViolations = prev.violations;
        if (options.clearAll) {
          nextViolations = [];
        } else if (typeof options.keepLatest === 'number' && options.keepLatest >= 0) {
          nextViolations = [...prev.violations]
            .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))
            .slice(0, options.keepLatest);
        } else if (options.ids && options.ids.length > 0) {
          const idSet = new Set(options.ids);
          nextViolations = prev.violations.filter((v) => !idSet.has(v.id));
        }
        removed = prev.violations.length - nextViolations.length;
        if (removed <= 0) return prev;
        return {
          ...prev,
          violations: nextViolations,
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              'Hapus Log Pelanggaran',
              'violation',
              options.clearAll
                ? `Menghapus seluruh ${removed} catatan pelanggaran.`
                : typeof options.keepLatest === 'number'
                  ? `Memangkas ${removed} log pelanggaran lama (menyisakan ${nextViolations.length} terbaru).`
                  : `Menghapus ${removed} catatan pelanggaran terpilih.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
      return removed;
    },
    [commitDb, session]
  );

  const deleteAuditLogs = useCallback(
    (options: { ids?: string[]; keepLatest?: number; clearAll?: boolean }) => {
      let removed = 0;
      commitDb((prev) => {
        let nextLogs = prev.auditLogs;
        if (options.clearAll) {
          nextLogs = [];
        } else if (typeof options.keepLatest === 'number' && options.keepLatest >= 0) {
          nextLogs = [...prev.auditLogs]
            .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))
            .slice(0, options.keepLatest);
        } else if (options.ids && options.ids.length > 0) {
          const idSet = new Set(options.ids);
          nextLogs = prev.auditLogs.filter((l) => !idSet.has(l.id));
        }
        removed = prev.auditLogs.length - nextLogs.length;
        if (removed <= 0) return prev;
        return {
          ...prev,
          auditLogs: nextLogs,
        };
      });
      return removed;
    },
    [commitDb]
  );

  const upsertExamPackage = useCallback(
    (pkg: Omit<ExamPackage, 'id' | 'createdAt'> & { id?: string }) => {
      const candidateId = normalizePackageId(pkg.id) || `pkg-${Date.now()}`;
      let savedId = '';
      commitDb((prev) => {
        const exists = prev.packages.some((p) => p.id === candidateId);
        const existing = prev.packages.find((p) => p.id === candidateId);
        if (!exists) {
          const schedCheck = checkTeacherScheduleAllowed({
            isPro: isProActive,
            teacherId: pkg.teacherId,
            packages: prev.packages,
            editingPackageId: pkg.id,
            regularLimits,
          });
          if (!schedCheck.allowed) {
            return prev;
          }
        }
        savedId = candidateId;
        const now = new Date().toISOString();
        const nextPkg: ExamPackage = {
          ...pkg,
          id: candidateId,
          token: pkg.token.trim().toUpperCase(),
          allowIndependentAccess:
            pkg.allowIndependentAccess !== undefined
              ? pkg.allowIndependentAccess
              : existing?.allowIndependentAccess ?? pkg.isPublished,
          teacherActivatedAt: pkg.isPublished
            ? existing?.teacherActivatedAt || now
            : existing?.teacherActivatedAt,
          createdAt: existing?.createdAt || now,
        };
        const packages = exists
          ? prev.packages.map((p) => (p.id === candidateId ? nextPkg : p))
          : [nextPkg, ...prev.packages];
        return {
          ...prev,
          packages,
          auditLogs: [
            makeAudit(
              'teacher',
              session?.name || 'Guru',
              exists ? 'Perbarui Paket Ujian' : 'Buat Paket Ujian Baru',
              'exam',
              `Paket "${nextPkg.title}" (${nextPkg.subject}, ${nextPkg.category}, Token: ${nextPkg.token}, Status: ${nextPkg.isPublished ? 'Aktif' : 'Nonaktif'}).`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
      return savedId;
    },
    [commitDb, isProActive, session]
  );

  const importExamSchedulesBatch = useCallback(
    (rows: ParsedExamScheduleRow[]) => {
      let added = 0;
      let updated = 0;
      let newClassesAdded = 0;
      if (rows.length === 0 || !isProActive) return { added, updated, newClassesAdded };

      commitDb((prev) => {
        const now = new Date().toISOString();
        const packagesByToken = new Map<string, ExamPackage>(
          prev.packages.map((p) => [p.token.trim().toUpperCase(), p])
        );
        const nextPackages = [...prev.packages];
        const classSet = new Set(prev.classes.map((c) => c.trim().toUpperCase()));
        const nextClasses = [...prev.classes];

        rows.forEach((row, idx) => {
          const normalizedToken = row.token.trim().toUpperCase();
          row.targetClasses.forEach((cls) => {
            const upper = cls.trim().toUpperCase();
            if (upper && !classSet.has(upper)) {
              classSet.add(upper);
              nextClasses.push(upper);
              newClassesAdded += 1;
            }
          });

          const existing = packagesByToken.get(normalizedToken);
          if (existing) {
            updated += 1;
            const updatedPkg: ExamPackage = {
              ...existing,
              title: row.title,
              subject: row.subject,
              category: row.category,
              targetClasses:
                row.targetClasses.length > 0
                  ? row.targetClasses
                  : existing.targetClasses,
              teacherId: row.teacherId || existing.teacherId,
              durationMinutes: row.durationMinutes,
              minSubmitMinutes: row.minSubmitMinutes,
              kkm: row.kkm,
              isPublished: row.isPublished,
              allowIndependentAccess: row.isPublished
                ? true
                : existing.allowIndependentAccess,
              scheduledDate: row.scheduledDate || existing.scheduledDate,
              scheduledStartTime:
                row.scheduledStartTime || existing.scheduledStartTime,
              scheduledEndTime:
                row.scheduledEndTime || existing.scheduledEndTime,
              sessionName: row.sessionName || existing.sessionName,
            };
            const existingIdx = nextPackages.findIndex((p) => p.id === existing.id);
            if (existingIdx >= 0) {
              nextPackages[existingIdx] = updatedPkg;
            }
            packagesByToken.set(normalizedToken, updatedPkg);
          } else {
            added += 1;
            const createdPkg: ExamPackage = {
              id: `pkg-sched-${Date.now()}-${idx}`,
              teacherId: row.teacherId,
              title: row.title,
              subject: row.subject,
              targetClasses: row.targetClasses,
              category: row.category,
              durationMinutes: row.durationMinutes,
              minSubmitMinutes: row.minSubmitMinutes,
              kkm: row.kkm,
              token: normalizedToken,
              shuffleQuestions: true,
              shuffleOptions: true,
              isPublished: row.isPublished,
              allowIndependentAccess: row.isPublished,
              teacherActivatedAt: row.isPublished ? now : undefined,
              scheduledDate: row.scheduledDate || undefined,
              scheduledStartTime: row.scheduledStartTime || undefined,
              scheduledEndTime: row.scheduledEndTime || undefined,
              sessionName: row.sessionName || undefined,
              createdAt: now,
            };
            nextPackages.unshift(createdPkg);
            packagesByToken.set(normalizedToken, createdPkg);
          }
        });

        return {
          ...prev,
          classes: nextClasses,
          packages: nextPackages,
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              'Impor Jadwal Ujian Massal',
              'exam',
              `Berhasil mengimpor ${rows.length} jadwal ujian (${added} sesi baru, ${updated} diperbarui${newClassesAdded > 0 ? `, ${newClassesAdded} kelas baru` : ''}).`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });

      return { added, updated, newClassesAdded };
    },
    [commitDb, session]
  );

  const togglePackagePublished = useCallback(
    (packageId: string) => {
      commitDb((prev) => {
        const target = prev.packages.find((p) => p.id === packageId);
        if (!target) return prev;
        const nextPublished = !target.isPublished;
        const now = new Date().toISOString();
        return {
          ...prev,
          packages: prev.packages.map((p) =>
            p.id === packageId
              ? {
                  ...p,
                  isPublished: nextPublished,
                  allowIndependentAccess: nextPublished
                    ? true
                    : p.allowIndependentAccess,
                  teacherActivatedAt: nextPublished ? now : p.teacherActivatedAt,
                }
              : p
          ),
          auditLogs: [
            makeAudit(
              session?.role === 'admin' ? 'admin' : 'teacher',
              session?.name || (session?.role === 'admin' ? 'Admin Sekolah' : 'Guru'),
              nextPublished ? 'Aktifkan Paket Soal' : 'Nonaktifkan Paket Soal',
              'exam',
              `${session?.role === 'admin' ? 'Admin Sekolah' : 'Guru'} ${nextPublished ? 'mengaktifkan' : 'menonaktifkan'} paket "${target.title}" (${target.category}, Token: ${target.token}).`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
    },
    [commitDb, session]
  );

  const deleteExamPackage = useCallback(
    (packageId: string) => {
      commitDb((prev) => {
        const target = prev.packages.find((p) => p.id === packageId);
        return {
          ...prev,
          packages: prev.packages.filter((p) => p.id !== packageId),
          questions: prev.questions.filter((q) => q.packageId !== packageId),
          auditLogs: [
            makeAudit(
              session?.role === 'admin' ? 'admin' : 'teacher',
              session?.name || (session?.role === 'admin' ? 'Admin Sekolah' : 'Guru'),
              'Hapus Jadwal / Paket Ujian',
              'exam',
              `Paket "${target?.title || packageId}" beserta butir soalnya dihapus.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
    },
    [commitDb, session]
  );

  const upsertQuestion = useCallback(
    (
      q: Omit<Question, 'id'> & { id?: string },
      options?: { autoBalancePoints?: boolean }
    ) => {
      commitDb((prev) => {
        const id = q.id || `q-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        const exists = prev.questions.some((item) => item.id === id);
        const nextQ: Question = {
          ...q,
          id,
          packageId: normalizePackageId(q.packageId),
        };
        let questions = exists
          ? prev.questions.map((item) => (item.id === id ? nextQ : item))
          : [...prev.questions, nextQ];
        if (options?.autoBalancePoints) {
          questions = autoDistributePackagePoints(questions, nextQ.packageId, 100);
        }
        return {
          ...prev,
          questions,
        };
      });
    },
    [commitDb]
  );

  const deleteQuestion = useCallback(
    (questionId: string, options?: { autoBalancePoints?: boolean }) => {
      commitDb((prev) => {
        const removed = prev.questions.find((q) => q.id === questionId);
        let questions = prev.questions.filter((q) => q.id !== questionId);
        if (options?.autoBalancePoints && removed) {
          questions = autoDistributePackagePoints(questions, removed.packageId, 100);
        }
        return {
          ...prev,
          questions,
        };
      });
    },
    [commitDb]
  );

  const autoBalancePackagePoints = useCallback(
    (packageId: string, targetTotal = 100) => {
      commitDb((prev) => {
        const nextQuestions = autoDistributePackagePoints(
          prev.questions,
          packageId,
          targetTotal
        );
        return {
          ...prev,
          questions: nextQuestions,
          auditLogs: [
            makeAudit(
              'teacher',
              session?.name || 'Guru',
              'Bagi Poin Soal Otomatis',
              'exam',
              `Membagi bobot poin seluruh soal pada paket secara otomatis ke total ${targetTotal} poin.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
    },
    [commitDb, session]
  );

  const updateSpreadsheetSyncConfig = useCallback(
    (config: SpreadsheetSyncConfig) => {
      commitDb(
        (prev) => ({
          ...prev,
          spreadsheetSync: {
            ...prev.spreadsheetSync,
            ...config,
            webAppUrl: config.webAppUrl.trim(),
            spreadsheetUrl: config.spreadsheetUrl.trim(),
            syncSecret: config.syncSecret.trim(),
          },
          auditLogs: [
            makeAudit(
              'admin',
              session?.name || 'Admin Sekolah',
              'Perbarui Pengaturan Database Spreadsheet',
              'system',
              `Sinkronisasi otomatis: ${config.enabled ? 'Aktif' : 'Nonaktif'} · Auto-Push: ${
                config.autoPushOnChange ? 'ON' : 'OFF'
              } · Auto-Pull: ${config.autoPullOnLoad ? 'ON' : 'OFF'}.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        }),
        { triggerAutoSync: false }
      );
      const activeUser = firebaseUserRef.current;
      if (activeUser && activeUser.emailVerified) {
        void saveCbtSnapshotToFirestore(activeUser, dbRef.current).catch(() => {
          // Structured error logged in firestoreSyncService
        });
      }
    },
    [commitDb, session]
  );

  const callAppsScriptApi = useCallback(
    async <T extends { ok?: boolean; error?: string }>(params: {
      webAppUrl: string;
      action: 'ping' | 'pull' | 'push';
      secret: string;
      database?: CBTDatabase;
    }): Promise<T> => {
      // Primary path: same-origin server proxy (/api/spreadsheet-sync).
      // Eliminates browser/iframe CORS errors and handles Google Apps Script 302 redirects cleanly.
      try {
        const proxyResp = await fetch('/api/spreadsheet-sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            webAppUrl: params.webAppUrl,
            action: params.action,
            secret: params.secret,
            database: params.database,
          }),
        });

        const contentType = proxyResp.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const data = (await proxyResp.json()) as T;
          if (!data.ok) {
            // If proxy hit Netlify 502/504 gateway or timeout and client has webAppUrl, fall back to direct fetch
            const isTransientGateway =
              proxyResp.status >= 500 && Boolean(params.webAppUrl);
            if (!isTransientGateway) {
              throw new Error(data.error || `HTTP ${proxyResp.status}`);
            }
          } else {
            return data;
          }
        } else {
          // On Netlify or static hosting, non-JSON 404/405/5xx responses (e.g. function cold-start/timeout HTML)
          // should gracefully fall through to direct browser fetch when webAppUrl is known.
          const canFallback =
            Boolean(params.webAppUrl) &&
            (proxyResp.status === 404 ||
              proxyResp.status === 405 ||
              proxyResp.status >= 500);
          if (!canFallback) {
            throw new Error(`HTTP ${proxyResp.status}`);
          }
        }
      } catch (proxyErr) {
        // Re-throw explicit config/auth errors (400/403); fall back to direct fetch on network/timeout errors
        const msg = proxyErr instanceof Error ? proxyErr.message : '';
        const isNetworkOrGateway =
          !msg ||
          msg.includes('Failed to fetch') ||
          msg.includes('NetworkError') ||
          msg.includes('Load failed') ||
          msg.includes('melebihi batas waktu') ||
          /^HTTP 5\d\d/.test(msg);
        if (!isNetworkOrGateway || !params.webAppUrl) {
          throw proxyErr;
        }
      }

      // Static-hosting fallback: direct request to Google Apps Script
      if (!params.webAppUrl) {
        throw new Error(
          'Endpoint /api/spreadsheet-sync tidak tersedia pada hosting statis tanpa URL Web App klien.'
        );
      }
      if (params.action === 'push') {
        const resp = await fetch(params.webAppUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'push',
            secret: params.secret,
            database: params.database,
          }),
          redirect: 'follow',
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = (await resp.json()) as T;
        if (!data.ok) throw new Error(data.error || 'Apps Script gagal menyimpan data.');
        return data;
      }

      const url = new URL(params.webAppUrl);
      url.searchParams.set('action', params.action);
      if (params.secret) {
        url.searchParams.set('secret', params.secret);
      }
      const resp = await fetch(url.toString(), {
        method: 'GET',
        redirect: 'follow',
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as T;
      if (!data.ok) throw new Error(data.error || 'Respons Apps Script menolak koneksi.');
      return data;
    },
    []
  );

  const resolveEffectiveAppsScriptTarget = useCallback((cfg: SpreadsheetSyncConfig) => {
    const trimmedUrl = cfg.webAppUrl.trim();
    if (trimmedUrl) {
      const check = validateAppsScriptUrl(trimmedUrl);
      return {
        ok: check.ok,
        webAppUrl: check.ok ? check.normalizedUrl : '',
        usingServerEnv: false,
        error: check.error,
      };
    }
    if (serverAutoSyncRef.current.serverConfigured) {
      return {
        ok: true,
        webAppUrl: '',
        usingServerEnv: true,
        error: undefined,
      };
    }
    return {
      ok: false,
      webAppUrl: '',
      usingServerEnv: false,
      error: 'URL Web App Google Apps Script belum diisi atau dikonfigurasi di server.',
    };
  }, []);

  const testSpreadsheetConnection = useCallback(
    async (configOverride?: SpreadsheetSyncConfig) => {
      const cfg = configOverride || dbRef.current.spreadsheetSync;
      const target = resolveEffectiveAppsScriptTarget(cfg);
      if (!target.ok) {
        const msg = target.error || 'URL Web App Google Apps Script tidak valid.';
        setSyncRuntime({ status: 'error', message: msg });
        return { ok: false, message: msg };
      }

      setSyncRuntime({ status: 'syncing', message: 'Menguji koneksi Google Apps Script...' });
      try {
        const data = await callAppsScriptApi<{
          ok?: boolean;
          error?: string;
          spreadsheetName?: string;
          spreadsheetUrl?: string;
        }>({
          webAppUrl: target.webAppUrl,
          action: 'ping',
          secret: cfg.syncSecret.trim(),
        });

        const now = new Date().toISOString();
        commitDb(
          (prev) => ({
            ...prev,
            spreadsheetSync: {
              ...prev.spreadsheetSync,
              ...cfg,
              webAppUrl: target.webAppUrl || prev.spreadsheetSync.webAppUrl,
              spreadsheetUrl:
                cfg.spreadsheetUrl.trim() || data.spreadsheetUrl || prev.spreadsheetSync.spreadsheetUrl,
              lastSyncedAt: now,
              lastSyncDirection: 'test',
            },
          }),
          { triggerAutoSync: false }
        );

        const message = data.spreadsheetName
          ? `Terhubung ke Google Spreadsheet "${data.spreadsheetName}".`
          : 'Koneksi ke Google Apps Script berhasil diverifikasi.';
        setSyncRuntime({ status: 'synced', message });
        return {
          ok: true,
          message,
          spreadsheetName: data.spreadsheetName,
          spreadsheetUrl: data.spreadsheetUrl,
        };
      } catch (err) {
        const errMsg =
          err instanceof Error
            ? err.message
            : 'Gagal terhubung ke Google Apps Script.';
        setSyncRuntime({ status: 'error', message: errMsg });
        return { ok: false, message: errMsg };
      }
    },
    [callAppsScriptApi, commitDb, resolveEffectiveAppsScriptTarget]
  );

  const pushDatabaseToSpreadsheet = useCallback(
    async (configOverride?: SpreadsheetSyncConfig) => {
      const cfg = configOverride || dbRef.current.spreadsheetSync;
      const target = resolveEffectiveAppsScriptTarget(cfg);
      if (!target.ok) {
        const msg = target.error || 'URL Web App Google Apps Script tidak valid.';
        setSyncRuntime({ status: 'error', message: msg });
        return { ok: false, message: msg };
      }
      if (syncInFlightRef.current) {
        // Queue push so local changes (e.g. imported students/questions) are never dropped
        pendingPushRef.current = true;
        return { ok: false, message: 'Sinkronisasi lain sedang berlangsung; penyimpanan otomatis dijadwalkan ulang.' };
      }

      syncInFlightRef.current = true;
      pendingPushRef.current = false;
      const pushStartVersion = mutationVersionRef.current;
      setSyncRuntime({ status: 'syncing', message: 'Menyimpan database ke Google Spreadsheet...' });
      try {
        const snapshot: CBTDatabase = {
          ...dbRef.current,
          spreadsheetSync: {
            ...dbRef.current.spreadsheetSync,
            ...cfg,
            webAppUrl: target.webAppUrl || dbRef.current.spreadsheetSync.webAppUrl,
          },
        };
        const data = await callAppsScriptApi<{
          ok?: boolean;
          error?: string;
          spreadsheetName?: string;
          spreadsheetUrl?: string;
          updatedAt?: string;
        }>({
          webAppUrl: target.webAppUrl,
          action: 'push',
          secret: cfg.syncSecret.trim(),
          database: snapshot,
        });

        const syncedAt = data.updatedAt || new Date().toISOString();
        commitDb(
          (prev) => ({
            ...prev,
            spreadsheetSync: {
              ...prev.spreadsheetSync,
              ...cfg,
              webAppUrl: target.webAppUrl || prev.spreadsheetSync.webAppUrl,
              spreadsheetUrl:
                cfg.spreadsheetUrl.trim() || data.spreadsheetUrl || prev.spreadsheetSync.spreadsheetUrl,
              lastSyncedAt: syncedAt,
              lastSyncDirection: 'push',
            },
          }),
          { triggerAutoSync: false }
        );

        if (mutationVersionRef.current === pushStartVersion) {
          hasUnpushedChangesRef.current = false;
          writeUnpushedFlag(false, tenantKeys.unpushedKey);
        } else {
          // More local edits arrived while this push was in flight; queue follow-up push
          pendingPushRef.current = true;
        }

        const msg = data.spreadsheetName
          ? `Database tersimpan otomatis ke Spreadsheet "${data.spreadsheetName}".`
          : 'Database berhasil disimpan ke Google Spreadsheet.';
        setSyncRuntime({ status: 'synced', message: msg });
        return { ok: true, message: msg };
      } catch (err) {
        // Keep unpushed dirty flag true so background pull never overwrites unsaved local imports
        hasUnpushedChangesRef.current = true;
        writeUnpushedFlag(true, tenantKeys.unpushedKey);
        const errMsg =
          err instanceof Error
            ? `Gagal menyimpan ke Spreadsheet: ${err.message}`
            : 'Gagal menyimpan ke Google Spreadsheet.';
        setSyncRuntime({ status: 'error', message: errMsg });
        return { ok: false, message: errMsg };
      } finally {
        syncInFlightRef.current = false;
        if (pendingPushRef.current) {
          const liveCfg = dbRef.current.spreadsheetSync;
          if (
            liveCfg.enabled &&
            liveCfg.autoPushOnChange &&
            resolveEffectiveAppsScriptTarget(liveCfg).ok
          ) {
            window.setTimeout(() => {
              void pushDatabaseToSpreadsheet();
            }, 300);
          }
        }
      }
    },
    [callAppsScriptApi, commitDb, resolveEffectiveAppsScriptTarget]
  );

  const pullDatabaseFromSpreadsheet = useCallback(
    async (
      configOverride?: SpreadsheetSyncConfig,
      options?: { manual?: boolean }
    ) => {
      const isManual = options?.manual === true;
      const cfg = configOverride || dbRef.current.spreadsheetSync;
      const target = resolveEffectiveAppsScriptTarget(cfg);
      if (!target.ok) {
        const msg = target.error || 'URL Web App Google Apps Script tidak valid.';
        setSyncRuntime({ status: 'error', message: msg });
        return { ok: false, message: msg };
      }
      if (syncInFlightRef.current) {
        return { ok: false, message: 'Sinkronisasi lain sedang berlangsung.' };
      }
      if (!isManual && (hasUnpushedChangesRef.current || pendingPushRef.current)) {
        // Protect unpushed local data from being overwritten by a background pull
        if (cfg.enabled && cfg.autoPushOnChange) {
          void pushDatabaseToSpreadsheet(cfg);
        }
        return {
          ok: true,
          message: 'Menunda muat otomatis karena terdapat perubahan lokal yang belum tersinkron.',
        };
      }

      syncInFlightRef.current = true;
      const pullStartVersion = mutationVersionRef.current;
      setSyncRuntime({ status: 'syncing', message: 'Memuat database dari Google Spreadsheet...' });
      try {
        const data = await callAppsScriptApi<{
          ok?: boolean;
          error?: string;
          database?: Partial<CBTDatabase> | null;
          spreadsheetName?: string;
          updatedAt?: string;
        }>({
          webAppUrl: target.webAppUrl,
          action: 'pull',
          secret: cfg.syncSecret.trim(),
        });

        const remoteHasData = Boolean(
          data.database && typeof data.database === 'object' && data.database.school
        );
        if (!remoteHasData || !data.database) {
          const emptyMsg =
            'Spreadsheet terhubung, namun belum ada data database tersimpan di sheet CBT_Master_JSON.';
          setSyncRuntime({ status: 'synced', message: emptyMsg });
          return { ok: true, message: emptyMsg };
        }

        const currentLocal = dbRef.current;
        const localHasData =
          currentLocal.students.length > 0 ||
          currentLocal.questions.length > 0 ||
          currentLocal.packages.length > 0 ||
          currentLocal.teachers.length > 0;

        const guard = shouldApplyRemotePull({
          isManual,
          hasPendingLocalChanges: hasUnpushedChangesRef.current || pendingPushRef.current,
          pullStartedMutationVersion: pullStartVersion,
          currentMutationVersion: mutationVersionRef.current,
          localLastSyncedAt: currentLocal.spreadsheetSync.lastSyncedAt,
          remoteUpdatedAt: data.updatedAt,
          localHasData,
          remoteHasData,
        });

        if (!guard.apply) {
          if (
            guard.reason === 'stale_pull_during_mutation' ||
            guard.reason === 'pending_local_changes'
          ) {
            pendingPushRef.current = true;
          }
          const skipMsg =
            guard.reason === 'remote_not_newer'
              ? 'Data lokal sudah merupakan versi terbaru.'
              : 'Perubahan lokal terbaru dipertahankan agar data yang baru diimpor tidak tertimpa.';
          setSyncRuntime({ status: 'synced', message: skipMsg });
          return { ok: true, message: skipMsg };
        }

        if (!isManual && serverHydrationPromiseRef.current) {
          await serverHydrationPromiseRef.current.catch(() => false);
        }

        const explicitRemoteTs =
          typeof data.updatedAt === 'string' && data.updatedAt.trim()
            ? Date.parse(data.updatedAt)
            : NaN;
        const syncedAt = data.updatedAt || new Date().toISOString();
        if (
          !isManual &&
          serverLastUpdatedAtRef.current > 0 &&
          (!Number.isFinite(explicitRemoteTs) || serverLastUpdatedAtRef.current >= explicitRemoteTs)
        ) {
          const skipServerMsg =
            'Data server sekolah lebih baru dari salinan Spreadsheet; data terbaru dipertahankan.';
          setSyncRuntime({ status: 'synced', message: skipServerMsg });
          return { ok: true, message: skipServerMsg };
        }

        const normalized = normalizeDB(
          data.database,
          buildTenantSeed(school, externalAdminSession),
          tenantKeys.answersBackupKey
        );
        commitDb(
          (prev) => {
            const mergedResetMap = mergeAttemptResetMaps(
              prev.attemptResetMap,
              normalized.attemptResetMap
            );
            // Non-destructive per-package question safeguard on background pull:
            // if a remote package arrives with 0 questions while local already has questions
            // for that exact packageId, keep those local questions so students never see 0 soal.
            let preservedQuestions = normalized.questions;
            if (!isManual && prev.questions.length > 0) {
              const normalizedPkgIds = new Set(
                normalized.packages.map((p) => normalizePackageId(p.id))
              );
              const extraFromPrev: Question[] = [];
              for (const pkgId of normalizedPkgIds) {
                const remoteCount = normalized.questions.filter(
                  (q) => normalizePackageId(q.packageId) === pkgId
                ).length;
                if (remoteCount === 0) {
                  const localForPkg = prev.questions.filter(
                    (q) => normalizePackageId(q.packageId) === pkgId
                  );
                  if (localForPkg.length > 0) {
                    extraFromPrev.push(...localForPkg);
                  }
                }
              }
              if (extraFromPrev.length > 0) {
                preservedQuestions = [...normalized.questions, ...extraFromPrev];
              }
            }
            return {
              ...normalized,
              questions: preservedQuestions,
              attemptResetMap: mergedResetMap,
              attempts: isManual
                ? normalized.attempts.filter(
                    (a) => !isAttemptSupersededByReset(a, mergedResetMap)
                  )
                : mergeExamAttempts(
                    prev.attempts,
                    normalized.attempts,
                    normalized.security.maxViolationTolerance,
                    mergedResetMap
                  ),
              violations: isManual
                ? normalized.violations
                : mergeLiveViolations(prev.violations, normalized.violations),
              toiletRequests: isManual
                ? normalized.toiletRequests
                : mergeLiveToiletRequests(
                    prev.toiletRequests,
                    normalized.toiletRequests
                  ),
              spreadsheetSync: {
                ...normalized.spreadsheetSync,
                ...cfg,
                webAppUrl: target.webAppUrl || normalized.spreadsheetSync.webAppUrl,
                lastSyncedAt: syncedAt,
                lastSyncDirection: 'pull',
              },
            };
          },
          { triggerAutoSync: false }
        );
        hasUnpushedChangesRef.current = false;
        writeUnpushedFlag(false, tenantKeys.unpushedKey);

        const msg = `Database berhasil dimuat dari Spreadsheet (${normalized.students.length} siswa, ${normalized.packages.length} paket, ${normalized.questions.length} soal).`;
        setSyncRuntime({ status: 'synced', message: msg });
        return { ok: true, message: msg };
      } catch (err) {
        const errMsg =
          err instanceof Error
            ? `Gagal memuat dari Spreadsheet: ${err.message}`
            : 'Gagal memuat data dari Google Spreadsheet.';
        setSyncRuntime({ status: 'error', message: errMsg });
        return { ok: false, message: errMsg };
      } finally {
        syncInFlightRef.current = false;
        if (pendingPushRef.current) {
          const liveCfg = dbRef.current.spreadsheetSync;
          if (
            liveCfg.enabled &&
            liveCfg.autoPushOnChange &&
            resolveEffectiveAppsScriptTarget(liveCfg).ok
          ) {
            window.setTimeout(() => {
              void pushDatabaseToSpreadsheet();
            }, 300);
          }
        }
      }
    },
    [callAppsScriptApi, commitDb, pushDatabaseToSpreadsheet, resolveEffectiveAppsScriptTarget, tenantKeys.unpushedKey]
  );

  // Automatic Detection of Netlify / Server Environment Auto-Sync Config + Initial Pull/Push
  const startupPullDoneRef = useRef(false);
  useEffect(() => {
    if (!isDefaultTenant) return;
    if (startupPullDoneRef.current) return;
    startupPullDoneRef.current = true;

    let cancelled = false;
    const bootstrapAutoSync = async () => {
      let detectedServerStatus: ServerAutoSyncStatus | null = null;
      try {
        const resp = await fetch('/api/auto-sync-status', {
          method: 'GET',
          headers: { Accept: 'application/json' },
        });
        const contentType = resp.headers.get('content-type') || '';
        if (resp.ok && contentType.includes('application/json')) {
          const json = (await resp.json()) as Partial<ServerAutoSyncStatus> & { ok?: boolean };
          if (json.ok) {
            detectedServerStatus = {
              serverConfigured: Boolean(json.serverConfigured),
              hasWebAppUrl: Boolean(json.hasWebAppUrl),
              hasSecret: Boolean(json.hasSecret),
              spreadsheetUrl: String(json.spreadsheetUrl || ''),
              spreadsheetId: String(json.spreadsheetId || ''),
            };
          }
        }
      } catch {
        // Pure static hosting without function endpoint; continue with client env / local config
      }

      if (cancelled) return;

      if (detectedServerStatus) {
        serverAutoSyncRef.current = detectedServerStatus;
        setServerAutoSyncStatus(detectedServerStatus);

        if (detectedServerStatus.serverConfigured) {
          const envDefaults = resolveAutoSyncDefaults();
          const merged = mergeSpreadsheetSyncWithDefaults(
            dbRef.current.spreadsheetSync,
            envDefaults,
            detectedServerStatus
          );
          commitDb(
            (prev) => ({
              ...prev,
              spreadsheetSync: {
                ...prev.spreadsheetSync,
                ...merged,
              },
            }),
            { triggerAutoSync: false }
          );
        }
      }

      const cfg = dbRef.current.spreadsheetSync;
      const target = resolveEffectiveAppsScriptTarget(cfg);
      if (!cfg.enabled || !target.ok) return;

      if (hasUnpushedChangesRef.current && cfg.autoPushOnChange) {
        void pushDatabaseToSpreadsheet(cfg);
      } else if (cfg.autoPullOnLoad) {
        void pullDatabaseFromSpreadsheet(cfg, { manual: false });
      }
    };

    void bootstrapAutoSync();
    return () => {
      cancelled = true;
    };
  }, [
    commitDb,
    pullDatabaseFromSpreadsheet,
    pushDatabaseToSpreadsheet,
    resolveEffectiveAppsScriptTarget,
  ]);

  // Automatic Debounced Push to Google Apps Script / Spreadsheet whenever local database changes
  useEffect(() => {
    if (mutationVersion === 0) return;
    const cfg = dbRef.current.spreadsheetSync;
    if (!cfg.enabled || !cfg.autoPushOnChange || !resolveEffectiveAppsScriptTarget(cfg).ok) {
      return;
    }
    const timer = window.setTimeout(() => {
      void pushDatabaseToSpreadsheet();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [mutationVersion, pushDatabaseToSpreadsheet, resolveEffectiveAppsScriptTarget]);

  // Automatic Reconnect Sync: flush offline queued student answers/submissions when internet returns
  useEffect(() => {
    const handleReconnectSync = () => {
      const queue = readOfflineSyncQueue();
      if (
        queue.pendingAnswerUpdates > 0 ||
        queue.pendingSubmissions.length > 0 ||
        hasUnpushedChangesRef.current
      ) {
        clearOfflineSyncQueue();
        mutationVersionRef.current += 1;
        setMutationVersion(mutationVersionRef.current);
        const cfg = dbRef.current.spreadsheetSync;
        if (cfg.enabled && resolveEffectiveAppsScriptTarget(cfg).ok) {
          void pushDatabaseToSpreadsheet(cfg);
        }
      }
    };
    window.addEventListener('online', handleReconnectSync);
    return () => window.removeEventListener('online', handleReconnectSync);
  }, [pushDatabaseToSpreadsheet, resolveEffectiveAppsScriptTarget]);

  // Optional Periodic Background Pull:
  // - Admin/Teacher: runs on configured interval (>= 30s)
  // - Student: skipped during active exam, EXCEPT when student's attempt is locked so teacher unlocks arrive automatically!
  const hasLockedStudentAttempt =
    session?.role === 'student' &&
    db.attempts.some(
      (a) =>
        (a.studentId === session.userId ||
          (session.nisn && a.studentNisn === session.nisn)) &&
        isAttemptViolationLocked(a, db.security.maxViolationTolerance)
    );

  useEffect(() => {
    const cfg = db.spreadsheetSync;
    const targetOk = resolveEffectiveAppsScriptTarget(cfg).ok;
    if (!cfg.enabled || !targetOk) return;

    if (session?.role === 'student' && !hasLockedStudentAttempt) {
      return;
    }

    const isStaffPortal =
      session?.role === 'admin' ||
      session?.role === 'teacher' ||
      session?.role === 'proctor';
    const intervalSeconds = hasLockedStudentAttempt
      ? 8
      : isStaffPortal
      ? Math.max(8, Math.min(cfg.autoPullIntervalSeconds || 60, 10))
      : cfg.autoPullIntervalSeconds;
    if (intervalSeconds < 8) {
      return;
    }

    const interval = window.setInterval(() => {
      if (
        !syncInFlightRef.current &&
        !hasUnpushedChangesRef.current &&
        !pendingPushRef.current
      ) {
        void pullDatabaseFromSpreadsheet(undefined, { manual: false });
      }
    }, intervalSeconds * 1000);
    return () => window.clearInterval(interval);
  }, [
    db.spreadsheetSync.enabled,
    db.spreadsheetSync.autoPullIntervalSeconds,
    db.spreadsheetSync.webAppUrl,
    serverAutoSyncStatus.serverConfigured,
    pullDatabaseFromSpreadsheet,
    resolveEffectiveAppsScriptTarget,
    session?.role,
    hasLockedStudentAttempt,
  ]);

  // Automatic Zero-Sign-In Shared Device Connection via Public School Portal (default school only)
  useEffect(() => {
    if (!isDefaultTenant) return;
    const unsubPortal = subscribeToPublicSchoolPortal(
      (portal) => {
        if (!portal) return;

        setFirestoreAutoSync((prev) => ({
          ...prev,
          connected: true,
          mode: firebaseUserRef.current ? 'admin' : 'shared',
          status: prev.status === 'syncing' ? 'syncing' : 'synced',
          lastSyncedAt: portal.updatedAtLabel || prev.lastSyncedAt || new Date().toLocaleString('id-ID'),
          portalSummary: portal,
        }));

        // Hydrate shared school identity, classes, and Apps Script / Spreadsheet URLs without requiring sign-in
        const local = dbRef.current;
        const remoteAppsScript = portal.appsScriptWebAppUrl.trim();
        const remoteSheetUrl = portal.spreadsheetUrl.trim();
        const validRemoteAppsScript = validateAppsScriptUrl(remoteAppsScript).ok;
        const localWebAppUrl = local.spreadsheetSync.webAppUrl.trim();
        const needsUrlHydration =
          (validRemoteAppsScript &&
            (!localWebAppUrl ||
              !local.spreadsheetSync.enabled ||
              (!hasUnpushedChangesRef.current && localWebAppUrl !== remoteAppsScript))) ||
          (Boolean(remoteSheetUrl) &&
            (!local.spreadsheetSync.spreadsheetUrl.trim() ||
              (!hasUnpushedChangesRef.current &&
                local.spreadsheetSync.spreadsheetUrl.trim() !== remoteSheetUrl)));
        const needsSchoolHydration =
          !hasUnpushedChangesRef.current &&
          local.students.length === 0 &&
          (Boolean(portal.schoolName) || (portal.classes && portal.classes.length > 0));

        const nextSyncCfg: SpreadsheetSyncConfig = {
          ...local.spreadsheetSync,
          enabled: local.spreadsheetSync.enabled || validRemoteAppsScript,
          autoPushOnChange: validRemoteAppsScript ? true : local.spreadsheetSync.autoPushOnChange,
          autoPullOnLoad: validRemoteAppsScript ? true : local.spreadsheetSync.autoPullOnLoad,
          webAppUrl:
            validRemoteAppsScript &&
            (!localWebAppUrl || !hasUnpushedChangesRef.current)
              ? remoteAppsScript
              : localWebAppUrl,
          spreadsheetUrl:
            remoteSheetUrl &&
            (!local.spreadsheetSync.spreadsheetUrl.trim() || !hasUnpushedChangesRef.current)
              ? remoteSheetUrl
              : local.spreadsheetSync.spreadsheetUrl.trim(),
        };

        if (needsUrlHydration || needsSchoolHydration) {
          commitDb(
            (prev) => {
              const mergedClasses = new Set(prev.classes);
              (portal.classes || []).forEach((c) => mergedClasses.add(c));
              return {
                ...prev,
                school: needsSchoolHydration
                  ? {
                      ...prev.school,
                      schoolName: portal.schoolName || prev.school.schoolName,
                      academicYear: portal.academicYear || prev.school.academicYear,
                      announcementTitle: portal.announcementTitle ?? prev.school.announcementTitle,
                      announcementText: portal.announcementText ?? prev.school.announcementText,
                      announcementActive:
                        typeof portal.announcementActive === 'boolean'
                          ? portal.announcementActive
                          : prev.school.announcementActive,
                    }
                  : prev.school,
                theme:
                  needsSchoolHydration && portal.themeMode && portal.themeAccent
                    ? { mode: portal.themeMode, accent: portal.themeAccent }
                    : prev.theme,
                classes: Array.from(mergedClasses),
                spreadsheetSync: nextSyncCfg,
              };
            },
            { triggerAutoSync: false }
          );
        }

        // Automatically pull full database on Netlify boot once portal URL is available (no Google login needed)
        const shouldAutoPullFromPortal =
          !portalInitialPullDoneRef.current &&
          nextSyncCfg.enabled &&
          nextSyncCfg.autoPullOnLoad &&
          validRemoteAppsScript &&
          !hasUnpushedChangesRef.current &&
          !syncInFlightRef.current;

        if (shouldAutoPullFromPortal) {
          portalInitialPullDoneRef.current = true;
          void pullDatabaseFromSpreadsheet(nextSyncCfg, { manual: false });
        }
      },
      () => {
        // Keep silent if portal doc hasn't been published yet
      }
    );
    return unsubPortal;
  }, [commitDb, pullDatabaseFromSpreadsheet]);

  // Automatic Firebase Firestore Connection, Cross-Device Config Hydration & Auto-Push (Authenticated Admin)
  useEffect(() => {
    let unsubSnapshot: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(firebaseAuth, (user) => {
      if (unsubSnapshot) {
        unsubSnapshot();
        unsubSnapshot = null;
      }

      if (!user || !user.emailVerified) {
        firebaseUserRef.current = null;
        firestoreHydratedRef.current = false;
        setFirestoreAutoSync((prev) => ({
          ...prev,
          connected: Boolean(prev.portalSummary),
          mode: prev.portalSummary ? 'shared' : 'offline',
          status: prev.portalSummary ? 'synced' : 'idle',
          email: null,
        }));
        return;
      }

      firebaseUserRef.current = user;
      setFirestoreAutoSync((prev) => ({
        ...prev,
        connected: true,
        mode: 'admin',
        status: 'syncing',
        email: user.email || user.displayName || null,
      }));

      unsubSnapshot = subscribeToUserSnapshot(
        user,
        (summary) => {
          setFirestoreAutoSync((prev) => ({
            ...prev,
            connected: true,
            mode: 'admin',
            status: 'synced',
            lastSyncedAt: summary?.updatedAtLabel || prev.lastSyncedAt || new Date().toLocaleString('id-ID'),
            email: user.email || user.displayName || null,
            portalSummary: summary || prev.portalSummary,
          }));

          if (!summary) return;

          // Auto-hydrate Google Apps Script & Spreadsheet URLs from Firestore if local config is empty
          const localSync = dbRef.current.spreadsheetSync;
          const remoteAppsScript = summary.appsScriptWebAppUrl.trim();
          const remoteSheetUrl = summary.spreadsheetUrl.trim();
          const needsUrlHydration =
            (!localSync.webAppUrl.trim() && validateAppsScriptUrl(remoteAppsScript).ok) ||
            (!localSync.spreadsheetUrl.trim() && Boolean(remoteSheetUrl));

          if (needsUrlHydration) {
            const nextCfg: SpreadsheetSyncConfig = {
              ...localSync,
              enabled:
                localSync.enabled || validateAppsScriptUrl(remoteAppsScript).ok,
              webAppUrl: localSync.webAppUrl.trim() || remoteAppsScript,
              spreadsheetUrl: localSync.spreadsheetUrl.trim() || remoteSheetUrl,
            };
            commitDb(
              (prev) => ({
                ...prev,
                spreadsheetSync: nextCfg,
              }),
              { triggerAutoSync: false }
            );
            if (nextCfg.enabled && nextCfg.autoPullOnLoad && !hasUnpushedChangesRef.current) {
              void pullDatabaseFromSpreadsheet(nextCfg, { manual: false });
            }
          }

          // Auto-hydrate empty local device from Firestore snapshot once per session
          if (
            !firestoreHydratedRef.current &&
            dbRef.current.students.length === 0 &&
            summary.studentCount > 0
          ) {
            firestoreHydratedRef.current = true;
            void loadStudentsFromFirestoreSnapshot(user)
              .then((res) => {
                if (!res.snapshotFound) return;
                commitDb(
                  (prev) => {
                    const existingClasses = new Set(prev.classes);
                    res.classes.forEach((c) => existingClasses.add(c));
                    const existingNisns = new Set(prev.students.map((s) => s.nisn));
                    const newStudents: StudentRecord[] = res.students
                      .filter((s) => s.nisn && !existingNisns.has(s.nisn))
                      .map((s, idx) => ({
                        ...s,
                        id: `stu-fs-${Date.now()}-${idx}`,
                      }));
                    return {
                      ...prev,
                      classes: Array.from(existingClasses),
                      students: [...prev.students, ...newStudents],
                    };
                  },
                  { triggerAutoSync: false }
                );
              })
              .catch(() => {
                // Handled by structured logger in firestoreSyncService
              });
          } else {
            firestoreHydratedRef.current = true;
          }
        },
        () => {
          setFirestoreAutoSync((prev) => ({
            ...prev,
            connected: true,
            mode: 'admin',
            status: 'error',
          }));
        }
      );
    });

    return () => {
      if (unsubSnapshot) unsubSnapshot();
      unsubAuth();
    };
  }, [commitDb, pullDatabaseFromSpreadsheet]);

  const firestoreMetaFingerprint = computeFirestoreMetadataFingerprint(db);
  const lastAutoPushedMetaRef = useRef<string>(firestoreMetaFingerprint);

  // Automatic Debounced Lightweight Metadata Push to Firebase Firestore only when school/master metadata changes
  // (Never re-writes 498 student subcollection docs on high-frequency exam answers/violations/navigation)
  useEffect(() => {
    if (mutationVersion === 0) return;
    if (firestoreMetaFingerprint === lastAutoPushedMetaRef.current) return;
    if (isFirestoreWriteQuotaPaused()) {
      setFirestoreAutoSync((prev) =>
        prev.status === 'quota_exceeded' ? prev : { ...prev, status: 'quota_exceeded' }
      );
      return;
    }
    const user = firebaseUserRef.current;
    if (!user || !user.emailVerified || firestorePushInFlightRef.current) return;

    const timer = window.setTimeout(() => {
      const activeUser = firebaseUserRef.current;
      if (
        !activeUser ||
        !activeUser.emailVerified ||
        firestorePushInFlightRef.current ||
        isFirestoreWriteQuotaPaused()
      ) {
        return;
      }
      firestorePushInFlightRef.current = true;
      setFirestoreAutoSync((prev) => ({ ...prev, status: 'syncing' }));
      void saveCbtSnapshotToFirestore(activeUser, dbRef.current, undefined, {
        syncSubcollections: false,
      })
        .then((res) => {
          lastAutoPushedMetaRef.current = firestoreMetaFingerprint;
          if (!res.skipped) {
            setFirestoreAutoSync((prev) => ({
              ...prev,
              connected: true,
              mode: 'admin',
              status: 'synced',
              lastSyncedAt: new Date().toLocaleString('id-ID'),
              email: activeUser.email || activeUser.displayName || null,
            }));
          } else {
            setFirestoreAutoSync((prev) => ({
              ...prev,
              status: isFirestoreWriteQuotaPaused() ? 'quota_exceeded' : 'synced',
            }));
          }
        })
        .catch((err) => {
          setFirestoreAutoSync((prev) => ({
            ...prev,
            status: isFirestoreQuotaError(err) || isFirestoreWriteQuotaPaused()
              ? 'quota_exceeded'
              : 'error',
          }));
        })
        .finally(() => {
          firestorePushInFlightRef.current = false;
        });
    }, 8000);

    return () => window.clearTimeout(timer);
  }, [firestoreMetaFingerprint, mutationVersion]);

  const bulkAddQuestions = useCallback(
    (questions: Question[]) => {
      const normalizedQuestions = questions.map((q) => ({
        ...q,
        packageId: normalizePackageId(q.packageId),
      }));
      commitDb((prev) => ({
        ...prev,
        questions: [...prev.questions, ...normalizedQuestions],
        auditLogs: [
          makeAudit(
            'teacher',
            session?.name || 'Guru',
            'Import Soal Massal',
            'exam',
            `Menambahkan ${normalizedQuestions.length} butir soal ke bank soal.`
          ),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));
    },
    [commitDb, session]
  );

  const bulkUpdateQuestions = useCallback(
    (patches: CollectiveQuestionPatch[]) => {
      if (patches.length === 0) return 0;
      commitDb((prev) => ({
        ...prev,
        questions: applyCollectiveQuestionEdits(prev.questions, patches),
        auditLogs: [
          makeAudit(
            'teacher',
            session?.name || 'Guru',
            'Edit Soal Secara Kolektif',
            'exam',
            `Memperbarui ${patches.length} butir soal secara kolektif.`
          ),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));
      return patches.length;
    },
    [commitDb, session]
  );

  const applyQuestionWeightDistribution = useCallback(
    (packageId: string, config: WeightDistributionMode, targetIds?: string[]) => {
      let affected = 0;
      commitDb((prev) => {
        const pkgQs = prev.questions.filter((q) => q.packageId === packageId);
        const targetSet =
          targetIds && targetIds.length > 0 ? new Set(targetIds) : null;
        affected = targetSet
          ? pkgQs.filter((q) => targetSet.has(q.id)).length
          : pkgQs.length;
        if (affected === 0) return prev;

        const redistributed = distributeQuestionWeights(pkgQs, config, targetIds);
        const updatedMap = new Map(redistributed.map((q) => [q.id, q]));
        const nextQuestions = prev.questions.map((q) => updatedMap.get(q.id) || q);

        const modeDesc =
          config.mode === 'equal_target'
            ? `Bagi rata ke target ${config.targetTotal} poin`
            : config.mode === 'uniform'
              ? `Seragam ${config.pointsPerQuestion} poin/soal`
              : 'Berdasarkan jenis soal';

        return {
          ...prev,
          questions: nextQuestions,
          auditLogs: [
            makeAudit(
              'teacher',
              session?.name || 'Guru',
              'Atur Bobot Poin Soal Kolektif',
              'exam',
              `Mengatur bobot ${affected} butir soal (${modeDesc}).`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
      return affected;
    },
    [commitDb, session]
  );

  const bulkDeleteQuestions = useCallback(
    (questionIds: string[]) => {
      if (questionIds.length === 0) return 0;
      const idSet = new Set(questionIds);
      commitDb((prev) => ({
        ...prev,
        questions: prev.questions.filter((q) => !idSet.has(q.id)),
        auditLogs: [
          makeAudit(
            'teacher',
            session?.name || 'Guru',
            'Hapus Soal Kolektif',
            'exam',
            `Menghapus ${questionIds.length} butir soal terpilih dari bank soal.`
          ),
          ...prev.auditLogs,
        ].slice(0, 200),
      }));
      return questionIds.length;
    },
    [commitDb, session]
  );

  const copyOrMoveQuestionsToPackage = useCallback(
    (questionIds: string[], targetPackageId: string, mode: 'copy' | 'move') => {
      if (questionIds.length === 0 || !targetPackageId) return 0;
      const idSet = new Set(questionIds);
      let count = 0;
      commitDb((prev) => {
        const targetPkg = prev.packages.find((p) => p.id === targetPackageId);
        if (!targetPkg) return prev;
        const selected = prev.questions.filter((q) => idSet.has(q.id));
        count = selected.length;
        if (count === 0) return prev;

        let nextQuestions: Question[];
        if (mode === 'move') {
          nextQuestions = prev.questions.map((q) =>
            idSet.has(q.id) ? { ...q, packageId: targetPackageId } : q
          );
        } else {
          const clones: Question[] = selected.map((q, idx) => ({
            ...q,
            id: `q-copy-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
            packageId: targetPackageId,
          }));
          nextQuestions = [...prev.questions, ...clones];
        }

        return {
          ...prev,
          questions: nextQuestions,
          auditLogs: [
            makeAudit(
              'teacher',
              session?.name || 'Guru',
              mode === 'move' ? 'Pindahkan Soal Kolektif' : 'Salin Soal Kolektif',
              'exam',
              `${mode === 'move' ? 'Memindahkan' : 'Menyalin'} ${count} soal ke paket "${targetPkg.title}".`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
      return count;
    },
    [commitDb, session]
  );

  const unlockOrResetAttempt = useCallback(
    async (
      attemptId: string,
      mode: 'unlock' | 'reset'
    ): Promise<{ ok: boolean; synced: boolean; message: string }> => {
      const nowIso = new Date().toISOString();
      const nowMs = Date.now();
      let targetName = '';
      let targetKey = '';
      let found = false;

      commitDb((prev) => {
        const target = prev.attempts.find((a) => a.id === attemptId);
        if (!target) return prev;
        found = true;
        targetName = target.studentName;
        targetKey = getAttemptCompositeKey(target);

        if (mode === 'reset') {
          clearBackedUpAttemptAnswers(target, tenantKeys.answersBackupKey);
          return {
            ...prev,
            attempts: prev.attempts.filter(
              (a) => a.id !== attemptId && getAttemptCompositeKey(a) !== targetKey
            ),
            attemptResetMap: mergeAttemptResetMaps(prev.attemptResetMap, {
              [targetKey]: nowIso,
            }),
            auditLogs: [
              makeAudit(
                session?.role || 'teacher',
                session?.name || 'Guru',
                'Reset Ujian Siswa',
                'exam',
                `Riwayat ujian ${target.studentName} (${target.studentNisn}) direset agar dapat mengulang.`
              ),
              ...prev.auditLogs,
            ].slice(0, 200),
          };
        }

        const pkg = prev.packages.find((p) => p.id === target.packageId);
        const safeExtraMinutes = computeUnlockExtraMinutes(
          target,
          pkg?.durationMinutes ?? 60,
          nowMs,
          10
        );

        return {
          ...prev,
          attempts: prev.attempts.map((a) => {
            if (a.id !== attemptId) return a;
            const norm = normalizeExamAttempt(a);
            const backup = readBackedUpAttemptData(norm, tenantKeys.answersBackupKey);
            const unlocked: ExamAttempt = {
              ...norm,
              answers: mergeAttemptAnswers(norm.answers, backup.answers),
              currentQuestionIndex:
                norm.currentQuestionIndex > 0
                  ? norm.currentQuestionIndex
                  : backup.currentQuestionIndex ?? 0,
              status: 'in_progress' as const,
              lockReason: undefined,
              autoSubmittedByTimeout: undefined,
              submittedAt: undefined,
              score: undefined,
              correctCount: undefined,
              passed: undefined,
              violationCount: 0,
              extraMinutes: safeExtraMinutes,
              unlockedAt: nowIso,
              updatedAt: nowIso,
            };
            backupAttemptAnswers(unlocked, tenantKeys.answersBackupKey);
            return unlocked;
          }),
          auditLogs: [
            makeAudit(
              session?.role || 'teacher',
              session?.name || 'Guru',
              'Buka Kunci Ujian Siswa',
              'exam',
              `Kunci pelanggaran untuk ${target.studentName} (${target.studentNisn}) dibuka kembali.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });

      if (!found) {
        return {
          ok: false,
          synced: false,
          message: 'Data pengerjaan siswa tidak ditemukan.',
        };
      }

      if (mode === 'reset') {
        emitLiveEvent({
          kind: 'attempt_reset',
          deletedAttemptId: attemptId,
          deletedAttemptKey: targetKey || undefined,
        });
      } else {
        const unlockedAttempt = dbRef.current.attempts.find(
          (a) => a.id === attemptId
        );
        if (unlockedAttempt) {
          emitLiveEvent({
            kind: 'attempt_updated',
            attempt: unlockedAttempt,
          });
        }
      }

      // Immediately push unlock/reset to Spreadsheet / Apps Script so student devices receive it right away
      const liveCfg = dbRef.current.spreadsheetSync;
      let synced = false;
      if (liveCfg.enabled && resolveEffectiveAppsScriptTarget(liveCfg).ok) {
        const pushRes = await pushDatabaseToSpreadsheet(liveCfg);
        synced = pushRes.ok;
      }

      const baseMsg =
        mode === 'reset'
          ? `Riwayat ujian ${targetName} berhasil direset.`
          : `Kunci ujian ${targetName} berhasil dibuka.`;
      return {
        ok: true,
        synced,
        message: synced
          ? `${baseMsg} Perubahan sudah disinkronkan ke server sehingga perangkat siswa otomatis terbuka.`
          : `${baseMsg} Tersimpan lokal dan akan segera disinkronkan ke server.`,
      };
    },
    [commitDb, emitLiveEvent, pushDatabaseToSpreadsheet, resolveEffectiveAppsScriptTarget, session, tenantKeys.answersBackupKey]
  );

  const addExtraTimeToAttempt = useCallback(
    (attemptId: string, minutes: number) => {
      const nowIso = new Date().toISOString();
      commitDb((prev) => {
        const target = prev.attempts.find((a) => a.id === attemptId);
        if (!target) return prev;
        return {
          ...prev,
          attempts: prev.attempts.map((a) =>
            a.id === attemptId
              ? { ...a, extraMinutes: a.extraMinutes + minutes, updatedAt: nowIso }
              : a
          ),
          auditLogs: [
            makeAudit(
              session?.role || 'teacher',
              session?.name || 'Guru',
              `Tambah Waktu +${minutes} Menit`,
              'exam',
              `Menambahkan waktu ${minutes} menit untuk ${target.studentName} (${target.studentNisn}).`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });
    },
    [commitDb, session]
  );

  const startOrResumeAttempt = useCallback(
    (studentId: string, packageId: string): ExamAttempt | null => {
      const latest = dbRef.current;
      const student = latest.students.find((s) => s.id === studentId);
      const rawPkg = latest.packages.find((p) => p.id === packageId);
      if (!student || !rawPkg) return null;
      const pkg = sanitizeExamPackage(rawPkg);

      const pkgQuestions = getQuestionsForPackage(latest.questions, packageId);
      const seed = `${student.nisn}-${pkg.id}`;
      const orderedQuestions = pkg.shuffleQuestions
        ? seededShuffle(pkgQuestions, seed)
        : pkgQuestions;

      const buildOptionOrders = (qs: Question[]): Record<string, string[]> => {
        const orders: Record<string, string[]> = {};
        qs.forEach((q) => {
          if (q.options && q.options.length > 0) {
            const ids = q.options.map((o) => o.id);
            orders[q.id] = pkg.shuffleOptions
              ? seededShuffle(ids, `${seed}-${q.id}`)
              : ids;
          }
        });
        return orders;
      };

      const existing = findStudentPackageAttempt(
        latest.attempts,
        student,
        packageId,
        latest.security.maxViolationTolerance
      );
      if (existing) {
        const needsQuestionOrderRepair =
          existing.status === 'in_progress' &&
          (!Array.isArray(existing.questionOrder) || existing.questionOrder.length === 0) &&
          orderedQuestions.length > 0;
        const needsTimerRefresh = shouldRefreshExpiredZeroAnswerAttempt(
          existing,
          pkg.durationMinutes,
          Date.now()
        );
        // Protect students resuming an abandoned 0-answer in_progress attempt whose old startedAt expired
        // or whose questionOrder was empty before teacher added questions.
        if (needsTimerRefresh || needsQuestionOrderRepair) {
          const freshIso = new Date().toISOString();
          const normExisting = normalizeExamAttempt(existing);
          const refreshed: ExamAttempt = {
            ...normExisting,
            ...(needsTimerRefresh
              ? {
                  startedAt: freshIso,
                  extraMinutes: 0,
                  autoSubmittedByTimeout: undefined,
                }
              : {}),
            ...(needsQuestionOrderRepair
              ? {
                  questionOrder: orderedQuestions.map((q) => q.id),
                  optionOrders: buildOptionOrders(orderedQuestions),
                }
              : {}),
            updatedAt: freshIso,
          };
          commitDb((prev) => ({
            ...prev,
            attempts: prev.attempts.map((a) => (a.id === existing.id ? refreshed : a)),
          }));
          emitLiveEvent({
            kind: 'attempt_updated',
            attempt: refreshed,
          });
          return refreshed;
        }
        return existing;
      }

      const optionOrders = buildOptionOrders(orderedQuestions);

      const nowIso = new Date().toISOString();
      const newAttempt: ExamAttempt = {
        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        packageId: pkg.id,
        studentId: student.id,
        studentNisn: student.nisn,
        studentName: student.name,
        className: student.className,
        status: 'in_progress',
        startedAt: nowIso,
        updatedAt: nowIso,
        extraMinutes: 0,
        currentQuestionIndex: 0,
        questionOrder: orderedQuestions.map((q) => q.id),
        optionOrders,
        answers: {},
        flaggedQuestionIds: [],
        violationCount: 0,
      };

      // Clear any orphaned backup from a previously reset attempt for this student + package
      clearBackedUpAttemptAnswers(newAttempt, tenantKeys.answersBackupKey);

      let resolvedAttempt: ExamAttempt = newAttempt;
      commitDb((prev) => {
        const dup = findStudentPackageAttempt(
          prev.attempts,
          student,
          packageId,
          prev.security.maxViolationTolerance
        );
        if (dup) {
          resolvedAttempt = dup;
          return prev;
        }
        return {
          ...prev,
          attempts: [newAttempt, ...prev.attempts],
          auditLogs: [
            makeAudit(
              'student',
              student.name,
              'Mulai Mengerjakan Ujian',
              'exam',
              `${student.name} (${student.nisn}) memulai "${pkg.title}".`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });

      emitLiveEvent({
        kind: 'attempt_updated',
        attempt: resolvedAttempt,
      });

      return resolvedAttempt;
    },
    [commitDb, emitLiveEvent, tenantKeys.answersBackupKey]
  );

  const saveStudentAnswer = useCallback(
    (attemptId: string, questionId: string, answer: StudentAnswerValue) => {
      const nowIso = new Date().toISOString();
      let updatedAttempt: ExamAttempt | null = null;
      commitDb((prev) => ({
        ...prev,
        attempts: prev.attempts.map((a) => {
          if (a.id !== attemptId || a.status !== 'in_progress') return a;
          const norm = normalizeExamAttempt(a);
          const nextAttempt: ExamAttempt = {
            ...norm,
            answers: { ...norm.answers, [questionId]: answer },
            updatedAt: nowIso,
          };
          updatedAttempt = nextAttempt;
          backupAttemptAnswers(nextAttempt, tenantKeys.answersBackupKey);
          return nextAttempt;
        }),
      }));
      if (updatedAttempt) {
        emitLiveEvent({
          kind: 'attempt_updated',
          attempt: updatedAttempt,
        });
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        recordOfflineExamMutation();
      }
    },
    [commitDb, emitLiveEvent, tenantKeys.answersBackupKey]
  );

  const toggleFlagQuestion = useCallback(
    (attemptId: string, questionId: string) => {
      const nowIso = new Date().toISOString();
      commitDb((prev) => ({
        ...prev,
        attempts: prev.attempts.map((a) => {
          if (a.id !== attemptId) return a;
          const prevFlags = Array.isArray(a.flaggedQuestionIds) ? a.flaggedQuestionIds : [];
          const exists = prevFlags.includes(questionId);
          return {
            ...a,
            flaggedQuestionIds: exists
              ? prevFlags.filter((id) => id !== questionId)
              : [...prevFlags, questionId],
            updatedAt: nowIso,
          };
        }),
      }));
    },
    [commitDb]
  );

  const updateCurrentQuestionIndex = useCallback(
    (attemptId: string, index: number) => {
      const nowIso = new Date().toISOString();
      commitDb((prev) => ({
        ...prev,
        attempts: prev.attempts.map((a) => {
          if (a.id !== attemptId) return a;
          const next = { ...normalizeExamAttempt(a), currentQuestionIndex: index, updatedAt: nowIso };
          backupAttemptAnswers(next, tenantKeys.answersBackupKey);
          return next;
        }),
      }));
    },
    [commitDb, tenantKeys.answersBackupKey]
  );

  const upgradeAttemptEssayGradesWithAI = useCallback(
    async (
      attemptId: string,
      packageQuestions: Question[],
      answers: Record<string, StudentAnswerValue>,
      kkm: number
    ) => {
      const essayItems = packageQuestions
        .filter((q) => q.type === 'essay')
        .map((q) => ({
          questionId: q.id,
          prompt: q.prompt,
          answerKey: q.essayAnswerKey || '',
          keywords: q.essayKeywords || [],
          studentAnswer: typeof answers[q.id] === 'string' ? (answers[q.id] as string) : '',
          maxPoints: q.points,
        }))
        .filter((item) => item.studentAnswer.trim().length > 0 && item.answerKey.trim().length > 0);

      if (essayItems.length === 0) return;

      try {
        const resp = await fetch('/api/grade-essay', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: essayItems }),
        });
        if (!resp.ok) return;
        const data = (await resp.json()) as {
          ok?: boolean;
          grades?:
            | Array<EssayGradeResult & { questionId: string }>
            | Record<string, EssayGradeResult>;
        };
        if (!data.ok || !data.grades) return;

        // Normalize server response whether returned as array or keyed object map
        const aiGradesMap: Record<string, EssayGradeResult> = {};
        if (Array.isArray(data.grades)) {
          for (const row of data.grades) {
            if (row && row.questionId) {
              aiGradesMap[row.questionId] = {
                scoreRatio: row.scoreRatio,
                earnedPoints: row.earnedPoints,
                maxPoints: row.maxPoints,
                matchPercent: row.matchPercent,
                feedback: row.feedback,
                gradedBy: row.gradedBy || 'ai_semantic',
              };
            }
          }
        } else {
          Object.assign(aiGradesMap, data.grades);
        }

        if (Object.keys(aiGradesMap).length === 0) return;

        commitDb((prev) => {
          const target = prev.attempts.find((a) => a.id === attemptId);
          if (!target) return prev;
          const liveQs = prev.questions.filter((q) => q.packageId === target.packageId);
          const mergedGrades: Record<string, EssayGradeResult> = {
            ...(target.essayGrades || {}),
            ...aiGradesMap,
          };
          const recomputed = calculateExamScore(
            liveQs,
            target.answers,
            kkm,
            mergedGrades
          );
          return {
            ...prev,
            attempts: prev.attempts.map((a) =>
              a.id === attemptId
                ? {
                    ...a,
                    score: recomputed.score,
                    correctCount: recomputed.correctCount,
                    totalQuestions: recomputed.totalQuestions,
                    passed: recomputed.passed,
                    essayGrades: recomputed.essayGrades,
                    updatedAt: new Date().toISOString(),
                  }
                : a
            ),
          };
        });
      } catch {
        // Fallback semantic essay score is already stored synchronously.
      }
    },
    [commitDb]
  );

  const recordStudentViolation = useCallback(
    (attemptId: string, type: string, detail: string) => {
      const latest = dbRef.current;
      const target = latest.attempts.find((a) => a.id === attemptId);
      if (!target || target.status !== 'in_progress') {
        return {
          nextCount: target?.violationCount ?? 0,
          locked: target?.status === 'locked',
          remainingBeforeLock: 0,
        };
      }

      const evaluation = evaluateViolationEscalation(
        target.violationCount,
        latest.security
      );
      const pkg = latest.packages.find((p) => p.id === target.packageId);
      const now = new Date().toISOString();

      const newViolation: ViolationLog = {
        id: `vio-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        attemptId: target.id,
        studentNisn: target.studentNisn,
        studentName: target.studentName,
        className: target.className,
        packageId: target.packageId,
        packageTitle: pkg?.title || 'Paket Ujian',
        type,
        detail,
        timestamp: now,
      };

      commitDb((prev) => {
        const currentAttempt = prev.attempts.find((a) => a.id === attemptId);
        if (!currentAttempt || currentAttempt.status !== 'in_progress') {
          return prev;
        }
        const liveEval = evaluateViolationEscalation(
          currentAttempt.violationCount,
          prev.security
        );
        const livePkg = prev.packages.find((p) => p.id === currentAttempt.packageId);
        const liveQs = prev.questions.filter(
          (q) => q.packageId === currentAttempt.packageId
        );

        const updatedAttempts = prev.attempts.map((a) => {
          if (a.id !== attemptId) return a;
          if (liveEval.shouldAutoLock) {
            const summary = calculateExamScore(
              liveQs,
              a.answers,
              livePkg?.kkm ?? 75
            );
            return {
              ...a,
              violationCount: liveEval.nextCount,
              status: 'locked' as const,
              submittedAt: now,
              updatedAt: now,
              lockReason: 'Terkunci Sistem (Indikasi Kecurangan)',
              score: summary.score,
              correctCount: summary.correctCount,
              totalQuestions: summary.totalQuestions,
              passed: summary.passed,
              essayGrades: summary.essayGrades,
            };
          }
          return {
            ...a,
            violationCount: liveEval.nextCount,
            updatedAt: now,
          };
        });

        return {
          ...prev,
          attempts: updatedAttempts,
          violations: [newViolation, ...prev.violations].slice(0, 300),
          auditLogs: [
            makeAudit(
              'student',
              currentAttempt.studentName,
              liveEval.shouldAutoLock
                ? 'Auto-Lock Pelanggaran Ujian'
                : `Peringatan Pelanggaran #${liveEval.nextCount}`,
              'violation',
              `${currentAttempt.studentName} (${currentAttempt.studentNisn}): ${type} — ${detail}`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });

      const updatedAttemptAfterViolation = dbRef.current.attempts.find(
        (a) => a.id === attemptId
      );
      emitLiveEvent({
        kind: 'violation_recorded',
        violation: newViolation,
        attempt: updatedAttemptAfterViolation,
      });

      if (evaluation.shouldAutoLock) {
        showTransitionLoader(
          'submitting_exam',
          'Mengunci & Mengumpulkan Ujian...',
          'Batas toleransi pelanggaran terlampaui. Jawaban Anda disimpan otomatis.',
          880
        );
        if (updatedAttemptAfterViolation) {
          const lockedQs = dbRef.current.questions.filter(
            (q) => q.packageId === updatedAttemptAfterViolation.packageId
          );
          if (lockedQs.some((q) => q.type === 'essay')) {
            void upgradeAttemptEssayGradesWithAI(
              attemptId,
              lockedQs,
              updatedAttemptAfterViolation.answers,
              pkg?.kkm ?? 75
            );
          }
        }
        const liveCfg = dbRef.current.spreadsheetSync;
        if (liveCfg.enabled && resolveEffectiveAppsScriptTarget(liveCfg).ok) {
          void pushDatabaseToSpreadsheet(liveCfg);
        }
      }

      return {
        nextCount: evaluation.nextCount,
        locked: evaluation.shouldAutoLock,
        remainingBeforeLock: evaluation.remainingBeforeLock,
      };
    },
    [
      commitDb,
      pushDatabaseToSpreadsheet,
      resolveEffectiveAppsScriptTarget,
      showTransitionLoader,
      upgradeAttemptEssayGradesWithAI,
    ]
  );

  const submitStudentExam = useCallback(
    (
      attemptId: string,
      lockReason?: string,
      options?: { autoSubmittedByTimeout?: boolean }
    ): ExamAttempt | null => {
      const latest = dbRef.current;
      const target = latest.attempts.find((a) => a.id === attemptId);
      if (!target) return null;
      const effectiveBeforeSubmit = resolveEffectiveAttemptStatus(
        target,
        latest.security.maxViolationTolerance
      );
      if (effectiveBeforeSubmit !== 'in_progress') {
        return target;
      }

      const pkg = latest.packages.find((p) => p.id === target.packageId);
      const isPractice = pkg?.category === 'Latihan Mandiri';
      const isTimeoutAutoSubmit = Boolean(options?.autoSubmittedByTimeout && !lockReason);

      showTransitionLoader(
        'submitting_exam',
        lockReason
          ? 'Mengunci & Mengumpulkan Jawaban...'
          : isTimeoutAutoSubmit
            ? 'Waktu Habis — Mengumpulkan Otomatis...'
            : isPractice
              ? 'Menyelesaikan Latihan...'
              : 'Mengumpulkan Jawaban Ujian...',
        lockReason
          ? 'Menyimpan seluruh jawaban akhir Anda ke sistem.'
          : isTimeoutAutoSubmit
            ? 'Batas waktu ujian telah berakhir. Seluruh jawaban tersimpan sedang dikumpulkan otomatis...'
            : isPractice
              ? 'Menghitung nilai latihan dan menyiapkan pembahasan soal...'
              : 'Menghitung nilai otomatis dan menyimpan hasil ulangan Anda...',
        880
      );

      const qs = latest.questions.filter((q) => q.packageId === target.packageId);
      const targetBackup = readBackedUpAttemptData(target, tenantKeys.answersBackupKey);
      const safeTargetAnswers = mergeAttemptAnswers(target.answers, targetBackup.answers);
      const initialSummary = calculateExamScore(qs, safeTargetAnswers, pkg?.kkm ?? 75);
      const now = new Date().toISOString();

      let finalCompleted: ExamAttempt = {
        ...normalizeExamAttempt(target),
        answers: safeTargetAnswers,
        status: lockReason ? 'locked' : 'completed',
        submittedAt: now,
        updatedAt: now,
        lockReason,
        autoSubmittedByTimeout: isTimeoutAutoSubmit || undefined,
        score: initialSummary.score,
        correctCount: initialSummary.correctCount,
        totalQuestions: initialSummary.totalQuestions,
        passed: initialSummary.passed,
        essayGrades: initialSummary.essayGrades,
      };

      commitDb((prev) => {
        const liveTarget = prev.attempts.find((a) => a.id === attemptId);
        if (!liveTarget) return prev;
        if (
          resolveEffectiveAttemptStatus(
            liveTarget,
            prev.security.maxViolationTolerance
          ) !== 'in_progress'
        ) {
          finalCompleted = liveTarget;
          return prev;
        }
        const livePkg = prev.packages.find((p) => p.id === liveTarget.packageId);
        const liveQs = prev.questions.filter(
          (q) => q.packageId === liveTarget.packageId
        );
        const liveBackup = readBackedUpAttemptData(liveTarget, tenantKeys.answersBackupKey);
        const mergedFinalAnswers = mergeAttemptAnswers(liveTarget.answers, liveBackup.answers);
        const liveSummary = calculateExamScore(
          liveQs,
          mergedFinalAnswers,
          livePkg?.kkm ?? 75
        );
        finalCompleted = {
          ...normalizeExamAttempt(liveTarget),
          answers: mergedFinalAnswers,
          status: lockReason ? 'locked' : 'completed',
          submittedAt: now,
          updatedAt: now,
          lockReason,
          autoSubmittedByTimeout: isTimeoutAutoSubmit || undefined,
          score: liveSummary.score,
          correctCount: liveSummary.correctCount,
          totalQuestions: liveSummary.totalQuestions,
          passed: liveSummary.passed,
          essayGrades: liveSummary.essayGrades,
        };
        backupAttemptAnswers(finalCompleted, tenantKeys.answersBackupKey);
        return {
          ...prev,
          attempts: prev.attempts.map((a) =>
            a.id === attemptId ? finalCompleted : a
          ),
          auditLogs: [
            makeAudit(
              'student',
              liveTarget.studentName,
              lockReason
                ? 'Ujian Dikunci Sistem'
                : isTimeoutAutoSubmit
                  ? 'Waktu Habis (Kumpul Otomatis)'
                  : 'Selesai Mengerjakan Ujian',
              lockReason ? 'violation' : 'exam',
              `${liveTarget.studentName} (${liveTarget.studentNisn}) menyelesaikan "${
                livePkg?.title || ''
              }"${isTimeoutAutoSubmit ? ' otomatis saat waktu habis' : ''} dengan nilai ${liveSummary.score}.`
            ),
            ...prev.auditLogs,
          ].slice(0, 200),
        };
      });

      if (qs.some((q) => q.type === 'essay')) {
        void upgradeAttemptEssayGradesWithAI(
          attemptId,
          qs,
          finalCompleted.answers,
          pkg?.kkm ?? 75
        );
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        recordOfflineExamMutation({ submittedAttemptId: attemptId });
      } else {
        const liveCfg = dbRef.current.spreadsheetSync;
        if (liveCfg.enabled && resolveEffectiveAppsScriptTarget(liveCfg).ok) {
          void pushDatabaseToSpreadsheet(liveCfg);
        }
      }

      emitLiveEvent({
        kind: 'attempt_updated',
        attempt: finalCompleted,
      });

      return finalCompleted;
    },
    [
      commitDb,
      emitLiveEvent,
      pushDatabaseToSpreadsheet,
      resolveEffectiveAppsScriptTarget,
      showTransitionLoader,
      tenantKeys.answersBackupKey,
      upgradeAttemptEssayGradesWithAI,
    ]
  );

  return (
    <CBTContext.Provider
      value={{
        db,
        schoolInfo: school,
        isProActive,
        regularLimits,
        session,
        transitionOverlay,
        loginAdmin,
        loginTeacher,
        loginProctor,
        loginStudent,
        logout,
        updateAdminAccount,
        updateThemeConfig,
        updateSchoolIdentity,
        updateSecurityConfig,
        updateScheduleConfig,
        updateProctorConfig,
        upsertProctor,
        toggleProctorActive,
        deleteProctor,
        forceFinishAllExams,
        upsertTeacher,
        importTeachersBatch,
        toggleTeacherActive,
        bulkSetTeachersActive,
        deleteTeacher,
        bulkDeleteTeachers,
        upsertStudent,
        importStudentsBatch,
        toggleStudentActive,
        bulkSetStudentsActive,
        deleteStudent,
        bulkDeleteStudents,
        addClassRoom,
        addClassRoomsBatch,
        deleteClassRoom,
        bulkDeleteClassRooms,
        exportDatabaseJSON,
        importDatabaseJSON,
        resetAllData,
        deleteSelectedData,
        deleteViolationLogs,
        deleteAuditLogs,
        syncRuntime,
        serverAutoSyncStatus,
        firestoreAutoSync,
        updateSpreadsheetSyncConfig,
        testSpreadsheetConnection,
        pushDatabaseToSpreadsheet,
        pullDatabaseFromSpreadsheet,
        refreshSchoolDataFromServer,
        upsertExamPackage,
        importExamSchedulesBatch,
        togglePackagePublished,
        deleteExamPackage,
        upsertQuestion,
        deleteQuestion,
        autoBalancePackagePoints,
        bulkAddQuestions,
        bulkUpdateQuestions,
        applyQuestionWeightDistribution,
        bulkDeleteQuestions,
        copyOrMoveQuestionsToPackage,
        unlockOrResetAttempt,
        addExtraTimeToAttempt,
        startOrResumeAttempt,
        saveStudentAnswer,
        toggleFlagQuestion,
        updateCurrentQuestionIndex,
        recordStudentViolation,
        requestToiletLeave,
        confirmToiletLeave,
        returnFromToiletLeave,
        refreshLiveMonitoringSnapshot,
        submitStudentExam,
      }}
    >
      {children}
    </CBTContext.Provider>
  );
}

export function useCBT() {
  const ctx = useContext(CBTContext);
  if (!ctx) throw new Error('useCBT must be used inside CBTProvider');
  return ctx;
}
