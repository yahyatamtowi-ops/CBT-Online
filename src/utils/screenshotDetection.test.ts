import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ExamScreenshotDetector,
  isDesktopScreenshotCombo,
  isHardwarePowerKey,
  isHardwareVolumeDownKey,
} from './screenshotDetection.ts';
import {
  buildToiletRequestVoiceMessage,
  buildViolationVoiceMessage,
  selectIndonesianFemaleVoice,
} from './audioAlert.ts';

describe('ExamScreenshotDetector (HP/Tablet & Desktop Screenshot Detection)', () => {
  it('detects 3-finger touchstart screenshot gesture immediately', () => {
    const detector = new ExamScreenshotDetector();
    const res = detector.evaluateTouchStart(
      [
        { id: 1, x: 80, y: 120 },
        { id: 2, x: 160, y: 125 },
        { id: 3, x: 240, y: 130 },
      ],
      1000
    );
    assert.equal(res.detected, true);
    assert.equal(res.vector, 'three_finger_gesture');
    assert.match(res.type, /3 Jari/i);
  });

  it('detects 3-finger swipe during touchmove even if touchstart was missed', () => {
    const detector = new ExamScreenshotDetector();
    const res = detector.evaluateTouchMove(
      [
        { id: 1, x: 80, y: 320 },
        { id: 2, x: 160, y: 330 },
        { id: 3, x: 240, y: 340 },
      ],
      2000
    );
    assert.equal(res.detected, true);
    assert.equal(res.vector, 'three_finger_gesture');
  });

  it('detects 3 concurrent touch pointers via Pointer Events API', () => {
    const detector = new ExamScreenshotDetector();
    assert.equal(detector.evaluatePointerDown(10, 'touch', 1000).detected, false);
    assert.equal(detector.evaluatePointerDown(11, 'touch', 1015).detected, false);
    const hit = detector.evaluatePointerDown(12, 'touch', 1030);
    assert.equal(hit.detected, true);
    assert.equal(hit.vector, 'three_finger_gesture');
  });

  it('detects Android OEM touchcancel OS screenshot interception after multi-finger touch', () => {
    const detector = new ExamScreenshotDetector();
    // Two fingers land right before OS intercepts the 3rd finger and fires touchcancel
    assert.equal(
      detector.evaluateTouchStart(
        [
          { id: 1, x: 100, y: 150 },
          { id: 2, x: 200, y: 155 },
        ],
        1000
      ).detected,
      false
    );
    const cancelled = detector.evaluateTouchCancel(0, 1120);
    assert.equal(cancelled.detected, true);
    assert.equal(cancelled.vector, 'os_gesture_intercept');
  });

  it('detects 2-finger parallel fast downward swipe gesture', () => {
    const detector = new ExamScreenshotDetector();
    assert.equal(
      detector.evaluateTouchStart(
        [
          { id: 1, x: 100, y: 120 },
          { id: 2, x: 200, y: 125 },
        ],
        1000
      ).detected,
      false
    );
    const swipe = detector.evaluateTouchMove(
      [
        { id: 1, x: 104, y: 260 },
        { id: 2, x: 202, y: 270 },
      ],
      1150
    );
    assert.equal(swipe.detected, true);
    assert.equal(swipe.vector, 'three_finger_gesture');
    assert.match(swipe.type, /Multi-Jari/i);
  });

  it('does NOT false-trigger on normal 1-finger scroll or 2-finger pinch zoom', () => {
    const detector = new ExamScreenshotDetector();
    // Single-finger scroll
    assert.equal(
      detector.evaluateTouchStart([{ id: 1, x: 140, y: 100 }], 1000).detected,
      false
    );
    assert.equal(
      detector.evaluateTouchMove([{ id: 1, x: 140, y: 380 }], 1200).detected,
      false
    );
    detector.evaluateTouchEnd([]);

    // Two-finger pinch zoom (fingers move in opposite vertical directions)
    assert.equal(
      detector.evaluateTouchStart(
        [
          { id: 1, x: 120, y: 200 },
          { id: 2, x: 220, y: 300 },
        ],
        2000
      ).detected,
      false
    );
    assert.equal(
      detector.evaluateTouchMove(
        [
          { id: 1, x: 90, y: 120 },
          { id: 2, x: 260, y: 390 },
        ],
        2150
      ).detected,
      false
    );
  });

  it('detects hardware Power + Volume Down keys on Android/mobile browsers', () => {
    assert.equal(isHardwareVolumeDownKey({ key: 'AudioVolumeDown', code: 'AudioVolumeDown' }), true);
    assert.equal(isHardwareVolumeDownKey({ key: 'VolumeDown', keyCode: 25 }), true);
    assert.equal(isHardwarePowerKey({ key: 'Power', code: 'Power' }), true);
    assert.equal(isHardwarePowerKey({ key: 'Unidentified', keyCode: 26 }), true);

    const detector = new ExamScreenshotDetector();
    const hit = detector.evaluateKeyEvent(
      { key: 'AudioVolumeDown', code: 'AudioVolumeDown', keyCode: 174 },
      3000
    );
    assert.equal(hit.detected, true);
    assert.equal(hit.vector, 'hardware_power_volume');
    assert.match(hit.type, /Power \+ Volume Bawah/i);
  });

  it('detects desktop screenshot shortcuts (PrintScreen, Ctrl+Shift+S, Cmd+Shift+4)', () => {
    assert.equal(isDesktopScreenshotCombo({ key: 'PrintScreen', code: 'PrintScreen' }), true);
    assert.equal(
      isDesktopScreenshotCombo({ key: 'S', ctrlKey: true, shiftKey: true }),
      true
    );
    assert.equal(
      isDesktopScreenshotCombo({ key: '4', metaKey: true, shiftKey: true }),
      true
    );
    assert.equal(isDesktopScreenshotCombo({ key: 'a', ctrlKey: false }), false);
  });

  it('detects mobile hardware Power+VolDown system overlay focus flash when page stays visible', () => {
    const detector = new ExamScreenshotDetector();
    const hit = detector.evaluateSystemFocusInterruption({
      nowMs: 4000,
      isTouchDevice: true,
      documentHidden: false,
      typingInInput: false,
      withinMountGrace: false,
    });
    assert.equal(hit.detected, true);
    assert.equal(hit.vector, 'system_overlay_capture');
    assert.match(hit.detail, /Power \+ Volume Bawah/i);
  });

  it('deduplicates rapid duplicate triggers within cooldown window (1500ms)', () => {
    const detector = new ExamScreenshotDetector(1500);
    const first = detector.evaluateKeyEvent({ key: 'VolumeDown', keyCode: 25 }, 5000);
    assert.equal(first.detected, true);
    const duplicate = detector.evaluateSystemFocusInterruption({
      nowMs: 5200,
      isTouchDevice: true,
      documentHidden: false,
      typingInInput: false,
      withinMountGrace: false,
    });
    assert.equal(duplicate.detected, false);
    const afterCooldown = detector.evaluateKeyEvent({ key: 'Power', keyCode: 26 }, 6600);
    assert.equal(afterCooldown.detected, true);
  });
});

describe('Indonesian Female Voice Selection & Alert Messages', () => {
  it('prefers Indonesian female voices and excludes Indonesian male voices', () => {
    const mockVoices = [
      { name: 'Microsoft Ardi Online (Natural) - Indonesian (Indonesia)', lang: 'id-ID' },
      { name: 'Google US English', lang: 'en-US' },
      { name: 'Microsoft Gadis Online (Natural) - Indonesian (Indonesia)', lang: 'id-ID' },
    ] as unknown as SpeechSynthesisVoice[];

    const picked = selectIndonesianFemaleVoice(mockVoices);
    assert.ok(picked);
    assert.match(picked.name, /Gadis/i);
  });

  it('picks Damayanti or Google Bahasa Indonesia on mobile/desktop when available', () => {
    const mockVoices = [
      { name: 'id-id-x-idd-local', lang: 'id-ID' }, // male Android voice
      { name: 'Google Bahasa Indonesia', lang: 'id-ID' },
    ] as unknown as SpeechSynthesisVoice[];

    const picked = selectIndonesianFemaleVoice(mockVoices);
    assert.ok(picked);
    assert.equal(picked.name, 'Google Bahasa Indonesia');
  });

  it('formats Pengajuan izin oleh (Nama Siswa) cleanly', () => {
    assert.equal(
      buildToiletRequestVoiceMessage('Alya Putri'),
      'Pengajuan izin oleh Alya Putri'
    );
    assert.equal(
      buildToiletRequestVoiceMessage('   '),
      'Pengajuan izin oleh Siswa'
    );
  });

  it('builds clear Indonesian reprimand messages for mobile screenshot violations', () => {
    const msg = buildViolationVoiceMessage({
      type: 'Percobaan Screenshot (Tombol Power + Volume Bawah)',
      severity: 'warning',
      count: 1,
      maxTolerance: 3,
    });
    assert.match(msg, /tangkapan layar/i);
    assert.match(msg, /peringatan ke 1 dari 3/i);
  });
});
