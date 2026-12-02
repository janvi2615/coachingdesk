import { useMemo, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  FolderOpen,
  IndianRupee,
  Loader2,
  MessageCircle,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from "lucide-react";

import { FeeReceiptModal } from "./FeeReceiptModal";
import {
  buildFeePaymentUrl,
  buildFeeReceiptMessage,
  buildFeeReminderMessage,
  buildStudentFullDueSummaryMessage,
  buildWhatsAppUrl,
  sanitizeWhatsAppPhone,
} from "../lib/whatsapp";
import type {
  BatchItem,
  FeeStatus,
  PaymentMode,
  StudentFeeItem,
  StudentItem,
} from "../types/api";

export interface FeePassbookPanelProps {
  instituteName: string;
  instituteAddress?: string;
  upiId: string;
  appUrl: string;
  defaultMonthlyFee: number;
  batches: BatchItem[];
  students: StudentItem[];
  fees: StudentFeeItem[];
  updatingFeeId: string | null;
  onOpenSingleFeeForm: (preselectedStudentId?: string) => void;
  onOpenBulkFeeForm: (preselectedBatchId?: string) => void;
  onQuickCreateMonthFee: (params: {
    studentId: string;
    feeLabel: string;
    billingMonth: string;
    amount: number;
    dueDate: string;
    notes?: string;
  }) => Promise<void>;
  onCollectFee: (
    fee: StudentFeeItem,
    params: {
      status: FeeStatus;
      paymentMode: PaymentMode;
      paidAmountNow?: number;
      discountAmount?: number;
    },
  ) => Promise<void>;
  onRequestDeleteFee: (fee: StudentFeeItem) => void;
}

const ACADEMIC_MONTH_ORDER = [
  { monthNum: 4, short: "Apr", full: "April" },
  { monthNum: 5, short: "May", full: "May" },
  { monthNum: 6, short: "Jun", full: "June" },
  { monthNum: 7, short: "Jul", full: "July" },
  { monthNum: 8, short: "Aug", full: "August" },
  { monthNum: 9, short: "Sep", full: "September" },
  { monthNum: 10, short: "Oct", full: "October" },
  { monthNum: 11, short: "Nov", full: "November" },
  { monthNum: 12, short: "Dec", full: "December" },
  { monthNum: 1, short: "Jan", full: "January" },
  { monthNum: 2, short: "Feb", full: "February" },
  { monthNum: 3, short: "Mar", full: "March" },
] as const;

function getPaidAmount(fee: StudentFeeItem): number {
  if (typeof fee.paid_amount === "number" && fee.paid_amount > 0) {
    return fee.paid_amount;
  }
  if (fee.status === "paid") {
    return Math.max(0, fee.amount - (fee.discount_amount ?? 0));
  }
  return 0;
}

function getDiscountAmount(fee: StudentFeeItem): number {
  return Math.max(0, fee.discount_amount ?? 0);
}

function getRemainingDue(fee: StudentFeeItem): number {
  if (typeof fee.remaining_due === "number") {
    return Math.max(0, fee.remaining_due);
  }
  if (fee.status === "paid") {
    return 0;
  }
  return Math.max(0, fee.amount - getDiscountAmount(fee) - getPaidAmount(fee));
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getCurrentAcademicStartYear(): number {
  const now = new Date();
  return now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
}

export function FeePassbookPanel({
  instituteName,
  instituteAddress,
  upiId,
  appUrl,
  defaultMonthlyFee,
  batches,
  students,
  fees,
  updatingFeeId,
  onOpenSingleFeeForm,
  onOpenBulkFeeForm,
  onQuickCreateMonthFee,
  onCollectFee,
  onRequestDeleteFee,
}: FeePassbookPanelProps) {
  const [level1Mode, setLevel1Mode] = useState<"folders" | "dues">("folders");
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [globalSearch, setGlobalSearch] = useState("");
  const [academicStartYear, setAcademicStartYear] = useState<number>(getCurrentAcademicStartYear);

  // Quick-add unbilled month modal state
  const [quickMonthTarget, setQuickMonthTarget] = useState<{
    student: StudentItem;
    billingMonth: string;
    monthFull: string;
    yearNum: number;
  } | null>(null);
  const [quickMonthAmount, setQuickMonthAmount] = useState("");
  const [quickMonthDueDate, setQuickMonthDueDate] = useState("");
  const [savingQuickMonth, setSavingQuickMonth] = useState(false);

  // Collect Payment Modal state (supports Partial Payment + Discount)
  const [collectTarget, setCollectTarget] = useState<StudentFeeItem | null>(null);
  const [collectPayNow, setCollectPayNow] = useState("");
  const [collectDiscount, setCollectDiscount] = useState("");
  const [collectMode, setCollectMode] = useState<PaymentMode>("cash");
  const [savingCollect, setSavingCollect] = useState(false);
  const [receiptModalFee, setReceiptModalFee] = useState<StudentFeeItem | null>(null);

  const batchMap = useMemo(() => new Map(batches.map((b) => [b.id, b])), [batches]);
  const studentMap = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);

  // 1. Top Financial Clarity Cards metrics
  const topMetrics = useMemo(() => {
    const todayIso = getLocalTodayIso();
    const currentMonthKey = todayIso.slice(0, 7);

    let todayTotal = 0;
    let todayCash = 0;
    let todayUpi = 0;
    let todayBank = 0;

    let monthCollected = 0;
    let monthPending = 0;

    const awaitingUtr: StudentFeeItem[] = [];

    for (const f of fees) {
      const paidAmt = getPaidAmount(f);
      const remDue = getRemainingDue(f);

      if (f.paid_at && f.paid_at.slice(0, 10) === todayIso && paidAmt > 0) {
        todayTotal += paidAmt;
        const m = (f.payment_mode || "upi").toLowerCase();
        if (m === "cash") todayCash += paidAmt;
        else if (m === "bank") todayBank += paidAmt;
        else todayUpi += paidAmt;
      }

      const feeMonth = f.billing_month || f.due_date.slice(0, 7);
      if (feeMonth === currentMonthKey) {
        monthCollected += paidAmt;
        monthPending += remDue;
      }

      if (f.status === "verification_pending") {
        awaitingUtr.push(f);
      }
    }

    const monthTotal = monthCollected + monthPending;
    const monthPercent = monthTotal > 0 ? Math.round((monthCollected / monthTotal) * 100) : 0;

    return {
      todayTotal: Math.round(todayTotal * 100) / 100,
      todayCash: Math.round(todayCash * 100) / 100,
      todayUpi: Math.round(todayUpi * 100) / 100,
      todayBank: Math.round(todayBank * 100) / 100,
      monthCollected: Math.round(monthCollected * 100) / 100,
      monthPending: Math.round(monthPending * 100) / 100,
      monthPercent,
      awaitingUtr,
    };
  }, [fees]);

  // Pre-aggregate fees per student
  const studentFeeStats = useMemo(() => {
    const map = new Map<
      string,
      {
        totalBilled: number;
        totalDiscount: number;
        totalPaid: number;
        totalDue: number;
        pendingCount: number;
        fees: StudentFeeItem[];
      }
    >();

    for (const f of fees) {
      const cur = map.get(f.student_id) ?? {
        totalBilled: 0,
        totalDiscount: 0,
        totalPaid: 0,
        totalDue: 0,
        pendingCount: 0,
        fees: [],
      };
      cur.totalBilled += f.amount;
      cur.totalDiscount += getDiscountAmount(f);
      cur.totalPaid += getPaidAmount(f);
      const rem = getRemainingDue(f);
      cur.totalDue += rem;
      if (rem > 0) cur.pendingCount += 1;
      cur.fees.push(f);
      map.set(f.student_id, cur);
    }

    return map;
  }, [fees]);

  // Global Student Search matches
  const globalSearchResults = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return [];
    return students
      .filter((s) => {
        const bNames = s.batch_ids
          .map((id) => batchMap.get(id)?.name ?? "")
          .join(" ")
          .toLowerCase();
        return (
          s.full_name.toLowerCase().includes(q) ||
          s.roll_number.toLowerCase().includes(q) ||
          s.phone_e164.toLowerCase().includes(q) ||
          s.parent_phone_e164.toLowerCase().includes(q) ||
          bNames.includes(q)
        );
      })
      .slice(0, 12);
  }, [globalSearch, students, batchMap]);

  // Pending Dues Only list (sorted highest due first)
  const pendingDuesStudents = useMemo(() => {
    const list: Array<{
      student: StudentItem;
      batchNames: string[];
      totalDue: number;
      totalPaid: number;
      pendingCount: number;
      pendingItems: Array<{ label: string; remainingDue: number; dueDate?: string }>;
    }> = [];

    for (const stu of students) {
      const stat = studentFeeStats.get(stu.id);
      if (!stat || stat.totalDue <= 0) continue;
      const bNames = stu.batch_ids
        .map((id) => batchMap.get(id)?.name)
        .filter((n): n is string => Boolean(n));
      const pendingItems = stat.fees
        .filter((f) => getRemainingDue(f) > 0)
        .map((f) => ({
          label: f.fee_label,
          remainingDue: getRemainingDue(f),
          dueDate: f.due_date,
        }));
      list.push({
        student: stu,
        batchNames: bNames,
        totalDue: Math.round(stat.totalDue * 100) / 100,
        totalPaid: Math.round(stat.totalPaid * 100) / 100,
        pendingCount: stat.pendingCount,
        pendingItems,
      });
    }

    return list.sort((a, b) => b.totalDue - a.totalDue);
  }, [students, studentFeeStats, batchMap]);

  // Class folder stats
  const folderStats = useMemo(() => {
    const byBatch = new Map<
      string,
      { studentCount: number; collected: number; pending: number }
    >();

    for (const b of batches) {
      const batchStudents = students.filter((s) => s.batch_ids.includes(b.id));
      let collected = 0;
      let pending = 0;
      for (const s of batchStudents) {
        const stat = studentFeeStats.get(s.id);
        if (stat) {
          collected += stat.totalPaid;
          pending += stat.totalDue;
        }
      }
      byBatch.set(b.id, {
        studentCount: batchStudents.length,
        collected: Math.round(collected * 100) / 100,
        pending: Math.round(pending * 100) / 100,
      });
    }

    const unassignedStudents = students.filter(
      (s) => s.batch_ids.filter((id) => batchMap.has(id)).length === 0,
    );
    let unassignedCollected = 0;
    let unassignedPending = 0;
    for (const s of unassignedStudents) {
      const stat = studentFeeStats.get(s.id);
      if (stat) {
        unassignedCollected += stat.totalPaid;
        unassignedPending += stat.totalDue;
      }
    }

    return {
      byBatch,
      unassigned: {
        studentCount: unassignedStudents.length,
        collected: Math.round(unassignedCollected * 100) / 100,
        pending: Math.round(unassignedPending * 100) / 100,
      },
    };
  }, [batches, students, studentFeeStats, batchMap]);

  // Level 2: Students inside selected batch (each student shown ONCE)
  const level2Students = useMemo(() => {
    if (!selectedBatchId) return [];
    if (selectedBatchId === "unassigned") {
      return students.filter((s) => s.batch_ids.filter((id) => batchMap.has(id)).length === 0);
    }
    return students.filter((s) => s.batch_ids.includes(selectedBatchId));
  }, [selectedBatchId, students, batchMap]);

  // Level 3: Selected student & their 12-month passbook
  const selectedStudent = selectedStudentId ? studentMap.get(selectedStudentId) ?? null : null;

  const selectedStudentPassbook = useMemo(() => {
    if (!selectedStudent) return null;
    const stat = studentFeeStats.get(selectedStudent.id) ?? {
      totalBilled: 0,
      totalDiscount: 0,
      totalPaid: 0,
      totalDue: 0,
      pendingCount: 0,
      fees: [],
    };

    const gridMonths = ACADEMIC_MONTH_ORDER.map((m) => {
      const yearNum = m.monthNum >= 4 ? academicStartYear : academicStartYear + 1;
      const billingMonth = `${yearNum}-${String(m.monthNum).padStart(2, "0")}`;
      const matchedFee = stat.fees.find(
        (f) => f.billing_month === billingMonth || f.due_date.slice(0, 7) === billingMonth,
      );
      return {
        ...m,
        yearNum,
        billingMonth,
        fee: matchedFee ?? null,
      };
    });

    const gridFeeIds = new Set(gridMonths.map((g) => g.fee?.id).filter(Boolean));
    const extraFees = stat.fees.filter((f) => !gridFeeIds.has(f.id));

    return {
      ...stat,
      gridMonths,
      extraFees,
    };
  }, [selectedStudent, studentFeeStats, academicStartYear]);

  function openCollectModal(fee: StudentFeeItem) {
    const rem = getRemainingDue(fee);
    setCollectTarget(fee);
    setCollectPayNow(String(rem));
    setCollectDiscount(String(getDiscountAmount(fee)));
    setCollectMode((fee.payment_mode as PaymentMode) || "cash");
  }

  async function handleCollectSubmit(e: FormEvent) {
    e.preventDefault();
    if (!collectTarget) return;
    const payVal = Number(collectPayNow || 0);
    const discVal = Number(collectDiscount || 0);
    if (!Number.isFinite(payVal) || payVal < 0) return;
    if (!Number.isFinite(discVal) || discVal < 0) return;

    setSavingCollect(true);
    try {
      const alreadyPaid = getPaidAmount(collectTarget);
      const newRem = Math.max(0, collectTarget.amount - discVal - (alreadyPaid + payVal));
      const nextStatus: FeeStatus =
        newRem <= 0.009 ? "paid" : alreadyPaid + payVal > 0 ? "partial" : "pending";
      await onCollectFee(collectTarget, {
        status: nextStatus,
        paymentMode: collectMode || "cash",
        paidAmountNow: payVal,
        discountAmount: discVal,
      });
      setCollectTarget(null);
    } finally {
      setSavingCollect(false);
    }
  }

  function openQuickMonthAdd(
    student: StudentItem,
    billingMonth: string,
    monthFull: string,
    yearNum: number,
  ) {
    const stuBatchFee = student.batch_ids
      .map((id) => batchMap.get(id)?.monthly_fee ?? 0)
      .find((v) => v > 0);
    const suggested =
      (student.monthly_fee && student.monthly_fee > 0 ? student.monthly_fee : 0) ||
      stuBatchFee ||
      defaultMonthlyFee ||
      1000;
    setQuickMonthTarget({ student, billingMonth, monthFull, yearNum });
    setQuickMonthAmount(String(suggested));
    setQuickMonthDueDate(`${billingMonth}-10`);
  }

  async function handleQuickMonthSubmit(e: FormEvent) {
    e.preventDefault();
    if (!quickMonthTarget) return;
    const amt = Number(quickMonthAmount);
    if (!Number.isFinite(amt) || amt <= 0) return;
    setSavingQuickMonth(true);
    try {
      await onQuickCreateMonthFee({
        studentId: quickMonthTarget.student.id,
        feeLabel: `${quickMonthTarget.monthFull} ${quickMonthTarget.yearNum} - Monthly Tuition Fee`,
        billingMonth: quickMonthTarget.billingMonth,
        amount: amt,
        dueDate: quickMonthDueDate || `${quickMonthTarget.billingMonth}-10`,
      });
      setQuickMonthTarget(null);
    } finally {
      setSavingQuickMonth(false);
    }
  }

  function buildWhatsAppReceiptLink(fee: StudentFeeItem): string {
    const targetPhone = fee.parent_phone_e164 || fee.phone_e164;
    const stuBatches = (studentMap.get(fee.student_id)?.batch_ids ?? [])
      .map((id) => batchMap.get(id)?.name)
      .filter((n): n is string => Boolean(n));
    return buildWhatsAppUrl(
      targetPhone,
      buildFeeReceiptMessage({
        parentName: fee.parent_name,
        studentName: fee.student_name,
        batchName: (fee.batch_names?.length ? fee.batch_names : stuBatches).join(", "),
        billingMonth: fee.billing_month || fee.fee_label,
        feeLabel: fee.fee_label,
        amount: fee.amount,
        paidAmount: getPaidAmount(fee),
        discountAmount: getDiscountAmount(fee),
        remainingDue: getRemainingDue(fee),
        paidDate: fee.paid_at ? fee.paid_at.slice(0, 10) : getLocalTodayIso(),
        paymentMode: fee.payment_mode || "upi",
        receiptNumber: fee.receipt_number || "PAID",
        instituteName,
      }),
    );
  }

  function buildWhatsAppReminderLink(fee: StudentFeeItem): string {
    const targetPhone = fee.parent_phone_e164 || fee.phone_e164;
    const rem = getRemainingDue(fee);
    return buildWhatsAppUrl(
      targetPhone,
      buildFeeReminderMessage({
        parentName: fee.parent_name,
        studentName: fee.student_name,
        feeLabel: fee.fee_label,
        amount: rem > 0 ? rem : fee.amount,
        dueDate: fee.due_date,
        instituteName,
        upiId,
        paymentUrl: buildFeePaymentUrl(appUrl, fee.id),
      }),
    );
  }

  return (
    <div className="space-y-5">
      {/* 1. Top 3 Financial Clarity Cards */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {/* Card 1: Today's Collection */}
        <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/60 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-800">
              Today&apos;s Collection
            </span>
            <IndianRupee className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold text-emerald-950">
            ₹{topMetrics.todayTotal.toLocaleString("en-IN")}
          </p>
          <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px] font-bold">
            <span className="rounded-lg bg-white px-2.5 py-0.5 text-emerald-800 ring-1 ring-emerald-200">
              Cash: ₹{topMetrics.todayCash.toLocaleString("en-IN")}
            </span>
            <span className="rounded-lg bg-white px-2.5 py-0.5 text-emerald-800 ring-1 ring-emerald-200">
              UPI: ₹{topMetrics.todayUpi.toLocaleString("en-IN")}
            </span>
            {topMetrics.todayBank > 0 && (
              <span className="rounded-lg bg-white px-2.5 py-0.5 text-emerald-800 ring-1 ring-emerald-200">
                Bank: ₹{topMetrics.todayBank.toLocaleString("en-IN")}
              </span>
            )}
          </div>
        </div>

        {/* Card 2: Month Collection Progress */}
        <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/50 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-800">
              This Month Progress
            </span>
            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-extrabold text-indigo-800">
              {topMetrics.monthPercent}%
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <p className="text-lg font-extrabold text-indigo-950">
              ₹{topMetrics.monthCollected.toLocaleString("en-IN")}{" "}
              <span className="text-xs font-semibold text-indigo-700">collected</span>
            </p>
            <p className="text-xs font-bold text-amber-800">
              ₹{topMetrics.monthPending.toLocaleString("en-IN")} pending
            </p>
          </div>
          <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-indigo-100">
            <div
              className="h-full rounded-full bg-indigo-600 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, topMetrics.monthPercent))}%` }}
            />
          </div>
        </div>

        {/* Card 3: Awaiting UTR Approval */}
        <div
          className={`rounded-2xl border p-4 ${
            topMetrics.awaitingUtr.length > 0
              ? "border-amber-300 bg-amber-50/90"
              : "border-slate-200 bg-slate-50/70"
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`text-xs font-bold uppercase tracking-wider ${
                topMetrics.awaitingUtr.length > 0 ? "text-amber-900" : "text-slate-600"
              }`}
            >
              Awaiting UTR Approval
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${
                topMetrics.awaitingUtr.length > 0
                  ? "bg-amber-200 text-amber-950"
                  : "bg-emerald-100 text-emerald-800"
              }`}
            >
              {topMetrics.awaitingUtr.length}
            </span>
          </div>
          {topMetrics.awaitingUtr.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">
              No pending UPI UTR proofs from parents right now.
            </p>
          ) : (
            <div className="mt-2 max-h-28 space-y-1.5 overflow-y-auto pr-1">
              {topMetrics.awaitingUtr.map((f) => (
                <div
                  key={f.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-white px-2.5 py-1.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-bold text-[#0F172A]">
                      {f.student_name} • ₹{getRemainingDue(f).toLocaleString("en-IN")}
                    </p>
                    <p className="truncate text-[11px] text-slate-500">
                      {f.utr_number ? `UTR: ${f.utr_number}` : f.fee_label}
                      {f.payment_proof_url && (
                        <>
                          {" "}
                          •{" "}
                          <a
                            href={f.payment_proof_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-indigo-600 underline"
                          >
                            Proof
                          </a>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={updatingFeeId === f.id}
                      onClick={() =>
                        void onCollectFee(f, {
                          status: "paid",
                          paymentMode: "upi",
                        })
                      }
                      className="rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={updatingFeeId === f.id}
                      onClick={() =>
                        void onCollectFee(f, {
                          status: "pending",
                          paymentMode: "",
                        })
                      }
                      className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* LEVEL 3: Individual Student 12-Month Fee Passbook */}
      {selectedStudent && selectedStudentPassbook ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setSelectedStudentId(null)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-[#0F172A] shadow-2xs transition hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>
                Back to{" "}
                {selectedBatchId
                  ? selectedBatchId === "unassigned"
                    ? "Unassigned"
                    : (batchMap.get(selectedBatchId)?.name ?? "Class")
                  : "All Classes"}
              </span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenSingleFeeForm(selectedStudent.id)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-bold text-indigo-700 transition hover:bg-indigo-100"
              >
                <Plus className="h-4 w-4" />
                <span>+ Add Custom / Past Fee</span>
              </button>
              <a
                href={buildWhatsAppUrl(
                  selectedStudent.parent_phone_e164 || selectedStudent.phone_e164,
                  buildStudentFullDueSummaryMessage({
                    parentName: selectedStudent.parent_name,
                    studentName: selectedStudent.full_name,
                    batchName: selectedStudent.batch_ids
                      .map((id) => batchMap.get(id)?.name)
                      .filter(Boolean)
                      .join(", "),
                    totalPaid: Math.round(selectedStudentPassbook.totalPaid * 100) / 100,
                    totalDiscount: Math.round(selectedStudentPassbook.totalDiscount * 100) / 100,
                    totalBalanceDue: Math.round(selectedStudentPassbook.totalDue * 100) / 100,
                    pendingItems: selectedStudentPassbook.fees
                      .filter((f) => getRemainingDue(f) > 0)
                      .map((f) => ({
                        label: f.fee_label,
                        remainingDue: getRemainingDue(f),
                        dueDate: f.due_date,
                      })),
                    instituteName,
                  }),
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-700"
              >
                <MessageCircle className="h-4 w-4" />
                <span>Send Full Due Summary on WhatsApp</span>
              </a>
            </div>
          </div>

          {/* Student Passbook Header Card */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-extrabold text-[#0F172A]">
                    {selectedStudent.full_name}
                  </h3>
                  {selectedStudent.roll_number && (
                    <span className="rounded-md bg-white px-2.5 py-0.5 text-xs font-bold text-slate-700 ring-1 ring-slate-200">
                      Roll: {selectedStudent.roll_number}
                    </span>
                  )}
                  {selectedStudent.batch_ids
                    .map((id) => batchMap.get(id)?.name)
                    .filter(Boolean)
                    .map((bName) => (
                      <span
                        key={bName}
                        className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-bold text-indigo-800"
                      >
                        {bName}
                      </span>
                    ))}
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  Parent Phone: {selectedStudent.parent_phone_e164 || selectedStudent.phone_e164}
                  {selectedStudent.parent_name ? ` (${selectedStudent.parent_name})` : ""}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center sm:gap-3">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2">
                  <span className="block text-[10px] font-bold uppercase text-emerald-700">
                    Total Paid
                  </span>
                  <span className="text-sm font-extrabold text-emerald-900 sm:text-base">
                    ₹{Math.round(selectedStudentPassbook.totalPaid).toLocaleString("en-IN")}
                  </span>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white px-3 py-2">
                  <span className="block text-[10px] font-bold uppercase text-slate-500">
                    Discount
                  </span>
                  <span className="text-sm font-extrabold text-slate-800 sm:text-base">
                    ₹{Math.round(selectedStudentPassbook.totalDiscount).toLocaleString("en-IN")}
                  </span>
                </div>
                <div
                  className={`rounded-xl border px-3 py-2 ${
                    selectedStudentPassbook.totalDue > 0
                      ? "border-rose-200 bg-rose-50"
                      : "border-emerald-200 bg-emerald-50"
                  }`}
                >
                  <span
                    className={`block text-[10px] font-bold uppercase ${
                      selectedStudentPassbook.totalDue > 0 ? "text-rose-700" : "text-emerald-700"
                    }`}
                  >
                    Balance Due
                  </span>
                  <span
                    className={`text-sm font-extrabold sm:text-base ${
                      selectedStudentPassbook.totalDue > 0 ? "text-rose-900" : "text-emerald-900"
                    }`}
                  >
                    ₹{Math.round(selectedStudentPassbook.totalDue).toLocaleString("en-IN")}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* 12-Month Visual Fee Grid (Apr - Mar) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-[#0F172A]">
                12-Month Fee Passbook (Apr {academicStartYear} – Mar {academicStartYear + 1})
              </h4>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAcademicStartYear((y) => y - 1)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-bold text-slate-600 hover:bg-slate-50"
                >
                  ← {academicStartYear - 1}-{String(academicStartYear).slice(-2)}
                </button>
                <button
                  type="button"
                  onClick={() => setAcademicStartYear((y) => y + 1)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-bold text-slate-600 hover:bg-slate-50"
                >
                  {academicStartYear + 1}-{String(academicStartYear + 2).slice(-2)} →
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {selectedStudentPassbook.gridMonths.map((cell) => {
                const f = cell.fee;
                if (!f) {
                  return (
                    <button
                      key={cell.billingMonth}
                      type="button"
                      onClick={() =>
                        openQuickMonthAdd(
                          selectedStudent,
                          cell.billingMonth,
                          cell.full,
                          cell.yearNum,
                        )
                      }
                      className="flex min-h-[120px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-3 text-center transition hover:border-indigo-400 hover:bg-indigo-50/50"
                    >
                      <span className="text-xs font-extrabold text-slate-700">
                        {cell.short} {cell.yearNum}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-bold text-indigo-700 shadow-2xs ring-1 ring-slate-200">
                        <Plus className="h-3.5 w-3.5" />
                        Add
                      </span>
                    </button>
                  );
                }

                const paidAmt = getPaidAmount(f);
                const discAmt = getDiscountAmount(f);
                const remDue = getRemainingDue(f);
                const isPaid = f.status === "paid" || remDue <= 0;
                const isPartial = !isPaid && paidAmt > 0;
                const isUtrPending = f.status === "verification_pending";

                const cardClasses = isPaid
                  ? "border-emerald-200 bg-emerald-50/60"
                  : isPartial
                    ? "border-amber-300 bg-amber-50/70"
                    : isUtrPending
                      ? "border-indigo-300 bg-indigo-50/70"
                      : "border-rose-200 bg-rose-50/60";

                const badgeClasses = isPaid
                  ? "bg-emerald-100 text-emerald-800"
                  : isPartial
                    ? "bg-amber-200 text-amber-900"
                    : isUtrPending
                      ? "bg-indigo-100 text-indigo-800"
                      : "bg-rose-100 text-rose-800";

                const statusText = isPaid
                  ? "Paid"
                  : isPartial
                    ? "Partial"
                    : isUtrPending
                      ? "UTR Pending"
                      : "Pending";

                return (
                  <div
                    key={cell.billingMonth}
                    className={`flex min-h-[120px] flex-col justify-between rounded-2xl border p-3 ${cardClasses}`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-extrabold text-[#0F172A]">
                          {cell.short} {cell.yearNum}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${badgeClasses}`}>
                          {statusText}
                        </span>
                      </div>

                      {isPaid ? (
                        <div className="mt-1.5">
                          <p className="text-sm font-extrabold text-emerald-900">
                            ₹{paidAmt.toLocaleString("en-IN")}
                          </p>
                          {f.receipt_number && (
                            <p className="truncate text-[10px] font-semibold text-emerald-700">
                              {f.receipt_number}
                            </p>
                          )}
                          {discAmt > 0 && (
                            <p className="text-[10px] text-slate-600">
                              Disc: ₹{discAmt.toLocaleString("en-IN")}
                            </p>
                          )}
                        </div>
                      ) : isPartial ? (
                        <div className="mt-1.5">
                          <p className="text-xs font-bold text-amber-900">
                            Paid: ₹{paidAmt.toLocaleString("en-IN")}
                          </p>
                          <p className="text-xs font-extrabold text-rose-700">
                            Due: ₹{remDue.toLocaleString("en-IN")}
                          </p>
                        </div>
                      ) : (
                        <div className="mt-1.5">
                          <p className="text-sm font-extrabold text-rose-900">
                            ₹{remDue.toLocaleString("en-IN")}
                          </p>
                          <p className="text-[10px] text-slate-600">Due: {f.due_date}</p>
                        </div>
                      )}
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-1">
                      {!isPaid && (
                        <button
                          type="button"
                          onClick={() => openCollectModal(f)}
                          className="flex-1 rounded-lg bg-indigo-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-indigo-700"
                        >
                          {isPartial ? "Collect Bal" : "Collect"}
                        </button>
                      )}
                      {(isPaid || (isPartial && paidAmt > 0)) && (
                        <>
                          <button
                            type="button"
                            onClick={() => setReceiptModalFee(f)}
                            title="Open Branded Receipt"
                            className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-2 py-1 text-[11px] font-bold text-white hover:bg-slate-800"
                          >
                            <Printer className="h-3 w-3" />
                            Receipt
                          </button>
                          <a
                            href={buildWhatsAppReceiptLink(f)}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="WhatsApp Receipt"
                            className="inline-flex items-center justify-center rounded-lg bg-emerald-600 p-1.5 text-white hover:bg-emerald-700"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                          </a>
                        </>
                      )}
                      {!isPaid && Boolean(sanitizeWhatsAppPhone(f.parent_phone_e164 || f.phone_e164)) && (
                        <a
                          href={buildWhatsAppReminderLink(f)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Send WhatsApp Reminder"
                          className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-700"
                        >
                          <MessageCircle className="h-3 w-3" />
                          WhatsApp Reminder
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onRequestDeleteFee(f)}
                        title="Delete fee entry"
                        className="inline-flex items-center justify-center rounded-lg border border-rose-200 bg-white p-1.5 text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Custom / Past / Other Fee Entries for this student */}
          {selectedStudentPassbook.extraFees.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h4 className="mb-3 text-sm font-extrabold text-[#0F172A]">
                Custom / Other / Past Session Fees ({selectedStudentPassbook.extraFees.length})
              </h4>
              <div className="space-y-2.5">
                {selectedStudentPassbook.extraFees.map((f) => {
                  const paidAmt = getPaidAmount(f);
                  const discAmt = getDiscountAmount(f);
                  const remDue = getRemainingDue(f);
                  const isPaid = f.status === "paid" || remDue <= 0;
                  return (
                    <div
                      key={f.id}
                      className="flex flex-col justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:flex-row sm:items-center"
                    >
                      <div>
                        <p className="text-sm font-bold text-[#0F172A]">{f.fee_label}</p>
                        <p className="text-xs text-slate-600">
                          Billed: ₹{f.amount.toLocaleString("en-IN")}
                          {discAmt > 0 ? ` • Disc: ₹${discAmt.toLocaleString("en-IN")}` : ""}
                          {paidAmt > 0 ? ` • Paid: ₹${paidAmt.toLocaleString("en-IN")}` : ""}
                          {remDue > 0 ? ` • Due: ₹${remDue.toLocaleString("en-IN")}` : ""}
                          {" • "}Due Date: {f.due_date}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!isPaid && (
                          <button
                            type="button"
                            onClick={() => openCollectModal(f)}
                            className="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                          >
                            Collect Fee
                          </button>
                        )}
                        {(isPaid || paidAmt > 0) && (
                          <>
                            <button
                              type="button"
                              onClick={() => setReceiptModalFee(f)}
                              className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
                            >
                              <Printer className="h-3.5 w-3.5" />
                              Receipt
                            </button>
                            <a
                              href={buildWhatsAppReceiptLink(f)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                            >
                              <MessageCircle className="h-3.5 w-3.5" />
                              WhatsApp
                            </a>
                          </>
                        )}
                        {!isPaid && Boolean(sanitizeWhatsAppPhone(f.parent_phone_e164 || f.phone_e164)) && (
                          <a
                            href={buildWhatsAppReminderLink(f)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            WhatsApp Reminder
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => onRequestDeleteFee(f)}
                          className="rounded-xl border border-rose-200 bg-white p-1.5 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : selectedBatchId ? (
        /* LEVEL 2: Students Inside Selected Class (No Duplicate Rows) */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-indigo-100 bg-indigo-50/50 px-4 py-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedBatchId(null)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-[#0F172A] shadow-2xs transition hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to All Classes</span>
              </button>
              <div>
                <h3 className="text-sm font-extrabold text-[#0F172A] sm:text-base">
                  {selectedBatchId === "unassigned"
                    ? "Unassigned Students"
                    : (batchMap.get(selectedBatchId)?.name ?? "Class")}
                </h3>
                <p className="text-xs text-slate-500">
                  {level2Students.length} student(s) • Click any student to open their 12-month Fee
                  Passbook
                </p>
              </div>
            </div>
            {selectedBatchId !== "unassigned" && (
              <button
                type="button"
                onClick={() => onOpenBulkFeeForm(selectedBatchId)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Bulk Batch Fee</span>
              </button>
            )}
          </div>

          {level2Students.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-500">
              No students enrolled in this class yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
              {level2Students.map((stu) => {
                const stat = studentFeeStats.get(stu.id) ?? {
                  totalBilled: 0,
                  totalDiscount: 0,
                  totalPaid: 0,
                  totalDue: 0,
                  pendingCount: 0,
                  fees: [],
                };
                const due = Math.round(stat.totalDue * 100) / 100;
                return (
                  <button
                    key={stu.id}
                    type="button"
                    onClick={() => setSelectedStudentId(stu.id)}
                    className="flex w-full flex-col justify-between gap-3 p-4 text-left transition hover:bg-indigo-50/40 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-[#0F172A]">
                          {stu.full_name}
                        </span>
                        {stu.roll_number && (
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                            Roll: {stu.roll_number}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        Billed: ₹{Math.round(stat.totalBilled).toLocaleString("en-IN")} • Discount: ₹
                        {Math.round(stat.totalDiscount).toLocaleString("en-IN")} • Paid: ₹
                        {Math.round(stat.totalPaid).toLocaleString("en-IN")}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {due > 0 ? (
                        <span className="rounded-full bg-rose-100 px-3 py-1 text-xs font-extrabold text-rose-800">
                          Balance Due ₹{due.toLocaleString("en-IN")}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          All Clear
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* LEVEL 1: Classes & Defaulters + Global Student Search */
        <div className="space-y-4">
          {/* Global Student Search Bar */}
          <div className="relative">
            <Search className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-slate-400" />
            <input
              id="fee-passbook-student-search"
              type="text"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder="Search any student (Name, Roll No, Mobile, Batch) to open their 12-Month Passbook..."
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-9 pl-10 text-base text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none sm:text-sm"
            />
            {globalSearch && (
              <button
                type="button"
                onClick={() => setGlobalSearch("")}
                aria-label="Clear global student search"
                className="absolute top-2.5 right-2.5 rounded-lg p-1 text-slate-400 hover:bg-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {globalSearch.trim() ? (
            <div className="rounded-2xl border border-slate-200 bg-white">
              {globalSearchResults.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No students matched &ldquo;{globalSearch}&rdquo;.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {globalSearchResults.map((stu) => {
                    const stat = studentFeeStats.get(stu.id);
                    const due = Math.round((stat?.totalDue ?? 0) * 100) / 100;
                    const bNames = stu.batch_ids
                      .map((id) => batchMap.get(id)?.name)
                      .filter(Boolean)
                      .join(", ");
                    return (
                      <button
                        key={stu.id}
                        type="button"
                        onClick={() => {
                          setSelectedStudentId(stu.id);
                          setGlobalSearch("");
                        }}
                        className="flex w-full items-center justify-between gap-3 p-3.5 text-left transition hover:bg-indigo-50/40"
                      >
                        <div>
                          <p className="text-sm font-extrabold text-[#0F172A]">
                            {stu.full_name}{" "}
                            {stu.roll_number && (
                              <span className="text-xs font-semibold text-slate-500">
                                (Roll: {stu.roll_number})
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-slate-500">{bNames || "No Batch"}</p>
                        </div>
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                            due > 0
                              ? "bg-rose-100 text-rose-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {due > 0 ? `Due ₹${due.toLocaleString("en-IN")}` : "All Clear"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <>
              {/* View Toggle + Quick Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setLevel1Mode("folders")}
                    className={`min-h-[38px] rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                      level1Mode === "folders"
                        ? "bg-white text-indigo-700 shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]"
                    }`}
                  >
                    Class Folders ({batches.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setLevel1Mode("dues")}
                    className={`min-h-[38px] rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                      level1Mode === "dues"
                        ? "bg-white text-rose-700 shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]"
                    }`}
                  >
                    Pending Dues Only ({pendingDuesStudents.length})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenSingleFeeForm()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Student Fee
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenBulkFeeForm()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-3.5 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Bulk Batch Fee
                  </button>
                </div>
              </div>

              {level1Mode === "folders" ? (
                batches.length === 0 && folderStats.unassigned.studentCount === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-500">
                    No classes or batches created yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {batches.map((b) => {
                      const st = folderStats.byBatch.get(b.id) ?? {
                        studentCount: 0,
                        collected: 0,
                        pending: 0,
                      };
                      return (
                        <div
                          key={b.id}
                          className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-slate-50/70 p-4 transition hover:border-indigo-300 hover:bg-indigo-50/30"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedBatchId(b.id)}
                            className="text-left"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-3">
                                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700">
                                  <FolderOpen className="h-5 w-5" />
                                </div>
                                <div className="min-w-0">
                                  <h3 className="truncate text-sm font-extrabold text-[#0F172A] sm:text-base">
                                    {b.name}
                                  </h3>
                                  <p className="truncate text-xs text-slate-500">
                                    {st.studentCount} Student(s)
                                    {b.monthly_fee ? ` • ₹${b.monthly_fee}/mo` : ""}
                                  </p>
                                </div>
                              </div>
                            </div>

                            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-200/70 pt-2.5 text-xs">
                              <div>
                                <span className="block text-[10px] font-bold uppercase text-emerald-700">
                                  Collected
                                </span>
                                <span className="font-extrabold text-emerald-900">
                                  ₹{st.collected.toLocaleString("en-IN")}
                                </span>
                              </div>
                              <div>
                                <span className="block text-[10px] font-bold uppercase text-amber-700">
                                  Pending
                                </span>
                                <span className="font-extrabold text-amber-900">
                                  ₹{st.pending.toLocaleString("en-IN")}
                                </span>
                              </div>
                            </div>
                          </button>

                          <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-200/60 pt-2.5">
                            <button
                              type="button"
                              onClick={() => setSelectedBatchId(b.id)}
                              className="text-xs font-bold text-indigo-700 hover:underline"
                            >
                              Open Class →
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenBulkFeeForm(b.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-50"
                            >
                              <Plus className="h-3 w-3" />
                              Bulk Batch Fee
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {folderStats.unassigned.studentCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedBatchId("unassigned")}
                        className="flex flex-col justify-between rounded-2xl border border-amber-200 bg-amber-50/40 p-4 text-left transition hover:border-amber-300"
                      >
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                            <FolderOpen className="h-5 w-5" />
                          </div>
                          <div>
                            <h3 className="text-sm font-extrabold text-[#0F172A]">
                              Unassigned Students
                            </h3>
                            <p className="text-xs text-slate-500">
                              {folderStats.unassigned.studentCount} Student(s)
                            </p>
                          </div>
                        </div>
                        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-amber-200/70 pt-2.5 text-xs">
                          <div>
                            <span className="block text-[10px] font-bold uppercase text-emerald-700">
                              Collected
                            </span>
                            <span className="font-extrabold text-emerald-900">
                              ₹{folderStats.unassigned.collected.toLocaleString("en-IN")}
                            </span>
                          </div>
                          <div>
                            <span className="block text-[10px] font-bold uppercase text-amber-700">
                              Pending
                            </span>
                            <span className="font-extrabold text-amber-900">
                              ₹{folderStats.unassigned.pending.toLocaleString("en-IN")}
                            </span>
                          </div>
                        </div>
                      </button>
                    )}
                  </div>
                )
              ) : /* Pending Dues Only View */
              pendingDuesStudents.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/40 py-12 text-center">
                  <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-500" />
                  <p className="mt-2 text-sm font-bold text-emerald-900">All Fees Clear!</p>
                  <p className="mt-1 text-xs text-emerald-700">
                    No students currently have unpaid fee balances.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
                  {pendingDuesStudents.map((row) => {
                    const targetPhone =
                      row.student.parent_phone_e164 || row.student.phone_e164;
                    const waUrl = buildWhatsAppUrl(
                      targetPhone,
                      buildStudentFullDueSummaryMessage({
                        parentName: row.student.parent_name,
                        studentName: row.student.full_name,
                        batchName: row.batchNames.join(", "),
                        totalPaid: row.totalPaid,
                        totalDiscount: 0,
                        totalBalanceDue: row.totalDue,
                        pendingItems: row.pendingItems,
                        instituteName,
                      }),
                    );
                    return (
                      <div
                        key={row.student.id}
                        className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedStudentId(row.student.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-extrabold text-[#0F172A]">
                              {row.student.full_name}
                            </span>
                            {row.student.roll_number && (
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                                Roll: {row.student.roll_number}
                              </span>
                            )}
                            {row.batchNames.map((bn) => (
                              <span
                                key={bn}
                                className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700"
                              >
                                {bn}
                              </span>
                            ))}
                          </div>
                          <p className="mt-1 text-xs text-slate-500">
                            {row.pendingCount} unpaid item(s) • Click to open Passbook
                          </p>
                        </button>

                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-rose-100 px-3 py-1 text-xs font-extrabold text-rose-800">
                            Due ₹{row.totalDue.toLocaleString("en-IN")}
                          </span>
                          <a
                            href={waUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            <span>WhatsApp Reminder</span>
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Quick-Add Unbilled Month Modal */}
      {quickMonthTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add Monthly Fee"
        >
          <form
            onSubmit={(e) => void handleQuickMonthSubmit(e)}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#0F172A]">
                Add {quickMonthTarget.monthFull} {quickMonthTarget.yearNum} Fee
              </h3>
              <button
                type="button"
                onClick={() => setQuickMonthTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Student: <strong>{quickMonthTarget.student.full_name}</strong>
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-bold text-slate-700">
                Fee Amount (₹)
                <input
                  type="number"
                  min={1}
                  required
                  value={quickMonthAmount}
                  onChange={(e) => setQuickMonthAmount(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                />
              </label>
              <label className="block text-xs font-bold text-slate-700">
                Due Date
                <input
                  type="date"
                  required
                  value={quickMonthDueDate}
                  onChange={(e) => setQuickMonthDueDate(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickMonthTarget(null)}
                className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingQuickMonth}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {savingQuickMonth && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Add to Passbook
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Collect Payment Modal (Partial Payment + Discount + Mode) */}
      {collectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Collect Fee Payment"
        >
          <form
            onSubmit={(e) => void handleCollectSubmit(e)}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#0F172A]">Collect Fee Payment</h3>
              <button
                type="button"
                onClick={() => setCollectTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
              <p className="font-extrabold text-[#0F172A]">{collectTarget.student_name}</p>
              <p className="text-slate-600">{collectTarget.fee_label}</p>
              <p className="mt-1 font-semibold text-slate-700">
                Total Billed: ₹{collectTarget.amount.toLocaleString("en-IN")} • Already Paid: ₹
                {getPaidAmount(collectTarget).toLocaleString("en-IN")}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-bold text-slate-700">
                Amount Paying Now (₹)
                <input
                  type="number"
                  min={0}
                  max={collectTarget.amount}
                  step="any"
                  required
                  value={collectPayNow}
                  onChange={(e) => setCollectPayNow(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm font-bold text-[#0F172A]"
                />
              </label>

              <label className="block text-xs font-bold text-slate-700">
                Discount / Concession (₹)
                <input
                  type="number"
                  min={0}
                  max={collectTarget.amount}
                  step="any"
                  value={collectDiscount}
                  onChange={(e) => setCollectDiscount(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                />
              </label>
            </div>

            <div>
              <span className="block text-xs font-bold text-slate-700">Payment Mode</span>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {(
                  [
                    { value: "cash", label: "Cash" },
                    { value: "upi", label: "UPI" },
                    { value: "bank", label: "Bank" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setCollectMode(opt.value)}
                    className={`min-h-[40px] rounded-xl border text-xs font-bold transition ${
                      collectMode === opt.value
                        ? "border-indigo-600 bg-indigo-600 text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 px-3 py-2 text-xs font-semibold text-indigo-900">
              Balance Remaining After Payment: ₹
              {Math.max(
                0,
                collectTarget.amount -
                  Number(collectDiscount || 0) -
                  (getPaidAmount(collectTarget) + Number(collectPayNow || 0)),
              ).toLocaleString("en-IN")}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCollectTarget(null)}
                className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCollect}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {savingCollect && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save & Print Receipt
              </button>
            </div>
          </form>
        </div>
      )}

      <FeeReceiptModal
        fee={receiptModalFee}
        instituteName={instituteName}
        instituteAddress={instituteAddress}
        batchNames={
          receiptModalFee
            ? (studentMap.get(receiptModalFee.student_id)?.batch_ids ?? [])
                .map((id) => batchMap.get(id)?.name)
                .filter((n): n is string => Boolean(n))
            : []
        }
        onClose={() => setReceiptModalFee(null)}
      />
    </div>
  );
}
