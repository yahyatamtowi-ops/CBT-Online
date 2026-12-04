export type OpeningSoundVariant = 'platform' | 'super_admin' | 'school';

const MUTE_STORAGE_KEY = 'cerdasexam_opening_sound_muted';

interface NoteSpec {
  freq: number;
  startSec: number;
  durationSec: number;
  gain: number;
  type: OscillatorType;
}

const VARIANT_NOTES: Record<OpeningSoundVariant, NoteSpec[]> = {
  // Warm crystal ascending major-9th arpeggio for School Admin Gateway
  platform: [
    { freq: 523.25, startSec: 0.0, durationSec: 0.85, gain: 0.11, type: 'sine' },      // C5
    { freq: 659.25, startSec: 0.12, durationSec: 0.9, gain: 0.1, type: 'sine' },      // E5
    { freq: 783.99, startSec: 0.24, durationSec: 1.0, gain: 0.095, type: 'triangle' }, // G5
    { freq: 987.77, startSec: 0.36, durationSec: 1.15, gain: 0.075, type: 'sine' },    // B5
    { freq: 1046.5, startSec: 0.48, durationSec: 1.45, gain: 0.085, type: 'sine' },    // C6
    { freq: 261.63, startSec: 0.02, durationSec: 1.5, gain: 0.055, type: 'sine' },     // C4 warm pad
  ],
  // Stately resonant fifths chord for Master Admin / Super Admin Console
  super_admin: [
    { freq: 293.66, startSec: 0.0, durationSec: 1.55, gain: 0.085, type: 'sine' },     // D4
    { freq: 440.0, startSec: 0.11, durationSec: 1.35, gain: 0.09, type: 'triangle' },  // A4
    { freq: 587.33, startSec: 0.24, durationSec: 1.25, gain: 0.095, type: 'sine' },    // D5
    { freq: 739.99, startSec: 0.38, durationSec: 1.2, gain: 0.075, type: 'sine' },     // F#5
    { freq: 880.0, startSec: 0.52, durationSec: 1.5, gain: 0.08, type: 'sine' },       // A5
  ],
  // Crisp bright academic chime for School Exam Portal
  school: [
    { freq: 659.25, startSec: 0.0, durationSec: 0.75, gain: 0.095, type: 'sine' },     // E5
    { freq: 830.61, startSec: 0.13, durationSec: 0.85, gain: 0.085, type: 'sine' },    // G#5
    { freq: 987.77, startSec: 0.26, durationSec: 1.05, gain: 0.08, type: 'triangle' }, // B5
    { freq: 1318.51, startSec: 0.4, durationSec: 1.35, gain: 0.07, type: 'sine' },     // E6
  ],
};

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

export function isOpeningSoundMuted(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setOpeningSoundMuted(muted: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (muted) {
      window.localStorage.setItem(MUTE_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(MUTE_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export type OpeningSoundPlayResult = 'played' | 'blocked' | 'muted' | 'unsupported';

/**
 * Plays a gentle, harmonic Web Audio API opening chime without relying on external audio files.
 * Gracefully detects browser autoplay restrictions and returns 'blocked' if a user gesture is needed.
 */
export async function playOpeningChime(
  variant: OpeningSoundVariant = 'platform',
  options?: { ignoreMute?: boolean }
): Promise<OpeningSoundPlayResult> {
  if (!options?.ignoreMute && isOpeningSoundMuted()) {
    return 'muted';
  }

  const ctx = getAudioContext();
  if (!ctx) return 'unsupported';

  try {
    if (ctx.state === 'suspended') {
      await Promise.race([
        ctx.resume(),
        new Promise<void>((resolve) => window.setTimeout(resolve, 180)),
      ]);
    }
    if (ctx.state !== 'running') {
      return 'blocked';
    }

    const now = ctx.currentTime + 0.02;
    const masterGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3400, now);
    filter.Q.setValueAtTime(0.7, now);

    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.exponentialRampToValueAtTime(0.85, now + 0.08);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.25);

    filter.connect(masterGain);
    masterGain.connect(ctx.destination);

    const notes = VARIANT_NOTES[variant] || VARIANT_NOTES.platform;
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const noteGain = ctx.createGain();

      osc.type = note.type;
      osc.frequency.setValueAtTime(note.freq, now + note.startSec);

      const start = now + note.startSec;
      const attackEnd = start + 0.035;
      const releaseEnd = start + note.durationSec;

      noteGain.gain.setValueAtTime(0.0001, start);
      noteGain.gain.exponentialRampToValueAtTime(note.gain, attackEnd);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, releaseEnd);

      osc.connect(noteGain);
      noteGain.connect(filter);

      osc.start(start);
      osc.stop(releaseEnd + 0.05);
    }

    return 'played';
  } catch {
    return 'blocked';
  }
}
