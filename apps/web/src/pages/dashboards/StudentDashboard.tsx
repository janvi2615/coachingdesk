import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  CalendarCheck2,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  History,
  Home,
  IndianRupee,
  KeyRound,
  Lock,
  Megaphone,
  MessageCircle,
  Printer,
  QrCode,
  Receipt,
  Sparkles,
  User,
  Wallet,
} from "lucide-react";

import { LoadingScreen } from "../../components/LoadingScreen";
import { NOTICE_PRIORITY_META } from "../../components/NoticeBoardPanel";
import { PortalMaintenanceScreen } from "../../components/PortalMaintenanceScreen";
import { PushPermissionBanner } from "../../components/PushPermissionBanner";
import { ReportCardModal } from "../../components/ReportCardModal";
import { StudentProgressChart } from "../../components/StudentProgressChart";
import { TodaysClassesCard } from "../../components/TodaysClassesCard";
import { TopBar } from "../../components/TopBar";
import { UpiPaymentPanel } from "../../components/UpiPaymentPanel";
import {
  ApiRequestError,
  INSTITUTE_SUBSCRIPTION_EXPIRED_CODE,
} from "../../lib/api";
import { fetchStudentOverview, submitStudentFeeProof } from "../../lib/operationsClient";
import { printPracticePaper } from "../../lib/printPaper";
import { printMonthlyProgressCard } from "../../lib/printProgressCard";
import { printFeeReceipt } from "../../lib/printReceipt";
import { buildTestResultMessage, buildWhatsAppUrl } from "../../lib/whatsapp";
import type {
  MaterialType,
  QuestionTypeChoice,
  StudentOverviewResponse,
  StudentPortalFeeItem,
} from "../../types/api";

interface StudentDashboardProps {
  userEmail: string | null;
  accessToken: string | null;
  onBackToSetup?: () => void;
  onSignOut: () => void;
}

type StudentTab = "overview" | "marks" | "fees" | "study" | "history";
type MaterialFilter = "all" | MaterialType;

const MATERIAL_BADGE: Record<MaterialType, { label: string; tone: string }> = {
  notes: { label: "Class Notes", tone: "bg-indigo-50 text-indigo-700" },
  sample_paper: { label: "Sample Paper", tone: "bg-amber-50 text-amber-800" },
  homework: { label: "Homework / DPP", tone: "bg-emerald-50 text-emerald-700" },
};

const PAPER_TYPE_BADGE: Record<QuestionTypeChoice, string> = {
  mcq: "MCQ Objective",
  short_answer: "Short Answer",
  long_answer: "Long Answer",
  mixed: "Mixed Pattern",
};

export function StudentDashboard({
  userEmail,
  accessToken,
  onBackToSetup,
  onSignOut,
}: StudentDashboardProps) {
  const [activeTab, setActiveTab] = useState<StudentTab>(() => {
    if (typeof window !== "undefined" && window.location.pathname === "/fees") {
      return "fees";
    }
    return "overview";
  });
  const [overview, setOverview] = useState<StudentOverviewResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [materialFilter, setMaterialFilter] = useState<MaterialFilter>("all");
  const [reportCardOpen, setReportCardOpen] = useState(false);
  const [activePaperId, setActivePaperId] = useState<string | null>(null);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, Record<string, number>>>({});
  const [checkedPaperIds, setCheckedPaperIds] = useState<Record<string, boolean>>({});
  const [showKeyByPaper, setShowKeyByPaper] = useState<Record<string, boolean>>({});
  const [activeFeePayId, setActiveFeePayId] = useState<string | null>(null);
  const [showStudentPin, setShowStudentPin] = useState<boolean>(false);
  const [subscriptionExpired, setSubscriptionExpired] = useState<boolean>(false);
  const [countdownNowMs, setCountdownNowMs] = useState<number>(() => Date.now());
  const hasLoadedOverviewRef = useRef<boolean>(false);

  const loadOverview = useCallback(async () => {
    // Keep cached overview visible during background refresh to prevent layout thrashing
    if (!hasLoadedOverviewRef.current) {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await fetchStudentOverview({ accessToken });
      hasLoadedOverviewRef.current = true;
      setOverview(data);
      const firstUnpaid = (data.fees ?? []).find((f) => f.status !== "paid");
      setActiveFeePayId((current) => current ?? firstUnpaid?.id ?? null);
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === INSTITUTE_SUBSCRIPTION_EXPIRED_CODE) {
        setSubscriptionExpired(true);
        return;
      }
      if (!hasLoadedOverviewRef.current) {
        setError(err instanceof Error ? err.message : "Unable to load student profile details.");
      }
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  function handleFeeUpdated(updatedFee: StudentPortalFeeItem) {
    setOverview((prev) => {
      if (!prev) {
        return prev;
      }
      return {
        ...prev,
        fees: prev.fees.map((item) => (item.id === updatedFee.id ? updatedFee : item)),
      };
    });
  }

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Automatically unlock scheduled AI papers at their exact scheduled start time.
  useEffect(() => {
    const lockedPapers = (overview?.practice_papers ?? []).filter(
      (p) => p.is_locked && p.lock_reason === "not_started" && p.scheduled_start_at,
    );
    if (lockedPapers.length === 0) {
      return;
    }

    let minDelayMs = Infinity;
    for (const paper of lockedPapers) {
      const targetMs = new Date(paper.scheduled_start_at as string).getTime();
      if (Number.isNaN(targetMs)) {
        continue;
      }
      const clockOffsetMs = paper.server_now
        ? new Date(paper.server_now).getTime() - Date.now()
        : 0;
      const delayMs = targetMs - (Date.now() + clockOffsetMs) + 500;
      if (delayMs < minDelayMs) {
        minDelayMs = delayMs;
      }
    }

    if (!Number.isFinite(minDelayMs) || minDelayMs > 2_147_483_647) {
      return;
    }

    const timeoutId = window.setTimeout(
      () => {
        void loadOverview();
      },
      Math.max(500, minDelayMs),
    );
    const intervalId = window.setInterval(() => {
      setCountdownNowMs(Date.now());
    }, 1000);
    return () => {
      window.clearTimeout(timeoutId);
      window.clearInterval(intervalId);
    };
  }, [overview?.practice_papers, loadOverview]);

  const averageMarksPct = useMemo(() => {
    if (!overview || overview.marks.length === 0) {
      return null;
    }
    const total = overview.marks.reduce((acc, m) => acc + m.percentage, 0);
    return Math.round(total / overview.marks.length);
  }, [overview]);

  const filteredMaterials = useMemo(() => {
    if (!overview) {
      return [];
    }
    if (materialFilter === "all") {
      return overview.materials;
    }
    return overview.materials.filter((m) => m.material_type === materialFilter);
  }, [overview, materialFilter]);

  const nextPendingFee = useMemo(() => {
    if (!overview?.fees) {
      return null;
    }
    const unpaid = overview.fees
      .filter((f) => f.status !== "paid")
      .sort((a, b) => a.due_date.localeCompare(b.due_date));
    return unpaid[0] ?? null;
  }, [overview]);

  const pendingFeeCount = useMemo(() => {
    if (!overview?.fees) {
      return 0;
    }
    return overview.fees.filter((f) => f.status !== "paid").length;
  }, [overview]);

  const pendingFeeTotal = useMemo(() => {
    if (!overview?.fees) {
      return 0;
    }
    return overview.fees
      .filter((f) => f.status !== "paid")
      .reduce((acc, f) => acc + f.amount, 0);
  }, [overview]);

  const paidFeeTotal = useMemo(() => {
    if (!overview?.fees) {
      return 0;
    }
    return overview.fees
      .filter((f) => f.status === "paid")
      .reduce((acc, f) => acc + f.amount, 0);
  }, [overview]);

  const resolvedInstituteName =
    overview?.institute_name || overview?.batches?.[0]?.institute_name || "";

  const att = overview?.attendance_summary ?? {
    total_classes: 0,
    present_count: 0,
    late_count: 0,
    absent_count: 0,
    percentage: 0,
  };

  const totalStudyCount =
    (overview?.materials.length ?? 0) + (overview?.practice_papers?.length ?? 0);

  if (subscriptionExpired || overview?.portal_unavailable) {
    return <PortalMaintenanceScreen onSignOut={onSignOut} />;
  }

  if (loading && !overview) {
    return <LoadingScreen message="Loading student portal..." />;
  }

  return (
    <div className="min-h-screen max-w-full overflow-x-hidden bg-slate-50">
      <TopBar
        userEmail={userEmail}
        memberships={[]}
        selectedInstituteId={null}
        onSelectInstitute={() => undefined}
        onSignOut={onSignOut}
        portalLabel="Student / Parent"
        accessToken={accessToken}
        onNotificationNavigate={(url) => {
          if (url === "/fees") setActiveTab("fees");
          else if (url === "/notices") setActiveTab("overview");
        }}
      />

      <main className="mx-auto max-w-5xl space-y-4 px-3.5 py-4 sm:space-y-5 sm:px-6 sm:py-6">
        <PushPermissionBanner accessToken={accessToken} />
        {/* Compact Sleek Student Profile Header Card */}
        <section
          aria-label="My Student Profile"
          className="rounded-2xl border border-slate-200/90 border-t-4 border-t-emerald-500 bg-white p-4 shadow-xs sm:p-5"
        >
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="flex min-w-0 items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
                <User className="h-5 w-5" />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <h1 className="truncate text-base font-extrabold tracking-tight text-[#0F172A] sm:text-xl">
                    {overview?.student_name
                      ? `Welcome, ${overview.student_name}`
                      : "Student & Parent Portal"}
                  </h1>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Active
                  </span>
                  {overview?.roll_number && (
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                      Roll: {overview.roll_number}
                    </span>
                  )}
                  {overview?.course && (
                    <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                      {overview.course}
                    </span>
                  )}
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500">
                  <span className="font-semibold text-slate-700">
                    {resolvedInstituteName || "Coaching Institute"}
                  </span>
                  {overview?.batches && overview.batches.length > 0 && (
                    <span>• {overview.batches.map((b) => b.name).join(", ")}</span>
                  )}
                  {overview?.parent_name && (
                    <span>
                      • Parent: {overview.parent_name}
                      {overview.parent_phone_e164 ? ` (${overview.parent_phone_e164})` : ""}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
              {overview && (
                <button
                  type="button"
                  onClick={() => {
                    const marksList = overview.marks ?? [];
                    const totalObtained = marksList.reduce((acc, m) => acc + Number(m.marks_obtained || 0), 0);
                    const totalMax = marksList.reduce((acc, m) => acc + Number(m.max_marks || 0), 0);
                    const overallPct = totalMax > 0 ? Math.round((totalObtained / totalMax) * 100) : null;
                    printMonthlyProgressCard({
                      instituteName: resolvedInstituteName || "CoachingDesk Institute",
                      monthLabel: new Date().toLocaleDateString("en-IN", {
                        month: "long",
                        year: "numeric",
                      }),
                      studentName: overview.student_name || "Student",
                      rollNumber: overview.roll_number || undefined,
                      batchName:
                        overview.batches && overview.batches.length > 0
                          ? overview.batches.map((b) => b.name).join(", ")
                          : overview.course || "Enrolled Batch",
                      attendancePercentage: overview.attendance_summary?.percentage ?? null,
                      attendancePresent:
                        (overview.attendance_summary?.present_count ?? 0) +
                        (overview.attendance_summary?.late_count ?? 0),
                      attendanceTotal: overview.attendance_summary?.total_classes ?? 0,
                      batchRank: null,
                      totalStudentsInBatch: 0,
                      overallMarksPercentage: overallPct,
                      tests: marksList.map((m) => ({
                        title: m.title,
                        subject: m.subject || "",
                        testDate: m.test_date,
                        marksObtained: m.marks_obtained,
                        maxMarks: m.max_marks,
                        percentage: m.percentage,
                        remarks: m.remarks || "",
                      })),
                    });
                  }}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800 transition hover:bg-sky-100"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Progress Card (PDF)
                </button>
              )}
              {overview?.login_pin && (
                <div className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/80 px-2.5 py-1.5 text-xs font-bold text-emerald-900">
                  <KeyRound className="h-3.5 w-3.5 text-emerald-700" />
                  <span>PIN: {showStudentPin ? overview.login_pin : "••••"}</span>
                  <button
                    type="button"
                    onClick={() => setShowStudentPin((prev) => !prev)}
                    aria-label={showStudentPin ? "Hide PIN" : "Show PIN"}
                    className="ml-0.5 inline-flex items-center text-emerald-700 hover:text-emerald-950"
                  >
                    {showStudentPin ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              )}

              {onBackToSetup && (
                <button
                  type="button"
                  onClick={onBackToSetup}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Setup
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Active Coaching Notice Board (at top of Student & Parent Portal) */}
        {overview?.notices && overview.notices.length > 0 && (
          <section
            aria-label="Coaching Notice Board"
            className="rounded-2xl border border-amber-200/80 bg-white p-3.5 shadow-xs sm:p-4"
          >
            <div className="flex items-center justify-between gap-2 pb-2.5">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
                  <Megaphone className="h-4 w-4" />
                </span>
                <h2 className="text-xs font-extrabold uppercase tracking-wide text-[#0F172A] sm:text-sm">
                  Notice Board ({overview.notices.length})
                </h2>
              </div>
            </div>
            <div className="space-y-2">
              {overview.notices.map((notice) => {
                const meta = NOTICE_PRIORITY_META[notice.priority] ?? NOTICE_PRIORITY_META.general;
                return (
                  <article
                    key={notice.id}
                    className={`rounded-xl border border-slate-100 border-l-4 ${meta.borderClass} bg-slate-50/70 p-3`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600">
                          {notice.batch_name || "All Batches"}
                        </span>
                      </div>
                      <span className="text-[10px] font-medium text-slate-400">
                        {new Date(notice.created_at).toLocaleDateString("en-IN", {
                          day: "2-digit",
                          month: "short",
                        })}
                      </span>
                    </div>
                    <h3 className="mt-1 text-xs font-bold text-[#0F172A] sm:text-sm">
                      {notice.title}
                    </h3>
                    <p className="mt-0.5 whitespace-pre-line text-xs text-slate-600">
                      {notice.message}
                    </p>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {overview && (
          <TodaysClassesCard
            slots={overview.timetable_slots ?? []}
            emptyHint="No classes scheduled for your batch today."
          />
        )}

        {/* Crisp 3-Column Summary Row */}
        <section
          aria-label="Student Quick Metrics"
          className="grid grid-cols-3 gap-2 sm:gap-3.5"
        >
          <div className="rounded-2xl border border-emerald-200/70 bg-white p-3 shadow-xs sm:p-4">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-[11px] font-bold text-slate-500 sm:text-xs">
                Attendance
              </span>
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 sm:h-7 sm:w-7">
                <CalendarCheck2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </span>
            </div>
            <p className="mt-1.5 text-lg font-extrabold text-[#0F172A] sm:text-2xl">
              {att.percentage}%
            </p>
            <p className="truncate text-[10px] font-medium text-slate-500 sm:text-xs">
              {att.present_count + att.late_count}/{att.total_classes} classes
            </p>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab("marks")}
            className="rounded-2xl border border-indigo-200/70 bg-white p-3 text-left shadow-xs transition hover:border-indigo-300 sm:p-4"
          >
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-[11px] font-bold text-slate-500 sm:text-xs">
                Test Avg
              </span>
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 sm:h-7 sm:w-7">
                <Award className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </span>
            </div>
            <p className="mt-1.5 text-lg font-extrabold text-[#0F172A] sm:text-2xl">
              {averageMarksPct !== null ? `${averageMarksPct}%` : "--"}
            </p>
            <p className="truncate text-[10px] font-medium text-slate-500 sm:text-xs">
              {overview?.marks.length ?? 0} test(s)
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("study")}
            className="rounded-2xl border border-amber-200/70 bg-white p-3 text-left shadow-xs transition hover:border-amber-300 sm:p-4"
          >
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-[11px] font-bold text-slate-500 sm:text-xs">
                Study Material
              </span>
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 sm:h-7 sm:w-7">
                <FileText className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </span>
            </div>
            <p className="mt-1.5 text-lg font-extrabold text-[#0F172A] sm:text-2xl">
              {totalStudyCount}
            </p>
            <p className="truncate text-[10px] font-medium text-slate-500 sm:text-xs">
              {overview?.materials.length ?? 0} notes • {overview?.practice_papers?.length ?? 0} AI
            </p>
          </button>
        </section>

        {/* Clean Top Navigation Pills across Mobile, Tablet & Desktop */}
        <nav
          role="tablist"
          aria-label="Student portal sections"
          className="grid grid-cols-5 gap-1 rounded-2xl border border-slate-200/80 bg-white p-1.5 shadow-xs sm:gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "overview"}
            onClick={() => setActiveTab("overview")}
            className={`flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-bold transition sm:flex-row sm:gap-2 sm:px-4 sm:py-2 sm:text-sm ${
              activeTab === "overview"
                ? "bg-emerald-600 text-white shadow-xs"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Home className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate">Home</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "marks"}
            onClick={() => setActiveTab("marks")}
            className={`flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-bold transition sm:flex-row sm:gap-2 sm:px-4 sm:py-2 sm:text-sm ${
              activeTab === "marks"
                ? "bg-emerald-600 text-white shadow-xs"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Award className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate">Marks</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "fees"}
            onClick={() => setActiveTab("fees")}
            className={`relative flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-bold transition sm:flex-row sm:gap-2 sm:px-4 sm:py-2 sm:text-sm ${
              activeTab === "fees"
                ? "bg-emerald-600 text-white shadow-xs"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <IndianRupee className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate">Fees</span>
            {pendingFeeCount > 0 && (
              <span
                className={`absolute top-1 right-1 rounded-full px-1.5 py-0.5 text-[9px] font-extrabold sm:static sm:text-[10px] ${
                  activeTab === "fees"
                    ? "bg-white/20 text-white"
                    : "bg-amber-100 text-amber-800"
                }`}
              >
                {pendingFeeCount}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "study"}
            onClick={() => setActiveTab("study")}
            className={`flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-bold transition sm:flex-row sm:gap-2 sm:px-4 sm:py-2 sm:text-sm ${
              activeTab === "study"
                ? "bg-emerald-600 text-white shadow-xs"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <BookOpen className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate">Notes &amp; AI</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "history"}
            onClick={() => setActiveTab("history")}
            className={`flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-bold transition sm:flex-row sm:gap-2 sm:px-4 sm:py-2 sm:text-sm ${
              activeTab === "history"
                ? "bg-emerald-600 text-white shadow-xs"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <History className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate sm:hidden">History</span>
            <span className="hidden truncate sm:inline">Academic History</span>
          </button>
        </nav>

        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-900"
          >
            {error}
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading your enrolled batches, attendance, and test marks...
          </div>
        ) : (
          <>
            {/* VIEW 1: OVERVIEW (Today's Class Schedule + Next Pending Fee + Quick Actions) */}
            {activeTab === "overview" && (
              <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* Today's Class Schedule */}
                <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:p-5">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-2">
                      <CalendarClock className="h-4 w-4 text-emerald-600" />
                      <h2 className="text-sm font-bold text-[#0F172A] sm:text-base">
                        Today&apos;s Class Schedule
                      </h2>
                    </div>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-600">
                      {overview?.batches.length ?? 0} Batch(es)
                    </span>
                  </div>

                  {!overview || overview.batches.length === 0 ? (
                    <div className="mt-4 rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500 sm:text-sm">
                      You are not enrolled in any batch yet. Please contact your coaching institute.
                      
                    </div>
                  ) : (
                    <div className="mt-3 divide-y divide-slate-100">
                      {overview.batches.map((batch) => (
                        <div
                          key={batch.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-[#0F172A]">{batch.name}</p>
                            <p className="truncate text-xs text-slate-500">
                              {batch.subject}
                              {batch.teacher_name ? ` • ${batch.teacher_name}` : ""}
                            </p>
                          </div>
                          <span className="shrink-0 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">
                            {batch.schedule_text || "Scheduled"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Next Pending Fee + Quick Actions */}
                <div className="space-y-4">
                  <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:p-5">
                    <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                      <div className="flex items-center gap-2">
                        <IndianRupee className="h-4 w-4 text-amber-600" />
                        <h2 className="text-sm font-bold text-[#0F172A] sm:text-base">
                          Next Pending Fee
                        </h2>
                      </div>
                      <span className="text-xs font-bold text-slate-500">
                        Paid: ₹{paidFeeTotal.toLocaleString("en-IN")}
                      </span>
                    </div>

                    {nextPendingFee ? (
                      <div className="mt-3.5 flex flex-col justify-between gap-3 rounded-xl border border-amber-200/80 bg-amber-50/50 p-3.5 sm:flex-row sm:items-center">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-[#0F172A]">
                            {nextPendingFee.fee_label}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-600">
                            Amount:{" "}
                            <strong className="text-[#0F172A]">
                              ₹{nextPendingFee.amount.toLocaleString("en-IN")}
                            </strong>{" "}
                            • Due: {nextPendingFee.due_date}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveFeePayId(nextPendingFee.id);
                            setActiveTab("fees");
                          }}
                          className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700"
                        >
                          <QrCode className="h-4 w-4" />
                          {nextPendingFee.status === "verification_pending"
                            ? "View Proof Status"
                            : "Pay Now (UPI QR)"}
                        </button>
                      </div>
                    ) : (
                      <div className="mt-3.5 flex items-center justify-between gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-3.5">
                        <div className="flex items-center gap-2 text-xs font-bold text-emerald-800 sm:text-sm">
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                          <span>All Fees Cleared!</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab("fees")}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-emerald-700 shadow-xs hover:bg-emerald-50"
                        >
                          Receipts
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Quick Actions Card */}
                  <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:p-5">
                    <h2 className="text-sm font-bold text-[#0F172A] sm:text-base">
                      Quick Actions
                    </h2>
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <button
                        type="button"
                        onClick={() => setActiveTab("marks")}
                        className="flex min-h-[44px] items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs font-bold text-[#0F172A] transition hover:bg-indigo-50 hover:text-indigo-700"
                      >
                        <span className="flex items-center gap-1.5">
                          <Award className="h-4 w-4 text-indigo-600" />
                          Test Marks
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 opacity-60" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab("fees")}
                        className="flex min-h-[44px] items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs font-bold text-[#0F172A] transition hover:bg-emerald-50 hover:text-emerald-700"
                      >
                        <span className="flex items-center gap-1.5">
                          <Receipt className="h-4 w-4 text-emerald-600" />
                          Fees & Receipts
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 opacity-60" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab("study")}
                        className="flex min-h-[44px] items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs font-bold text-[#0F172A] transition hover:bg-amber-50 hover:text-amber-800"
                      >
                        <span className="flex items-center gap-1.5">
                          <BookOpen className="h-4 w-4 text-amber-600" />
                          Notes & AI
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 opacity-60" />
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* VIEW 2: MARKS PROGRESS + BATCH DETAILS */}
            {activeTab === "marks" && (
              <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3.5">
                  <div>
                    <h2 className="text-base font-bold text-[#0F172A]">Marks Progress</h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Your scores and teacher feedback for every test:
                    </p>
                  </div>
                  {averageMarksPct !== null && (
                    <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-extrabold text-indigo-700">
                      Average: {averageMarksPct}%
                    </span>
                  )}
                </div>

                {overview && (
                  <div className="mt-4">
                    <StudentProgressChart
                      marks={overview.marks}
                      attendancePercentage={overview.attendance_summary?.percentage ?? null}
                      attendancePresent={
                        (overview.attendance_summary?.present_count ?? 0) +
                        (overview.attendance_summary?.late_count ?? 0)
                      }
                      attendanceTotal={overview.attendance_summary?.total_classes ?? 0}
                      onOpenReportCard={() => setReportCardOpen(true)}
                    />
                  </div>
                )}

                {!overview || overview.marks.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">
                    No test scores have been published yet.
                  </p>
                ) : (
                  <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-2">
                    {overview.marks.map((item) => {
                      const shareUrl = buildWhatsAppUrl(
                        overview.parent_phone_e164 || "",
                        buildTestResultMessage({
                          studentName: overview.student_name || "Student",
                          testTitle: item.title,
                          subject: item.subject,
                          batchName: item.batch_name,
                          testDate: item.test_date,
                          marksObtained: item.marks_obtained,
                          maxMarks: item.max_marks,
                          percentage: item.percentage,
                          remarks: item.remarks,
                          instituteName: resolvedInstituteName,
                        }),
                      );
                      return (
                        <div
                          key={item.test_id}
                          className="rounded-2xl border border-slate-100 bg-slate-50/70 p-3.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="break-words text-sm font-bold text-[#0F172A]">
                                  {item.title}
                                </p>
                                {item.subject && (
                                  <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-indigo-700 shadow-2xs">
                                    {item.subject}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-500">
                                {item.batch_name} • {item.test_date}
                              </p>
                            </div>
                            <span className="shrink-0 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-extrabold text-indigo-700">
                              {item.marks_obtained}/{item.max_marks} ({item.percentage}%)
                            </span>
                          </div>
                          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200/80">
                            <div
                              className={`h-full rounded-full ${
                                item.percentage >= 75
                                  ? "bg-emerald-500"
                                  : item.percentage >= 50
                                    ? "bg-sky-500"
                                    : "bg-amber-500"
                              }`}
                              style={{ width: `${Math.min(100, Math.max(0, item.percentage))}%` }}
                            />
                          </div>
                          {item.remarks && (
                            <p className="mt-2 text-xs font-medium text-slate-600">
                              Remark: {item.remarks}
                            </p>
                          )}
                          <div className="mt-3 flex justify-end">
                            <a
                              href={shareUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white shadow-2xs transition hover:bg-emerald-700 sm:w-auto"
                            >
                              <MessageCircle className="h-4 w-4" />
                              Share Result on WhatsApp
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* VIEW 3: FEES, RECEIPTS & UPI QR PAYMENT */}
            {activeTab === "fees" && (
              <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-2">
                    <IndianRupee className="h-5 w-5 shrink-0 text-emerald-600" />
                    <div>
                      <h2 className="text-base font-bold text-[#0F172A]">
                        My Fees & Fee Receipts
                      </h2>
                      <p className="text-xs text-slate-500">
                        Pay pending fees via UPI QR and download instant digital receipts.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                      Paid: ₹{paidFeeTotal.toLocaleString("en-IN")}
                    </span>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                        pendingFeeTotal > 0
                          ? "bg-amber-100 text-amber-900"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {pendingFeeTotal > 0
                        ? `Pending: ₹${pendingFeeTotal.toLocaleString("en-IN")}`
                        : "All Fees Cleared ✅"}
                    </span>
                  </div>
                </div>

                {!overview?.fees || overview.fees.length === 0 ? (
                  <p className="py-6 text-center text-sm text-slate-500">
                    No fee records added yet.
                  </p>
                ) : (
                  <div className="mt-4 divide-y divide-slate-100">
                    {overview.fees.map((fee) => {
                      const isPayOpen = activeFeePayId === fee.id;
                      return (
                        <div key={fee.id} className="py-4 first:pt-0 last:pb-0">
                          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="break-words text-sm font-bold text-[#0F172A]">
                                  {fee.fee_label}
                                </span>
                                <span
                                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                                    fee.status === "paid"
                                      ? "bg-emerald-100 text-emerald-800"
                                      : fee.status === "verification_pending"
                                        ? "bg-indigo-100 text-indigo-800"
                                        : "bg-amber-100 text-amber-800"
                                  }`}
                                >
                                  {fee.status === "paid"
                                    ? "PAID"
                                    : fee.status === "verification_pending"
                                      ? "VERIFICATION PENDING"
                                      : "PENDING"}
                                </span>
                                {fee.status === "paid" && fee.receipt_number && (
                                  <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                    <Receipt className="h-3 w-3" />
                                    Receipt: {fee.receipt_number}
                                  </span>
                                )}
                                {fee.is_previous_session_due && fee.status !== "paid" && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                                    Previous Session Dues
                                    {fee.session_label ? ` (${fee.session_label})` : ""}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-slate-600">
                                <strong className="text-[#0F172A]">
                                  ₹{fee.amount.toLocaleString("en-IN")}
                                </strong>{" "}
                                • {fee.institute_name} • Due: {fee.due_date}
                              </p>
                              {fee.status === "paid" ? (
                                <p className="mt-0.5 text-[11px] font-medium text-emerald-700">
                                  Paid on {fee.paid_at ? fee.paid_at.slice(0, 10) : fee.due_date}{" "}
                                  via {(fee.payment_mode || "upi").toUpperCase()}
                                </p>
                              ) : (
                                fee.upi_id && (
                                  <p className="mt-0.5 flex items-center gap-1 break-all text-[11px] text-slate-500">
                                    <Wallet className="h-3 w-3 shrink-0" />
                                    <span>
                                      Coaching UPI ID: <strong>{fee.upi_id}</strong>
                                    </span>
                                  </p>
                                )
                              )}
                            </div>

                            {fee.status === "paid" ? (
                              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                                <span className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Fee Receipt Verified
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    printFeeReceipt({
                                      instituteName:
                                        fee.institute_name ||
                                        overview.institute_name ||
                                        "Coaching Institute",
                                      instituteAddress: fee.institute_address,
                                      receiptNumber: fee.receipt_number,
                                      studentName: overview.student_name ?? "Student",
                                      rollNumber: overview.roll_number,
                                      batchOrClass:
                                        fee.batch_names?.join(", ") ||
                                        overview.batches.map((b) => b.name).join(", ") ||
                                        overview.course,
                                      feeLabel: fee.fee_label,
                                      billingMonth: fee.billing_month,
                                      amount: fee.amount,
                                      paymentMode: fee.payment_mode,
                                      paidAt: fee.paid_at,
                                      dueDate: fee.due_date,
                                      utrNumber: fee.utr_number,
                                    })
                                  }
                                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-slate-800"
                                >
                                  <Printer className="h-3.5 w-3.5" />
                                  Download Receipt (PDF)
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setActiveFeePayId(isPayOpen ? null : fee.id)}
                                className={`inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold shadow-xs transition sm:w-auto ${
                                  isPayOpen
                                    ? "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                    : "bg-emerald-600 text-white hover:bg-emerald-700"
                                }`}
                              >
                                <QrCode className="h-4 w-4 shrink-0" />
                                {isPayOpen
                                  ? "Hide QR & Proof"
                                  : fee.status === "verification_pending"
                                    ? "View / Update Proof"
                                    : `Pay ₹${fee.amount.toLocaleString("en-IN")} (UPI QR)`}
                              </button>
                            )}
                          </div>

                          {fee.status !== "paid" && isPayOpen && (
                            <UpiPaymentPanel
                              fee={fee}
                              studentName={overview.student_name ?? "Student"}
                              onSubmitProof={(id, payload) =>
                                submitStudentFeeProof({
                                  accessToken,
                                  feeId: id,
                                  payload,
                                })
                              }
                              onUpdatedFee={handleFeeUpdated}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* VIEW 4: STUDY MATERIALS & AI PRACTICE PAPERS */}
            {activeTab === "study" && (
              <div className="space-y-5">
                <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:p-6">
                  <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2">
                      <BookOpen className="h-5 w-5 shrink-0 text-emerald-600" />
                      <h2 className="text-base font-bold text-[#0F172A]">
                        Notes, Sample Papers & Homework
                      </h2>
                    </div>

                    <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible">
                      {(
                        [
                          { key: "all", label: "All" },
                          { key: "notes", label: "Notes" },
                          { key: "sample_paper", label: "Sample Papers" },
                          { key: "homework", label: "Homework" },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setMaterialFilter(tab.key)}
                          className={`min-h-[40px] shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                            materialFilter === tab.key
                              ? "bg-emerald-600 text-white"
                              : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredMaterials.length === 0 ? (
                    <p className="py-8 text-center text-sm text-slate-500">
                      No study materials uploaded in this category yet.
                    </p>
                  ) : (
                    <div className="mt-4 divide-y divide-slate-100">
                      {filteredMaterials.map((mat) => {
                        const badge = MATERIAL_BADGE[mat.material_type] ?? MATERIAL_BADGE.notes;
                        return (
                          <div
                            key={mat.id}
                            className="flex flex-col justify-between gap-3 py-3.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${badge.tone}`}
                                >
                                  {badge.label}
                                </span>
                                <span className="text-xs font-semibold text-slate-500">
                                  {mat.batch_name}
                                </span>
                              </div>
                              <h3 className="mt-1 break-words text-sm font-bold text-[#0F172A]">
                                {mat.title}
                              </h3>
                              {mat.description && (
                                <p className="mt-0.5 break-words text-xs text-slate-600">
                                  {mat.description}
                                </p>
                              )}
                            </div>

                            {mat.resource_url && (
                              <a
                                href={mat.resource_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100 sm:w-auto"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                Open Material
                              </a>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-5 w-5 shrink-0 text-indigo-600" />
                      <div>
                        <h2 className="text-base font-bold text-[#0F172A]">
                          AI Practice Tests & Sample Papers
                        </h2>
                        <p className="text-xs text-slate-500">
                          Solve practice papers assigned by your teacher and review answer keys.
                        </p>
                      </div>
                    </div>
                    <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700">
                      {overview?.practice_papers?.length ?? 0} Paper(s)
                    </span>
                  </div>

                  {!overview?.practice_papers || overview.practice_papers.length === 0 ? (
                    <p className="py-6 text-center text-sm text-slate-500">
                      No AI practice tests published by your teacher yet.
                    </p>
                  ) : (
                    <div className="mt-4 space-y-4">
                      {overview.practice_papers.map((paper) => {
                        const isOpen = activePaperId === paper.id;
                        const isLocked = Boolean(paper.is_locked);
                        const answerKeyVisible = paper.answer_key_visible !== false;
                        const totalQuestions = paper.question_count ?? paper.questions.length;
                        const paperSelections = selectedAnswers[paper.id] ?? {};
                        const isChecked = answerKeyVisible && Boolean(checkedPaperIds[paper.id]);
                        const showKey = answerKeyVisible && Boolean(showKeyByPaper[paper.id]);
                        const mcqQuestions = paper.questions.filter(
                          (q) => q.question_type === "mcq",
                        );
                        const mcqCorrectCount = mcqQuestions.filter(
                          (q) => paperSelections[q.id] === q.correct_option_index,
                        ).length;

                        const startDateObj = paper.scheduled_start_at
                          ? new Date(paper.scheduled_start_at)
                          : null;
                        const endDateObj = paper.scheduled_end_at
                          ? new Date(paper.scheduled_end_at)
                          : null;
                        const formattedStartDate = startDateObj
                          ? startDateObj.toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })
                          : "";
                        const formattedStartTime = startDateObj
                          ? startDateObj.toLocaleTimeString("en-IN", {
                              hour: "numeric",
                              minute: "2-digit",
                            })
                          : "";
                        const isStartToday = startDateObj
                          ? startDateObj.toDateString() === new Date(countdownNowMs).toDateString()
                          : false;
                        const remainingMs = startDateObj
                          ? Math.max(0, startDateObj.getTime() - countdownNowMs)
                          : 0;
                        const totalSec = Math.floor(remainingMs / 1000);
                        const remHours = Math.floor(totalSec / 3600);
                        const remMins = Math.floor((totalSec % 3600) / 60);
                        const remSecs = totalSec % 60;
                        const countdownText =
                          remainingMs > 0 && remainingMs < 24 * 60 * 60 * 1000
                            ? remHours > 0
                              ? `${remHours}h ${remMins}m ${remSecs}s`
                              : `${remMins}m ${remSecs}s`
                            : null;

                        return (
                          <article
                            key={paper.id}
                            className={`rounded-2xl border p-4 ${
                              isLocked
                                ? "border-amber-200 bg-amber-50/40"
                                : "border-slate-200 bg-slate-50/60"
                            }`}
                          >
                            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-bold text-indigo-800">
                                    {PAPER_TYPE_BADGE[paper.question_type] ?? paper.question_type}
                                  </span>
                                  {paper.paper_mode === "exam" && (
                                    <span
                                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                        answerKeyVisible
                                          ? "bg-emerald-100 text-emerald-800"
                                          : "bg-amber-100 text-amber-900"
                                      }`}
                                    >
                                      {answerKeyVisible
                                        ? "Exam Mode • Answer Key Released"
                                        : "Exam Mode • Answer Key Hidden"}
                                    </span>
                                  )}
                                  <span className="text-xs font-semibold text-slate-500">
                                    {paper.batch_name} • {totalQuestions} Qs •{" "}
                                    {paper.total_marks} Marks
                                  </span>
                                </div>
                                <h3 className="mt-1 break-words text-sm font-bold text-[#0F172A]">
                                  {paper.title}
                                </h3>
                                <p className="text-xs text-slate-500">Topic: {paper.topic}</p>
                              </div>

                              {!isLocked && (
                                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      printPracticePaper({
                                        paper,
                                        instituteName: paper.batch_name || "CoachingDesk",
                                        includeAnswerKey: answerKeyVisible && showKey,
                                      })
                                    }
                                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 sm:w-auto"
                                  >
                                    <Printer className="h-3.5 w-3.5" />
                                    Print / PDF
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setActivePaperId(isOpen ? null : paper.id)}
                                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-indigo-700 sm:w-auto"
                                  >
                                    {isOpen ? "Close" : "Solve / Read Paper"}
                                  </button>
                                </div>
                              )}
                            </div>

                            {isLocked ? (
                              <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-white px-3.5 py-3 text-xs text-amber-950">
                                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-amber-900">
                                      {paper.lock_reason === "ended" || paper.status === "closed"
                                        ? "Test Closed"
                                        : "Upcoming Test"}
                                    </span>
                                    {countdownText && paper.lock_reason !== "ended" && (
                                      <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                                        Unlocks in {countdownText}
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1 font-bold">
                                    {paper.lock_reason === "ended" && endDateObj
                                      ? `Test Window Closed — Ended on ${endDateObj.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} at ${endDateObj.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`
                                      : isStartToday
                                        ? `Starts Today at ${formattedStartTime} 🔒`
                                        : `Starts on ${formattedStartDate} at ${formattedStartTime} 🔒`}
                                  </p>
                                  {paper.lock_reason !== "ended" && endDateObj && (
                                    <p className="mt-0.5 text-[11px] text-amber-800">
                                      Closes on{" "}
                                      {endDateObj.toLocaleDateString("en-IN", {
                                        day: "numeric",
                                        month: "short",
                                        year: "numeric",
                                      })}{" "}
                                      at{" "}
                                      {endDateObj.toLocaleTimeString("en-IN", {
                                        hour: "numeric",
                                        minute: "2-digit",
                                      })}
                                    </p>
                                  )}
                                </div>
                              </div>
                            ) : (
                              isOpen && (
                                <div className="mt-4 space-y-3 border-t border-slate-200/80 pt-4">
                                  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                                    {answerKeyVisible ? (
                                      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                                        {mcqQuestions.length > 0 && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setCheckedPaperIds((prev) => ({
                                                ...prev,
                                                [paper.id]: true,
                                              }))
                                            }
                                            className="min-h-[44px] w-full rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 sm:w-auto"
                                          >
                                            Check My MCQ Score
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setShowKeyByPaper((prev) => ({
                                              ...prev,
                                              [paper.id]: !showKey,
                                            }))
                                          }
                                          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-3.5 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-50 sm:w-auto"
                                        >
                                          {showKey ? (
                                            <>
                                              <EyeOff className="h-3.5 w-3.5" /> Hide Answer Key
                                            </>
                                          ) : (
                                            <>
                                              <Eye className="h-3.5 w-3.5" /> Show Answer Key
                                            </>
                                          )}
                                        </button>
                                      </div>
                                    ) : (
                                      <div className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                                        <Lock className="h-3.5 w-3.5 text-amber-600" />
                                        Exam Mode: Answer key is hidden until your teacher releases it.
                                      </div>
                                    )}

                                    {answerKeyVisible && isChecked && mcqQuestions.length > 0 && (
                                      <span className="rounded-full bg-emerald-100 px-3 py-1 text-center text-xs font-extrabold text-emerald-900">
                                        MCQ Score: {mcqCorrectCount} / {mcqQuestions.length}
                                      </span>
                                    )}
                                  </div>

                                {paper.questions.map((q, idx) => {
                                  const picked = paperSelections[q.id];
                                  return (
                                    <div
                                      key={q.id}
                                      className="rounded-xl border border-slate-200 bg-white p-3.5"
                                    >
                                      <div className="flex items-start justify-between gap-2">
                                        <p className="break-words text-sm font-bold text-[#0F172A]">
                                          Q{idx + 1}. {q.prompt}
                                        </p>
                                        <span className="shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">
                                          {q.marks}M
                                        </span>
                                      </div>

                                      {q.question_type === "mcq" && q.options.length > 0 && (
                                        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                                          {q.options.map((opt, oIdx) => {
                                            const isPicked = picked === oIdx;
                                            const isCorrect = q.correct_option_index === oIdx;
                                            let tone = "border-slate-200 bg-slate-50 text-[#0F172A]";
                                            if (answerKeyVisible && (isChecked || showKey)) {
                                              if (isCorrect) {
                                                tone =
                                                  "border-emerald-400 bg-emerald-50 font-bold text-emerald-900";
                                              } else if (isPicked && !isCorrect) {
                                                tone = "border-rose-300 bg-rose-50 text-rose-900";
                                              }
                                            } else if (isPicked) {
                                              tone =
                                                "border-indigo-500 bg-indigo-50 font-bold text-indigo-900";
                                            }
                                            return (
                                              <button
                                                key={oIdx}
                                                type="button"
                                                onClick={() =>
                                                  setSelectedAnswers((prev) => ({
                                                    ...prev,
                                                    [paper.id]: {
                                                      ...(prev[paper.id] ?? {}),
                                                      [q.id]: oIdx,
                                                    },
                                                  }))
                                                }
                                                className={`min-h-[44px] rounded-xl border px-3 py-2 text-left text-xs transition ${tone}`}
                                              >
                                                ({String.fromCharCode(65 + oIdx)}) {opt}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      )}

                                      {(answerKeyVisible && (showKey || isChecked)) && (
                                        <div className="mt-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950">
                                          <p>
                                            <strong>Answer:</strong> {q.answer_key}
                                          </p>
                                          {q.explanation && (
                                            <p className="mt-0.5 text-emerald-800">
                                              {q.explanation}
                                            </p>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                              )
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* VIEW 5: ACADEMIC HISTORY (READ-ONLY) */}
            {activeTab === "history" && (
              <section className="space-y-4">
                <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6">
                  <h2 className="text-base font-bold text-[#0F172A]">
                    Academic History (Read-Only)
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    Your archived attendance, test marks, fee receipts, and notices from previous academic sessions.
                  </p>

                  {!overview?.academic_history || overview.academic_history.length === 0 ? (
                    <div className="mt-4 rounded-2xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-500">
                      No archived academic sessions yet.
                    </div>
                  ) : (
                    <div className="mt-4 space-y-4">
                      {overview.academic_history.map((item) => (
                        <article
                          key={item.id}
                          className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 pb-2.5">
                            <div>
                              <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                                Session: {item.session_label}
                              </span>
                              <h3 className="mt-1 text-sm font-bold text-[#0F172A]">
                                {item.old_batch_name} → {item.new_batch_name}
                              </h3>
                            </div>
                            <span className="text-[11px] text-slate-500">
                              Archived {item.archived_at.slice(0, 10)}
                            </span>
                          </div>

                          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div className="rounded-xl border border-slate-200/70 bg-white p-3">
                              <h4 className="text-xs font-bold text-slate-700">Attendance</h4>
                              {(item.summary.attendance ?? []).length === 0 ? (
                                <p className="mt-1 text-xs text-slate-500">No attendance recorded.</p>
                              ) : (
                                (item.summary.attendance ?? []).map((att) => (
                                  <p key={att.student_id} className="mt-1 text-xs font-semibold text-indigo-700">
                                    {att.percentage}% ({att.present + att.late}/{att.total} classes)
                                  </p>
                                ))
                              )}
                            </div>

                            <div className="rounded-xl border border-slate-200/70 bg-white p-3">
                              <h4 className="text-xs font-bold text-slate-700">
                                Fee Receipts ({item.summary.fee_receipts?.length ?? 0})
                              </h4>
                              {(item.summary.fee_receipts ?? []).length === 0 ? (
                                <p className="mt-1 text-xs text-slate-500">No paid receipts.</p>
                              ) : (
                                <div className="mt-1 space-y-1">
                                  {(item.summary.fee_receipts ?? []).map((r) => (
                                    <p key={r.fee_id} className="text-xs text-slate-700">
                                      <strong>₹{r.amount.toLocaleString("en-IN")}</strong> •{" "}
                                      {r.receipt_number || r.fee_label}
                                    </p>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="rounded-xl border border-slate-200/70 bg-white p-3">
                              <h4 className="text-xs font-bold text-slate-700">
                                Test Marks ({item.summary.tests?.length ?? 0})
                              </h4>
                              {(item.summary.tests ?? []).length === 0 ? (
                                <p className="mt-1 text-xs text-slate-500">No test marks.</p>
                              ) : (
                                <div className="mt-1 space-y-1">
                                  {(item.summary.tests ?? []).map((t) => (
                                    <p key={t.test_id} className="text-xs text-slate-700">
                                      <strong>{t.title}:</strong>{" "}
                                      {t.marks.map((m) => `${m.marks_obtained}/${m.max_marks} (${m.percentage}%)`).join(", ")}
                                    </p>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="rounded-xl border border-slate-200/70 bg-white p-3">
                              <h4 className="text-xs font-bold text-slate-700">
                                Notices ({item.summary.notices?.length ?? 0})
                              </h4>
                              {(item.summary.notices ?? []).length === 0 ? (
                                <p className="mt-1 text-xs text-slate-500">No notices.</p>
                              ) : (
                                <div className="mt-1 space-y-1">
                                  {(item.summary.notices ?? []).map((n) => (
                                    <p key={n.notice_id} className="text-xs text-slate-700">
                                      <strong>{n.title}</strong> — {n.message}
                                    </p>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}
          </>
        )}
      </main>
      {overview && (
        <ReportCardModal
          open={reportCardOpen}
          onClose={() => setReportCardOpen(false)}
          instituteName={resolvedInstituteName || "CoachingDesk Institute"}
          studentName={overview.student_name || "Student"}
          rollNumber={overview.roll_number}
          studentId={overview.student_id ?? undefined}
          batchName={
            overview.batches && overview.batches.length > 0
              ? overview.batches.map((b) => b.name).join(", ")
              : overview.course || "Enrolled Batch"
          }
          attendancePercentage={overview.attendance_summary?.percentage ?? null}
          attendancePresent={
            (overview.attendance_summary?.present_count ?? 0) +
            (overview.attendance_summary?.late_count ?? 0)
          }
          attendanceTotal={overview.attendance_summary?.total_classes ?? 0}
          marks={overview.marks}
        />
      )}
    </div>
  );
}
