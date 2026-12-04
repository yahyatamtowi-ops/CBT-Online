import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  FileText,
  Image as ImageIcon,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ProPaymentProofMeta } from '../../types/platform';

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function decodeBase64ToUint8Array(dataUrl: string): Uint8Array<ArrayBuffer> | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  try {
    const raw = window.atob(dataUrl.slice(commaIdx + 1));
    const buffer = new ArrayBuffer(raw.length);
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < raw.length; i += 1) {
      bytes[i] = raw.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function ProProofPreviewModal({
  proof,
  title,
  subtitle,
  onClose,
}: {
  proof: ProPaymentProofMeta | null;
  title?: string;
  subtitle?: string;
  onClose: () => void;
}) {
  const [zoomed, setZoomed] = useState(false);

  const isSafeImage = Boolean(
    proof &&
      (proof.mimeType === 'image/jpeg' || proof.mimeType === 'image/png') &&
      /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=\s]+$/.test(proof.dataUrl)
  );

  const isSafePdf = Boolean(
    proof &&
      proof.mimeType === 'application/pdf' &&
      /^data:application\/pdf;base64,[A-Za-z0-9+/=\s]+$/.test(proof.dataUrl)
  );

  const pdfBlobUrl = useMemo(() => {
    if (!proof || !isSafePdf || typeof window === 'undefined') return null;
    const bytes = decodeBase64ToUint8Array(proof.dataUrl);
    if (!bytes) return null;
    const blob = new Blob([bytes], { type: 'application/pdf' });
    return URL.createObjectURL(blob);
  }, [proof, isSafePdf]);

  useEffect(() => {
    return () => {
      if (pdfBlobUrl) {
        URL.revokeObjectURL(pdfBlobUrl);
      }
    };
  }, [pdfBlobUrl]);

  useEffect(() => {
    setZoomed(false);
  }, [proof]);

  useEffect(() => {
    if (!proof) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [proof, onClose]);

  if (!proof) return null;

  const handleDownload = () => {
    const bytes = decodeBase64ToUint8Array(proof.dataUrl);
    if (!bytes) return;
    const blob = new Blob([bytes], { type: proof.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = proof.fileName || 'bukti-pembayaran';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pratinjau Bukti Pembayaran"
      data-testid="pro-proof-preview-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
              {isSafePdf ? <FileText className="h-4.5 w-4.5" /> : <ImageIcon className="h-4.5 w-4.5" />}
            </div>
            <div className="min-w-0">
              <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                {title || 'Pratinjau Bukti Pembayaran'}
              </h3>
              <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                {subtitle || `${proof.fileName} · ${formatFileSize(proof.sizeBytes)}`}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {isSafeImage && (
              <button
                type="button"
                onClick={() => setZoomed((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {zoomed ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
                <span>{zoomed ? 'Perkecil' : 'Perbesar'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Unduh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pratinjau"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto bg-slate-100 p-4 dark:bg-slate-950">
          {isSafeImage ? (
            <div className="flex min-h-[300px] items-center justify-center">
              <img
                src={proof.dataUrl}
                alt={`Bukti pembayaran ${proof.fileName}`}
                className={`rounded-lg border border-slate-200 bg-white object-contain shadow-xs transition-transform dark:border-slate-800 ${
                  zoomed ? 'max-w-none scale-125' : 'max-h-[65vh] max-w-full'
                }`}
              />
            </div>
          ) : isSafePdf && pdfBlobUrl ? (
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800">
              <iframe
                title={`Pratinjau PDF ${proof.fileName}`}
                src={pdfBlobUrl}
                className="h-[65vh] w-full"
              />
            </div>
          ) : (
            <div className="flex min-h-[240px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center dark:border-slate-700 dark:bg-slate-900">
              <FileText className="h-8 w-8 text-slate-400" />
              <div className="mt-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
                Pratinjau tidak tersedia untuk berkas ini
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Gunakan tombol Unduh di atas untuk membuka berkas secara lokal.
              </p>
            </div>
          )}
        </div>

        {/* Footer metadata */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-5 py-2.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          <span className="truncate font-mono">{proof.fileName}</span>
          <span className="font-mono tabular-nums">
            {proof.mimeType} · {formatFileSize(proof.sizeBytes)} · Diunggah{' '}
            {new Date(proof.uploadedAt).toLocaleString('id-ID')}
          </span>
        </div>
      </div>
    </div>
  );
}
