/**
 * Incoming Message Notification Sound Engine.
 * Supports curated Web Audio API presets AND user-uploaded custom audio files
 * (MP3, WAV, OGG, M4A, AAC, WebM), persisted per-device or synced via PlatformSettings.
 */
import type {
  IncomingMessageSoundPreset,
  PlatformSettings,
} from '../types/platform.ts';
import { validateNotificationAudioDataUrl } from './proEntitlements.ts';

export interface NotificationSoundConfig {
  preset: IncomingMessageSoundPreset;
  customDataUrl: string;
  customFileName: string;
}

export interface SoundPresetDescriptor {
  id: Exclude<IncomingMessageSoundPreset, 'custom'>;
  label: string;
  description: string;
}

export const NOTIFICATION_SOUND_PRESETS: SoundPresetDescriptor[] = [
  {
    id: 'chime',
    label: 'Chime Lembut',
    description: 'Dua nada harmonis hangat (bawaan)',
  },
  {
    id: 'bell',
    label: 'Lonceng Kantor',
    description: 'Dentingan lonceng jernih & tegas',
  },
  {
    id: 'crystal',
    label: 'Kristal Modern',
    description: 'Tiga nada naik bernuansa digital',
  },
  {
    id: 'soft_pop',
    label: 'Ketukan Ringan',
    description: 'Nada singkat minimalis untuk chat cepat',
  },
  {
    id: 'mute',
    label: 'Senyap (Nonaktif)',
    description: 'Matikan suara notifikasi pesan masuk',
  },
];

const LOCAL_PREF_KEY_PREFIX = 'cerdasexam_msg_sound_pref_v1_';

let sharedSoundCtx: AudioContext | null = null;
let activeHtmlAudio: HTMLAudioElement | null = null;

export function isValidIncomingMessageSoundPreset(
  val: unknown
): val is IncomingMessageSoundPreset {
  return (
    val === 'chime' ||
    val === 'bell' ||
    val === 'crystal' ||
    val === 'soft_pop' ||
    val === 'custom' ||
    val === 'mute'
  );
}

export function resolveEffectiveNotificationSoundConfig(
  localOverride: NotificationSoundConfig | null | undefined,
  platformSettings?: Pick<
    PlatformSettings,
    | 'incomingMessageSoundPreset'
    | 'incomingMessageSoundDataUrl'
    | 'incomingMessageSoundName'
  > | null
): NotificationSoundConfig {
  if (localOverride && isValidIncomingMessageSoundPreset(localOverride.preset)) {
    if (localOverride.preset === 'custom' && localOverride.customDataUrl) {
      return {
        preset: 'custom',
        customDataUrl: localOverride.customDataUrl,
        customFileName: localOverride.customFileName || 'Nada Kustom',
      };
    }
    if (localOverride.preset !== 'custom') {
      return {
        preset: localOverride.preset,
        customDataUrl: localOverride.customDataUrl || '',
        customFileName: localOverride.customFileName || '',
      };
    }
  }

  const platPreset = isValidIncomingMessageSoundPreset(
    platformSettings?.incomingMessageSoundPreset
  )
    ? platformSettings!.incomingMessageSoundPreset!
    : 'chime';
  const platUrl = (platformSettings?.incomingMessageSoundDataUrl || '').trim();
  const platName = (platformSettings?.incomingMessageSoundName || '').trim();

  if (platPreset === 'custom' && platUrl) {
    return {
      preset: 'custom',
      customDataUrl: platUrl,
      customFileName: platName || 'Nada Unggahan Platform',
    };
  }
  return {
    preset: platPreset === 'custom' ? 'chime' : platPreset,
    customDataUrl: platUrl,
    customFileName: platName,
  };
}

export function loadLocalNotificationSoundConfig(
  scope: 'super_admin' | 'school_admin'
): NotificationSoundConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${LOCAL_PREF_KEY_PREFIX}${scope}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NotificationSoundConfig>;
    if (!parsed || !isValidIncomingMessageSoundPreset(parsed.preset)) return null;
    const customDataUrl = typeof parsed.customDataUrl === 'string' ? parsed.customDataUrl : '';
    if (customDataUrl && !validateNotificationAudioDataUrl(customDataUrl).ok) {
      return null;
    }
    return {
      preset: parsed.preset,
      customDataUrl,
      customFileName:
        typeof parsed.customFileName === 'string'
          ? parsed.customFileName.slice(0, 120)
          : '',
    };
  } catch {
    return null;
  }
}

export function saveLocalNotificationSoundConfig(
  scope: 'super_admin' | 'school_admin',
  config: NotificationSoundConfig | null
): { ok: boolean; error?: string } {
  if (typeof window === 'undefined') return { ok: true };
  const key = `${LOCAL_PREF_KEY_PREFIX}${scope}`;
  try {
    if (!config) {
      window.localStorage.removeItem(key);
      return { ok: true };
    }
    if (config.customDataUrl) {
      const check = validateNotificationAudioDataUrl(config.customDataUrl);
      if (!check.ok) return check;
    }
    window.localStorage.setItem(key, JSON.stringify(config));
    window.dispatchEvent(
      new CustomEvent('cerdasexam-msg-sound-updated', { detail: { scope, config } })
    );
    return { ok: true };
  } catch {
    return {
      ok: false,
      error:
        'Penyimpanan browser penuh untuk file audio ini. Gunakan file audio yang lebih kecil (< 800 KB).',
    };
  }
}

function getSoundAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedSoundCtx || sharedSoundCtx.state === 'closed') {
    try {
      sharedSoundCtx = new AudioCtx();
    } catch {
      return null;
    }
  }
  if (sharedSoundCtx.state === 'suspended') {
    void sharedSoundCtx.resume().catch(() => {});
  }
  return sharedSoundCtx;
}

function playPresetWebAudio(
  preset: Exclude<IncomingMessageSoundPreset, 'custom' | 'mute'>
): void {
  try {
    const ctx = getSoundAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (preset === 'bell') {
      // Crisp bright office bell harmonic
      const harmonics = [
        { freq: 1046.5, gain: 0.16, dur: 0.42 },
        { freq: 2093.0, gain: 0.08, dur: 0.28 },
        { freq: 1567.98, gain: 0.11, dur: 0.36, delay: 0.12 },
      ];
      harmonics.forEach((h) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const start = now + (h.delay || 0);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(h.freq, start);
        g.gain.setValueAtTime(0.001, start);
        g.gain.exponentialRampToValueAtTime(h.gain, start + 0.012);
        g.gain.exponentialRampToValueAtTime(0.001, start + h.dur);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + h.dur + 0.02);
      });
      return;
    }

    if (preset === 'crystal') {
      const notes = [659.25, 880.0, 1174.66];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const start = now + idx * 0.085;
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        g.gain.setValueAtTime(0.001, start);
        g.gain.exponentialRampToValueAtTime(0.14, start + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, start + 0.26);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.28);
      });
      return;
    }

    if (preset === 'soft_pop') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);
      g.gain.setValueAtTime(0.001, now);
      g.gain.exponentialRampToValueAtTime(0.18, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.16);
      return;
    }

    // Default 'chime': warm 2-note ascending tone
    const notes = [587.33, 880.0];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const start = now + idx * 0.11;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.001, start);
      g.gain.exponentialRampToValueAtTime(0.15, start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.3);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.32);
    });
  } catch {
    // Gracefully ignore blocked Web Audio
  }
}

/**
 * Plays a NotificationSoundConfig immediately (either custom uploaded audio or Web Audio preset).
 */
export function playNotificationSoundConfig(config: NotificationSoundConfig): void {
  if (typeof window === 'undefined') return;
  if (config.preset === 'mute') return;

  if (config.preset === 'custom' && config.customDataUrl) {
    try {
      if (activeHtmlAudio) {
        activeHtmlAudio.pause();
        activeHtmlAudio.currentTime = 0;
      }
      const audio = new Audio(config.customDataUrl);
      audio.volume = 0.9;
      activeHtmlAudio = audio;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // Fallback to Web Audio chime if autoplay or codec fails
          playPresetWebAudio('chime');
        });
      }
      return;
    } catch {
      playPresetWebAudio('chime');
      return;
    }
  }

  const safePreset =
    config.preset === 'bell' ||
    config.preset === 'crystal' ||
    config.preset === 'soft_pop'
      ? config.preset
      : 'chime';
  playPresetWebAudio(safePreset);
}

let lastIncomingNotificationSoundAt = 0;

/**
 * Convenience helper for playing incoming support message notification sound
 * using the user's local preference (or falling back to PlatformSettings).
 */
export function playIncomingMessageNotification(
  scope: 'super_admin' | 'school_admin',
  platformSettings?: Pick<
    PlatformSettings,
    | 'incomingMessageSoundPreset'
    | 'incomingMessageSoundDataUrl'
    | 'incomingMessageSoundName'
  > | null
): void {
  const now = Date.now();
  if (now - lastIncomingNotificationSoundAt < 1500) return;
  lastIncomingNotificationSoundAt = now;
  const local = loadLocalNotificationSoundConfig(scope);
  const resolved = resolveEffectiveNotificationSoundConfig(local, platformSettings);
  playNotificationSoundConfig(resolved);
}
