/**
 * Unified Web Audio + Indonesian Female Voice (Web Speech API) alert engine.
 * Engineered to sound consistently like a clear Bahasa Indonesia female voice
 * across PC/Laptop (Chrome, Edge, Safari) AND HP/Tablet (Android Chrome, iOS Safari).
 */

const FEMALE_VOICE_EXACT_HINTS = [
  'damayanti', // iOS / macOS Bahasa Indonesia female
  'gadis', // Microsoft Edge / Windows Bahasa Indonesia female (id-ID-GadisNeural)
  'google bahasa indonesia', // Chrome / Android Google TTS Bahasa Indonesia female
  'id-id-x-idc', // Android Google TTS Indonesian female network/local voice
  'id-id-x-ide', // Android Google TTS Indonesian female variant
  'id-id-x-dfz', // Android Google TTS Indonesian female variant
  'siti',
  'indah',
  'putri',
  'ayu',
  'sari',
  'female',
  'perempuan',
  'wanita',
];

const GENERAL_FEMALE_FALLBACK_HINTS = [
  'samantha',
  'zira',
  'jenny',
  'aria',
  'sara',
  'amelie',
  'karen',
  'moira',
  'tessa',
];

const MALE_VOICE_HINTS = [
  'ardi', // Microsoft Indonesian male (id-ID-ArdiNeural)
  'andika',
  'id-id-x-idd', // Android Google TTS Indonesian male variant
  'id-id-x-idf', // Android Google TTS Indonesian male variant
  'male',
  'pria',
  'laki',
  'david',
  'mark',
  'daniel',
  'alex',
];

export interface VoiceDescriptor {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

/**
 * Pure, deterministic Indonesian female voice picker.
 * Ranks native Indonesian female voices highest so PC/Laptop and HP/Tablet use
 * consistent Bahasa Indonesia female pronunciation whenever available.
 */
export function selectIndonesianFemaleVoice<T extends VoiceDescriptor>(
  voices: readonly T[]
): T | null {
  if (!voices || voices.length === 0) return null;

  const isIndo = (v: VoiceDescriptor) => {
    const lang = (v.lang || '').toLowerCase().replace('_', '-');
    const name = (v.name || '').toLowerCase();
    return (
      lang === 'id' ||
      lang.startsWith('id-') ||
      name.includes('indonesia') ||
      name.includes('bahasa indonesia')
    );
  };

  const isLikelyMale = (v: VoiceDescriptor) => {
    const n = (v.name || '').toLowerCase();
    return MALE_VOICE_HINTS.some((hint) => n.includes(hint));
  };

  const isExplicitFemale = (v: VoiceDescriptor) => {
    const n = (v.name || '').toLowerCase();
    return FEMALE_VOICE_EXACT_HINTS.some((hint) => n.includes(hint));
  };

  const indoVoices = voices.filter(isIndo);
  if (indoVoices.length > 0) {
    // 1. Explicit Indonesian female voice (Damayanti, Gadis, Google Bahasa Indonesia, id-id-x-idc/ide)
    const exactFemale = indoVoices.find(
      (v) => isExplicitFemale(v) && !isLikelyMale(v)
    );
    if (exactFemale) return exactFemale;

    // 2. Any Indonesian voice that is NOT flagged as male (Android default id-ID voice is female)
    const nonMaleIndo = indoVoices.find((v) => !isLikelyMale(v));
    if (nonMaleIndo) return nonMaleIndo;

    // 3. Fallback to first Indonesian voice
    return indoVoices[0];
  }

  // 4. Close phonetic neighbor: Malay (ms-MY) female voice
  const malayFemale = voices.find((v) => {
    const lang = (v.lang || '').toLowerCase().replace('_', '-');
    return (lang === 'ms' || lang.startsWith('ms-')) && !isLikelyMale(v);
  });
  if (malayFemale) return malayFemale;

  // 5. Any clear female voice as last resort
  const anyFemale = voices.find((v) => {
    const n = (v.name || '').toLowerCase();
    return (
      (FEMALE_VOICE_EXACT_HINTS.some((h) => n.includes(h)) ||
        GENERAL_FEMALE_FALLBACK_HINTS.some((h) => n.includes(h))) &&
      !isLikelyMale(v)
    );
  });
  return anyFemale || null;
}

// ---------------------------------------------------------------------------
// Singleton AudioContext & Mobile/Desktop Speech Synthesis Unlock Engine
// ---------------------------------------------------------------------------
let sharedAudioCtx: AudioContext | null = null;
let cachedVoices: SpeechSynthesisVoice[] = [];
let globalUnlockInstalled = false;
let speechUnlockedOnGesture = false;
let pendingSpeechTimer: number | null = null;

// Keeps active utterances referenced until completion so Chrome/Android GC cannot cut off speech
const activeUtterances = new Set<SpeechSynthesisUtterance>();

// Deduplication sets so identical notifications across multiple components never double-speak
const spokenToiletRequestIds = new Set<string>();
const spokenToiletApprovedIds = new Set<string>();

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    try {
      sharedAudioCtx = new AudioCtx();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function refreshCachedVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return [];
  }
  try {
    const list = window.speechSynthesis.getVoices();
    if (Array.isArray(list) && list.length > 0) {
      cachedVoices = list;
    }
  } catch {
    // ignore
  }
  return cachedVoices;
}

/**
 * Unlocks Web Audio & Web Speech API synchronously inside a user gesture.
 * Critical on Android Chrome and iOS Safari so real-time voice notifications
 * arriving later (via SSE/polling) play reliably with identical female tone.
 */
export function unlockAudioAndSpeech(): void {
  if (typeof window === 'undefined') return;

  // 1. Unlock singleton AudioContext with a silent 1-sample pulse
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx) {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    }
  } catch {
    // ignore
  }

  // 2. Warm & unlock SpeechSynthesis on mobile browsers once per session
  try {
    if ('speechSynthesis' in window) {
      const synth = window.speechSynthesis;
      refreshCachedVoices();
      if (!speechUnlockedOnGesture) {
        speechUnlockedOnGesture = true;
        // Silent 0-volume unlock utterance authorizes future async TTS on iOS/Android
        const silent = new SpeechSynthesisUtterance(' ');
        silent.lang = 'id-ID';
        silent.volume = 0;
        silent.rate = 10;
        activeUtterances.add(silent);
        const cleanup = () => activeUtterances.delete(silent);
        silent.onend = cleanup;
        silent.onerror = cleanup;
        synth.speak(silent);
      }
    }
  } catch {
    // ignore
  }
}

/**
 * Installs one-time global user-gesture listeners + voiceschanged caching
 * across the entire application (PC/Laptop & HP/Tablet).
 */
export function installGlobalVoiceUnlock(): () => void {
  if (typeof window === 'undefined') return () => {};

  if ('speechSynthesis' in window) {
    refreshCachedVoices();
    const onVoicesChanged = () => {
      refreshCachedVoices();
    };
    try {
      window.speechSynthesis.addEventListener?.('voiceschanged', onVoicesChanged);
    } catch {
      // Fallback for older Safari
      window.speechSynthesis.onvoiceschanged = onVoicesChanged;
    }
  }

  if (globalUnlockInstalled) {
    return () => {};
  }
  globalUnlockInstalled = true;

  const handleFirstGesture = () => {
    unlockAudioAndSpeech();
  };

  const events: Array<keyof WindowEventMap> = [
    'pointerdown',
    'touchstart',
    'click',
    'keydown',
  ];
  for (const ev of events) {
    window.addEventListener(ev, handleFirstGesture, {
      capture: true,
      passive: true,
    });
  }

  return () => {
    globalUnlockInstalled = false;
    for (const ev of events) {
      window.removeEventListener(ev, handleFirstGesture, { capture: true });
    }
  };
}

/**
 * Core Indonesian female voice speaker with mobile Chrome/iOS Safari guards.
 */
export function speakIndonesianFemale(
  text: string,
  options?: { delayMs?: number; pitch?: number; rate?: number }
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const cleanText = String(text || '').trim();
  if (!cleanText) return;

  const delayMs = options?.delayMs ?? 180;
  const targetRate = options?.rate ?? 0.98;

  const executeSpeak = () => {
    try {
      const synth = window.speechSynthesis;
      if (!synth) return;

      // Mobile Chrome/Safari guard: resume if paused, cancel stale queue
      if (synth.paused) {
        try {
          synth.resume();
        } catch {
          // ignore
        }
      }

      if (synth.speaking || synth.pending) {
        try {
          synth.cancel();
        } catch {
          // ignore
        }
      }

      const dispatchUtterance = () => {
        try {
          const voices = refreshCachedVoices();
          const chosen = selectIndonesianFemaleVoice(voices);
          const utterance = new SpeechSynthesisUtterance(cleanText);
          utterance.lang = chosen?.lang || 'id-ID';
          if (chosen) {
            utterance.voice = chosen;
          }

          // Consistent clear female pitch across Desktop & Mobile engines
          const chosenIsLikelyMale = chosen
            ? MALE_VOICE_HINTS.some((h) => chosen.name.toLowerCase().includes(h))
            : false;
          utterance.pitch =
            options?.pitch ?? (chosen && !chosenIsLikelyMale ? 1.14 : 1.24);
          utterance.rate = targetRate;
          utterance.volume = 1;

          activeUtterances.add(utterance);
          const release = () => {
            activeUtterances.delete(utterance);
          };
          utterance.onend = release;
          utterance.onerror = release;

          if (synth.paused) {
            synth.resume();
          }
          synth.speak(utterance);

          // Safety cleanup in case browser never fires onend
          window.setTimeout(release, 15_000);
        } catch {
          // Ignore blocked TTS
        }
      };

      // Small 45ms gap after synth.cancel() prevents Chrome/Android bug that silently drops speak()
      window.setTimeout(dispatchUtterance, 45);
    } catch {
      // Ignore on unsupported browsers
    }
  };

  if (pendingSpeechTimer !== null) {
    window.clearTimeout(pendingSpeechTimer);
    pendingSpeechTimer = null;
  }

  if (delayMs <= 0) {
    executeSpeak();
  } else {
    pendingSpeechTimer = window.setTimeout(() => {
      pendingSpeechTimer = null;
      executeSpeak();
    }, delayMs);
  }
}

/**
 * Plays a gentle notification chime via the shared AudioContext (wakes mobile speakers).
 */
export function playGentleNotificationChime(kind: 'request' | 'approved'): void {
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const notes =
      kind === 'approved' ? [587.33, 783.99, 1046.5] : [659.25, 880.0];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const start = now + idx * 0.095;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.11, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  } catch {
    // Gracefully ignore blocked Web Audio
  }
}

/**
 * Synthesizes an unmistakable Web Audio warning chime whenever a student triggers
 * an anti-cheat security violation.
 */
export function playViolationAlarm(severity: 'warning' | 'critical' = 'warning') {
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const beeps = severity === 'critical' ? 3 : 2;
    for (let i = 0; i < beeps; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = severity === 'critical' ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(severity === 'critical' ? 920 : 780, now + i * 0.22);
      osc.frequency.exponentialRampToValueAtTime(
        severity === 'critical' ? 540 : 620,
        now + i * 0.22 + 0.16
      );

      gain.gain.setValueAtTime(0.001, now + i * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.24, now + i * 0.22 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.22 + 0.18);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + i * 0.22);
      osc.stop(now + i * 0.22 + 0.19);
    }
  } catch {
    // Gracefully ignore if browser autoplay policy blocks Web Audio before interaction
  }
}

/**
 * Generates clear, firm Bahasa Indonesia reprimand speech text tailored to each violation type.
 */
export function buildViolationVoiceMessage(params: {
  type: string;
  severity: 'warning' | 'critical';
  count?: number;
  maxTolerance?: number;
}): string {
  const { type, severity, count, maxTolerance } = params;
  const lower = type.toLowerCase();

  if (severity === 'critical') {
    return 'Perhatian! Batas toleransi pelanggaran Anda telah terlampaui. Sesi ujian Anda dikunci otomatis oleh sistem. Silakan lapor kepada guru pengawas.';
  }

  let base =
    'Perhatian! Sistem mendeteksi pelanggaran tata tertib ujian. Harap kerjakan ujian dengan jujur dan tetap fokus pada layar.';

  if (
    lower.includes('screenshot') ||
    lower.includes('tangkapan layar') ||
    lower.includes('cetak') ||
    lower.includes('gestur 3 jari') ||
    lower.includes('multi-jari') ||
    lower.includes('power') ||
    lower.includes('volume')
  ) {
    base =
      'Peringatan keras! Mengambil tangkapan layar atau mencetak soal dilarang selama ujian berlangsung. Pelanggaran Anda telah dicatat.';
  } else if (lower.includes('notifikasi') || lower.includes('tepi layar') || lower.includes('kontrol')) {
    base =
      'Perhatian! Anda terdeteksi membuka bilah notifikasi atau menggeser tepi layar. Harap segera tutup notifikasi dan fokus mengerjakan soal.';
  } else if (lower.includes('lebih dari 1 wajah') || lower.includes('dua wajah')) {
    base =
      'Peringatan! Kamera pengawas mendeteksi lebih dari satu wajah di depan layar. Ujian wajib dikerjakan secara mandiri.';
  } else if (lower.includes('wajah tidak terdeteksi')) {
    base =
      'Perhatian! Wajah Anda tidak terdeteksi di kamera pengawas. Harap posisikan wajah Anda tepat menghadap ke kamera.';
  } else if (lower.includes('menunduk') || lower.includes('ke atas')) {
    base =
      'Perhatian! Kamera pengawas mendeteksi Anda menunduk atau mengalihkan pandangan. Harap tetap menatap layar ujian.';
  } else if (lower.includes('kanan') || lower.includes('kiri') || lower.includes('menoleh')) {
    base =
      'Perhatian! Kamera pengawas mendeteksi Anda menoleh ke kiri atau ke kanan. Harap hadapkan wajah lurus ke layar ujian.';
  } else if (lower.includes('mengobrol') || lower.includes('suara')) {
    base =
      'Perhatian! Sensor suara mendeteksi Anda berbicara atau mengobrol. Harap tenang selama ujian berlangsung.';
  } else if (lower.includes('kamera') && lower.includes('dinonaktifkan')) {
    base =
      'Peringatan! Kamera pengawas terputus. Harap segera aktifkan kembali kamera Anda.';
  } else if (
    lower.includes('fullscreen') ||
    lower.includes('layar penuh') ||
    lower.includes('pindah tab') ||
    lower.includes('fokus') ||
    lower.includes('split screen') ||
    lower.includes('overlay')
  ) {
    base =
      'Perhatian! Anda terdeteksi meninggalkan layar ujian atau berpindah aplikasi. Harap segera kembali ke halaman ujian dan jangan berpindah layar.';
  } else if (lower.includes('devtools') || lower.includes('pintasan')) {
    base =
      'Peringatan! Tombol pintasan yang Anda tekan dilarang selama ujian berlangsung.';
  }

  if (
    typeof count === 'number' &&
    typeof maxTolerance === 'number' &&
    maxTolerance > 0
  ) {
    if (count >= maxTolerance) {
      return `${base} Ini adalah peringatan terakhir sebelum ujian Anda dikunci.`;
    }
    return `${base} Ini peringatan ke ${count} dari ${maxTolerance}.`;
  }

  return base;
}

/**
 * Warms up browser speech synthesis voices & audio context on user gesture.
 */
export function primeViolationVoice() {
  unlockAudioAndSpeech();
}

/**
 * Speaks a firm Indonesian female proctor reprimand using Web Speech API.
 */
export function speakViolationWarning(params: {
  type: string;
  severity: 'warning' | 'critical';
  count?: number;
  maxTolerance?: number;
}) {
  const text = buildViolationVoiceMessage(params);
  // Short delay after alarm chime so chime and female voice don't drown each other out
  speakIndonesianFemale(text, { delayMs: 260, rate: 0.98 });
}

/**
 * Builds the exact Indonesian female voice announcement for an incoming student permission request.
 */
export function buildToiletRequestVoiceMessage(studentName: string): string {
  const cleanName = String(studentName || 'Siswa').trim() || 'Siswa';
  return `Pengajuan izin oleh ${cleanName}`;
}

/**
 * Announces an incoming student permission request on Staff (Panitia / Guru / Pengawas / Admin)
 * devices using a clear Indonesian female voice: "Pengajuan izin oleh [Nama Siswa]".
 */
export function speakToiletRequestAlert(
  studentName: string,
  requestId?: string
): void {
  if (requestId) {
    if (spokenToiletRequestIds.has(requestId)) return;
    spokenToiletRequestIds.add(requestId);
    if (spokenToiletRequestIds.size > 200) {
      const oldest = spokenToiletRequestIds.values().next().value;
      if (oldest) spokenToiletRequestIds.delete(oldest);
    }
  }
  playGentleNotificationChime('request');
  speakIndonesianFemale(buildToiletRequestVoiceMessage(studentName), {
    delayMs: 220,
    rate: 0.97,
  });
}

/**
 * Announces permission approval using a clear Indonesian female voice: "Izin disetujui".
 * Triggered when staff approves the request AND on the student device when status flips to Diizinkan.
 */
export function speakToiletApprovedAlert(requestId?: string): void {
  if (requestId) {
    if (spokenToiletApprovedIds.has(requestId)) return;
    spokenToiletApprovedIds.add(requestId);
    if (spokenToiletApprovedIds.size > 200) {
      const oldest = spokenToiletApprovedIds.values().next().value;
      if (oldest) spokenToiletApprovedIds.delete(oldest);
    }
  }
  playGentleNotificationChime('approved');
  speakIndonesianFemale('Izin disetujui', {
    delayMs: 200,
    rate: 0.97,
  });
}

let lastLoginWelcomeAt = 0;

/**
 * Builds a warm, professional Bahasa Indonesia welcome greeting for Super Admin or Admin Sekolah.
 */
export function buildLoginWelcomeMessage(params: {
  role: 'super_admin' | 'school_admin';
  displayName?: string;
  schoolName?: string;
}): string {
  const cleanName = String(params.displayName || '').trim();
  const cleanSchool = String(params.schoolName || '').trim();
  if (params.role === 'super_admin') {
    const label =
      cleanName && !/^super\s*admin/i.test(cleanName)
        ? `Super Admin ${cleanName}`
        : cleanName || 'Super Admin Pusat';
    return `Selamat datang, ${label}. Konsol pusat aplikasi siap digunakan.`;
  }
  const schoolLabel = cleanSchool || cleanName || 'Admin Sekolah';
  return `Selamat datang, Admin Sekolah ${schoolLabel}. Portal manajemen ujian siap digunakan.`;
}

/**
 * Speaks a clear Indonesian female welcome greeting immediately after Super Admin
 * or Admin Sekolah successfully logs in. Works across Desktop & HP/Tablet.
 */
export function speakLoginWelcome(params: {
  role: 'super_admin' | 'school_admin';
  displayName?: string;
  schoolName?: string;
}): void {
  const now = Date.now();
  // Prevent accidental double-greeting if multiple auth listeners fire within 2.5s
  if (now - lastLoginWelcomeAt < 2500) return;
  lastLoginWelcomeAt = now;

  unlockAudioAndSpeech();
  playGentleNotificationChime('approved');
  const message = buildLoginWelcomeMessage(params);
  speakIndonesianFemale(message, {
    delayMs: 240,
    rate: 0.97,
  });
}

