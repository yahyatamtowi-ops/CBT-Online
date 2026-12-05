/**
 * Official PDF Receipt Generator for Approved Mode Pro Subscriptions.
 * Generates a crisp downloadable A4 PDF containing the Application Logo,
 * verified payment breakdown, active Pro validity period, and Super Admin PNG signature.
 */
import { jsPDF } from 'jspdf';
import type { ProPaymentReceiptData } from '../types/platform.ts';
import { DEFAULT_PLATFORM_LOGO_URL } from './multiSchool.ts';

function formatIdr(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Math.max(0, Math.round(amount || 0)));
}

function formatDateId(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

function formatDateTimeId(iso: string): string {
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function buildProReceiptFileName(receipt: Pick<ProPaymentReceiptData, 'receiptNumber' | 'schoolName'>): string {
  const safeSchool = String(receipt.schoolName || 'Sekolah')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'Sekolah';
  const safeNum = String(receipt.receiptNumber || 'PRO')
    .trim()
    .replace(/[^a-zA-Z0-9-]+/g, '');
  return `Struk-Mode-Pro-${safeSchool}-${safeNum}.pdf`;
}

/**
 * Loads any image URL (relative asset path or data URL) into a PNG data URL + aspect ratio
 * so jsPDF can cleanly embed it without CORS or format issues.
 */
async function loadImageAsPngDataUrl(
  src: string
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (!src || typeof window === 'undefined' || typeof Image === 'undefined') return null;
  const trimmed = src.trim();
  if (!trimmed) return null;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 5000);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const w = img.naturalWidth || img.width || 240;
        const h = img.naturalHeight || img.height || 240;
        const maxDim = 600;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve({
          dataUrl: canvas.toDataURL('image/png'),
          width: canvas.width,
          height: canvas.height,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = trimmed;
  });
}

export async function downloadProPaymentReceiptPdf(
  receipt: ProPaymentReceiptData,
  overrides?: {
    fallbackLogoUrl?: string;
    fallbackSignaturePng?: string;
    fallbackSignatureName?: string;
  }
): Promise<string> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 16;
  const contentWidth = pageWidth - margin * 2;

  const effectiveLogoSrc =
    (receipt.platformLogoUrl || '').trim() ||
    (overrides?.fallbackLogoUrl || '').trim() ||
    DEFAULT_PLATFORM_LOGO_URL;
  const effectiveSignatureSrc =
    (receipt.superAdminSignaturePng || '').trim() ||
    (overrides?.fallbackSignaturePng || '').trim();
  const signerName =
    (receipt.superAdminSignatureName || '').trim() ||
    (overrides?.fallbackSignatureName || '').trim() ||
    receipt.approvedBy ||
    'Super Admin Pusat';

  const [logoImg, sigImg] = await Promise.all([
    loadImageAsPngDataUrl(effectiveLogoSrc),
    effectiveSignatureSrc ? loadImageAsPngDataUrl(effectiveSignatureSrc) : Promise.resolve(null),
  ]);

  // Top accent bar
  doc.setFillColor(49, 46, 129); // indigo-900
  doc.rect(0, 0, pageWidth, 6, 'F');

  // Header container
  let y = 16;
  if (logoImg) {
    const boxSize = 18;
    const ratio = logoImg.width / Math.max(1, logoImg.height);
    const drawW = ratio >= 1 ? boxSize : boxSize * ratio;
    const drawH = ratio >= 1 ? boxSize / ratio : boxSize;
    doc.addImage(
      logoImg.dataUrl,
      'PNG',
      margin + (boxSize - drawW) / 2,
      y + (boxSize - drawH) / 2,
      drawW,
      drawH
    );
  } else {
    doc.setFillColor(79, 70, 229);
    doc.roundedRect(margin, y, 18, 18, 3, 3, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text('CE', margin + 9, y + 11, { align: 'center' });
  }

  // Brand title & subtitle next to logo
  const brandX = margin + 23;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(receipt.platformName || 'CerdasExam CBT', brandX, y + 6.5);

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text('Platform Ujian Berbasis Komputer Multi-Sekolah Terpadu', brandX, y + 11.8);
  doc.text('Struk Resmi Aktivasi & Bukti Pembayaran Mode Pro', brandX, y + 16.5);

  // Right-side LUNAS badge
  const badgeW = 40;
  const badgeH = 12;
  const badgeX = pageWidth - margin - badgeW;
  doc.setFillColor(236, 253, 245); // emerald-50
  doc.setDrawColor(16, 185, 129); // emerald-500
  doc.setLineWidth(0.5);
  doc.roundedRect(badgeX, y + 2, badgeW, badgeH, 2.5, 2.5, 'FD');
  doc.setTextColor(4, 120, 87); // emerald-700
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('LUNAS · AKTIF', badgeX + badgeW / 2, y + 9.4, { align: 'center' });

  y += 25;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.4);
  doc.line(margin, y, pageWidth - margin, y);

  // Document Title & Receipt Number
  y += 9;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('STRUK BUKTI PEMBAYARAN MODE PRO', margin, y);

  doc.setTextColor(79, 70, 229);
  doc.setFont('courier', 'bold');
  doc.setFontSize(10);
  doc.text(`No. ${receipt.receiptNumber}`, pageWidth - margin, y, { align: 'right' });

  y += 6;
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Diterbitkan pada ${formatDateTimeId(receipt.issuedAt)}`, margin, y);

  // School & Transaction Meta Card (2 columns)
  y += 7;
  const metaH = 34;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, contentWidth, metaH, 2.5, 2.5, 'FD');

  const col1X = margin + 5;
  const col2X = margin + contentWidth / 2 + 4;
  let my = y + 7;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('DITERBITKAN UNTUK SEKOLAH', col1X, my);
  doc.text('DETAIL TRANSAKSI', col2X, my);

  my += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  const schoolNameLines = doc.splitTextToSize(receipt.schoolName, contentWidth / 2 - 10);
  doc.text(schoolNameLines[0] || receipt.schoolName, col1X, my);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(51, 65, 85);
  doc.text(`Metode: ${receipt.paymentMethod}`, col2X, my);

  my += 5.5;
  doc.setFont('courier', 'bold');
  doc.setFontSize(9);
  doc.text(`NPSN: ${receipt.npsn}`, col1X, my);

  doc.setFont('helvetica', 'normal');
  doc.text(`Pengirim: ${receipt.senderName}`, col2X, my);

  my += 5.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`ID Permintaan: ${receipt.requestId}`, col1X, my);
  doc.text(`Disetujui oleh: ${receipt.approvedBy}`, col2X, my);

  y += metaH + 10;

  // Itemized Subscription Table
  doc.setFillColor(30, 41, 59); // slate-800
  doc.roundedRect(margin, y, contentWidth, 9, 1.5, 1.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('RINCIAN PAKET MODE PRO', margin + 4, y + 6);
  doc.text('KETERANGAN / NOMINAL', pageWidth - margin - 4, y + 6, { align: 'right' });

  y += 9;

  const rows: Array<[string, string, boolean?]> = [
    [
      'Paket Langganan',
      `${receipt.planName}${receipt.tierLabel ? ` — ${receipt.tierLabel}` : ''}`,
    ],
    ['Durasi Aktif', `${receipt.durationMonths} Bulan`],
    [
      'Kuota Maksimal Siswa',
      `${receipt.maxStudentsQuota.toLocaleString('id-ID')} Siswa`,
    ],
    [
      'Masa Berlaku Mode Pro',
      `${formatDateId(receipt.proActivatedAt)} s.d. ${formatDateId(receipt.proExpiresAt)}`,
    ],
    ['Harga Normal Paket', formatIdr(receipt.originalAmountIdr)],
  ];

  if (receipt.discountAmountIdr > 0) {
    rows.push([
      `Potongan Promo${receipt.appliedPromoCode ? ` (${receipt.appliedPromoCode})` : ''}`,
      `- ${formatIdr(receipt.discountAmountIdr)}`,
    ]);
  }

  rows.forEach(([label, value], idx) => {
    const rowH = 9.5;
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentWidth, rowH, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y + rowH, pageWidth - margin, y + rowH);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    doc.text(label, margin + 4, y + 6.2);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(
      label.startsWith('Potongan Promo') ? 5 : 15,
      label.startsWith('Potongan Promo') ? 150 : 23,
      label.startsWith('Potongan Promo') ? 105 : 42
    );
    doc.text(value, pageWidth - margin - 4, y + 6.2, { align: 'right' });
    y += rowH;
  });

  // Total Paid Highlight Row
  const totalH = 12;
  doc.setFillColor(238, 242, 255); // indigo-50
  doc.setDrawColor(199, 210, 254); // indigo-200
  doc.roundedRect(margin, y + 2, contentWidth, totalH, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(49, 46, 129);
  doc.text('TOTAL PEMBAYARAN DITERIMA', margin + 4, y + 9.5);

  doc.setFontSize(12);
  doc.text(formatIdr(receipt.finalAmountIdr), pageWidth - margin - 4, y + 9.7, {
    align: 'right',
  });

  y += totalH + 12;

  // Confirmation Notice Box
  doc.setFillColor(240, 253, 244); // green-50
  doc.setDrawColor(187, 247, 208); // green-200
  doc.roundedRect(margin, y, contentWidth, 18, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(22, 101, 52);
  doc.text('KONFIRMASI AKTIVASI RESMI', margin + 4, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  const noteLines = doc.splitTextToSize(
    `Pembayaran Anda telah diverifikasi oleh Master Admin ${receipt.platformName || 'CerdasExam CBT'}. Seluruh fitur Mode Pro (Kamera Pengawas, Tema & Animasi Premium, Portal Pengawas, Nilai Otomatis, dan Kuota ${receipt.maxStudentsQuota.toLocaleString('id-ID')} Siswa) telah aktif otomatis untuk ${receipt.schoolName}.`,
    contentWidth - 8
  );
  doc.text(noteLines, margin + 4, y + 10.8);

  y += 28;

  // Signature Block (Bottom Right) + Authenticity Note (Bottom Left)
  const leftNoteW = contentWidth * 0.52;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text('Catatan Keaslian Dokumen', margin, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  const authLines = doc.splitTextToSize(
    'Struk bukti pembayaran ini diterbitkan secara elektronik oleh sistem pusat setelah konfirmasi pembayaran oleh Super Admin dan sah digunakan sebagai bukti administrasi sekolah.',
    leftNoteW
  );
  doc.text(authLines, margin, y + 9.5);

  const sigBlockW = 66;
  const sigCenterX = pageWidth - margin - sigBlockW / 2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Dikonfirmasi pada ${formatDateId(receipt.issuedAt)}`, sigCenterX, y + 4, {
    align: 'center',
  });
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('Super Admin Pusat', sigCenterX, y + 9, { align: 'center' });

  // Super Admin PNG signature area
  const sigAreaY = y + 12;
  const sigBoxW = 48;
  const sigBoxH = 22;
  if (sigImg) {
    const ratio = sigImg.width / Math.max(1, sigImg.height);
    let drawW = sigBoxW;
    let drawH = drawW / ratio;
    if (drawH > sigBoxH) {
      drawH = sigBoxH;
      drawW = drawH * ratio;
    }
    doc.addImage(
      sigImg.dataUrl,
      'PNG',
      sigCenterX - drawW / 2,
      sigAreaY + (sigBoxH - drawH) / 2,
      drawW,
      drawH
    );
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text('[Tertanda Secara Elektronik]', sigCenterX, sigAreaY + 12, {
      align: 'center',
    });
  }

  const lineY = sigAreaY + sigBoxH + 2;
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.35);
  doc.line(sigCenterX - 28, lineY, sigCenterX + 28, lineY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(signerName, sigCenterX, lineY + 5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Master Admin · ${receipt.platformName || 'CerdasExam CBT'}`, sigCenterX, lineY + 9.5, {
    align: 'center',
  });

  // Footer strip
  const pageHeight = doc.internal.pageSize.getHeight();
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, pageHeight - 16, pageWidth - margin, pageHeight - 16);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `${receipt.platformName || 'CerdasExam CBT'} · Struk Resmi Mode Pro · No. ${receipt.receiptNumber}`,
    pageWidth / 2,
    pageHeight - 10,
    { align: 'center' }
  );

  const fileName = buildProReceiptFileName(receipt);
  doc.save(fileName);
  return fileName;
}
