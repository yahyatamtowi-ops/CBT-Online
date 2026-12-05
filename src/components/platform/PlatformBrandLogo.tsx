import React, { useEffect, useState } from 'react';
import { GraduationCap, Shield } from 'lucide-react';
import { DEFAULT_PLATFORM_LOGO_URL } from '../../utils/multiSchool';

interface PlatformBrandLogoProps {
  logoUrl?: string | null;
  platformName?: string;
  variant?: 'platform' | 'master';
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<
  NonNullable<PlatformBrandLogoProps['size']>,
  { box: string; icon: string; imgPad: string }
> = {
  sm: { box: 'h-8 w-8 rounded-lg', icon: 'h-4 w-4', imgPad: 'p-0.5' },
  md: { box: 'h-11 w-11 rounded-xl', icon: 'h-5 w-5', imgPad: 'p-0.5' },
  lg: { box: 'h-14 w-14 rounded-xl', icon: 'h-7 w-7', imgPad: 'p-1' },
  xl: { box: 'h-16 w-16 rounded-xl', icon: 'h-8 w-8', imgPad: 'p-1' },
};

export function PlatformBrandLogo({
  logoUrl,
  platformName = 'CerdasExam CBT',
  variant = 'platform',
  size = 'md',
  className = '',
}: PlatformBrandLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const trimmed = (logoUrl || '').trim();
  const isCustom = Boolean(trimmed);
  const effectiveSrc = isCustom ? trimmed : DEFAULT_PLATFORM_LOGO_URL;

  useEffect(() => {
    setImgFailed(false);
  }, [effectiveSrc]);

  const spec = SIZE_CLASSES[size];

  if (effectiveSrc && !imgFailed) {
    return (
      <div
        data-testid={isCustom ? 'platform-brand-logo-custom' : 'platform-brand-logo-default'}
        className={`flex shrink-0 items-center justify-center overflow-hidden border border-slate-200/90 bg-white shadow-xs dark:border-slate-700/80 dark:bg-white ${spec.box} ${spec.imgPad} ${className}`}
      >
        <img
          src={effectiveSrc}
          alt={`Logo ${platformName}`}
          className="h-full w-full object-contain"
          onError={() => setImgFailed(true)}
        />
      </div>
    );
  }

  return (
    <div
      data-testid="platform-brand-logo-fallback"
      className={`flex shrink-0 items-center justify-center text-white shadow-xs ${
        variant === 'master'
          ? 'bg-slate-900 dark:bg-indigo-600'
          : 'bg-indigo-600'
      } ${spec.box} ${className}`}
    >
      {variant === 'master' ? (
        <Shield className={spec.icon} aria-hidden="true" />
      ) : (
        <GraduationCap className={spec.icon} aria-hidden="true" />
      )}
    </div>
  );
}
