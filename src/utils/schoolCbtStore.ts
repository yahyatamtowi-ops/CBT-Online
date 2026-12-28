import fs from 'node:fs';
import path from 'node:path';

export interface SchoolCBTServerSnapshot {
  schoolId: string;
  updatedAt: number;
  version: number;
  data: Record<string, unknown>;
}

const memoryFallback = new Map<string, SchoolCBTServerSnapshot>();

export function sanitizeSchoolCbtId(rawId: string): string | null {
  const trimmed = String(rawId || '').trim().toLowerCase();
  if (!trimmed || trimmed.length > 80) return null;
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(trimmed)) return null;
  return trimmed;
}

function getStorageDir(): string {
  const customDir = process.env.SCHOOL_CBT_DATA_DIR;
  if (customDir && customDir.trim()) {
    return path.resolve(customDir.trim());
  }
  if (process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return path.resolve('/tmp', 'cerdasexam-school-cbt');
  }
  return path.resolve(process.cwd(), '.data', 'school-cbt');
}

function getFilePath(safeId: string): string {
  return path.join(getStorageDir(), `${safeId}.json`);
}

function ensureStorageDir(): boolean {
  try {
    const dir = getStorageDir();
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return true;
  } catch {
    return false;
  }
}

export function readSchoolCBTSnapshot(rawSchoolId: string): SchoolCBTServerSnapshot | null {
  const safeId = sanitizeSchoolCbtId(rawSchoolId);
  if (!safeId) return null;

  const mem = memoryFallback.get(safeId);
  try {
    const filePath = getFilePath(safeId);
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as SchoolCBTServerSnapshot;
      if (parsed && typeof parsed === 'object' && parsed.data && typeof parsed.data === 'object') {
        memoryFallback.set(safeId, parsed);
        return parsed;
      }
    }
  } catch {
    // Fall back to in-memory copy if filesystem is temporarily unavailable
  }

  return mem || null;
}

export interface SaveSchoolCBTOptions {
  forceOverwrite?: boolean;
  clientUpdatedAt?: number;
}

/**
 * Safely writes a school's CBT snapshot to disk and memory.
 * Prevents an empty/stale device from accidentally wiping teacher-authored questions
 * unless forceOverwrite is explicitly requested (e.g. admin reset or explicit delete).
 */
export function writeSchoolCBTSnapshot(
  rawSchoolId: string,
  incomingData: Record<string, unknown>,
  options: SaveSchoolCBTOptions = {},
): SchoolCBTServerSnapshot | null {
  const safeId = sanitizeSchoolCbtId(rawSchoolId);
  if (!safeId) return null;
  if (!incomingData || typeof incomingData !== 'object' || Array.isArray(incomingData)) {
    return null;
  }

  const existing = readSchoolCBTSnapshot(safeId);
  const now = Date.now();

  let dataToStore: Record<string, unknown> = { ...incomingData };

  // Non-destructive safeguard: if server already has real questions and an unforced
  // older/stale client sends 0 questions, preserve existing questions & packages
  if (!options.forceOverwrite && existing?.data) {
    const existingQuestions = Array.isArray(existing.data.questions) ? existing.data.questions : [];
    const incomingQuestions = Array.isArray(incomingData.questions) ? incomingData.questions : [];
    const incomingClientTs = typeof options.clientUpdatedAt === 'number' ? options.clientUpdatedAt : 0;

    if (existingQuestions.length > 0 && incomingQuestions.length === 0 && incomingClientTs < existing.updatedAt) {
      dataToStore = {
        ...dataToStore,
        questions: existingQuestions,
        packages: Array.isArray(incomingData.packages) && incomingData.packages.length > 0
          ? incomingData.packages
          : existing.data.packages,
      };
    }
  }

  const snapshot: SchoolCBTServerSnapshot = {
    schoolId: safeId,
    updatedAt: Math.max(now, (existing?.updatedAt || 0) + 1),
    version: (existing?.version || 0) + 1,
    data: dataToStore,
  };

  memoryFallback.set(safeId, snapshot);

  if (ensureStorageDir()) {
    try {
      const filePath = getFilePath(safeId);
      const tmpPath = `${filePath}.${process.pid}.${now}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot), 'utf-8');
      fs.renameSync(tmpPath, filePath);
    } catch {
      // Memory fallback already updated
    }
  }

  return snapshot;
}

export function deleteSchoolCBTSnapshot(rawSchoolId: string): boolean {
  const safeId = sanitizeSchoolCbtId(rawSchoolId);
  if (!safeId) return false;
  memoryFallback.delete(safeId);
  try {
    const filePath = getFilePath(safeId);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    return true;
  } catch {
    return false;
  }
}

export function listAllSchoolCBTSnapshots(): SchoolCBTServerSnapshot[] {
  const byId = new Map<string, SchoolCBTServerSnapshot>();
  for (const [id, snap] of memoryFallback.entries()) {
    byId.set(id, snap);
  }
  try {
    const dir = getStorageDir();
    if (fs.existsSync(dir)) {
      const files = fs.readdirSync(dir);
      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        const schoolId = file.slice(0, -5);
        const snap = readSchoolCBTSnapshot(schoolId);
        if (snap) {
          byId.set(snap.schoolId, snap);
        }
      }
    }
  } catch {
    // Return memory copies if directory read fails
  }
  return Array.from(byId.values());
}
