/**
 * Pure, deterministic screenshot & screen-capture detection state machine for
 * Android/iOS mobile devices (Power + Volume Down hardware buttons, 3-finger
 * swipe / touchcancel OS interception) and Desktop (PrintScreen, Snipping Tool,
 * macOS Cmd+Shift+3/4/5, Print).
 *
 * Designed to avoid false positives during normal 1-finger scrolling, 2-finger
 * pinch-zoom, or essay typing while reliably flagging hardware & gesture captures.
 */

export interface ScreenshotDetectionResult {
  detected: boolean;
  type: string;
  detail: string;
  vector:
    | 'hardware_power_volume'
    | 'desktop_shortcut'
    | 'three_finger_gesture'
    | 'os_gesture_intercept'
    | 'system_overlay_capture'
    | 'none';
}

export interface KeyEventSnapshot {
  key: string;
  code?: string;
  keyCode?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
}

export interface TouchPointSample {
  id: number;
  x: number;
  y: number;
}

const NO_DETECTION: ScreenshotDetectionResult = {
  detected: false,
  type: '',
  detail: '',
  vector: 'none',
};

export function isHardwareVolumeDownKey(e: KeyEventSnapshot): boolean {
  const key = (e.key || '').toLowerCase();
  const code = (e.code || '').toLowerCase();
  const kc = typeof e.keyCode === 'number' ? e.keyCode : 0;
  return (
    key === 'audiovolumedown' ||
    key === 'volumedown' ||
    key === 'mediavolumedown' ||
    code === 'audiovolumedown' ||
    code === 'volumedown' ||
    kc === 25 || // Android KEYCODE_VOLUME_DOWN
    kc === 174 // Windows / Linux VK_VOLUME_DOWN
  );
}

export function isHardwarePowerKey(e: KeyEventSnapshot): boolean {
  const key = (e.key || '').toLowerCase();
  const code = (e.code || '').toLowerCase();
  const kc = typeof e.keyCode === 'number' ? e.keyCode : 0;
  return (
    key === 'power' ||
    key === 'poweroff' ||
    key === 'standby' ||
    key === 'sleep' ||
    code === 'power' ||
    code === 'sleep' ||
    kc === 26 // Android KEYCODE_POWER
  );
}

export function isDesktopScreenshotCombo(e: KeyEventSnapshot): boolean {
  const key = (e.key || '').toLowerCase();
  const code = (e.code || '').toLowerCase();
  const kc = typeof e.keyCode === 'number' ? e.keyCode : 0;

  const isPrintScreen =
    key === 'printscreen' ||
    key === 'snapshot' ||
    key === 'sysrq' ||
    code === 'printscreen' ||
    kc === 44 ||
    key === 'f13';
  const isWinSnip = Boolean((e.metaKey || e.ctrlKey) && e.shiftKey && key === 's');
  const isMacShot = Boolean(
    e.metaKey && e.shiftKey && ['3', '4', '5', '6'].includes(key)
  );
  const isPrintCombo = Boolean((e.ctrlKey || e.metaKey) && key === 'p');
  return isPrintScreen || isWinSnip || isMacShot || isPrintCombo;
}

/**
 * Stateful detector tracking multi-finger touch gestures, pointer counts,
 * hardware VolumeDown/Power button sequences, and OS capture side effects
 * (touchcancel, rapid blur/focus flash, rAF compositor stall) with deduplication.
 */
export class ExamScreenshotDetector {
  private lastTriggeredAt = 0;
  private readonly cooldownMs: number;

  // Multi-touch & pointer tracking
  private activeTouchOrigins = new Map<number, { x: number; y: number; at: number }>();
  private activePointerIds = new Set<number>();
  private maxConcurrentTouches = 0;
  private multiTouchStartedAt = 0;
  private parallelVerticalMoveDetected = false;

  // Hardware button tracking
  private lastVolumeDownAt = 0;
  private lastPowerAt = 0;

  constructor(cooldownMs = 1500) {
    this.cooldownMs = cooldownMs;
  }

  private emit(
    nowMs: number,
    vector: ScreenshotDetectionResult['vector'],
    type: string,
    detail: string
  ): ScreenshotDetectionResult {
    if (this.lastTriggeredAt > 0 && nowMs - this.lastTriggeredAt < this.cooldownMs) {
      return NO_DETECTION;
    }
    this.lastTriggeredAt = nowMs;
    this.resetGestureState();
    return { detected: true, vector, type, detail };
  }

  public resetGestureState(): void {
    this.activeTouchOrigins.clear();
    this.activePointerIds.clear();
    this.maxConcurrentTouches = 0;
    this.multiTouchStartedAt = 0;
    this.parallelVerticalMoveDetected = false;
  }

  /**
   * Evaluates a keydown or keyup event for Desktop shortcuts AND Android/Tablet
   * hardware Power + Volume Down screenshot keys.
   */
  public evaluateKeyEvent(
    e: KeyEventSnapshot,
    nowMs = Date.now()
  ): ScreenshotDetectionResult {
    if (isDesktopScreenshotCombo(e)) {
      return this.emit(
        nowMs,
        'desktop_shortcut',
        'Percobaan Screenshot / Tangkapan Layar',
        `Kombinasi tombol tangkapan layar (${e.key || e.code || 'PrintScreen'}) terdeteksi. Layar ujian langsung dikunci dengan tirai pengaman.`
      );
    }

    if (isHardwarePowerKey(e)) {
      this.lastPowerAt = nowMs;
      return this.emit(
        nowMs,
        'hardware_power_volume',
        'Percobaan Screenshot (Tombol Power + Volume Bawah)',
        'Terdeteksi penekanan tombol perangkat Power / kombinasi tangkapan layar saat ujian berlangsung.'
      );
    }

    if (isHardwareVolumeDownKey(e)) {
      const pairedWithPower =
        this.lastPowerAt > 0 && nowMs - this.lastPowerAt <= 2000;
      this.lastVolumeDownAt = nowMs;
      return this.emit(
        nowMs,
        'hardware_power_volume',
        'Percobaan Screenshot (Tombol Power + Volume Bawah)',
        pairedWithPower
          ? 'Terdeteksi kombinasi tombol Power + Volume Bawah untuk mengambil tangkapan layar pada perangkat HP/tablet.'
          : 'Terdeteksi penekanan tombol Volume Bawah / kombinasi tangkapan layar perangkat keras saat ujian berlangsung.'
      );
    }

    return NO_DETECTION;
  }

  /**
   * Evaluates touchstart with current active touch points.
   */
  public evaluateTouchStart(
    touches: TouchPointSample[],
    nowMs = Date.now()
  ): ScreenshotDetectionResult {
    for (const t of touches) {
      if (!this.activeTouchOrigins.has(t.id)) {
        this.activeTouchOrigins.set(t.id, { x: t.x, y: t.y, at: nowMs });
      }
    }

    if (touches.length > this.maxConcurrentTouches) {
      this.maxConcurrentTouches = touches.length;
    }

    if (touches.length >= 2 && this.multiTouchStartedAt === 0) {
      this.multiTouchStartedAt = nowMs;
    }

    // Immediate detection on 3+ simultaneous fingers (Xiaomi/MIUI, Oppo/ColorOS, Vivo, Realme, OnePlus, Huawei)
    if (touches.length >= 3 || this.activeTouchOrigins.size >= 3) {
      return this.emit(
        nowMs,
        'three_finger_gesture',
        'Percobaan Screenshot (Gestur 3 Jari)',
        'Terdeteksi sentuhan/gestur 3 jari tangkapan layar pada perangkat HP/tablet.'
      );
    }

    return NO_DETECTION;
  }

  /**
   * Evaluates touchmove to detect 3-finger swipes AND parallel multi-finger downward/upward swipes
   * (often emitted right before Android intercepts the 3rd finger with touchcancel).
   */
  public evaluateTouchMove(
    touches: TouchPointSample[],
    nowMs = Date.now()
  ): ScreenshotDetectionResult {
    if (touches.length >= 3) {
      return this.emit(
        nowMs,
        'three_finger_gesture',
        'Percobaan Screenshot (Gestur 3 Jari)',
        'Terdeteksi gerakan geser 3 jari tangkapan layar pada perangkat HP/tablet.'
      );
    }

    if (touches.length >= 2) {
      if (this.multiTouchStartedAt === 0) {
        this.multiTouchStartedAt = nowMs;
      }
      this.maxConcurrentTouches = Math.max(this.maxConcurrentTouches, touches.length);

      let downCount = 0;
      let upCount = 0;
      let totalAbsDy = 0;
      let totalAbsDx = 0;
      let matchedCount = 0;

      for (const t of touches) {
        const origin = this.activeTouchOrigins.get(t.id);
        if (!origin) {
          this.activeTouchOrigins.set(t.id, { x: t.x, y: t.y, at: nowMs });
          continue;
        }
        const dy = t.y - origin.y;
        const dx = t.x - origin.x;
        matchedCount += 1;
        totalAbsDy += Math.abs(dy);
        totalAbsDx += Math.abs(dx);
        if (dy >= 22) downCount += 1;
        if (dy <= -22) upCount += 1;
      }

      // Parallel vertical swipe with 2+ fingers (unlike pinch-zoom where fingers diverge/converge)
      if (
        matchedCount >= 2 &&
        (downCount >= 2 || upCount >= 2) &&
        totalAbsDy > totalAbsDx * 1.4
      ) {
        this.parallelVerticalMoveDetected = true;
        // If fingers swipe strongly parallel >= 65px average vertically, flag immediately
        if (totalAbsDy / matchedCount >= 65 && nowMs - this.multiTouchStartedAt <= 900) {
          return this.emit(
            nowMs,
            'three_finger_gesture',
            'Percobaan Screenshot (Gestur Multi-Jari)',
            'Terdeteksi gestur geser vertikal multi-jari yang menyerupai gerakan tangkapan layar pada perangkat HP/tablet.'
          );
        }
      }
    }

    return NO_DETECTION;
  }

  /**
   * Evaluates touchcancel — CRITICAL on Android OEMs (MIUI, ColorOS, FuntouchOS, OneUI)
   * where the OS steals the touch stream as soon as a 3-finger screenshot gesture begins!
   */
  public evaluateTouchCancel(
    remainingTouches: number,
    nowMs = Date.now()
  ): ScreenshotDetectionResult {
    const withinMultiTouchWindow =
      this.multiTouchStartedAt > 0 && nowMs - this.multiTouchStartedAt <= 1400;
    const withinHardwareKeyWindow =
      this.lastVolumeDownAt > 0 && nowMs - this.lastVolumeDownAt <= 1800;

    if (
      withinMultiTouchWindow &&
      (this.maxConcurrentTouches >= 2 || this.parallelVerticalMoveDetected)
    ) {
      return this.emit(
        nowMs,
        'os_gesture_intercept',
        'Percobaan Screenshot (Gestur Jari Diintersepsi Sistem)',
        'Sistem perangkat mengintersepsi gestur multi-jari secara tiba-tiba (indikasi kuat tangkapan layar 3 jari pada HP/tablet).'
      );
    }

    if (withinHardwareKeyWindow) {
      return this.emit(
        nowMs,
        'hardware_power_volume',
        'Percobaan Screenshot (Tombol Power + Volume Bawah)',
        'Interupsi layar bersamaan dengan tombol Volume Bawah terdeteksi sebagai percobaan tangkapan layar.'
      );
    }

    if (remainingTouches === 0) {
      this.resetGestureState();
    }
    return NO_DETECTION;
  }

  public evaluateTouchEnd(remainingTouchIds: number[]): void {
    const remainingSet = new Set(remainingTouchIds);
    for (const id of Array.from(this.activeTouchOrigins.keys())) {
      if (!remainingSet.has(id)) {
        this.activeTouchOrigins.delete(id);
      }
    }
    if (remainingTouchIds.length === 0) {
      this.maxConcurrentTouches = 0;
      this.multiTouchStartedAt = 0;
      this.parallelVerticalMoveDetected = false;
    }
  }

  /**
   * Evaluates Pointer Events (`pointerdown` / `pointerup` / `pointercancel`) for touch pointers
   * in browsers/WebViews that expose multi-touch via PointerEvent before TouchEvent.
   */
  public evaluatePointerDown(
    pointerId: number,
    pointerType: string,
    nowMs = Date.now()
  ): ScreenshotDetectionResult {
    if (pointerType !== 'touch') return NO_DETECTION;
    this.activePointerIds.add(pointerId);
    if (this.activePointerIds.size >= 2 && this.multiTouchStartedAt === 0) {
      this.multiTouchStartedAt = nowMs;
    }
    this.maxConcurrentTouches = Math.max(
      this.maxConcurrentTouches,
      this.activePointerIds.size
    );
    if (this.activePointerIds.size >= 3) {
      return this.emit(
        nowMs,
        'three_finger_gesture',
        'Percobaan Screenshot (Gestur 3 Jari)',
        'Terdeteksi 3 titik sentuhan simultan (gestur tangkapan layar) pada layar sentuh.'
      );
    }
    return NO_DETECTION;
  }

  public evaluatePointerCancel(
    pointerId: number,
    pointerType: string,
    nowMs = Date.now()
  ): ScreenshotDetectionResult {
    if (pointerType !== 'touch') return NO_DETECTION;
    const countBefore = Math.max(
      this.activePointerIds.size,
      this.maxConcurrentTouches
    );
    this.activePointerIds.delete(pointerId);
    const withinWindow =
      this.multiTouchStartedAt > 0 && nowMs - this.multiTouchStartedAt <= 1400;
    if (withinWindow && countBefore >= 2) {
      return this.emit(
        nowMs,
        'os_gesture_intercept',
        'Percobaan Screenshot (Gestur Jari Diintersepsi Sistem)',
        'Sentuhan multi-jari dibatalkan mendadak oleh sistem perangkat (indikasi kuat tangkapan layar HP/tablet).'
      );
    }
    return NO_DETECTION;
  }

  public evaluatePointerUp(pointerId: number): void {
    this.activePointerIds.delete(pointerId);
    if (this.activePointerIds.size === 0 && this.activeTouchOrigins.size === 0) {
      this.maxConcurrentTouches = 0;
      this.multiTouchStartedAt = 0;
      this.parallelVerticalMoveDetected = false;
    }
  }

  /**
   * Evaluates sudden OS focus interruption or SystemUI screenshot preview flash
   * (especially Android Power + Volume Down when the OS swallows raw key events
   * and briefly steals focus to render the screenshot flash/preview overlay).
   */
  public evaluateSystemFocusInterruption(params: {
    nowMs: number;
    isTouchDevice: boolean;
    documentHidden: boolean;
    typingInInput: boolean;
    withinMountGrace: boolean;
  }): ScreenshotDetectionResult {
    if (params.withinMountGrace || params.typingInInput) return NO_DETECTION;

    const afterVolumeDown =
      this.lastVolumeDownAt > 0 &&
      params.nowMs - this.lastVolumeDownAt <= 2200;

    if (afterVolumeDown) {
      return this.emit(
        params.nowMs,
        'hardware_power_volume',
        'Percobaan Screenshot (Tombol Power + Volume Bawah)',
        'Gangguan fokus layar segera setelah tombol Volume Bawah terdeteksi sebagai percobaan tangkapan layar.'
      );
    }

    // On mobile/tablet touch devices, Android Power+VolDown screenshot frequently triggers
    // a brief window blur / focus drop while the page remains visible (documentHidden === false)
    if (params.isTouchDevice && !params.documentHidden) {
      return this.emit(
        params.nowMs,
        'system_overlay_capture',
        'Percobaan Screenshot / Overlay Sistem (HP/Tablet)',
        'Layar ujian kehilangan fokus akibat overlay sistem perangkat (tangkapan layar tombol Power + Volume Bawah atau bilah notifikasi).'
      );
    }

    return NO_DETECTION;
  }
}
