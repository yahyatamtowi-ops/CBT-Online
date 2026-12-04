import React, { useState } from 'react';
import { Check, Crown, Lock, Moon, Palette, Sun, Type } from 'lucide-react';
import type { ThemeAccent, ThemeFont, ThemeMode } from '../types/cbt';
import {
  CURATED_FONTS,
  CURATED_THEMES,
  DEFAULT_THEME_ACCENT,
  DEFAULT_THEME_FONT,
  DEFAULT_THEME_MODE,
  canUseThemeSelection,
} from '../utils/proEntitlements';
import { ProFeatureBanner } from './ProFeatureGate';

export interface ThemeFontSelectorProps {
  mode: ThemeMode;
  accent: ThemeAccent;
  font: ThemeFont;
  /** True for Super Admin Pusat and Schools with active Mode Pro */
  canUsePro: boolean;
  /** Optional context label explaining scope */
  scopeNote?: string;
  onChange: (next: { mode: ThemeMode; accent: ThemeAccent; font: ThemeFont }) => void;
  onRequestUpgrade?: () => void;
  saving?: boolean;
  onSaveClick?: () => void;
  saveButtonLabel?: string;
}

export function ThemeFontSelector({
  mode,
  accent,
  font,
  canUsePro,
  scopeNote,
  onChange,
  onRequestUpgrade,
  saving = false,
  onSaveClick,
  saveButtonLabel = 'Simpan Pengaturan Tema & Font',
}: ThemeFontSelectorProps) {
  const [lockedMessage, setLockedMessage] = useState<string | null>(null);

  const effectiveMode: ThemeMode = canUsePro ? mode : DEFAULT_THEME_MODE;
  const effectiveAccent: ThemeAccent = canUsePro ? accent : DEFAULT_THEME_ACCENT;
  const effectiveFont: ThemeFont = canUsePro ? font : DEFAULT_THEME_FONT;

  const activeThemeMeta =
    CURATED_THEMES.find((t) => t.id === effectiveAccent) || CURATED_THEMES[0];
  const activeFontMeta =
    CURATED_FONTS.find((f) => f.id === effectiveFont) || CURATED_FONTS[0];

  const handleSelectMode = (nextMode: ThemeMode) => {
    const check = canUseThemeSelection(canUsePro, { mode: nextMode });
    if (!check.allowed) {
      setLockedMessage(check.reason || 'Fitur ini khusus Mode Pro.');
      return;
    }
    setLockedMessage(null);
    onChange({ mode: nextMode, accent: effectiveAccent, font: effectiveFont });
  };

  const handleSelectAccent = (nextAccent: ThemeAccent) => {
    const check = canUseThemeSelection(canUsePro, { accent: nextAccent });
    if (!check.allowed) {
      setLockedMessage(check.reason || 'Tema pilihan ini khusus Mode Pro.');
      return;
    }
    setLockedMessage(null);
    onChange({ mode: effectiveMode, accent: nextAccent, font: effectiveFont });
  };

  const handleSelectFont = (nextFont: ThemeFont) => {
    const check = canUseThemeSelection(canUsePro, { font: nextFont });
    if (!check.allowed) {
      setLockedMessage(check.reason || 'Font pilihan ini khusus Mode Pro.');
      return;
    }
    setLockedMessage(null);
    onChange({ mode: effectiveMode, accent: effectiveAccent, font: nextFont });
  };

  return (
    <div className="space-y-5" data-testid="theme-font-selector">
      {/* Header & Mode Indicator */}
      <div className="flex flex-col gap-2 border-b border-slate-100 pb-3.5 sm:flex-row sm:items-start sm:justify-between dark:border-slate-800">
        <div className="flex items-start gap-2.5">
          <Palette className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-400" />
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Pengaturan Tema, Warna & Font
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {scopeNote ||
                'Pilih tampilan terang/gelap, 10 palet warna tema, dan 7 jenis font tipografi modern.'}
            </p>
          </div>
        </div>
        <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          {canUsePro ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
              <Crown className="h-3.5 w-3.5 text-amber-500" />
              Semua Tema & Font Terbuka (Mode Pro)
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
              <Lock className="h-3.5 w-3.5" />
              Mode Reguler · Hanya Default
            </span>
          )}
        </div>
      </div>

      {!canUsePro && (
        <ProFeatureBanner
          compact
          testId="theme-font-pro-banner"
          title="Tema Kustom, Mode Gelap & Font Premium Terkunci"
          description="Pada Mode Reguler, sekolah hanya dapat menggunakan tampilan Default (Mode Terang, Indigo Profesional, dan Font Plus Jakarta Sans). Aktifkan Mode Pro untuk membuka seluruh 10 tema keren, Mode Gelap, dan 7 jenis font."
          onUpgradeClick={onRequestUpgrade}
          actionLabel="Aktifkan Mode Pro"
        />
      )}

      {lockedMessage && (
        <div
          role="alert"
          data-testid="theme-font-locked-alert"
          className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>{lockedMessage}</span>
        </div>
      )}

      {/* Live Preview Strip */}
      <div
        className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-950/70"
        style={{ fontFamily: activeFontMeta.cssFamily }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span>
            Pratinjau Aktif · <strong className="text-slate-800 dark:text-slate-200">{activeThemeMeta.label}</strong>
            {' · '}
            {effectiveMode === 'dark' ? 'Mode Gelap' : 'Mode Terang'}
            {' · '}
            <strong className="text-slate-800 dark:text-slate-200">{activeFontMeta.label}</strong>
          </span>
          <span
            className="inline-flex h-5 items-center rounded-md px-2 text-[11px] font-semibold text-white"
            style={{ backgroundColor: activeThemeMeta.swatch }}
          >
            Tombol Aksi Utama
          </span>
        </div>
        <div className="mt-2 text-base font-bold tracking-tight text-slate-900 dark:text-white">
          {activeFontMeta.sampleText}
        </div>
        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
          Tipografi dan warna aksen ini diterapkan secara langsung pada navigasi, tombol utama, kartu informasi, dan ruang pengerjaan soal.
        </p>
      </div>

      {/* 1. Mode Tampilan (Light / Dark) */}
      <div className="space-y-2">
        <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
          1. Mode Tampilan
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:max-w-md">
          <button
            type="button"
            data-testid="theme-mode-light"
            onClick={() => handleSelectMode('light')}
            className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold transition ${
              effectiveMode === 'light'
                ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <span className="flex items-center gap-2">
              <Sun className="h-4 w-4 shrink-0" />
              <span>Mode Terang</span>
            </span>
            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
              Default
            </span>
          </button>

          <button
            type="button"
            data-testid="theme-mode-dark"
            onClick={() => handleSelectMode('dark')}
            className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold transition ${
              effectiveMode === 'dark'
                ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                : !canUsePro
                  ? 'border-slate-200 bg-slate-50/70 text-slate-400 hover:border-amber-300 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-500'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <span className="flex items-center gap-2">
              <Moon className="h-4 w-4 shrink-0" />
              <span>Mode Gelap</span>
            </span>
            {!canUsePro ? (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                <Lock className="h-3 w-3" />
                Pro
              </span>
            ) : (
              <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                Pro
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 2. Pilihan Tema Warna (10 Curated Themes) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
            2. Palet Tema Warna ({CURATED_THEMES.length} Pilihan)
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            1 Default · {CURATED_THEMES.length - 1} Tema Pro
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {CURATED_THEMES.map((theme) => {
            const active = effectiveAccent === theme.id;
            const locked = theme.isPro && !canUsePro;
            return (
              <button
                key={theme.id}
                type="button"
                data-testid={`theme-accent-${theme.id}`}
                onClick={() => handleSelectAccent(theme.id)}
                className={`group flex flex-col justify-between rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-500/30 dark:bg-indigo-950/50'
                    : locked
                      ? 'border-slate-200 bg-slate-50/60 opacity-80 hover:border-amber-300 dark:border-slate-800 dark:bg-slate-900/50'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-5 w-5 rounded-md shadow-xs ring-1 ring-black/10"
                      style={{ backgroundColor: theme.swatch }}
                    />
                    <span
                      className="h-5 w-2.5 rounded-sm"
                      style={{ backgroundColor: theme.accentSoft }}
                    />
                  </div>
                  {active ? (
                    <Check className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                  ) : locked ? (
                    <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  ) : theme.isPro ? (
                    <Crown className="h-3.5 w-3.5 text-amber-500" />
                  ) : null}
                </div>

                <div className="mt-2.5">
                  <div className="truncate text-xs font-bold text-slate-900 dark:text-white">
                    {theme.label}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {theme.tagline}
                  </div>
                  <div className="mt-1 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                    {theme.isPro ? (locked ? 'Terkunci · Pro' : 'Fitur Pro') : 'Default'}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Pilihan Jenis Font (7 Curated Fonts) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
            <Type className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            <span>3. Pilihan Tipografi & Font ({CURATED_FONTS.length} Pilihan)</span>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            1 Default · {CURATED_FONTS.length - 1} Font Pro
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {CURATED_FONTS.map((item) => {
            const active = effectiveFont === item.id;
            const locked = item.isPro && !canUsePro;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`theme-font-${item.id}`}
                onClick={() => handleSelectFont(item.id)}
                className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition ${
                  active
                    ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-500/30 dark:bg-indigo-950/50'
                    : locked
                      ? 'border-slate-200 bg-slate-50/60 opacity-85 hover:border-amber-300 dark:border-slate-800 dark:bg-slate-900/50'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div
                      className="text-sm font-bold text-slate-900 dark:text-white"
                      style={{ fontFamily: item.cssFamily }}
                    >
                      {item.label}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {item.category} · {item.isPro ? (locked ? 'Terkunci · Pro' : 'Fitur Pro') : 'Default'}
                    </div>
                  </div>
                  {active ? (
                    <Check className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                  ) : locked ? (
                    <Lock className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  ) : item.isPro ? (
                    <Crown className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  ) : null}
                </div>

                <div
                  className="mt-2.5 border-t border-slate-100 pt-2 text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300"
                  style={{ fontFamily: item.cssFamily }}
                >
                  Aa Bb Cc 123 — {item.description}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {onSaveClick && (
        <div className="flex justify-end border-t border-slate-100 pt-4 dark:border-slate-800">
          <button
            type="button"
            data-testid="save-theme-font-btn"
            disabled={saving}
            onClick={onSaveClick}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
          >
            <Palette className="h-3.5 w-3.5" />
            <span>{saving ? 'Menyimpan...' : saveButtonLabel}</span>
          </button>
        </div>
      )}
    </div>
  );
}
