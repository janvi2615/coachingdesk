import { useEffect, useState, type FormEvent } from "react";
import { BellRing, Loader2, Megaphone, MessageCircle, Plus, Trash2 } from "lucide-react";

import { ConfirmationToast } from "./ConfirmationToast";
import { createNotice, deleteNotice, type OperationsSession } from "../lib/operationsClient";
import { buildNoticeBroadcastMessage } from "../lib/whatsapp";
import type { BatchItem, NoticeItem, NoticePriority } from "../types/api";

interface NoticeBoardPanelProps {
  session: OperationsSession;
  instituteName?: string;
  batches: BatchItem[];
  notices: NoticeItem[];
  onNoticeCreated: (notice: NoticeItem) => void;
  onNoticeDeleted: (noticeId: string) => void;
  onError: (msg: string) => void;
}

export const NOTICE_PRIORITY_META: Record<
  NoticePriority,
  { label: string; badgeClass: string; borderClass: string }
> = {
  general: {
    label: "General",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
    borderClass: "border-l-slate-400",
  },
  exam: {
    label: "Exam",
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
    borderClass: "border-l-rose-500",
  },
  holiday: {
    label: "Holiday",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    borderClass: "border-l-emerald-500",
  },
  extra_class: {
    label: "Extra Class",
    badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200",
    borderClass: "border-l-indigo-500",
  },
};

export function NoticeBoardPanel({
  session,
  instituteName,
  batches,
  notices,
  onNoticeCreated,
  onNoticeDeleted,
  onError,
}: NoticeBoardPanelProps) {
  const [showForm, setShowForm] = useState(true);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [batchId, setBatchId] = useState<string>("");
  const [priority, setPriority] = useState<NoticePriority>("general");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!successMsg) return;
    const timer = window.setTimeout(() => setSuccessMsg(null), 4000);
    return () => window.clearTimeout(timer);
  }, [successMsg]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (title.trim().length < 2 || message.trim().length < 2) {
      onError("Notice title and message must be at least 2 characters long.");
      return;
    }
    setSaving(true);
    setSuccessMsg(null);
    try {
      const created = await createNotice(session, {
        title: title.trim(),
        message: message.trim(),
        batch_id: batchId || null,
        priority,
      });
      onNoticeCreated(created);
      setTitle("");
      setMessage("");
      setBatchId("");
      setPriority("general");
      setSuccessMsg("Notice published successfully! It is now visible on student portals.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to publish notice. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(noticeId: string) {
    setDeletingId(noticeId);
    setSuccessMsg(null);
    try {
      await deleteNotice(session, noticeId);
      onNoticeDeleted(noticeId);
      setSuccessMsg("Notice removed successfully.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to delete notice. Please try again.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="space-y-4">
      <ConfirmationToast message={successMsg} onClose={() => setSuccessMsg(null)} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700 shadow-2xs">
            <Megaphone className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-[#0F172A] sm:text-lg">Coaching Notice Board</h2>
            <p className="text-xs text-[#334155]">
              Post holiday, exam, or general announcements that appear prominently on the Student Portal.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-bold text-white transition hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" />
          {showForm ? "Hide Form" : "Post Notice"}
        </button>
      </div>

      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">
          {successMsg}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-3.5 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs sm:p-5"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <label className="block text-xs font-bold text-[#334155] sm:col-span-2">
              Notice Title
              <input
                required
                minLength={2}
                maxLength={160}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Sunday Extra Doubt Class / Diwali Holiday"
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </label>

            <label className="block text-xs font-bold text-[#334155]">
              Target Batch
              <select
                value={batchId}
                onChange={(e) => setBatchId(e.target.value)}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none"
              >
                <option value="">All Batches</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.subject})
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-bold text-[#334155]">
              Category Tag
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as NoticePriority)}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none"
              >
                <option value="general">General</option>
                <option value="exam">Exam</option>
                <option value="holiday">Holiday</option>
                <option value="extra_class">Extra Class</option>
              </select>
            </label>
          </div>

          <label className="block text-xs font-bold text-[#334155]">
            Notice Message
            <textarea
              required
              minLength={2}
              maxLength={2000}
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write detailed information for students and parents..."
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </label>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <BellRing className="h-3.5 w-3.5" />
              )}
              <span>{saving ? "Publishing..." : "Publish Notice"}</span>
            </button>
          </div>
        </form>
      )}

      {notices.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm font-medium text-slate-500">
          No notices published yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {notices.map((notice) => {
            const meta = NOTICE_PRIORITY_META[notice.priority] ?? NOTICE_PRIORITY_META.general;
            return (
              <article
                key={notice.id}
                className={`rounded-2xl border border-slate-200/90 border-l-4 ${meta.borderClass} bg-white p-4 shadow-xs`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold text-slate-700">
                        {notice.batch_name || "All Batches"}
                      </span>
                    </div>
                    <h3 className="mt-2 break-words text-sm font-extrabold text-[#0F172A]">
                      {notice.title}
                    </h3>
                  </div>

                  <button
                    type="button"
                    disabled={deletingId === notice.id}
                    onClick={() => void handleDelete(notice.id)}
                    aria-label={`Delete notice ${notice.title}`}
                    className="inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {deletingId === notice.id ? (
                      <Loader2 className="h-4 w-4 animate-spin text-rose-600" />
                    ) : (
                      <Trash2 className="h-4 w-4" />
                    )}
                  </button>
                </div>

                <p className="mt-2.5 whitespace-pre-line text-xs leading-relaxed text-[#334155]">
                  {notice.message}
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-slate-400">
                    {new Date(notice.created_at).toLocaleDateString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    })}
                    {notice.created_by_name ? ` • ${notice.created_by_name}` : ""}
                  </p>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(
                      buildNoticeBroadcastMessage({
                        instituteName: instituteName || "CoachingDesk",
                        categoryLabel: meta.label,
                        title: notice.title,
                        dateText: new Date(notice.created_at).toLocaleDateString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        }),
                        batchName: notice.batch_name || "",
                        message: notice.message,
                      }),
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-2xs transition hover:bg-emerald-700"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>Share on WhatsApp</span>
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
