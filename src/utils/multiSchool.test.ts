import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAbsoluteUrl,
  buildProPlanOptions,
  buildSchoolAdminLoginPath,
  buildSchoolPortalPath,
  buildSchoolStaffPath,
  buildSuperAdminPath,
  calculateTierPromoPricing,
  canSchoolAccessExamPortal,
  canSchoolAdminLogin,
  DEFAULT_PLATFORM_LOGO_URL,
  DEFAULT_PRO_QUOTA_TIERS,
  DEFAULT_SCHOOL_ID,
  DEFAULT_SCHOOL_SLUG,
  ensureUniqueSchoolSlug,
  getTenantStorageKeys,
  isValidSchoolSlug,
  parsePlatformRoute,
  sanitizeProPromos,
  sanitizeProQuotaTiers,
  slugifySchoolName,
  validateProProofPayload,
  validateSchoolRegistrationInput,
} from './multiSchool';

describe('multiSchool routing & tenant helpers', () => {
  it('parses separated routes for gateway, admin sekolah, super admin, and school portal', () => {
    assert.deepEqual(parsePlatformRoute('/'), { kind: 'gateway', initialTab: 'school_admin' });
    assert.deepEqual(parsePlatformRoute('/daftar'), { kind: 'gateway', initialTab: 'register' });
    assert.deepEqual(parsePlatformRoute('/daftar-sekolah'), {
      kind: 'gateway',
      initialTab: 'register',
    });
    assert.deepEqual(parsePlatformRoute('/status'), { kind: 'gateway', initialTab: 'status' });
    assert.deepEqual(parsePlatformRoute('/admin-sekolah'), {
      kind: 'school_admin_login',
      prefillSlug: undefined,
    });
    assert.deepEqual(parsePlatformRoute('/super-admin'), { kind: 'super_admin' });
    assert.deepEqual(parsePlatformRoute('/sekolah/sma-negeri-1-kabun'), {
      kind: 'school_portal',
      slug: 'sma-negeri-1-kabun',
      initialStaffRole: null,
    });
    assert.deepEqual(parsePlatformRoute('/sekolah/sma-negeri-1-kabun/guru'), {
      kind: 'school_portal',
      slug: 'sma-negeri-1-kabun',
      initialStaffRole: 'teacher',
    });
    assert.deepEqual(parsePlatformRoute('/sekolah/sma-negeri-1-kabun/pengawas'), {
      kind: 'school_portal',
      slug: 'sma-negeri-1-kabun',
      initialStaffRole: 'proctor',
    });
  });

  it('builds consistent separated URLs for each role', () => {
    assert.equal(buildSuperAdminPath(), '/super-admin');
    assert.equal(buildSchoolAdminLoginPath(), '/admin-sekolah');
    assert.equal(buildSchoolPortalPath(DEFAULT_SCHOOL_SLUG), '/sekolah/sma-negeri-1-kabun');
    assert.equal(
      buildSchoolStaffPath(DEFAULT_SCHOOL_SLUG, 'teacher'),
      '/sekolah/sma-negeri-1-kabun/guru'
    );
    assert.equal(
      buildSchoolStaffPath(DEFAULT_SCHOOL_SLUG, 'guru'),
      '/sekolah/sma-negeri-1-kabun/guru'
    );
    assert.equal(
      buildSchoolStaffPath(DEFAULT_SCHOOL_SLUG, 'proctor'),
      '/sekolah/sma-negeri-1-kabun/pengawas'
    );
    assert.equal(
      buildAbsoluteUrl('/sekolah/sma-negeri-1-kabun', 'https://exam.example.sch.id/'),
      'https://exam.example.sch.id/sekolah/sma-negeri-1-kabun'
    );
  });

  it('generates clean unique slugs and validates format', () => {
    assert.equal(slugifySchoolName('SMA Negeri 2 Harapan!'), 'sma-negeri-2-harapan');
    assert.equal(isValidSchoolSlug('sma-negeri-2-harapan'), true);
    assert.equal(isValidSchoolSlug('a'), false);
    assert.equal(isValidSchoolSlug('Invalid Slug!'), false);
    assert.equal(
      ensureUniqueSchoolSlug('SMA Negeri 1 Kabun', ['sma-negeri-1-kabun']),
      'sma-negeri-1-kabun-2'
    );
  });

  it('enforces approval status gates for both exam portal and school admin login', () => {
    assert.equal(canSchoolAccessExamPortal({ status: 'approved' }).allowed, true);
    assert.equal(canSchoolAccessExamPortal({ status: 'pending' }).allowed, false);
    assert.equal(canSchoolAccessExamPortal({ status: 'rejected' }).allowed, false);
    assert.equal(canSchoolAccessExamPortal({ status: 'suspended' }).allowed, false);
    assert.equal(canSchoolAccessExamPortal(null).allowed, false);

    assert.equal(canSchoolAdminLogin('approved').allowed, true);
    assert.equal(canSchoolAdminLogin('pending').allowed, false);
    assert.match(canSchoolAdminLogin('pending').error || '', /menunggu konfirmasi/i);
    assert.match(
      canSchoolAdminLogin('rejected', 'NPSN tidak cocok').error || '',
      /NPSN tidak cocok/
    );
    assert.equal(canSchoolAdminLogin('suspended').allowed, false);
  });

  it('validates school registration input strictly', () => {
    const invalid = validateSchoolRegistrationInput({ schoolName: 'SM' });
    assert.equal(invalid.ok, false);

    const valid = validateSchoolRegistrationInput({
      schoolName: 'SMA Negeri 2 Harapan',
      npsn: '20209988',
      level: 'SMA / MA',
      city: 'Pekanbaru',
      province: 'Riau',
      principalName: 'Drs. Budi Santoso',
      contactEmail: 'admin@sman2harapan.sch.id',
      contactPhone: '081234567890',
      adminUsername: 'AdminSmanda',
      adminPassword: 'Password123!',
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.cleaned.adminUsername, 'adminsmanda');
      assert.equal(valid.cleaned.npsn, '20209988');
    }
  });

  it('keeps legacy storage keys for default school and isolates new school tenants', () => {
    const defKeys = getTenantStorageKeys(DEFAULT_SCHOOL_ID);
    assert.equal(defKeys.dbKey, 'cerdasexam_cbt_db_v2');
    assert.equal(defKeys.sessionKey, 'cerdasexam_cbt_session_v2');

    const tenantKeys = getTenantStorageKeys('school-sma-negeri-2-harapan-abc123');
    assert.notEqual(tenantKeys.dbKey, defKeys.dbKey);
    assert.ok(tenantKeys.dbKey.includes('school-sma-negeri-2-harapan-abc123'));
    assert.notEqual(tenantKeys.answersBackupKey, defKeys.answersBackupKey);
  });

  it('supports hash-based fallback routes for static hosting compatibility', () => {
    assert.deepEqual(parsePlatformRoute('/', '', '#/sekolah/sma-negeri-1-kabun/guru'), {
      kind: 'school_portal',
      slug: 'sma-negeri-1-kabun',
      initialStaffRole: 'teacher',
    });
    assert.deepEqual(parsePlatformRoute('/', '', '#/sekolah/sma-negeri-1-kabun'), {
      kind: 'school_portal',
      slug: 'sma-negeri-1-kabun',
      initialStaffRole: null,
    });
  });

  it('validates Mode Pro payment proofs strictly by MIME, prefix, magic bytes, and size', () => {
    const pngBase64 = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(64, 1),
    ]).toString('base64');
    const jpegBase64 = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
      Buffer.alloc(64, 2),
    ]).toString('base64');
    const pdfBase64 = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n',
      'utf8'
    ).toString('base64');

    const validPng = validateProProofPayload({
      fileName: 'bukti.png',
      mimeType: 'image/png',
      dataUrl: `data:image/png;base64,${pngBase64}`,
    });
    assert.equal(validPng.ok, true);

    const validJpeg = validateProProofPayload({
      fileName: 'bukti.jpg',
      mimeType: 'image/jpeg',
      dataUrl: `data:image/jpeg;base64,${jpegBase64}`,
    });
    assert.equal(validJpeg.ok, true);

    const validPdf = validateProProofPayload({
      fileName: 'bukti.pdf',
      mimeType: 'application/pdf',
      dataUrl: `data:application/pdf;base64,${pdfBase64}`,
    });
    assert.equal(validPdf.ok, true);

    // Reject SVG/HTML XSS payload
    const svgReject = validateProProofPayload({
      fileName: 'xss.svg',
      mimeType: 'image/svg+xml' as 'image/png',
      dataUrl: `data:image/svg+xml;base64,${Buffer.from('<svg></svg>').toString('base64')}`,
    });
    assert.equal(svgReject.ok, false);

    // Reject spoofed magic bytes (HTML disguised as PNG)
    const spoofedPng = validateProProofPayload({
      fileName: 'fake.png',
      mimeType: 'image/png',
      dataUrl: `data:image/png;base64,${Buffer.from('<html>alert(1)</html>').toString('base64')}`,
    });
    assert.equal(spoofedPng.ok, false);
  });

  it('points DEFAULT_PLATFORM_LOGO_URL to the uploaded TY monogram logo asset', () => {
    assert.equal(
      DEFAULT_PLATFORM_LOGO_URL,
      '/assets/aistudio/Logo_Monogram_TY_Metalik_Modern_5798d2f7.png'
    );
  });

  it('provides multiple quota tiers per Mode Pro plan and computes all-package & selected-package Promo discounts', () => {
    const plans = buildProPlanOptions();
    assert.equal(plans.length, 3);
    for (const plan of plans) {
      assert.ok(plan.tiers.length >= 3, `Expected >=3 quota tiers for ${plan.id}`);
      // Sorted ascending by maxStudentsQuota
      for (let i = 1; i < plan.tiers.length; i++) {
        assert.ok(plan.tiers[i].maxStudentsQuota >= plan.tiers[i - 1].maxStudentsQuota);
      }
    }

    const sanitizedTiers = sanitizeProQuotaTiers(DEFAULT_PRO_QUOTA_TIERS);
    assert.ok(sanitizedTiers.length >= 9);

    const semester600 = plans
      .find((p) => p.id === 'pro_semester')!
      .tiers.find((t) => t.maxStudentsQuota === 600)!;
    const monthly200 = plans
      .find((p) => p.id === 'pro_monthly')!
      .tiers[0]!;

    const promos = sanitizeProPromos([
      {
        id: 'promo-all-10',
        code: 'HEMAT10',
        title: 'Promo Semua Paket 10%',
        discountType: 'percent',
        discountValue: 10,
        scope: 'all',
        targetTierIds: [],
        active: true,
      },
      {
        id: 'promo-sem-fixed',
        code: 'SEMESTER200',
        title: 'Potongan Khusus Semester 600',
        discountType: 'fixed',
        discountValue: 200000,
        scope: 'selected',
        targetTierIds: [semester600.id],
        active: true,
      },
      {
        id: 'promo-expired',
        code: 'EXPIRED50',
        title: 'Promo Kadaluarsa',
        discountType: 'percent',
        discountValue: 50,
        scope: 'all',
        targetTierIds: [],
        active: true,
        endsAt: '2020-01-01',
      },
    ]);

    // For semester600, best discount between 10% and Rp 200.000 is Rp 200.000
    const semPricing = calculateTierPromoPricing(semester600, promos);
    assert.equal(semPricing.appliedPromo?.code, 'SEMESTER200');
    assert.equal(semPricing.discountAmountIdr, 200000);
    assert.equal(semPricing.finalPriceIdr, semester600.priceIdr - 200000);

    // For monthly200, selected promo doesn't apply -> falls back to 10% all-package promo
    const monPricing = calculateTierPromoPricing(monthly200, promos);
    assert.equal(monPricing.appliedPromo?.code, 'HEMAT10');
    assert.equal(monPricing.discountAmountIdr, Math.round(monthly200.priceIdr * 0.1));

    // Expired promo is never applied even if explicitly requested
    const expPricing = calculateTierPromoPricing(monthly200, promos, { promoCode: 'EXPIRED50' });
    assert.equal(expPricing.appliedPromo, null);
    assert.equal(expPricing.finalPriceIdr, monthly200.priceIdr);
  });
});
