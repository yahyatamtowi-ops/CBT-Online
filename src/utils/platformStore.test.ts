import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPasswordScrypt,
  PlatformRegistryStore,
  verifyPasswordScrypt,
} from './platformStore';
import { DEFAULT_SCHOOL_ID } from './multiSchool';

describe('PlatformRegistryStore multi-school auth & approval workflow', () => {
  it('hashes and verifies passwords with scrypt securely', () => {
    const hash = hashPasswordScrypt('RahasiaSekolah123!');
    assert.ok(hash.startsWith('scrypt$'));
    assert.equal(verifyPasswordScrypt('RahasiaSekolah123!', hash), true);
    assert.equal(verifyPasswordScrypt('Salah123!', hash), false);
  });

  it('pre-seeds SMA Negeri 1 Kabun as approved default school with working Admin Sekolah login', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    const pub = store.findPublicSchoolBySlugOrNpsn('sma-negeri-1-kabun');
    assert.ok(pub);
    assert.equal(pub.status, 'approved');
    assert.equal(pub.npsn, '10402920');
    assert.equal('adminPasswordHash' in pub, false);

    const login = store.loginSchoolAdmin({
      schoolIdentifier: '10402920',
      username: 'smansakabun',
      password: 'Smansakabun123!',
    });
    assert.equal(login.ok, true);
    if (login.ok) {
      assert.equal(login.session.role, 'school_admin');
      assert.equal(login.school.id, DEFAULT_SCHOOL_ID);
      assert.ok(store.verifyBearerToken(`Bearer ${login.session.token}`));
      store.revokeBearerToken(`Bearer ${login.session.token}`);
      assert.equal(store.verifyBearerToken(`Bearer ${login.session.token}`), null);
    }
  });

  it('supports one-time Super Admin first-run claim and blocks duplicate bootstrap attempts', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    assert.equal(store.getPublicStatus().superAdminConfigured, false);

    const claim = store.bootstrapSuperAdmin({
      username: 'masterpusat',
      password: 'MasterPassword123!',
      displayName: 'Master Pusat',
    });
    assert.equal(claim.ok, true);
    assert.equal(store.getPublicStatus().superAdminConfigured, true);

    const secondClaim = store.bootstrapSuperAdmin({
      username: 'attacker',
      password: 'AttackerPassword123!',
    });
    assert.equal(secondClaim.ok, false);
    if (!secondClaim.ok) assert.equal(secondClaim.status, 409);

    const badLogin = store.loginSuperAdmin({
      username: 'masterpusat',
      password: 'WrongPassword!',
    });
    assert.equal(badLogin.ok, false);

    const goodLogin = store.loginSuperAdmin({
      username: 'masterpusat',
      password: 'MasterPassword123!',
    });
    assert.equal(goodLogin.ok, true);
  });

  it('requires Super Admin confirmation before newly registered School Admin can log in', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => ({
        username: 'superadmin',
        password: 'EnvSuperPassword123!',
        displayName: 'Super Admin Env',
      }),
    });

    const reg = store.registerSchool({
      schoolName: 'SMA Negeri 2 Harapan',
      npsn: '20209988',
      level: 'SMA / MA',
      city: 'Pekanbaru',
      province: 'Riau',
      principalName: 'Ibu Ratna',
      contactEmail: 'admin@sman2harapan.sch.id',
      contactPhone: '081234567890',
      adminUsername: 'adminsmanda',
      adminPassword: 'Password123!',
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;

    assert.equal(reg.school.status, 'pending');
    assert.equal(reg.school.slug, 'sma-negeri-2-harapan');

    // Login MUST be blocked while pending
    const blockedLogin = store.loginSchoolAdmin({
      schoolIdentifier: '20209988',
      username: 'adminsmanda',
      password: 'Password123!',
    });
    assert.equal(blockedLogin.ok, false);
    if (!blockedLogin.ok) {
      assert.equal(blockedLogin.status, 403);
      assert.match(blockedLogin.error, /Menunggu Konfirmasi/i);
    }

    // Super Admin approves the school
    const approved = store.updateSchoolStatus(reg.school.id, 'approved', 'Super Admin Env', {
      maxStudents: 1200,
    });
    assert.equal(approved.ok, true);
    if (approved.ok) {
      assert.equal(approved.school.status, 'approved');
      assert.equal(approved.school.maxStudents, 1200);
    }

    // Now School Admin login succeeds
    const okLogin = store.loginSchoolAdmin({
      schoolIdentifier: '20209988',
      username: 'adminsmanda',
      password: 'Password123!',
    });
    assert.equal(okLogin.ok, true);

    // Suspending immediately blocks login again
    store.updateSchoolStatus(reg.school.id, 'suspended', 'Super Admin Env');
    const suspendedLogin = store.loginSchoolAdmin({
      schoolIdentifier: '20209988',
      username: 'adminsmanda',
      password: 'Password123!',
    });
    assert.equal(suspendedLogin.ok, false);

    // Both non-default school and default school (SMA Negeri 1 Kabun) can be deleted permanently
    const delNew = store.deleteSchool(reg.school.id, 'Super Admin Env');
    assert.equal(delNew.ok, true);
    const delDef = store.deleteSchool(DEFAULT_SCHOOL_ID, 'Super Admin Env');
    assert.equal(delDef.ok, true);
    assert.equal(store.listPublicSchools().length, 0);

    // Rehydrating exported state into a fresh store instance MUST NOT resurrect SMA Negeri 1 Kabun
    const exported = store.exportRegistryState();
    const freshStore = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });
    assert.equal(freshStore.hydrateRegistryState(exported), true);
    assert.equal(freshStore.listPublicSchools().length, 0);
    assert.equal(freshStore.findPublicSchoolBySlugOrNpsn('sma-negeri-1-kabun'), null);
  });

  it('allows Super Admin to edit school NPSN while enforcing format and uniqueness', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    const reg = store.registerSchool({
      schoolName: 'SMA Negeri 3 Bina Bangsa',
      npsn: '30301122',
      level: 'SMA / MA',
      city: 'Dumai',
      province: 'Riau',
      principalName: 'Pak Hendra',
      contactEmail: 'admin@sman3bb.sch.id',
      contactPhone: '081234567899',
      adminUsername: 'adminsmantiga',
      adminPassword: 'Password123!',
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;

    // Duplicate NPSN with default school (10402920) must be rejected with 409
    const dup = store.updateSchoolDetails(
      reg.school.id,
      { npsn: '10402920' },
      'Super Admin'
    );
    assert.equal(dup.ok, false);
    if (!dup.ok) assert.equal(dup.status, 409);

    // Invalid NPSN must be rejected with 400
    const bad = store.updateSchoolDetails(reg.school.id, { npsn: '12AB' }, 'Super Admin');
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.status, 400);

    // Valid unique NPSN succeeds
    const okUpdate = store.updateSchoolDetails(
      reg.school.id,
      { npsn: '30309999', maxStudents: 1500 },
      'Super Admin'
    );
    assert.equal(okUpdate.ok, true);
    if (okUpdate.ok) {
      assert.equal(okUpdate.school.npsn, '30309999');
      assert.equal(okUpdate.school.maxStudents, 1500);
    }
  });

  it('handles Mode Pro submission, Super Admin approval/rejection, and safe backup export', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    const pngBase64 = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(64, 1),
    ]).toString('base64');
    const submit = store.submitProUpgradeRequest(
      DEFAULT_SCHOOL_ID,
      {
        planId: 'pro_semester',
        tierId: 'pro_semester_3500',
        paymentMethod: 'Transfer Bank',
        senderName: 'Bendahara SMAN 1 Kabun',
        transferNote: 'REF-001',
        proof: {
          fileName: 'transfer.png',
          mimeType: 'image/png',
          dataUrl: `data:image/png;base64,${pngBase64}`,
        },
      },
      'Admin SMAN 1 Kabun'
    );
    assert.equal(submit.ok, true);
    if (!submit.ok) return;

    assert.equal(submit.request.status, 'pending');
    assert.equal(submit.school.proStatus, 'pending');

    const overviewBefore = store.getSuperAdminOverview();
    assert.equal(overviewBefore.stats.pendingProRequests, 1);

    const approve = store.reviewProUpgradeRequest(
      submit.request.id,
      { status: 'approved' },
      'Super Admin Pusat'
    );
    assert.equal(approve.ok, true);
    if (approve.ok) {
      assert.equal(approve.request.status, 'approved');
      assert.equal(approve.school?.proStatus, 'active');
      assert.ok(approve.school?.proExpiresAt);
      assert.ok((approve.school?.maxStudents || 0) >= 3500);
    }

    const backupRaw = store.exportRegistryBackup();
    const parsed = JSON.parse(backupRaw);
    assert.ok(Array.isArray(parsed.schools));
    assert.ok(Array.isArray(parsed.proRequests));
    assert.equal('adminPasswordHash' in parsed.schools[0], false);
    assert.equal('dataUrl' in parsed.proRequests[0].proof, false);
  });

  it('persists Bank, QRIS (with image validation), DANA payment channels and platform Theme/Font settings', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    // Reject invalid QRIS data URL
    const badQris = store.updateSettings(
      { proPaymentQrisImageUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
      'Super Admin'
    );
    assert.equal(badQris.ok, false);

    const validQrisPng =
      'data:image/png;base64,' + Buffer.alloc(96, 3).toString('base64');

    const okUpdate = store.updateSettings(
      {
        proPaymentBankEnabled: true,
        proPaymentBankName: 'Bank Mandiri',
        proPaymentAccountNumber: '1080012345678',
        proPaymentAccountHolder: 'PT CerdasExam Nusantara',
        proPaymentQrisEnabled: true,
        proPaymentQrisMerchantName: 'CerdasExam Official QRIS',
        proPaymentQrisNmid: 'ID1020304050607',
        proPaymentQrisImageUrl: validQrisPng,
        proPaymentQrisNote: 'Scan via mobile banking atau e-wallet',
        proPaymentDanaEnabled: true,
        proPaymentDanaNumber: '0813-7777-8888',
        proPaymentDanaHolder: 'Bendahara Pusat CerdasExam',
        platformThemeMode: 'dark',
        platformThemeAccent: 'emerald',
        platformFontFamily: 'outfit',
      },
      'Super Admin'
    );
    assert.equal(okUpdate.ok, true);
    if (!okUpdate.ok) return;

    assert.equal(okUpdate.settings.proPaymentBankName, 'Bank Mandiri');
    assert.equal(okUpdate.settings.proPaymentQrisMerchantName, 'CerdasExam Official QRIS');
    assert.equal(okUpdate.settings.proPaymentQrisImageUrl, validQrisPng);
    assert.equal(okUpdate.settings.proPaymentDanaNumber, '0813-7777-8888');
    assert.equal(okUpdate.settings.platformThemeMode, 'dark');
    assert.equal(okUpdate.settings.platformThemeAccent, 'emerald');
    assert.equal(okUpdate.settings.platformFontFamily, 'outfit');

    const proOverview = store.getSchoolProOverview(DEFAULT_SCHOOL_ID);
    assert.equal(proOverview.ok, true);
    if (!proOverview.ok) return;
    assert.equal(proOverview.payload.paymentInfo.bankName, 'Bank Mandiri');
    assert.equal(proOverview.payload.paymentInfo.qrisEnabled, true);
    assert.equal(proOverview.payload.paymentInfo.qrisImageUrl, validQrisPng);
    assert.equal(proOverview.payload.paymentInfo.danaEnabled, true);
    assert.equal(proOverview.payload.paymentInfo.danaNumber, '0813-7777-8888');
  });

  it('starts default school in Mode Reguler (72 students), applies Super Admin Pro prices, and auto-reverts expired Mode Pro', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    const defaultSchool = store.findPublicSchoolBySlugOrNpsn('sma-negeri-1-kabun');
    assert.ok(defaultSchool);
    assert.equal(defaultSchool.proStatus, 'free');
    assert.equal(defaultSchool.maxStudents, 72);

    // Update Pro pricing from Super Admin
    const priceRes = store.updateSettings(
      {
        proPriceMonthlyIdr: 249000,
        proPriceSemesterIdr: 999000,
        proPriceAnnualIdr: 1699000,
      },
      'Super Admin Pusat'
    );
    assert.equal(priceRes.ok, true);
    if (!priceRes.ok) return;
    assert.equal(priceRes.settings.proPriceMonthlyIdr, 249000);
    assert.equal(priceRes.settings.proPriceSemesterIdr, 999000);
    assert.equal(priceRes.settings.proPriceAnnualIdr, 1699000);

    const proOverview = store.getSchoolProOverview(DEFAULT_SCHOOL_ID);
    assert.equal(proOverview.ok, true);
    if (!proOverview.ok) return;
    assert.equal(
      proOverview.payload.plans.find((p) => p.id === 'pro_monthly')?.priceIdr,
      249000
    );
    assert.equal(
      proOverview.payload.plans.find((p) => p.id === 'pro_semester')?.priceIdr,
      999000
    );
    assert.equal(
      proOverview.payload.plans.find((p) => p.id === 'pro_annual')?.priceIdr,
      1699000
    );

    // Submit & approve Pro request uses updated price
    const pngBase64 = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(64, 2),
    ]).toString('base64');
    const submit = store.submitProUpgradeRequest(
      DEFAULT_SCHOOL_ID,
      {
        planId: 'pro_monthly',
        paymentMethod: 'QRIS',
        senderName: 'Operator SMAN 1 Kabun',
        proof: {
          fileName: 'qris.png',
          mimeType: 'image/png',
          dataUrl: `data:image/png;base64,${pngBase64}`,
        },
      },
      'Admin SMAN 1 Kabun'
    );
    assert.equal(submit.ok, true);
    if (!submit.ok) return;
    assert.equal(submit.request.amountIdr, 249000);

    const approve = store.reviewProUpgradeRequest(
      submit.request.id,
      { status: 'approved' },
      'Super Admin Pusat'
    );
    assert.equal(approve.ok, true);
    if (!approve.ok || !approve.school?.proExpiresAt) return;
    assert.equal(approve.school.proStatus, 'active');
    assert.equal(approve.school.maxStudents, 150);

    // Simulate time passing beyond proExpiresAt -> automatic reversion to Mode Reguler
    const afterExpiry = Date.parse(approve.school.proExpiresAt) + 60_000;
    const reverted = store.reconcileExpiredProSubscriptions(afterExpiry);
    assert.equal(reverted, true);

    const afterSchool = store.findPublicSchoolBySlugOrNpsn('sma-negeri-1-kabun');
    assert.ok(afterSchool);
    assert.equal(afterSchool.proStatus, 'free');
    assert.equal(afterSchool.maxStudents, 72);
    assert.equal(afterSchool.proExpiresAt, undefined);
  });

  it('persists custom Pro & Regular quotas in Pengaturan Harga & Kuota, propagates them to plans, and reverts expired Pro to configured regularMaxStudents', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    const quotaRes = store.updateSettings(
      {
        proPriceMonthlyIdr: 299000,
        proPriceSemesterIdr: 1299000,
        proPriceAnnualIdr: 2299000,
        proQuotaMonthly: 2500,
        proQuotaSemester: 4200,
        proQuotaAnnual: 7500,
        regularMaxStudents: 108,
        regularMaxClasses: 3,
        regularMaxTeachers: 4,
        regularMaxSchedulesPerTeacher: 2,
      },
      'Super Admin Pusat'
    );
    assert.equal(quotaRes.ok, true);
    if (!quotaRes.ok) return;
    assert.equal(quotaRes.settings.proQuotaMonthly, 2500);
    assert.equal(quotaRes.settings.proQuotaSemester, 4200);
    assert.equal(quotaRes.settings.proQuotaAnnual, 7500);
    assert.equal(quotaRes.settings.regularMaxStudents, 108);
    assert.equal(quotaRes.settings.regularMaxClasses, 3);
    assert.equal(quotaRes.settings.regularMaxTeachers, 4);
    assert.equal(quotaRes.settings.regularMaxSchedulesPerTeacher, 2);

    const proOverview = store.getSchoolProOverview(DEFAULT_SCHOOL_ID);
    assert.equal(proOverview.ok, true);
    if (!proOverview.ok) return;
    const monthly = proOverview.payload.plans.find((p) => p.id === 'pro_monthly');
    const semester = proOverview.payload.plans.find((p) => p.id === 'pro_semester');
    const annual = proOverview.payload.plans.find((p) => p.id === 'pro_annual');
    assert.equal(monthly?.maxStudentsQuota, 2500);
    assert.equal(semester?.maxStudentsQuota, 4200);
    assert.equal(annual?.maxStudentsQuota, 7500);
    assert.ok(annual?.highlights.some((h) => h.includes('7.500')));

    // Approve Pro Annual -> school receives custom 7500 quota
    const pngBase64 = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(64, 3),
    ]).toString('base64');
    const req = store.submitProUpgradeRequest(
      DEFAULT_SCHOOL_ID,
      {
        planId: 'pro_annual',
        tierId: 'pro_annual_5000',
        paymentMethod: 'Transfer Rekening Bank',
        senderName: 'Bendahara Sekolah',
        proof: {
          fileName: 'bukti.png',
          mimeType: 'image/png',
          dataUrl: `data:image/png;base64,${pngBase64}`,
        },
      },
      'Admin SMAN 1 Kabun'
    );
    assert.equal(req.ok, true);
    if (!req.ok) return;

    const approved = store.reviewProUpgradeRequest(
      req.request.id,
      { status: 'approved' },
      'Super Admin Pusat'
    );
    assert.equal(approved.ok, true);
    if (!approved.ok || !approved.school?.proExpiresAt) return;
    assert.equal(approved.school.maxStudents, 7500);

    // Expire subscription -> school reverts to custom regularMaxStudents (108)
    const expiredAt = Date.parse(approved.school.proExpiresAt) + 60_000;
    assert.equal(store.reconcileExpiredProSubscriptions(expiredAt), true);
    const revertedSchool = store.findPublicSchoolBySlugOrNpsn('sma-negeri-1-kabun');
    assert.equal(revertedSchool?.proStatus, 'free');
    assert.equal(revertedSchool?.maxStudents, 108);
  });

  it('verifies stateless HMAC bearer tokens across separate serverless instances and syncs theme/state via export/hydrate', () => {
    const sharedSecret = 'netlify-multi-lambda-test-secret';
    const instanceA = new PlatformRegistryStore({
      dataFilePath: null,
      sessionSecret: sharedSecret,
      getEnvSuperAdmin: () => null,
    });

    const login = instanceA.loginSuperAdminWithGoogle({
      email: 'tamtowiyahya65@gmail.com',
      displayName: 'Master Admin Google',
      photoUrl: 'https://lh3.googleusercontent.com/avatar.png',
    });
    assert.equal(login.ok, true);
    if (!login.ok) return;

    assert.ok(login.session.token.startsWith('ce1.'));

    // Instance A saves appearance settings
    const saved = instanceA.updateSettings(
      {
        platformThemeMode: 'dark',
        platformThemeAccent: 'emerald',
        platformFontFamily: 'outfit',
        platformBackgroundAnimation: 'aurora',
      },
      login.session.displayName
    );
    assert.equal(saved.ok, true);

    // Brand-new Instance B (simulating another Netlify Lambda container or cold start)
    const instanceB = new PlatformRegistryStore({
      dataFilePath: null,
      sessionSecret: sharedSecret,
      getEnvSuperAdmin: () => null,
    });

    // Hydrate Blobs snapshot from Instance A into Instance B
    const exported = instanceA.exportRegistryState();
    assert.equal(instanceB.hydrateRegistryState(exported), true);

    // Token issued by Instance A MUST stay valid on Instance B without logging out
    const verified = instanceB.verifyBearerToken(`Bearer ${login.session.token}`);
    assert.ok(verified);
    assert.equal(verified.role, 'super_admin');
    assert.equal(verified.email, 'tamtowiyahya65@gmail.com');
    assert.equal(verified.authProvider, 'google');

    // Hydrated appearance settings match Instance A
    const pubStatus = instanceB.getPublicStatus();
    assert.equal(pubStatus.settings.platformThemeMode, 'dark');
    assert.equal(pubStatus.settings.platformThemeAccent, 'emerald');
    assert.equal(pubStatus.settings.platformFontFamily, 'outfit');
    assert.equal(pubStatus.settings.platformBackgroundAnimation, 'aurora');

    // Tampered token MUST be rejected
    const tampered = `${login.session.token.slice(0, -4)}AAAA`;
    assert.equal(instanceB.verifyBearerToken(`Bearer ${tampered}`), null);

    // Explicit logout on Instance B revokes token and propagates via export/hydrate back to Instance A
    instanceB.revokeBearerToken(`Bearer ${login.session.token}`);
    assert.equal(instanceB.verifyBearerToken(`Bearer ${login.session.token}`), null);
    instanceA.hydrateRegistryState(instanceB.exportRegistryState());
    assert.equal(instanceA.verifyBearerToken(`Bearer ${login.session.token}`), null);
  });

  it('validates and persists platformLogoUrl without affecting individual school logos', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      sessionSecret: 'logo-isolation-test',
      getEnvSuperAdmin: () => null,
    });

    const schoolBefore = store.findPublicSchoolBySlugOrNpsn('sma-negeri-1-kabun');
    assert.ok(schoolBefore);
    const originalSchoolLogo = schoolBefore.logoUrl;

    // Reject SVG/invalid logo payload
    const badRes = store.updateSettings(
      { platformLogoUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
      'Super Admin Pusat'
    );
    assert.equal(badRes.ok, false);

    // Accept valid PNG logo data URL
    const validPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(64, 7),
    ]).toString('base64');
    const logoDataUrl = `data:image/png;base64,${validPng}`;

    const okRes = store.updateSettings({ platformLogoUrl: logoDataUrl }, 'Super Admin Pusat');
    assert.equal(okRes.ok, true);
    if (!okRes.ok) return;
    assert.equal(okRes.settings.platformLogoUrl, logoDataUrl);
    assert.equal(store.getPublicStatus().settings.platformLogoUrl, logoDataUrl);

    // Individual school logo MUST remain completely unaffected!
    const schoolAfter = store.findPublicSchoolBySlugOrNpsn('sma-negeri-1-kabun');
    assert.equal(schoolAfter?.logoUrl, originalSchoolLogo);
    assert.notEqual(schoolAfter?.logoUrl, logoDataUrl);

    // Clearing resets platformLogoUrl back to empty default
    const resetRes = store.updateSettings({ platformLogoUrl: '' }, 'Super Admin Pusat');
    assert.equal(resetRes.ok, true);
    assert.equal(store.getPublicStatus().settings.platformLogoUrl, '');
  });

  it('computes server-authoritative quota tier + Promo discounts on Pro upgrade requests and activates exact tier quota', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    const settingsUpdate = store.updateSettings(
      {
        proQuotaTiers: [
          {
            id: 'tier-m-300',
            planId: 'pro_monthly',
            label: 'Bulanan 300 Siswa',
            maxStudentsQuota: 300,
            priceIdr: 180000,
          },
          {
            id: 'tier-s-1000',
            planId: 'pro_semester',
            label: 'Semester 1.000 Siswa',
            maxStudentsQuota: 1000,
            priceIdr: 1000000,
          },
          {
            id: 'tier-a-2500',
            planId: 'pro_annual',
            label: 'Tahunan 2.500 Siswa',
            maxStudentsQuota: 2500,
            priceIdr: 2000000,
          },
        ],
        proPromos: [
          {
            id: 'promo-midyear',
            code: 'DISKON25',
            title: 'Diskon Tengah Tahun 25%',
            discountType: 'percent',
            discountValue: 25,
            scope: 'selected',
            targetTierIds: ['tier-s-1000'],
            active: true,
            createdAt: new Date().toISOString(),
          },
        ],
      },
      'Super Admin Pusat'
    );
    assert.equal(settingsUpdate.ok, true);

    const pngBase64 = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(64, 5),
    ]).toString('base64');

    const submit = store.submitProUpgradeRequest(
      DEFAULT_SCHOOL_ID,
      {
        planId: 'pro_semester',
        tierId: 'tier-s-1000',
        promoCode: 'DISKON25',
        paymentMethod: 'QRIS',
        senderName: 'Bendahara Sekolah',
        proof: {
          fileName: 'promo.png',
          mimeType: 'image/png',
          dataUrl: `data:image/png;base64,${pngBase64}`,
        },
      },
      'Admin SMAN 1 Kabun'
    );
    assert.equal(submit.ok, true);
    if (!submit.ok) return;

    assert.equal(submit.request.tierId, 'tier-s-1000');
    assert.equal(submit.request.maxStudentsQuota, 1000);
    assert.equal(submit.request.originalAmountIdr, 1000000);
    assert.equal(submit.request.discountAmountIdr, 250000);
    assert.equal(submit.request.amountIdr, 750000);
    assert.equal(submit.request.appliedPromoCode, 'DISKON25');

    const approved = store.reviewProUpgradeRequest(
      submit.request.id,
      { status: 'approved' },
      'Super Admin Pusat'
    );
    assert.equal(approved.ok, true);
    if (!approved.ok) return;
    assert.equal(approved.school?.proStatus, 'active');
    assert.equal(approved.school?.maxStudents, 1000);
  });

  it('supports realtime two-way Support Chat with unread counters, read receipts, tenant isolation, and cleanup on school deletion', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    const regB = store.registerSchool({
      schoolName: 'SMA Negeri 9 Nusantara',
      npsn: '90901234',
      level: 'SMA / MA',
      city: 'Bandung',
      province: 'Jawa Barat',
      principalName: 'Ibu Dewi',
      contactEmail: 'admin@sman9.sch.id',
      contactPhone: '081299998888',
      adminUsername: 'adminsman9',
      adminPassword: 'Password123!',
    });
    assert.equal(regB.ok, true);
    if (!regB.ok) return;
    store.updateSchoolStatus(regB.school.id, 'approved', 'Super Admin');

    // School A sends a message to Developer
    const m1 = store.sendSchoolSupportMessage(
      DEFAULT_SCHOOL_ID,
      'Halo Developer, mohon bantuan aktivasi paket Pro.',
      'Admin Kabun'
    );
    assert.equal(m1.ok, true);

    // Super Admin inbox shows 1 unread message for School A
    const inbox1 = store.getSuperAdminSupportInbox();
    assert.equal(inbox1.totalUnread, 1);
    assert.equal(store.getSuperAdminOverview().stats.supportUnreadCount, 1);
    assert.equal(
      inbox1.threads.find((t) => t.schoolId === DEFAULT_SCHOOL_ID)?.unreadForSuperAdmin,
      1
    );

    // Tenant isolation: School B MUST NOT see School A's messages
    const chatB = store.getSchoolSupportChat(regB.school.id);
    assert.equal(chatB.ok, true);
    if (chatB.ok) {
      assert.equal(chatB.payload.messages.length, 0);
    }

    // Super Admin reads and replies to School A
    const readBySa = store.markSuperAdminSupportRead(DEFAULT_SCHOOL_ID);
    assert.equal(readBySa.ok, true);
    assert.equal(store.getSuperAdminSupportInbox().totalUnread, 0);

    const reply = store.sendSuperAdminSupportMessage(
      DEFAULT_SCHOOL_ID,
      'Halo! Paket Pro siap diproses, silakan unggah bukti transfer.',
      'Developer Pusat'
    );
    assert.equal(reply.ok, true);

    // School A sees unread count = 1 from Developer reply
    const chatA1 = store.getSchoolSupportChat(DEFAULT_SCHOOL_ID);
    assert.equal(chatA1.ok, true);
    if (chatA1.ok) {
      assert.equal(chatA1.payload.messages.length, 2);
      assert.equal(chatA1.payload.unreadCount, 1);
    }

    // School A marks read -> unread count drops to 0
    store.markSchoolSupportRead(DEFAULT_SCHOOL_ID);
    const chatA2 = store.getSchoolSupportChat(DEFAULT_SCHOOL_ID);
    assert.equal(chatA2.ok, true);
    if (chatA2.ok) {
      assert.equal(chatA2.payload.unreadCount, 0);
    }

    // Deleting default school cleans up its support messages too
    const del = store.deleteSchool(DEFAULT_SCHOOL_ID, 'Super Admin');
    assert.equal(del.ok, true);
    const inboxAfterDel = store.getSuperAdminSupportInbox();
    assert.equal(
      inboxAfterDel.threads.some((t) => t.schoolId === DEFAULT_SCHOOL_ID),
      false
    );
  });
});


