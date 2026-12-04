import React from 'react';
import { Crown, Lock, ArrowRight } from 'lucide-react';

interface ProFeatureBannerProps {
  title: string;
  description: string;
  compact?: boolean;
  onUpgradeClick?: () => void;
  actionLabel?: string;
  testId?: string;
}

/**
 * Clean, single-elevation inline notice shown when a Mode Pro feature is
 * restricted in Mode Reguler.
 */
export function ProFeatureBanner({
  title,
  description,
  compact = false,
  onUpgradeClick,
  actionLabel = 'Buka Mode Pro',
  testId = 'pro-feature-gate-banner',
}: ProFeatureBannerProps) {
  return (
    <div
      data-testid={testId}
      className={`flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/70 dark:border-amber-900/60 dark:bg-amber-950/30 sm:flex-row sm:items-center sm:justify-between ${
        compact ? 'px-3.5 py-2.5' : 'p-4'
      }`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300">
          <Lock className="h-3.5 w-3.5" />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-amber-950 dark:text-amber-100">
            <span>{title}</span>
            <span className="text-amber-600 dark:text-amber-400" aria-hidden="true">
              ·
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
              <Crown className="h-3 w-3" />
              Khusus Mode Pro
            </span>
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-amber-900/80 dark:text-amber-200/85">
            {description}
          </p>
        </div>
      </div>

      {onUpgradeClick && (
        <button
          type="button"
          onClick={onUpgradeClick}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 whitespace-nowrap dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
        >
          <Crown className="h-3.5 w-3.5" />
          <span>{actionLabel}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
