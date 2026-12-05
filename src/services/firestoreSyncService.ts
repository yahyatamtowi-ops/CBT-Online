import type { CBTDatabase, ThemeAccent, ThemeMode } from '../types/cbt';

/**
 * Summary descriptor for the active school's Cloud SQL + Hybrid Sync state.
 * Note: Primary application data is stored exclusively in Cloud SQL PostgreSQL
 * via Netlify Functions (`/.netlify/functions/hybrid-sync`). Firebase Firestore
 * is used strictly for the lightweight `sync_signals/global` notification document.
 */
export interface CloudSnapshotSummary {
  snapshotId: string;
  schoolName: string;
  academicYear: string;
  announcementTitle?: string;
  announcementText?: string;
  announcementActive?: boolean;
  themeMode?: ThemeMode;
  themeAccent?: ThemeAccent;
  classes?: string[];
  linkedSpreadsheetId: string;
  linkedSpreadsheetName: string;
  appsScriptWebAppUrl: string;
  spreadsheetUrl: string;
  studentCount: number;
  teacherCount: number;
  packageCount: number;
  questionCount: number;
  attemptCount: number;
  updatedAtLabel: string | null;
}

export function buildCloudSnapshotSummaryFromDb(
  schoolId: string,
  cbtDb: CBTDatabase,
  updatedAtIso?: string | null
): CloudSnapshotSummary {
  const updatedAtLabel = updatedAtIso
    ? new Date(updatedAtIso).toLocaleString('id-ID')
    : new Date().toLocaleString('id-ID');

  return {
    snapshotId: schoolId,
    schoolName: cbtDb.school?.schoolName || 'Sekolah',
    academicYear: cbtDb.school?.academicYear || '2026/2027',
    announcementTitle: cbtDb.school?.announcementTitle || '',
    announcementText: cbtDb.school?.announcementText || '',
    announcementActive: Boolean(cbtDb.school?.announcementActive),
    themeMode: cbtDb.theme?.mode === 'dark' ? 'dark' : 'light',
    themeAccent: (['indigo', 'blue', 'emerald', 'amber', 'rose', 'teal'].includes(
      cbtDb.theme?.accent ?? ''
    )
      ? cbtDb.theme.accent
      : 'indigo') as ThemeAccent,
    classes: Array.isArray(cbtDb.classes) ? cbtDb.classes : [],
    linkedSpreadsheetId: '',
    linkedSpreadsheetName: '',
    appsScriptWebAppUrl: cbtDb.spreadsheetSync?.webAppUrl || '',
    spreadsheetUrl: cbtDb.spreadsheetSync?.spreadsheetUrl || '',
    studentCount: Array.isArray(cbtDb.students) ? cbtDb.students.length : 0,
    teacherCount: Array.isArray(cbtDb.teachers) ? cbtDb.teachers.length : 0,
    packageCount: Array.isArray(cbtDb.packages) ? cbtDb.packages.length : 0,
    questionCount: Array.isArray(cbtDb.questions) ? cbtDb.questions.length : 0,
    attemptCount: Array.isArray(cbtDb.attempts) ? cbtDb.attempts.length : 0,
    updatedAtLabel,
  };
}
