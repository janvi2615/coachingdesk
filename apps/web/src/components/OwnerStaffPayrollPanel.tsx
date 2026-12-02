import { useCallback, useEffect, useState } from "react";
import {
  CalendarCheck,
  CheckCircle2,
  IndianRupee,
  Loader2,
  MessageCircle,
  Printer,
  Settings2,
  Wallet,
} from "lucide-react";

import {
  getStaffAttendance,
  getStaffPayrollLedger,
  saveStaffAttendance,
  updateStaffCompensation,
  updateStaffPayroll,
  type OperationsSession,
} from "../lib/operationsClient";
import { buildSalarySlipMessage, buildWhatsAppUrl } from "../lib/whatsapp";
import { printSalarySlip } from "../lib/printSalarySlip";
import type {
  StaffAttendanceItem,
  StaffAttendanceStatus,
  StaffPayrollItem,
  StaffPayrollLedgerResponse,
  StaffPayrollPaymentMode,
  StaffSalaryType,
} from "../types/api";

interface OwnerStaffPayrollPanelProps {
  session: OperationsSession;
  instituteName: string;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

const ATTENDANCE_OPTIONS: {
  value: StaffAttendanceStatus;
  label: string;
  activeClass: string;
}[] = [
  {
    value: "present",
    label: "Present",
    activeClass: "border-emerald-600 bg-emerald-600 text-white",
  },
  {
    value: "half_day",
    label: "Half Day",
    activeClass: "border-amber-500 bg-amber-500 text-white",
  },
  {
    value: "paid_leave",
    label: "Paid Leave",
    activeClass: "border-indigo-600 bg-indigo-600 text-white",
  },
  {
    value: "absent",
    label: "Absent",
    activeClass: "border-rose-600 bg-rose-600 text-white",
  },
];

export function OwnerStaffPayrollPanel({
  session,
  instituteName,
  onSuccess,
  onError,
}: OwnerStaffPayrollPanelProps) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const currentMonthStr = todayStr.slice(0, 7);

  const [subView, setSubView] = useState<"attendance" | "payroll">("attendance");
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [selectedMonth, setSelectedMonth] = useState(currentMonthStr);

  const [attendanceRows, setAttendanceRows] = useState<StaffAttendanceItem[]>([]);
  const [draftStatuses, setDraftStatuses] = useState<Record<string, StaffAttendanceStatus>>({});
  const [draftClasses, setDraftClasses] = useState<Record<string, number>>({});
  const [loadingAttendance, setLoadingAttendance] = useState(false);
  const [savingAttendance, setSavingAttendance] = useState(false);

  const [ledger, setLedger] = useState<StaffPayrollLedgerResponse | null>(null);
  const [loadingPayroll, setLoadingPayroll] = useState(false);

  // Compensation modal state
  const [editingCompStaff, setEditingCompStaff] = useState<StaffPayrollItem | null>(null);
  const [compSalaryType, setCompSalaryType] = useState<StaffSalaryType>("fixed_monthly");
  const [compMonthlySalary, setCompMonthlySalary] = useState("15000");
  const [compPerClassRate, setCompPerClassRate] = useState("0");
  const [compFreeLeaves, setCompFreeLeaves] = useState("0");
  const [savingComp, setSavingComp] = useState(false);

  // Payroll payment / advance modal state
  const [editingPayStaff, setEditingPayStaff] = useState<StaffPayrollItem | null>(null);
  const [payAdvance, setPayAdvance] = useState("0");
  const [payMode, setPayMode] = useState<StaffPayrollPaymentMode>("upi");
  const [payDate, setPayDate] = useState(todayStr);
  const [payNotes, setPayNotes] = useState("");
  const [savingPay, setSavingPay] = useState(false);

  const loadAttendance = useCallback(async () => {
    setLoadingAttendance(true);
    try {
      const res = await getStaffAttendance(session, selectedDate);
      setAttendanceRows(res.entries ?? []);
      const statusMap: Record<string, StaffAttendanceStatus> = {};
      const classMap: Record<string, number> = {};
      for (const row of res.entries ?? []) {
        statusMap[row.staff_id] = row.status ?? "present";
        classMap[row.staff_id] = row.classes_taken ?? 1;
      }
      setDraftStatuses(statusMap);
      setDraftClasses(classMap);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load staff attendance.");
    } finally {
      setLoadingAttendance(false);
    }
  }, [session, selectedDate, onError]);

  const loadPayroll = useCallback(async () => {
    setLoadingPayroll(true);
    try {
      const res = await getStaffPayrollLedger(session, selectedMonth);
      setLedger(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load staff payroll ledger.");
    } finally {
      setLoadingPayroll(false);
    }
  }, [session, selectedMonth, onError]);

  useEffect(() => {
    if (subView === "attendance") {
      void loadAttendance();
    } else {
      void loadPayroll();
    }
  }, [subView, loadAttendance, loadPayroll]);

  async function handleSaveAttendance() {
    if (attendanceRows.length === 0) return;
    setSavingAttendance(true);
    try {
      await saveStaffAttendance(session, {
        attendance_date: selectedDate,
        entries: attendanceRows.map((row) => ({
          staff_id: row.staff_id,
          status: draftStatuses[row.staff_id] ?? "present",
          classes_taken: draftClasses[row.staff_id] ?? 1,
        })),
      });
      onSuccess(`Staff attendance saved for ${selectedDate}.`);
      await loadAttendance();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to save staff attendance.");
    } finally {
      setSavingAttendance(false);
    }
  }

  function openCompModal(row: StaffPayrollItem) {
    setEditingCompStaff(row);
    setCompSalaryType(row.salary_type);
    setCompMonthlySalary(String(row.monthly_salary || 0));
    setCompPerClassRate(String(row.per_class_rate || 0));
    setCompFreeLeaves(String(row.free_paid_leaves_per_month || 0));
  }

  async function handleSaveComp() {
    if (!editingCompStaff) return;
    setSavingComp(true);
    try {
      await updateStaffCompensation(session, editingCompStaff.staff_id, {
        salary_type: compSalaryType,
        monthly_salary: Math.max(0, Number(compMonthlySalary) || 0),
        per_class_rate: Math.max(0, Number(compPerClassRate) || 0),
        free_paid_leaves_per_month: Math.max(0, Math.min(31, Number(compFreeLeaves) || 0)),
      });
      onSuccess(`Salary structure updated for ${editingCompStaff.full_name}.`);
      setEditingCompStaff(null);
      await loadPayroll();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to update salary structure.");
    } finally {
      setSavingComp(false);
    }
  }

  function openPayModal(row: StaffPayrollItem) {
    setEditingPayStaff(row);
    setPayAdvance(String(row.advance_paid || 0));
    setPayMode((row.payment_mode as StaffPayrollPaymentMode) || "upi");
    setPayDate(row.paid_date || todayStr);
    setPayNotes(row.notes || "");
  }

  async function handleSavePayroll(targetStatus: "pending" | "paid") {
    if (!editingPayStaff) return;
    setSavingPay(true);
    try {
      await updateStaffPayroll(session, editingPayStaff.staff_id, {
        payroll_month: selectedMonth,
        advance_paid: Math.max(0, Number(payAdvance) || 0),
        status: targetStatus,
        paid_date: targetStatus === "paid" ? payDate : null,
        payment_mode: targetStatus === "paid" ? payMode : "",
        notes: payNotes.trim(),
      });
      onSuccess(
        targetStatus === "paid"
          ? `Marked ${editingPayStaff.full_name}'s ${selectedMonth} salary as PAID.`
          : `Saved advance & payroll details for ${editingPayStaff.full_name}.`,
      );
      setEditingPayStaff(null);
      await loadPayroll();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to update payroll record.");
    } finally {
      setSavingPay(false);
    }
  }

  return (
    <section className="mt-6 space-y-4 rounded-2xl border border-indigo-100 bg-slate-50/60 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-extrabold text-[#0F172A]">
            <Wallet className="h-5 w-5 text-indigo-600" />
            <span>Owner-Only Staff Attendance & Payroll Ledger</span>
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            Mark daily teacher attendance, configure salaries & free leaves, record advances, and
            share WhatsApp salary slips.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setSubView("attendance")}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              subView === "attendance"
                ? "bg-indigo-600 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <CalendarCheck className="h-3.5 w-3.5" />
            <span>Daily Attendance</span>
          </button>
          <button
            type="button"
            onClick={() => setSubView("payroll")}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              subView === "payroll"
                ? "bg-indigo-600 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <IndianRupee className="h-3.5 w-3.5" />
            <span>Payroll Ledger</span>
          </button>
        </div>
      </div>

      {subView === "attendance" ? (
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
              <span>Attendance Date:</span>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </label>
            <button
              type="button"
              disabled={savingAttendance || attendanceRows.length === 0}
              onClick={() => void handleSaveAttendance()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {savingAttendance ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              <span>{savingAttendance ? "Saving..." : "Save Staff Attendance"}</span>
            </button>
          </div>

          {loadingAttendance ? (
            <div className="flex items-center justify-center py-8 text-xs font-semibold text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-600" />
              Loading staff attendance...
            </div>
          ) : attendanceRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
              No teachers or staff members added yet. Invite staff above to mark attendance.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {attendanceRows.map((row) => {
                const currentStatus = draftStatuses[row.staff_id] ?? "present";
                return (
                  <div
                    key={row.staff_id}
                    className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center"
                  >
                    <div>
                      <p className="text-sm font-bold text-[#0F172A]">{row.full_name}</p>
                      <p className="text-[11px] font-medium text-slate-500 capitalize">
                        {row.role.replace("_", " ")}
                        {row.status ? " • Marked" : " • Not marked yet"}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {ATTENDANCE_OPTIONS.map((opt) => {
                        const isSelected = currentStatus === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() =>
                              setDraftStatuses((prev) => ({
                                ...prev,
                                [row.staff_id]: opt.value,
                              }))
                            }
                            className={`min-h-[36px] rounded-xl border px-3 py-1 text-xs font-bold transition ${
                              isSelected
                                ? opt.activeClass
                                : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                      {(currentStatus === "present" || currentStatus === "half_day") && (
                        <label className="ml-1 flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                          <span>Classes:</span>
                          <input
                            type="number"
                            min={0}
                            max={20}
                            value={draftClasses[row.staff_id] ?? 1}
                            onChange={(e) =>
                              setDraftClasses((prev) => ({
                                ...prev,
                                [row.staff_id]: Math.max(0, Math.min(20, Number(e.target.value) || 0)),
                              }))
                            }
                            className="h-9 w-14 rounded-lg border border-slate-200 bg-slate-50 px-2 text-center text-xs font-bold text-[#0F172A]"
                          />
                        </label>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
              <span>Payroll Month:</span>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </label>

            {ledger && (
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded-xl bg-slate-100 px-3 py-1.5 font-bold text-slate-700">
                  Base: ₹{ledger.summary.total_base_salary.toLocaleString("en-IN")}
                </span>
                <span className="rounded-xl bg-rose-50 px-3 py-1.5 font-bold text-rose-700">
                  Deductions: -₹{ledger.summary.total_deductions.toLocaleString("en-IN")}
                </span>
                <span className="rounded-xl bg-amber-50 px-3 py-1.5 font-bold text-amber-800">
                  Advances: -₹{ledger.summary.total_advances.toLocaleString("en-IN")}
                </span>
                <span className="rounded-xl bg-emerald-50 px-3 py-1.5 font-extrabold text-emerald-800">
                  Net Payable: ₹{ledger.summary.total_net_payable.toLocaleString("en-IN")}
                </span>
              </div>
            )}
          </div>

          {loadingPayroll ? (
            <div className="flex items-center justify-center py-8 text-xs font-semibold text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-600" />
              Calculating monthly payroll...
            </div>
          ) : !ledger || ledger.rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
              No non-owner staff members found for payroll.
            </div>
          ) : (
            <div className="space-y-3">
              {ledger.rows.map((row) => {
                const waUrl = buildWhatsAppUrl(
                  row.phone_e164,
                  buildSalarySlipMessage({
                    instituteName,
                    staffName: row.full_name,
                    monthLabel: row.payroll_month,
                    salaryType: row.salary_type,
                    baseSalary: row.base_salary,
                    presentDays: row.present_days,
                    absentDays: row.absent_days,
                    halfDays: row.half_days,
                    paidLeaveDays: row.paid_leave_days,
                    deductionAmount: row.deduction_amount,
                    advancePaid: row.advance_paid,
                    netPayable: row.net_payable,
                    status: row.status,
                    paidDate: row.paid_date,
                    paymentMode: row.payment_mode,
                  }),
                );

                return (
                  <article
                    key={row.staff_id}
                    className="rounded-2xl border border-slate-200/90 bg-slate-50/50 p-4"
                  >
                    <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-[#0F172A]">
                            {row.full_name}
                          </span>
                          <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 capitalize">
                            {row.role.replace("_", " ")}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                              row.status === "paid"
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {row.status === "paid"
                              ? `Paid${row.paid_date ? ` (${row.paid_date})` : ""}`
                              : "Pending"}
                          </span>
                        </div>

                        <p className="text-xs text-slate-600">
                          {row.salary_type === "per_class"
                            ? `Per-Class: ₹${row.per_class_rate.toLocaleString("en-IN")}/class × ${row.classes_taken_total} classes`
                            : `Fixed: ₹${row.monthly_salary.toLocaleString("en-IN")}/mo • ₹${row.per_day_rate.toLocaleString("en-IN")}/day (${row.days_in_month} days) • Free Leaves: ${row.free_paid_leaves_per_month}`}
                        </p>

                        <div className="flex flex-wrap gap-2 text-[11px] font-semibold text-slate-600">
                          <span>
                            Attendance: {row.present_days}P • {row.half_days}HD •{" "}
                            {row.paid_leave_days}PL • {row.absent_days}A
                          </span>
                          <span>• Base: ₹{row.base_salary.toLocaleString("en-IN")}</span>
                          <span className="text-rose-700">
                            • Deduction: -₹{row.deduction_amount.toLocaleString("en-IN")}
                          </span>
                          <span className="text-amber-800">
                            • Advance: -₹{row.advance_paid.toLocaleString("en-IN")}
                          </span>
                          <span className="font-extrabold text-emerald-800">
                            • Net Payable: ₹{row.net_payable.toLocaleString("en-IN")}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openCompModal(row)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                        >
                          <Settings2 className="h-3.5 w-3.5" />
                          <span>Salary Setup</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openPayModal(row)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                        >
                          <IndianRupee className="h-3.5 w-3.5" />
                          <span>{row.status === "paid" ? "Edit Payment" : "Advance / Pay"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => printSalarySlip(instituteName, row)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>Print Slip</span>
                        </button>
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          <span>WhatsApp Slip</span>
                        </a>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Salary Setup Modal */}
      {editingCompStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h4 className="text-base font-extrabold text-[#0F172A]">
              Salary Setup — {editingCompStaff.full_name}
            </h4>
            <div className="mt-4 space-y-3">
              <label className="block text-xs font-bold text-slate-700">
                Salary Type
                <select
                  value={compSalaryType}
                  onChange={(e) => setCompSalaryType(e.target.value as StaffSalaryType)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-[#0F172A]"
                >
                  <option value="fixed_monthly">Fixed Monthly Salary</option>
                  <option value="per_class">Per-Class Rate</option>
                </select>
              </label>

              <label className="block text-xs font-bold text-slate-700">
                Monthly Salary (₹)
                <input
                  type="number"
                  min={0}
                  value={compMonthlySalary}
                  onChange={(e) => setCompMonthlySalary(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-[#0F172A]"
                />
              </label>

              <label className="block text-xs font-bold text-slate-700">
                Per-Class Rate (₹) (optional / for Per-Class mode)
                <input
                  type="number"
                  min={0}
                  value={compPerClassRate}
                  onChange={(e) => setCompPerClassRate(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-[#0F172A]"
                />
              </label>

              <label className="block text-xs font-bold text-slate-700">
                Free Paid Leaves Per Month
                <input
                  type="number"
                  min={0}
                  max={31}
                  value={compFreeLeaves}
                  onChange={(e) => setCompFreeLeaves(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-[#0F172A]"
                />
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingCompStaff(null)}
                className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingComp}
                onClick={() => void handleSaveComp()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {savingComp && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save Setup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Advance / Mark Paid Modal */}
      {editingPayStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h4 className="text-base font-extrabold text-[#0F172A]">
              Payroll Settlement — {editingPayStaff.full_name} ({selectedMonth})
            </h4>
            <div className="mt-4 space-y-3">
              <label className="block text-xs font-bold text-slate-700">
                Advance Paid (₹)
                <input
                  type="number"
                  min={0}
                  value={payAdvance}
                  onChange={(e) => setPayAdvance(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-[#0F172A]"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-bold text-slate-700">
                  Payment Mode
                  <select
                    value={payMode}
                    onChange={(e) => setPayMode(e.target.value as StaffPayrollPaymentMode)}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-[#0F172A]"
                  >
                    <option value="upi">UPI</option>
                    <option value="cash">Cash</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </label>

                <label className="block text-xs font-bold text-slate-700">
                  Payment Date
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-[#0F172A]"
                  />
                </label>
              </div>

              <label className="block text-xs font-bold text-slate-700">
                Notes (optional)
                <input
                  type="text"
                  maxLength={500}
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="e.g., Mid-month advance via GPay"
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-[#0F172A]"
                />
              </label>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPayStaff(null)}
                className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingPay}
                onClick={() => void handleSavePayroll("pending")}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-4 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-60"
              >
                Save Advance Only
              </button>
              <button
                type="button"
                disabled={savingPay}
                onClick={() => void handleSavePayroll("paid")}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {savingPay && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Mark Salary Paid
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
