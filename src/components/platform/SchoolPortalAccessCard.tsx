import React, { useState } from 'react';
import { Check, Copy, ExternalLink, Link2 } from 'lucide-react';
import { useCBT } from '../../context/CBTContext';
import { usePlatform } from '../../context/PlatformContext';
import {
  buildAbsoluteUrl,
  buildSchoolAdminLoginPath,
  buildSchoolPortalPath,
  buildSchoolStaffPath,
  DEFAULT_SCHOOL_SLUG,
} from '../../utils/multiSchool';

export function SchoolPortalAccessCard() {
  const { schoolInfo } = useCBT();
  const { navigate } = usePlatform();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const slug = schoolInfo?.slug || DEFAULT_SCHOOL_SLUG;
  const studentPortalPath = buildSchoolPortalPath(slug);
  const teacherPath = buildSchoolStaffPath(slug, 'teacher');
  const proctorPath = buildSchoolStaffPath(slug, 'proctor');
  const adminPath = buildSchoolAdminLoginPath();

  const links = [
    {
      key: 'student',
      label: 'Portal Murid, Guru & Pengawas',
      hint: 'Bagikan tautan ini ke siswa dan guru (tanpa menu Admin Sekolah / Super Admin).',
      path: studentPortalPath,
      canOpen: true,
    },
    {
      key: 'teacher',
      label: 'Tautan Langsung Login Guru',
      hint: 'Membuka form login Guru khusus sekolah Anda.',
      path: teacherPath,
      canOpen: true,
    },
    {
      key: 'proctor',
      label: 'Tautan Langsung Login Pengawas',
      hint: 'Membuka form login Pengawas Ujian khusus sekolah Anda.',
      path: proctorPath,
      canOpen: true,
    },
    {
      key: 'admin',
      label: 'Tautan Login Admin Sekolah',
      hint: 'Hanya untuk pengelola sekolah (terpisah dari portal ujian siswa).',
      path: adminPath,
      canOpen: false,
    },
  ];

  const handleCopy = (key: string, path: string) => {
    const fullUrl = buildAbsoluteUrl(path);
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(fullUrl);
    }
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2000);
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Tautan Akses Portal Sekolah Anda
          </h3>
        </div>
        {schoolInfo?.npsn && (
          <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums dark:text-slate-400">
            NPSN {schoolInfo.npsn}
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
        Murid, guru, dan pengawas mengakses ujian melalui tautan khusus sekolah di bawah ini,
        terpisah dari halaman login Admin Sekolah maupun Super Admin Pusat.
      </p>

      <div className="mt-3.5 grid grid-cols-1 gap-2.5 md:grid-cols-2">
        {links.map((item) => {
          const fullUrl = buildAbsoluteUrl(item.path);
          const isCopied = copiedKey === item.key;
          return (
            <div
              key={item.key}
              className="flex flex-col justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60"
            >
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  {item.label}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {item.hint}
                </p>
                <div className="mt-1.5 truncate font-mono text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                  {fullUrl}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleCopy(item.key, item.path)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  {isCopied ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" />
                      <span>Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Salin Link</span>
                    </>
                  )}
                </button>
                {item.canOpen && (
                  <button
                    type="button"
                    onClick={() => navigate(item.path)}
                    className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Buka</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
