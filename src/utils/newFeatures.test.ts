import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PlatformRegistryStore } from './platformStore.ts';
import { DEFAULT_SCHOOL_ID } from './multiSchool.ts';
import { buildLoginWelcomeMessage } from './audioAlert.ts';
import { resolveEffectiveNotificationSoundConfig } from './notificationSound.ts';
import { buildProReceiptFileName } from './proReceiptPdf.ts';
import {
  validateNotificationAudioDataUrl,
  validateSuperAdminSignaturePngDataUrl,
} from './proEntitlements.ts';

function makeValidPngDataUrl(seed = 1): string {
  const bytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(64, seed),
  ]);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

function makeValidWavDataUrl(): string {
  // Minimal RIFF/WAVE header + silence samples (> 64 bytes)
  const buf = Buffer.alloc(128, 0);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(120, 4);
  buf.write('WAVE', 8);
  return `data:audio/wav;base64,${buf.toString('base64')}`;
}

describe('Forgot Password, Pro Receipt Auto-Message, Batal Setujui, Signature PNG & Notification Sound', () => {
  it('recovers School Admin password by matching username + NPSN and rejects mismatches generically', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    // Wrong NPSN fails with 400
    const badNpsn = store.recoverSchoolAdminPassword({
      username: 'smansakabun',
      npsn: '99999999',
      newPassword: 'PasswordBaru123!',
    });
    assert.equal(badNpsn.ok, false);
    if (!badNpsn.ok) {
      assert.equal(badNpsn.status, 400);
    }

    // Wrong username fails with identical generic error message
    const badUser = store.recoverSchoolAdminPassword({
      username: 'tidakada',
      npsn: '10402920',
      newPassword: 'PasswordBaru123!',
    });
    assert.equal(badUser.ok, false);
    if (!badUser.ok && !badNpsn.ok) {
      assert.equal(badUser.error, badNpsn.error);
    }

    // Too-short password rejected
    const shortPwd = store.recoverSchoolAdminPassword({
      username: 'smansakabun',
      npsn: '10402920',
      newPassword: '123',
    });
    assert.equal(shortPwd.ok, false);

    // Valid username (case-insensitive) + exact NPSN succeeds
    const okReset = store.recoverSchoolAdminPassword({
      username: 'SmansaKabun',
      npsn: '10402920',
      newPassword: 'PasswordBaru2026!',
    });
    assert.equal(okReset.ok, true);
    if (okReset.ok) {
      assert.equal(okReset.npsn, '10402920');
      assert.equal(okReset.username, 'smansakabun');
    }

    // Old password rejected, new password works
    const oldLogin = store.loginSchoolAdmin({
      schoolIdentifier: '10402920',
      username: 'smansakabun',
      password: 'Smansakabun123!',
    });
    assert.equal(oldLogin.ok, false);

    const newLogin = store.loginSchoolAdmin({
      schoolIdentifier: '10402920',
      username: 'smansakabun',
      password: 'PasswordBaru2026!',
    });
    assert.equal(newLogin.ok, true);
  });

  it('validates PNG-only Super Admin signature and audio-only notification sound uploads in PlatformSettings', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    // Signature rejects JPEG and SVG
    assert.equal(
      validateSuperAdminSignaturePngDataUrl(
        `data:image/jpeg;base64,${Buffer.alloc(64, 1).toString('base64')}`
      ).ok,
      false
    );
    const badSigRes = store.updateSettings(
      { superAdminSignaturePng: `data:image/jpeg;base64,${Buffer.alloc(64, 1).toString('base64')}` },
      'Super Admin'
    );
    assert.equal(badSigRes.ok, false);

    // Audio rejects image data URL
    assert.equal(validateNotificationAudioDataUrl(makeValidPngDataUrl(2)).ok, false);
    const badAudioRes = store.updateSettings(
      {
        incomingMessageSoundPreset: 'custom',
        incomingMessageSoundDataUrl: makeValidPngDataUrl(2),
      },
      'Super Admin'
    );
    assert.equal(badAudioRes.ok, false);

    // Valid PNG signature + WAV notification sound succeed and persist
    const sigPng = makeValidPngDataUrl(9);
    const wavUrl = makeValidWavDataUrl();
    const okSettings = store.updateSettings(
      {
        superAdminSignaturePng: sigPng,
        superAdminSignatureName: 'H. Ahmad Yahya, M.Pd.',
        incomingMessageSoundPreset: 'custom',
        incomingMessageSoundDataUrl: wavUrl,
        incomingMessageSoundName: 'notifikasi-kantor.wav',
      },
      'Super Admin'
    );
    assert.equal(okSettings.ok, true);
    if (!okSettings.ok) return;

    assert.equal(okSettings.settings.superAdminSignaturePng, sigPng);
    assert.equal(okSettings.settings.superAdminSignatureName, 'H. Ahmad Yahya, M.Pd.');
    assert.equal(okSettings.settings.incomingMessageSoundPreset, 'custom');
    assert.equal(okSettings.settings.incomingMessageSoundDataUrl, wavUrl);
    assert.equal(okSettings.settings.incomingMessageSoundName, 'notifikasi-kantor.wav');

    const pub = store.getPublicStatus();
    assert.equal(pub.settings.superAdminSignaturePng, sigPng);
    assert.equal(pub.settings.incomingMessageSoundName, 'notifikasi-kantor.wav');
  });

  it('auto-sends confirmation message with downloadable Pro receipt upon approval and supports Batal Setujui cancellation', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    const appLogo = makeValidPngDataUrl(4);
    const sigPng = makeValidPngDataUrl(8);
    store.updateSettings(
      {
        platformLogoUrl: appLogo,
        superAdminSignaturePng: sigPng,
        superAdminSignatureName: 'Master Admin CerdasExam',
      },
      'Master Admin'
    );

    const submit = store.submitProUpgradeRequest(
      DEFAULT_SCHOOL_ID,
      {
        planId: 'pro_semester',
        tierId: 'pro_semester_3500',
        paymentMethod: 'Transfer Rekening Bank',
        senderName: 'Bendahara SMA Negeri 1 Kabun',
        proof: {
          fileName: 'bukti-transfer.png',
          mimeType: 'image/png',
          dataUrl: makeValidPngDataUrl(5),
        },
      },
      'Admin SMAN 1 Kabun'
    );
    assert.equal(submit.ok, true);
    if (!submit.ok) return;

    // Cannot cancel a pending request
    const prematureCancel = store.reviewProUpgradeRequest(
      submit.request.id,
      { status: 'cancelled', cancelReason: 'Belum disetujui' },
      'Master Admin'
    );
    assert.equal(prematureCancel.ok, false);
    if (!prematureCancel.ok) assert.equal(prematureCancel.status, 400);

    // Approve request -> automatically pushes receipt message into school's chat inbox
    const approved = store.reviewProUpgradeRequest(
      submit.request.id,
      { status: 'approved' },
      'Master Admin'
    );
    assert.equal(approved.ok, true);
    if (!approved.ok) return;

    assert.equal(approved.request.status, 'approved');
    assert.equal(approved.school?.proStatus, 'active');
    assert.ok(approved.supportMessage);
    assert.equal(approved.supportMessage?.readBySchoolAdmin, false);
    assert.ok(approved.supportMessage?.receipt);
    assert.equal(approved.supportMessage?.receipt?.platformLogoUrl, appLogo);
    assert.equal(approved.supportMessage?.receipt?.superAdminSignaturePng, sigPng);
    assert.equal(
      approved.supportMessage?.receipt?.superAdminSignatureName,
      'Master Admin CerdasExam'
    );
    assert.match(approved.supportMessage!.receipt!.receiptNumber, /^STRUK-PRO-\d{8}-/);

    // School Admin inbox immediately shows unread message with receipt attached
    const chatAfterApprove = store.getSchoolSupportChat(DEFAULT_SCHOOL_ID);
    assert.equal(chatAfterApprove.ok, true);
    if (chatAfterApprove.ok) {
      assert.equal(chatAfterApprove.payload.unreadCount, 1);
      assert.equal(chatAfterApprove.payload.messages.length, 1);
      assert.ok(chatAfterApprove.payload.messages[0].receipt);
    }

    // Export + hydrate preserves receipt attachment cleanly
    const snapshot = store.exportRegistryState();
    const freshStore = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });
    assert.equal(freshStore.hydrateRegistryState(snapshot), true);
    const hydratedChat = freshStore.getSchoolSupportChat(DEFAULT_SCHOOL_ID);
    assert.equal(hydratedChat.ok, true);
    if (hydratedChat.ok) {
      assert.equal(
        hydratedChat.payload.messages[0].receipt?.receiptNumber,
        approved.supportMessage?.receipt?.receiptNumber
      );
      assert.equal(hydratedChat.payload.messages[0].receipt?.superAdminSignaturePng, sigPng);
    }

    // Batal Setujui -> reverts school to Mode Reguler (72 siswa) & sends notice message
    const cancelled = store.reviewProUpgradeRequest(
      submit.request.id,
      { status: 'cancelled', cancelReason: 'Bukti transfer duplikat' },
      'Master Admin'
    );
    assert.equal(cancelled.ok, true);
    if (!cancelled.ok) return;

    assert.equal(cancelled.request.status, 'cancelled');
    assert.equal(cancelled.request.cancelReason, 'Bukti transfer duplikat');
    assert.ok(cancelled.request.cancelledAt);
    assert.equal(cancelled.school?.proStatus, 'free');
    assert.equal(cancelled.school?.maxStudents, 72);
    assert.equal(cancelled.school?.proExpiresAt, undefined);
    assert.ok(cancelled.supportMessage);
    assert.match(cancelled.supportMessage!.body, /dibatalkan/i);

    const chatAfterCancel = store.getSchoolSupportChat(DEFAULT_SCHOOL_ID);
    assert.equal(chatAfterCancel.ok, true);
    if (chatAfterCancel.ok) {
      assert.equal(chatAfterCancel.payload.messages.length, 2);
      assert.equal(chatAfterCancel.payload.unreadCount, 2);
    }
  });

  it('formats welcome voice greetings, notification sound fallback, and PDF receipt filename', () => {
    const superMsg = buildLoginWelcomeMessage({
      role: 'super_admin',
      displayName: 'Yahya',
    });
    assert.match(superMsg, /Selamat datang,\s*Super Admin/i);
    assert.match(superMsg, /Yahya/);

    const schoolMsg = buildLoginWelcomeMessage({
      role: 'school_admin',
      displayName: 'Admin SMAN 1 Kabun',
      schoolName: 'SMA Negeri 1 Kabun',
    });
    assert.match(schoolMsg, /Selamat datang,\s*Admin Sekolah/i);
    assert.match(schoolMsg, /SMA Negeri 1 Kabun/);

    const resolvedFromPlatform = resolveEffectiveNotificationSoundConfig(null, {
      incomingMessageSoundPreset: 'crystal',
      incomingMessageSoundDataUrl: '',
      incomingMessageSoundName: '',
    });
    assert.equal(resolvedFromPlatform.preset, 'crystal');

    const resolvedLocalOverride = resolveEffectiveNotificationSoundConfig(
      {
        preset: 'custom',
        customDataUrl: makeValidWavDataUrl(),
        customFileName: 'ding.wav',
      },
      {
        incomingMessageSoundPreset: 'chime',
        incomingMessageSoundDataUrl: '',
        incomingMessageSoundName: '',
      }
    );
    assert.equal(resolvedLocalOverride.preset, 'custom');
    assert.equal(resolvedLocalOverride.customFileName, 'ding.wav');

    const pdfName = buildProReceiptFileName({
      receiptNumber: 'STRUK-PRO-20261205-ABCD',
      schoolName: 'SMA Negeri 1 Kabun',
    });
    assert.equal(pdfName, 'Struk-Mode-Pro-SMA-Negeri-1-Kabun-STRUK-PRO-20261205-ABCD.pdf');
  });

  it('cascades school deletion to Menu Mode Pro, purges legacy SMA Negeri 2 Kabun Pro entries on hydrate, and supports manual Pro request deletion', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    const reg = store.registerSchool(
      {
        schoolName: 'SMA Negeri 2 Kabun',
        npsn: '10409999',
        level: 'SMA / MA',
        city: 'Rokan Hulu',
        province: 'Riau',
        principalName: 'Kepala SMAN 2 Kabun',
        contactEmail: 'admin@sman2kabun.sch.id',
        contactPhone: '081200001111',
        adminUsername: 'sman2kabun',
        adminPassword: 'Password123!',
      },
      { autoApproveBySuperAdmin: 'Super Admin' }
    );
    assert.equal(reg.ok, true);
    if (!reg.ok) return;

    const proSub = store.submitProUpgradeRequest(
      reg.school.id,
      {
        planId: 'pro_monthly',
        paymentMethod: 'Transfer Bank',
        senderName: 'Bendahara SMAN 2 Kabun',
        proof: {
          fileName: 'bukti.png',
          mimeType: 'image/png',
          dataUrl: makeValidPngDataUrl(7),
        },
      },
      'Admin SMAN 2 Kabun'
    );
    assert.equal(proSub.ok, true);
    if (!proSub.ok) return;

    // Simulate legacy snapshot where SMA Negeri 2 Kabun still lingered in proRequests (even with cleanedLegacySma2KabunPro unset)
    const legacySnapshot = store.exportRegistryState();
    delete legacySnapshot.cleanedLegacySma2KabunPro;

    const hydratedStore = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });
    assert.equal(hydratedStore.hydrateRegistryState(legacySnapshot), true);
    assert.equal(hydratedStore.consumeNeedsPostHydratePersist(), true);
    assert.equal(
      hydratedStore
        .getSuperAdminOverview()
        .proRequests.some((r) => r.schoolName.toLowerCase() === 'sma negeri 2 kabun'),
      false
    );

    // Deleting a school from Direktori Sekolah cascades to Menu Mode Pro & support messages
    const delSchool = store.deleteSchool(reg.school.id, 'Super Admin');
    assert.equal(delSchool.ok, true);
    assert.equal(store.getSuperAdminOverview().proRequests.length, 0);

    // Manual deleteProUpgradeRequest removes a single Pro request and resets pending school to free
    const proSubDefault = store.submitProUpgradeRequest(
      DEFAULT_SCHOOL_ID,
      {
        planId: 'pro_monthly',
        paymentMethod: 'QRIS',
        senderName: 'Bendahara SMAN 1 Kabun',
        proof: {
          fileName: 'qris.png',
          mimeType: 'image/png',
          dataUrl: makeValidPngDataUrl(6),
        },
      },
      'Admin SMAN 1 Kabun'
    );
    assert.equal(proSubDefault.ok, true);
    if (!proSubDefault.ok) return;
    assert.equal(store.findPublicSchoolBySlugOrNpsn('sma-negeri-1-kabun')?.proStatus, 'pending');

    const delPro = store.deleteProUpgradeRequest(proSubDefault.request.id, 'Super Admin');
    assert.equal(delPro.ok, true);
    assert.equal(store.getSuperAdminOverview().proRequests.length, 0);
    assert.equal(store.findPublicSchoolBySlugOrNpsn('sma-negeri-1-kabun')?.proStatus, 'free');
  });

  it('supports Hapus Pesan (self) and Hapus Pesan yang Terkirim (everyone) for both School Admin and Super Admin with strict ownership checks', () => {
    const store = new PlatformRegistryStore({
      dataFilePath: null,
      getEnvSuperAdmin: () => null,
    });

    const mSchool1 = store.sendSchoolSupportMessage(
      DEFAULT_SCHOOL_ID,
      'Pesan 1 dari Admin Sekolah',
      'Admin SMAN 1 Kabun'
    );
    const mSchool2 = store.sendSchoolSupportMessage(
      DEFAULT_SCHOOL_ID,
      'Pesan 2 dari Admin Sekolah',
      'Admin SMAN 1 Kabun'
    );
    const mSuper1 = store.sendSuperAdminSupportMessage(
      DEFAULT_SCHOOL_ID,
      'Balasan 1 dari Super Admin',
      'Super Admin'
    );
    const mSuper2 = store.sendSuperAdminSupportMessage(
      DEFAULT_SCHOOL_ID,
      'Balasan 2 dari Super Admin',
      'Super Admin'
    );
    assert.equal(mSchool1.ok && mSchool2.ok && mSuper1.ok && mSuper2.ok, true);
    if (!mSchool1.ok || !mSchool2.ok || !mSuper1.ok || !mSuper2.ok) return;

    // 1. School Admin CANNOT delete Super Admin's message for everyone (403 Forbidden)
    const forbiddenUnsend = store.deleteSchoolSupportMessage(
      DEFAULT_SCHOOL_ID,
      mSuper1.message.id,
      'everyone'
    );
    assert.equal(forbiddenUnsend.ok, false);
    if (!forbiddenUnsend.ok) assert.equal(forbiddenUnsend.status, 403);

    // 2. School Admin CAN delete their own sent message for everyone ("Hapus Pesan yang Terkirim")
    const schoolUnsend = store.deleteSchoolSupportMessage(
      DEFAULT_SCHOOL_ID,
      mSchool1.message.id,
      'everyone'
    );
    assert.equal(schoolUnsend.ok, true);
    assert.equal(
      store.getSuperAdminSupportInbox().messagesBySchool[DEFAULT_SCHOOL_ID]?.some(
        (m) => m.id === mSchool1.message.id
      ),
      false
    );

    // 3. School Admin deletes incoming Super Admin message for self -> hidden for school, still visible for Super Admin
    const schoolDelSelf = store.deleteSchoolSupportMessage(
      DEFAULT_SCHOOL_ID,
      mSuper1.message.id,
      'self'
    );
    assert.equal(schoolDelSelf.ok, true);
    if (schoolDelSelf.ok) {
      assert.equal(
        schoolDelSelf.payload.messages.some((m) => m.id === mSuper1.message.id),
        false
      );
      assert.equal(schoolDelSelf.payload.unreadCount, 1); // only mSuper2 remains unread
    }
    assert.equal(
      store.getSuperAdminSupportInbox().messagesBySchool[DEFAULT_SCHOOL_ID]?.some(
        (m) => m.id === mSuper1.message.id
      ),
      true
    );

    // 4. Super Admin deletes their own sent message for everyone ("Hapus Pesan yang Terkirim")
    const superUnsend = store.deleteSuperAdminSupportMessage(
      DEFAULT_SCHOOL_ID,
      mSuper2.message.id,
      'everyone'
    );
    assert.equal(superUnsend.ok, true);
    const schoolChatAfterSuperUnsend = store.getSchoolSupportChat(DEFAULT_SCHOOL_ID);
    assert.equal(schoolChatAfterSuperUnsend.ok, true);
    if (schoolChatAfterSuperUnsend.ok) {
      assert.equal(
        schoolChatAfterSuperUnsend.payload.messages.some((m) => m.id === mSuper2.message.id),
        false
      );
      assert.equal(schoolChatAfterSuperUnsend.payload.unreadCount, 0);
    }

    // 5. Super Admin deletes remaining School Admin message for self -> hidden for Super Admin, still visible for School Admin
    const superDelSelf = store.deleteSuperAdminSupportMessage(
      DEFAULT_SCHOOL_ID,
      mSchool2.message.id,
      'self'
    );
    assert.equal(superDelSelf.ok, true);
    assert.equal(
      store.getSuperAdminSupportInbox().messagesBySchool[DEFAULT_SCHOOL_ID]?.some(
        (m) => m.id === mSchool2.message.id
      ),
      false
    );

    // 6. Bulk clear sent messages by School Admin removes mSchool2 permanently
    const bulkClearSent = store.clearSchoolSupportMessages(DEFAULT_SCHOOL_ID, 'sent');
    assert.equal(bulkClearSent.ok, true);
    if (bulkClearSent.ok) {
      assert.equal(bulkClearSent.deletedCount, 1);
      assert.equal(bulkClearSent.payload.messages.length, 0);
    }
  });
});
