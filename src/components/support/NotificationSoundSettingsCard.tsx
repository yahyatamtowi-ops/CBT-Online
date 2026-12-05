import React, { useState } from 'react';
import {
  CheckCircle2,
  Music,
  Play,
  RotateCcw,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { IncomingMessageSoundPreset } from '../../types/platform';
import {
  NOTIFICATION_SOUND_PRESETS,
  type NotificationSoundConfig,
  playNotificationSoundConfig,
} from '../../utils/notificationSound';
import { validateNotificationAudioDataUrl } from '../../utils/proEntitlements';

interface NotificationSoundSettingsCardProps {
  title?: string;
  subtitle?: string;
  config: NotificationSoundConfig;
  saving?: boolean;
  compact?: boolean;
  onChange: (next: NotificationSoundConfig) => void | Promise<void>;
  onResetToDefault?: () => void | Promise<void>;
}

export function NotificationSoundSettingsCard({
  title = 'Pengaturan Nada Notifikasi Pesan Masuk',
  subtitle = 'Pilih nada bawaan atau unggah file audio sendiri (MP3, WAV, OGG, M4A) agar berbunyi saat ada pesan baru.',
  config,
  saving = false,
  compact = false,
  onChange,
  onResetToDefault,
}: NotificationSoundSettingsCardProps) {
  const [uploadError, setUploadError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const handleSelectPreset = async (preset: IncomingMessageSoundPreset) => {
    setUploadError('');
    setStatusMsg('');
    const next: NotificationSoundConfig = {
      ...config,
      preset,
    };
    playNotificationSoundConfig(next);
    await onChange(next);
  };

  const handleAudioFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setUploadError('');
    setStatusMsg('');
    if (!file) return;

    const maxBytes = Math.round(1.5 * 1024 * 1024);
    if (file.size > maxBytes) {
      setUploadError('Ukuran file audio maksimal 1,5 MB agar pemutaran notifikasi cepat dan lancar.');
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const check = validateNotificationAudioDataUrl(dataUrl);
      if (!check.ok) {
        setUploadError(
          check.error || 'Format file audio tidak didukung. Gunakan MP3, WAV, OGG, M4A, atau WebM.'
        );
        return;
      }
      const next: NotificationSoundConfig = {
        preset: 'custom',
        customDataUrl: dataUrl,
        customFileName: file.name.slice(0, 100),
      };
      playNotificationSoundConfig(next);
      await onChange(next);
      setStatusMsg(`Nada "${file.name}" berhasil diterapkan.`);
    };
    reader.onerror = () => {
      setUploadError('Gagal membaca file audio yang dipilih.');
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveCustomAudio = async () => {
    setUploadError('');
    setStatusMsg('');
    const next: NotificationSoundConfig = {
      preset: 'chime',
      customDataUrl: '',
      customFileName: '',
    };
    await onChange(next);
    setStatusMsg('Nada unggahan dihapus dan kembali ke Chime Lembut.');
  };

  return (
    <div
      data-testid="notification-sound-settings-card"
      className={
        compact
          ? 'space-y-3'
          : 'rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60'
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
            {config.preset === 'mute' ? (
              <VolumeX className="h-3.5 w-3.5 text-slate-400" />
            ) : (
              <Volume2 className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            )}
            <span>{title}</span>
          </div>
          {!compact && (
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          )}
        </div>
        <button
          type="button"
          data-testid="test-notification-sound-btn"
          disabled={config.preset === 'mute'}
          onClick={() => playNotificationSoundConfig(config)}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-300 dark:hover:bg-indigo-950/60"
        >
          <Play className="h-3 w-3" />
          <span>Uji Nada</span>
        </button>
      </div>

      {/* Preset Options */}
      <div className={`grid gap-1.5 ${compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}>
        {NOTIFICATION_SOUND_PRESETS.map((preset) => {
          const active = config.preset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              disabled={saving}
              data-testid={`sound-preset-${preset.id}`}
              onClick={() => void handleSelectPreset(preset.id)}
              className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition ${
                active
                  ? 'border-indigo-500 bg-indigo-50/90 text-indigo-900 dark:border-indigo-500 dark:bg-indigo-950/50 dark:text-indigo-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex w-full items-center justify-between gap-1 text-[11px] font-bold">
                <span className="truncate">{preset.label}</span>
                {active && <CheckCircle2 className="h-3 w-3 shrink-0 text-indigo-600 dark:text-indigo-400" />}
              </div>
              {!compact && (
                <span className="mt-0.5 line-clamp-1 text-[10px] text-slate-500 dark:text-slate-400">
                  {preset.description}
                </span>
              )}
            </button>
          );
        })}

        {/* Custom Uploaded Sound Option Card (if already uploaded) */}
        {config.customDataUrl && (
          <button
            type="button"
            disabled={saving}
            data-testid="sound-preset-custom"
            onClick={() => void handleSelectPreset('custom')}
            className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition ${
              config.preset === 'custom'
                ? 'border-emerald-500 bg-emerald-50/90 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-100'
                : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <div className="flex w-full items-center justify-between gap-1 text-[11px] font-bold">
              <span className="flex items-center gap-1 truncate">
                <Music className="h-3 w-3 shrink-0 text-emerald-600" />
                <span className="truncate">Nada Unggahan</span>
              </span>
              {config.preset === 'custom' && (
                <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
              )}
            </div>
            <span className="mt-0.5 w-full truncate text-[10px] text-slate-500 dark:text-slate-400">
              {config.customFileName || 'audio-notifikasi'}
            </span>
          </button>
        )}
      </div>

      {/* Upload Custom Audio Row */}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <label
          data-testid="upload-notification-sound-label"
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-900/60"
        >
          <Upload className="h-3.5 w-3.5" />
          <span>
            {config.customDataUrl ? 'Ganti File Nada (Upload)' : 'Unggah Nada Notifikasi'}
          </span>
          <input
            type="file"
            accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/mp4,audio/x-m4a,audio/aac,audio/webm,.mp3,.wav,.ogg,.m4a,.webm"
            data-testid="upload-notification-sound-input"
            onChange={handleAudioFileUpload}
            disabled={saving}
            className="sr-only"
          />
        </label>

        {config.customDataUrl && (
          <button
            type="button"
            disabled={saving}
            data-testid="remove-notification-sound-btn"
            onClick={() => void handleRemoveCustomAudio()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Trash2 className="h-3.5 w-3.5 text-rose-500" />
            <span>Hapus Audio</span>
          </button>
        )}

        {onResetToDefault && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void onResetToDefault()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Ikuti Default</span>
          </button>
        )}

        <span className="text-[10px] text-slate-500 dark:text-slate-400">
          MP3 / WAV / OGG / M4A · Maks. 1,5 MB
        </span>
      </div>

      {uploadError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
        >
          {uploadError}
        </div>
      )}
      {statusMsg && !uploadError && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}
    </div>
  );
}
