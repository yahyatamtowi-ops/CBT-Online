import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { GraduationCap, Shield, Volume2, VolumeX } from 'lucide-react';
import { SchoolLogo } from './LandingPortal';
import {
  isOpeningSoundMuted,
  playOpeningChime,
  setOpeningSoundMuted,
  type OpeningSoundVariant,
} from '../utils/openingSound';

export interface OpeningSplashProps {
  variant?: OpeningSoundVariant;
  logoUrl?: string;
  schoolName?: string;
  title?: string;
  subtitle?: string;
  eyebrow?: string;
  onComplete: () => void;
}

export function OpeningSplash({
  variant = 'school',
  logoUrl,
  schoolName = 'CerdasExam CBT',
  title,
  subtitle,
  eyebrow,
  onComplete,
}: OpeningSplashProps) {
  const [visible, setVisible] = useState(true);
  const [muted, setMuted] = useState<boolean>(() => isOpeningSoundMuted());
  const [soundStatus, setSoundStatus] = useState<'idle' | 'played' | 'blocked' | 'muted'>('idle');
  const completedRef = useRef(false);
  const fadeTimerRef = useRef<number | null>(null);
  const doneTimerRef = useRef<number | null>(null);

  const finishOnce = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    onComplete();
  }, [onComplete]);

  useEffect(() => {
    let cancelled = false;
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!isOpeningSoundMuted()) {
      void playOpeningChime(variant).then((res) => {
        if (cancelled) return;
        if (res === 'played') setSoundStatus('played');
        else if (res === 'blocked') setSoundStatus('blocked');
        else if (res === 'muted') setSoundStatus('muted');
      });
    } else {
      setSoundStatus('muted');
    }

    const holdMs = prefersReducedMotion ? 950 : 2850;
    const exitBufferMs = prefersReducedMotion ? 220 : 520;

    fadeTimerRef.current = window.setTimeout(() => {
      setVisible(false);
    }, holdMs);

    doneTimerRef.current = window.setTimeout(() => {
      finishOnce();
    }, holdMs + exitBufferMs);

    return () => {
      cancelled = true;
      if (fadeTimerRef.current !== null) window.clearTimeout(fadeTimerRef.current);
      if (doneTimerRef.current !== null) window.clearTimeout(doneTimerRef.current);
    };
  }, [finishOnce, variant]);

  const handleSkip = useCallback(() => {
    if (fadeTimerRef.current !== null) window.clearTimeout(fadeTimerRef.current);
    if (doneTimerRef.current !== null) window.clearTimeout(doneTimerRef.current);
    // If audio was blocked by browser autoplay policy, gently unlock on first click if not muted
    if (soundStatus === 'blocked' && !muted) {
      void playOpeningChime(variant);
    }
    setVisible(false);
    doneTimerRef.current = window.setTimeout(() => {
      finishOnce();
    }, 280);
  }, [finishOnce, muted, soundStatus, variant]);

  const handleToggleSound = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (muted) {
        setMuted(false);
        setOpeningSoundMuted(false);
        void playOpeningChime(variant, { ignoreMute: true }).then((res) => {
          setSoundStatus(res === 'played' ? 'played' : 'blocked');
        });
      } else if (soundStatus === 'blocked') {
        void playOpeningChime(variant, { ignoreMute: true }).then((res) => {
          setSoundStatus(res === 'played' ? 'played' : 'blocked');
        });
      } else {
        setMuted(true);
        setOpeningSoundMuted(true);
        setSoundStatus('muted');
      }
    },
    [muted, soundStatus, variant]
  );

  const resolvedEyebrow =
    eyebrow ||
    (variant === 'super_admin'
      ? 'KONSOL MASTER ADMIN PUSAT'
      : variant === 'platform'
        ? 'PORTAL ADMIN SEKOLAH'
        : 'PORTAL UJIAN SEKOLAH');

  const resolvedTitle = title || 'CerdasExam CBT';
  const resolvedSubtitle =
    subtitle ||
    (variant === 'super_admin'
      ? 'Kendali Terpadu Multi-Sekolah · Autentikasi Google'
      : variant === 'platform'
        ? 'Platform Ujian Berbasis Komputer Multi-Sekolah'
        : schoolName.toUpperCase());

  const isMaster = variant === 'super_admin';

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key={`opening-splash-${variant}`}
          data-testid="opening-splash"
          data-variant={variant}
          role="dialog"
          aria-modal="true"
          aria-label={`Membuka ${resolvedTitle}`}
          onClick={handleSkip}
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.02 }}
          transition={{ duration: 0.48, ease: [0.16, 1, 0.3, 1] }}
          className="fixed inset-0 z-50 flex cursor-pointer flex-col items-center justify-center overflow-hidden bg-slate-50 px-6 text-center select-none dark:bg-slate-950 batik-shell"
        >
          {/* Top-right sound toggle / unlock control */}
          <div className="fixed top-4 right-4 z-20 sm:top-6 sm:right-6">
            <button
              type="button"
              onClick={handleToggleSound}
              data-testid="opening-sound-toggle"
              aria-label={
                muted
                  ? 'Aktifkan suara opening'
                  : soundStatus === 'blocked'
                    ? 'Putar nada suara opening'
                    : 'Matikan suara opening'
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white/90 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs backdrop-blur transition hover:border-indigo-300 hover:text-indigo-700 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-200 dark:hover:border-indigo-500"
            >
              {muted ? (
                <>
                  <VolumeX className="h-3.5 w-3.5 text-slate-400" />
                  <span>Suara Nonaktif</span>
                </>
              ) : soundStatus === 'blocked' ? (
                <>
                  <Volume2 className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Putar Nada Opening</span>
                </>
              ) : (
                <>
                  <Volume2 className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Nada Opening Aktif</span>
                </>
              )}
            </button>
          </div>

          {/* Architectural luminous rings & radial glow */}
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.65 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 1.05, ease: [0.16, 1, 0.3, 1] }}
            className={`pointer-events-none absolute h-72 w-72 rounded-full blur-3xl sm:h-96 sm:w-96 ${
              isMaster
                ? 'bg-indigo-600/15 dark:bg-indigo-500/20'
                : 'bg-indigo-500/12 dark:bg-indigo-400/12'
            }`}
          />
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: [0, 0.55, 0.2], scale: [0.7, 1.08, 1.22] }}
            transition={{ duration: 2.1, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-none absolute h-56 w-56 rounded-full border border-indigo-500/20 dark:border-indigo-400/20 sm:h-72 sm:w-72"
          />
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: [0, 0.35, 0.12], scale: [0.6, 1.24, 1.44] }}
            transition={{ duration: 2.4, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-none absolute h-72 w-72 rounded-full border border-slate-300/40 dark:border-slate-700/40 sm:h-96 sm:w-96"
          />

          <div className="relative z-10 flex w-full max-w-md flex-col items-center">
            {/* Emblem / Crest Entrance */}
            <motion.div
              initial={{ opacity: 0, scale: 0.72, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.68, ease: [0.16, 1, 0.3, 1] }}
              className="rounded-2xl bg-white/95 p-3.5 shadow-lg shadow-indigo-950/10 ring-1 ring-slate-200/90 dark:bg-slate-900/95 dark:ring-slate-800"
            >
              {variant === 'school' ? (
                <SchoolLogo src={logoUrl} schoolName={schoolName} size="xl" />
              ) : isMaster ? (
                <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-slate-900 text-white dark:bg-indigo-600">
                  <Shield className="h-8 w-8" />
                </div>
              ) : (
                <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-indigo-600 text-white">
                  <GraduationCap className="h-8 w-8" />
                </div>
              )}
            </motion.div>

            {/* Eyebrow */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="mt-6 text-[11px] font-bold uppercase tracking-[0.24em] text-indigo-700 dark:text-indigo-400"
            >
              {resolvedEyebrow}
            </motion.div>

            {/* Main Brand Title */}
            <motion.h1
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.58, delay: 0.34, ease: [0.16, 1, 0.3, 1] }}
              className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl"
            >
              {resolvedTitle}
            </motion.h1>

            {/* Subtitle */}
            <motion.p
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.48, ease: [0.16, 1, 0.3, 1] }}
              className={`mt-2 text-balance ${
                variant === 'school'
                  ? 'text-sm font-bold uppercase tracking-[0.18em] text-indigo-700 dark:text-indigo-400 sm:text-base'
                  : 'text-xs font-medium text-slate-600 dark:text-slate-400 sm:text-sm'
              }`}
            >
              {resolvedSubtitle}
            </motion.p>

            {/* Elegant animated progress hairline */}
            <div className="mt-7 h-1 w-40 overflow-hidden rounded-full bg-slate-200/90 dark:bg-slate-800">
              <motion.div
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{
                  duration: 1.85,
                  delay: 0.38,
                  ease: [0.22, 1, 0.36, 1],
                }}
                style={{ transformOrigin: 'left center' }}
                className="h-full w-full rounded-full bg-indigo-600 dark:bg-indigo-400"
              />
            </div>

            {/* Subtle skip action */}
            <motion.button
              type="button"
              data-testid="skip-opening-btn"
              onClick={(e) => {
                e.stopPropagation();
                handleSkip();
              }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.4, delay: 0.7 }}
              className="mt-6 text-xs font-semibold text-slate-500 transition hover:text-indigo-700 dark:text-slate-400 dark:hover:text-indigo-300"
            >
              Klik di mana saja untuk langsung masuk
            </motion.button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
