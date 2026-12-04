import React, { useEffect, useState } from 'react';
import { useCBT } from '../../context/CBTContext';
import {
  findStudentPackageAttempt,
  getQuestionsForPackage,
  resolveEffectiveAttemptStatus,
} from '../../utils/cbtLogic';
import { ExamResultView } from './ExamResultView';
import { ExamWorkspace } from './ExamWorkspace';
import { PreFlightCheck } from './PreFlightCheck';
import { StudentExamDashboard } from './StudentExamDashboard';

type StudentPortalView = 'dashboard' | 'preflight' | 'workspace' | 'result';

export function StudentPortal() {
  const { db, session, logout, startOrResumeAttempt, refreshSchoolDataFromServer } = useCBT();
  const [view, setView] = useState<StudentPortalView>('dashboard');
  const [selectedPackageId, setSelectedPackageId] = useState<string | undefined>(
    session?.packageId
  );

  const student = db.students.find(
    (s) =>
      s.id === session?.userId ||
      (session?.nisn && s.nisn.trim() === session.nisn.trim())
  );
  const activePackageId = selectedPackageId || session?.packageId;
  const examPackage = db.packages.find((p) => p.id === activePackageId);
  const existingAttempt =
    student && examPackage
      ? findStudentPackageAttempt(
          db.attempts,
          student,
          examPackage.id,
          db.security.maxViolationTolerance
        )
      : undefined;
  const effectiveStatus = resolveEffectiveAttemptStatus(
    existingAttempt,
    db.security.maxViolationTolerance
  );

  useEffect(() => {
    setSelectedPackageId(session?.packageId);
    setView('dashboard');
  }, [session?.userId, session?.packageId]);

  useEffect(() => {
    if (view === 'workspace' && student && examPackage && !existingAttempt) {
      startOrResumeAttempt(student.id, examPackage.id);
    }
  }, [examPackage, existingAttempt, startOrResumeAttempt, student, view]);

  // Auto-transition from active workspace to result view once submitted or locked,
  // back to preflight if teacher unlocks a locked attempt, and back to dashboard if reset!
  useEffect(() => {
    if (
      view === 'workspace' &&
      existingAttempt &&
      (effectiveStatus === 'completed' || effectiveStatus === 'locked')
    ) {
      setView('result');
    } else if (
      view === 'result' &&
      existingAttempt &&
      effectiveStatus === 'in_progress'
    ) {
      setView('preflight');
    } else if (view === 'result' && !existingAttempt) {
      setView('dashboard');
    }
  }, [effectiveStatus, existingAttempt, view]);

  const pkgQuestions = examPackage
    ? getQuestionsForPackage(db.questions, examPackage.id)
    : [];

  useEffect(() => {
    if (examPackage && pkgQuestions.length === 0) {
      void refreshSchoolDataFromServer();
    }
  }, [examPackage?.id, pkgQuestions.length, refreshSchoolDataFromServer]);

  if (!student) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 p-6 text-center space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Sesi peserta tidak valid atau data siswa tidak ditemukan.
        </p>
        <button
          type="button"
          onClick={logout}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
        >
          Kembali ke Halaman Login
        </button>
      </div>
    );
  }

  if (view === 'dashboard' || !examPackage) {
    return (
      <StudentExamDashboard
        student={student}
        activeSessionPackageId={session?.packageId}
        onSelectExamForStart={(packageId) => {
          setSelectedPackageId(packageId);
          setView('preflight');
        }}
        onSelectExamForResult={(packageId) => {
          setSelectedPackageId(packageId);
          setView('result');
        }}
        onLogout={logout}
      />
    );
  }

  // If the selected exam is already completed or locked, show result view with option to return to dashboard
  if (
    view === 'result' ||
    (existingAttempt &&
      (effectiveStatus === 'completed' || effectiveStatus === 'locked'))
  ) {
    if (!existingAttempt) {
      return (
        <StudentExamDashboard
          student={student}
          activeSessionPackageId={session?.packageId}
          onSelectExamForStart={(packageId) => {
            setSelectedPackageId(packageId);
            setView('preflight');
          }}
          onSelectExamForResult={(packageId) => {
            setSelectedPackageId(packageId);
            setView('result');
          }}
          onLogout={logout}
        />
      );
    }

    return (
      <ExamResultView
        attempt={existingAttempt}
        examPackage={examPackage}
        questions={pkgQuestions}
        onBackToDashboard={() => setView('dashboard')}
        onLogout={logout}
      />
    );
  }

  if (view === 'preflight') {
    return (
      <PreFlightCheck
        student={student}
        examPackage={examPackage}
        existingAttempt={existingAttempt}
        questionCount={pkgQuestions.length}
        onStartExam={() => {
          const started = startOrResumeAttempt(student.id, examPackage.id);
          if (!started) {
            setView('dashboard');
            return;
          }
          const startedStatus = resolveEffectiveAttemptStatus(
            started,
            db.security.maxViolationTolerance
          );
          if (startedStatus === 'completed' || startedStatus === 'locked') {
            setView('result');
          } else {
            setView('workspace');
          }
        }}
        onBackToDashboard={() => setView('dashboard')}
        onLogout={logout}
      />
    );
  }

  if (!existingAttempt) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 p-6 text-center space-y-4">
        <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
          Menyiapkan lembar soal ujian...
        </p>
        <button
          type="button"
          onClick={() => setView('dashboard')}
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          Kembali ke Dashboard Progres
        </button>
      </div>
    );
  }

  return (
    <ExamWorkspace
      key={existingAttempt.id}
      attempt={existingAttempt}
      examPackage={examPackage}
      questions={pkgQuestions}
    />
  );
}
