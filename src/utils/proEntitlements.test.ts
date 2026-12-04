import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURATED_BACKGROUND_ANIMATIONS,
  CURATED_FONTS,
  CURATED_THEMES,
  DEFAULT_BACKGROUND_ANIMATION,
  DEFAULT_THEME_ACCENT,
  DEFAULT_THEME_FONT,
  DEFAULT_THEME_MODE,
  REGULAR_LIMITS,
  canChangeSchoolLogo,
  canUseThemeSelection,
  canUseViolationTolerance,
  checkClassAdditionAllowed,
  checkStudentAdditionAllowed,
  checkTeacherAdditionAllowed,
  checkTeacherScheduleAllowed,
  enforceRegularModeDefaults,
  getEffectiveStudentLimit,
  isSchoolProActive,
  resolveEffectiveTheme,
  sanitizeSecurityForMode,
  validateQrisImageDataUrl,
} from './proEntitlements';
import { createInitialSeedDatabase } from '../data/seedData';

describe('Mode Pro vs Mode Reguler entitlements & Theme/Font gating', () => {
  it('detects active vs expired vs free Pro status accurately', () => {
    const now = Date.parse('2026-12-01T00:00:00.000Z');
    assert.equal(isSchoolProActive(null, now), false);
    assert.equal(isSchoolProActive({ proStatus: 'free' }, now), false);
    assert.equal(isSchoolProActive({ proStatus: 'pending' }, now), false);
    assert.equal(
      isSchoolProActive(
        { proStatus: 'active', proExpiresAt: '2027-06-01T00:00:00.000Z' },
        now
      ),
      true
    );
    assert.equal(
      isSchoolProActive(
        { proStatus: 'active', proExpiresAt: '2026-11-01T00:00:00.000Z' },
        now
      ),
      false
    );
  });

  it('restricts Theme, Dark Mode, Font, and Background Animation to defaults in Mode Reguler', () => {
    assert.equal(CURATED_THEMES.length, 10);
    assert.equal(CURATED_THEMES[0].label, 'Indigo Profesional');
    assert.equal(CURATED_FONTS.length, 7);
    assert.equal(CURATED_BACKGROUND_ANIMATIONS.length, 6);
    assert.equal(CURATED_BACKGROUND_ANIMATIONS[0].id, DEFAULT_BACKGROUND_ANIMATION);

    // Default allowed in Mode Reguler
    assert.equal(
      canUseThemeSelection(false, {
        mode: DEFAULT_THEME_MODE,
        accent: DEFAULT_THEME_ACCENT,
        font: DEFAULT_THEME_FONT,
        backgroundAnimation: DEFAULT_BACKGROUND_ANIMATION,
      }).allowed,
      true
    );

    // Non-default blocked in Mode Reguler (including animated backgrounds)
    assert.equal(canUseThemeSelection(false, { mode: 'dark' }).allowed, false);
    assert.equal(canUseThemeSelection(false, { accent: 'emerald' }).allowed, false);
    assert.equal(canUseThemeSelection(false, { font: 'outfit' }).allowed, false);
    assert.equal(canUseThemeSelection(false, { backgroundAnimation: 'aurora' }).allowed, false);
    assert.equal(canUseThemeSelection(false, { backgroundAnimation: 'particles' }).allowed, false);

    // Everything allowed in Mode Pro
    assert.equal(
      canUseThemeSelection(true, {
        mode: 'dark',
        accent: 'violet',
        font: 'bricolage',
        backgroundAnimation: 'constellation',
      }).allowed,
      true
    );

    // resolveEffectiveTheme forces default in Mode Reguler even if DB had custom values
    const forced = resolveEffectiveTheme(
      { mode: 'dark', accent: 'crimson', font: 'lora', backgroundAnimation: 'waves' },
      false
    );
    assert.deepEqual(forced, {
      mode: 'light',
      accent: 'indigo',
      font: 'plus-jakarta',
      backgroundAnimation: 'none',
    });

    const proResolved = resolveEffectiveTheme(
      { mode: 'dark', accent: 'crimson', font: 'lora', backgroundAnimation: 'waves' },
      true
    );
    assert.deepEqual(proResolved, {
      mode: 'dark',
      accent: 'crimson',
      font: 'lora',
      backgroundAnimation: 'waves',
    });
  });

  it('enforces exact Mode Reguler caps: 72 students, 2 classes, 2 teachers, 1 schedule/teacher', () => {
    assert.equal(REGULAR_LIMITS.maxStudents, 72);
    assert.equal(REGULAR_LIMITS.maxClasses, 2);
    assert.equal(REGULAR_LIMITS.maxTeachers, 2);
    assert.equal(REGULAR_LIMITS.maxSchedulesPerTeacher, 1);
    assert.equal(REGULAR_LIMITS.maxViolationTolerance, 3);

    assert.equal(
      getEffectiveStudentLimit({ proStatus: 'free', maxStudents: 1000 }),
      72
    );
    assert.equal(
      getEffectiveStudentLimit({ proStatus: 'active', maxStudents: 3500 }),
      3500
    );

    // Students limit (max 72)
    assert.equal(
      checkStudentAdditionAllowed({ isPro: false, currentCount: 71, addingCount: 1 }).allowed,
      true
    );
    assert.equal(
      checkStudentAdditionAllowed({ isPro: false, currentCount: 72, addingCount: 1 }).allowed,
      false
    );
    assert.equal(
      checkStudentAdditionAllowed({ isPro: true, currentCount: 498, addingCount: 2, proQuota: 3500 }).allowed,
      true
    );

    // Classes limit (max 2)
    assert.equal(
      checkClassAdditionAllowed({ isPro: false, currentCount: 1, addingCount: 1 }).allowed,
      true
    );
    assert.equal(
      checkClassAdditionAllowed({ isPro: false, currentCount: 2, addingCount: 1 }).allowed,
      false
    );
    assert.equal(
      checkClassAdditionAllowed({ isPro: true, currentCount: 10, addingCount: 5 }).allowed,
      true
    );

    // Teachers limit (max 2)
    assert.equal(
      checkTeacherAdditionAllowed({ isPro: false, currentCount: 1 }).allowed,
      true
    );
    assert.equal(
      checkTeacherAdditionAllowed({ isPro: false, currentCount: 2 }).allowed,
      false
    );
    assert.equal(
      checkTeacherAdditionAllowed({ isPro: true, currentCount: 25 }).allowed,
      true
    );

    // Schedules per teacher limit (max 1 per teacher)
    assert.equal(
      checkTeacherScheduleAllowed({
        isPro: false,
        teacherId: 'teacher-1',
        packages: [{ id: 'pkg-other', teacherId: 'teacher-2' }],
      }).allowed,
      true
    );
    assert.equal(
      checkTeacherScheduleAllowed({
        isPro: false,
        teacherId: 'teacher-1',
        packages: [{ id: 'pkg-1', teacherId: 'teacher-1' }],
      }).allowed,
      false
    );
    // Editing the teacher's own single schedule stays allowed
    assert.equal(
      checkTeacherScheduleAllowed({
        isPro: false,
        teacherId: 'teacher-1',
        packages: [{ id: 'pkg-1', teacherId: 'teacher-1' }],
        editingPackageId: 'pkg-1',
      }).allowed,
      true
    );
    assert.equal(
      checkTeacherScheduleAllowed({
        isPro: true,
        teacherId: 'teacher-1',
        packages: [
          { id: 'pkg-1', teacherId: 'teacher-1' },
          { id: 'pkg-2', teacherId: 'teacher-1' },
        ],
      }).allowed,
      true
    );
  });

  it('gates violation tolerance (4x/5x), school logo editing, security toggles, and auto-resets expired Pro settings', () => {
    // Tolerance 1x..3x allowed in Reguler, 4x/5x Pro-only
    assert.equal(canUseViolationTolerance(false, 1), true);
    assert.equal(canUseViolationTolerance(false, 2), true);
    assert.equal(canUseViolationTolerance(false, 3), true);
    assert.equal(canUseViolationTolerance(false, 4), false);
    assert.equal(canUseViolationTolerance(false, 5), false);
    assert.equal(canUseViolationTolerance(true, 4), true);
    assert.equal(canUseViolationTolerance(true, 5), true);

    // Logo change locked in Reguler
    assert.equal(canChangeSchoolLogo(false), false);
    assert.equal(canChangeSchoolLogo(true), true);

    // Security sanitization for Mode Reguler
    const sanitized = sanitizeSecurityForMode(
      {
        requireFullscreen: true,
        requireCameraMonitoring: true,
        detectTabSwitchAndSplitScreen: true,
        blockRightClickAndCopyPaste: true,
        enableDynamicWatermark: true,
        showScoreAndExplanationAuto: true,
        maxViolationTolerance: 5,
      },
      false
    );
    assert.equal(sanitized.requireFullscreen, true);
    assert.equal(sanitized.requireCameraMonitoring, false);
    assert.equal(sanitized.enableDynamicWatermark, false);
    assert.equal(sanitized.showScoreAndExplanationAuto, false);
    assert.equal(sanitized.maxViolationTolerance, 3);

    // Auto-rollback when Pro expires
    const db = createInitialSeedDatabase();
    const defaultLogo = db.school.logoUrl;
    db.theme = { mode: 'dark', accent: 'emerald', font: 'outfit', backgroundAnimation: 'aurora' };
    db.security = {
      requireFullscreen: true,
      requireCameraMonitoring: true,
      detectTabSwitchAndSplitScreen: true,
      blockRightClickAndCopyPaste: true,
      enableDynamicWatermark: true,
      showScoreAndExplanationAuto: true,
      maxViolationTolerance: 5,
    };
    db.proctorConfig = {
      ...db.proctorConfig,
      enabled: true,
    };
    db.school = {
      ...db.school,
      logoUrl: 'https://example.com/custom-logo.png',
    };

    const rolled = enforceRegularModeDefaults(db, defaultLogo);
    assert.equal(rolled.changed, true);
    assert.deepEqual(rolled.nextDb.theme, {
      mode: 'light',
      accent: 'indigo',
      font: 'plus-jakarta',
      backgroundAnimation: 'none',
    });
    assert.equal(rolled.nextDb.security.requireCameraMonitoring, false);
    assert.equal(rolled.nextDb.security.enableDynamicWatermark, false);
    assert.equal(rolled.nextDb.security.showScoreAndExplanationAuto, false);
    assert.equal(rolled.nextDb.security.maxViolationTolerance, 3);
    assert.equal(rolled.nextDb.proctorConfig.enabled, false);
    assert.equal(rolled.nextDb.school.logoUrl, defaultLogo);

    // Second pass is idempotent (changed === false)
    const secondPass = enforceRegularModeDefaults(rolled.nextDb, defaultLogo);
    assert.equal(secondPass.changed, false);
  });

  it('validates QRIS image data URLs strictly (PNG/JPEG only, size bounded)', () => {
    assert.equal(validateQrisImageDataUrl('').ok, true);

    const validPng =
      'data:image/png;base64,' + Buffer.alloc(64, 7).toString('base64');
    assert.equal(validateQrisImageDataUrl(validPng).ok, true);

    const validJpeg =
      'data:image/jpeg;base64,' + Buffer.alloc(64, 9).toString('base64');
    assert.equal(validateQrisImageDataUrl(validJpeg).ok, true);

    // Reject SVG / HTML / invalid MIME
    const badSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg></svg>').toString('base64');
    assert.equal(validateQrisImageDataUrl(badSvg).ok, false);

    // Reject too tiny
    assert.equal(validateQrisImageDataUrl('data:image/png;base64,AA==').ok, false);
  });
});
