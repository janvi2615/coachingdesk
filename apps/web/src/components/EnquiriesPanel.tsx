import { useState, type FormEvent } from "react";
import {
  Calendar,
  Loader2,
  MessageCircle,
  Phone,
  Plus,
  Trash2,
  UserCheck,
  UserPlus,
} from "lucide-react";

import {
  createEnquiry,
  deleteEnquiry,
  updateEnquiry,
  type OperationsSession,
} from "../lib/operationsClient";
import { buildEnquiryFollowUpMessage, buildWhatsAppUrl } from "../lib/whatsapp";
import type { BatchItem, EnquiryItem, EnquiryStatus, StudentItem } from "../types/api";

interface EnquiriesPanelProps {
  session: OperationsSession;
  instituteName: string;
  batches: BatchItem[];
  enquiries: EnquiryItem[];
  students?: StudentItem[];
  onEnquiriesChanged: () => Promise<void> | void;
  onConvertToAdmission: (enquiry: EnquiryItem) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

function normalizePhoneLast10(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function isEnquiryInStudentsList(enquiry: EnquiryItem, students: StudentItem[]): boolean {
  const targetName = enquiry.student_name.trim().toLowerCase();
  const targetPhone = normalizePhoneLast10(enquiry.parent_phone);
  return students.some((stu) => {
    if (targetName && stu.full_name.trim().toLowerCase() === targetName) {
      return true;
    }
    if (targetPhone.length >= 8) {
      const stuPhone = normalizePhoneLast10(stu.phone_e164);
      const stuParentPhone = normalizePhoneLast10(stu.parent_phone_e164);
      if (stuPhone === targetPhone || stuParentPhone === targetPhone) {
        return true;
      }
    }
    return false;
  });
}

const STATUS_META: Record<EnquiryStatus, { label: string; badgeClass: string }> = {
  new: { label: "New", badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  demo_scheduled: {
    label: "Demo Scheduled",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
  },
  follow_up: {
    label: "Follow-Up",
    badgeClass: "bg-sky-50 text-sky-700 border-sky-200",
  },
  converted: {
    label: "Converted",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  lost: {
    label: "Lost",
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
  },
  closed: { label: "Closed", badgeClass: "bg-slate-100 text-slate-600 border-slate-200" },
};

const ACTIVE_FILTER_STATUSES: ReadonlyArray<"all" | EnquiryStatus> = [
  "all",
  "new",
  "demo_scheduled",
  "follow_up",
  "converted",
  "lost",
];

export function EnquiriesPanel({
  session,
  instituteName,
  batches,
  enquiries,
  students = [],
  onEnquiriesChanged,
  onConvertToAdmission,
  onSuccess,
  onError,
}: EnquiriesPanelProps) {
  const [showForm, setShowForm] = useState(false);
  const [studentName, setStudentName] = useState("");
  const [parentPhone, setParentPhone] = useState("");
  const [classLevel, setClassLevel] = useState("");
  const [interestedBatchId, setInterestedBatchId] = useState("");
  const [demoDate, setDemoDate] = useState("");
  const [followUpDate, setFollowUpDate] = useState("");
  const [status, setStatus] = useState<EnquiryStatus>("new");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | EnquiryStatus>("all");

  const filtered = enquiries.filter((e) => statusFilter === "all" || e.status === statusFilter);

  async function handleAddEnquiry(e: FormEvent) {
    e.preventDefault();
    if (studentName.trim().length < 2) {
      onError("Student name must be at least 2 characters long.");
      return;
    }
    setSaving(true);
    try {
      await createEnquiry(session, {
        student_name: studentName.trim(),
        parent_phone: parentPhone.trim(),
        class_level: classLevel.trim(),
        interested_batch_id: interestedBatchId || null,
        target_batch_id: interestedBatchId || null,
        demo_date: demoDate || null,
        follow_up_date: followUpDate || null,
        status,
        notes: notes.trim(),
      });
      setStudentName("");
      setParentPhone("");
      setClassLevel("");
      setInterestedBatchId("");
      setDemoDate("");
      setFollowUpDate("");
      setStatus("new");
      setNotes("");
      setShowForm(false);
      onSuccess("Enquiry added successfully.");
      await onEnquiriesChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to save enquiry.");
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(enquiry: EnquiryItem, nextStatus: EnquiryStatus) {
    setUpdatingId(enquiry.id);
    try {
      await updateEnquiry(session, enquiry.id, { status: nextStatus });
      onSuccess(`Updated ${enquiry.student_name} to ${STATUS_META[nextStatus].label}.`);
      if (nextStatus === "converted" && !isEnquiryInStudentsList(enquiry, students)) {
        onConvertToAdmission(enquiry);
      }
      await onEnquiriesChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to update enquiry status.");
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleDelete(enquiry: EnquiryItem) {
    setDeletingId(enquiry.id);
    try {
      await deleteEnquiry(session, enquiry.id);
      onSuccess(`Removed enquiry for ${enquiry.student_name}.`);
      await onEnquiriesChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to delete enquiry.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {ACTIVE_FILTER_STATUSES.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`min-h-[36px] rounded-xl border px-3 py-1 text-xs font-bold transition ${
                statusFilter === key
                  ? "border-indigo-600 bg-indigo-600 text-white"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {key === "all" ? `All (${enquiries.length})` : STATUS_META[key].label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700"
        >
          <Plus className="h-4 w-4" />
          <span>{showForm ? "Close Form" : "Add Enquiry"}</span>
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={(e) => void handleAddEnquiry(e)}
          className="space-y-3 rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="block text-xs font-bold text-slate-700">
              Student Name *
              <input
                required
                minLength={2}
                maxLength={120}
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                placeholder="e.g., Aarav Sharma"
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#0F172A]"
              />
            </label>

            <label className="block text-xs font-bold text-slate-700">
              Parent Phone
              <input
                type="tel"
                maxLength={24}
                value={parentPhone}
                onChange={(e) => setParentPhone(e.target.value)}
                placeholder="10-digit mobile"
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#0F172A]"
              />
            </label>

            <label className="block text-xs font-bold text-slate-700">
              Class / Target Exam
              <input
                type="text"
                maxLength={80}
                value={classLevel}
                onChange={(e) => setClassLevel(e.target.value)}
                placeholder="e.g., Class 10, Class 12, JEE"
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#0F172A]"
              />
            </label>

            <label className="block text-xs font-bold text-slate-700">
              Target Batch
              <select
                value={interestedBatchId}
                onChange={(e) => setInterestedBatchId(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#0F172A]"
              >
                <option value="">Any / Not decided</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.subject})
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-bold text-slate-700">
              Demo Class Date
              <input
                type="date"
                value={demoDate}
                onChange={(e) => setDemoDate(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#0F172A]"
              />
            </label>

            <label className="block text-xs font-bold text-slate-700">
              Follow-Up Date
              <input
                type="date"
                value={followUpDate}
                onChange={(e) => setFollowUpDate(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#0F172A]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block text-xs font-bold text-slate-700">
              Initial Status
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as EnquiryStatus)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#0F172A]"
              >
                <option value="new">New</option>
                <option value="demo_scheduled">Demo Scheduled</option>
                <option value="follow_up">Follow-Up</option>
              </select>
            </label>

            <label className="block text-xs font-bold text-slate-700 sm:col-span-2">
              Notes
              <input
                type="text"
                maxLength={1000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Walk-in enquiry, asked about evening batch timings..."
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#0F172A]"
              />
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-indigo-600 px-5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{saving ? "Saving..." : "Save Enquiry"}</span>
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center">
          <UserPlus className="mx-auto h-9 w-9 text-slate-300" />
          <p className="mt-2 text-sm font-bold text-[#0F172A]">No enquiries found</p>
          <p className="mt-1 text-xs text-slate-500">
            Track walk-in or phone admission leads and convert them to students in one click.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
          {filtered.map((enq) => {
            const meta = STATUS_META[enq.status] ?? STATUS_META.new;
            const waUrl = buildWhatsAppUrl(
              enq.parent_phone,
              buildEnquiryFollowUpMessage({
                studentName: enq.student_name,
                instituteName,
                batchName: enq.interested_batch_name,
                classLevel: enq.class_level,
                demoDate: enq.demo_date,
              }),
            );
            return (
              <div
                key={enq.id}
                className="flex flex-col justify-between gap-3 p-4 lg:flex-row lg:items-center"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-extrabold text-[#0F172A]">
                      {enq.student_name}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
                    >
                      {meta.label}
                    </span>
                    {enq.class_level && (
                      <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                        {enq.class_level}
                      </span>
                    )}
                    {enq.interested_batch_name && (
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                        {enq.interested_batch_name}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                    {enq.parent_phone && (
                      <span className="inline-flex items-center gap-1">
                        <Phone className="h-3 w-3 text-slate-400" />
                        {enq.parent_phone}
                      </span>
                    )}
                    {enq.demo_date && (
                      <span className="inline-flex items-center gap-1 font-medium text-amber-700">
                        <Calendar className="h-3 w-3 text-amber-500" />
                        Demo: {enq.demo_date}
                      </span>
                    )}
                    {enq.follow_up_date && (
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3 w-3 text-slate-400" />
                        Follow-up: {enq.follow_up_date}
                      </span>
                    )}
                  </div>
                  {enq.notes && <p className="text-xs text-slate-500">{enq.notes}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`Change status for ${enq.student_name}`}
                    disabled={updatingId === enq.id}
                    value={enq.status}
                    onChange={(e) => void handleStatusChange(enq, e.target.value as EnquiryStatus)}
                    className="min-h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-slate-700"
                  >
                    <option value="new">New</option>
                    <option value="demo_scheduled">Demo Scheduled</option>
                    <option value="follow_up">Follow-Up</option>
                    <option value="converted">Converted</option>
                    <option value="lost">Lost</option>
                    {enq.status === "closed" && <option value="closed">Closed</option>}
                  </select>

                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>WhatsApp Follow-up</span>
                  </a>

                  {enq.status !== "converted" ? (
                    <button
                      type="button"
                      onClick={() => onConvertToAdmission(enq)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      <span>Convert to Admission</span>
                    </button>
                  ) : (
                    !isEnquiryInStudentsList(enq, students) && (
                      <button
                        type="button"
                        onClick={() => onConvertToAdmission(enq)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        <span>Add to Students</span>
                      </button>
                    )
                  )}

                  <button
                    type="button"
                    disabled={deletingId === enq.id}
                    onClick={() => void handleDelete(enq)}
                    aria-label={`Delete enquiry ${enq.student_name}`}
                    className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                  >
                    {deletingId === enq.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Trash2 className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
