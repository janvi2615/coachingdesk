import { useEffect, useState, type FormEvent } from "react";
import { CalendarDays, Clock, Loader2, Plus, Trash2 } from "lucide-react";

import {
  createTimetableSlot,
  deleteTimetableSlot,
  listTimetableSlots,
  type OperationsSession,
} from "../lib/operationsClient";
import type { BatchItem, DayOfWeek, TimetableSlotItem } from "../types/api";

export const DAYS_OF_WEEK: ReadonlyArray<{ key: DayOfWeek; label: string; short: string }> = [
  { key: "mon", label: "Monday", short: "Mon" },
  { key: "tue", label: "Tuesday", short: "Tue" },
  { key: "wed", label: "Wednesday", short: "Wed" },
  { key: "thu", label: "Thursday", short: "Thu" },
  { key: "fri", label: "Friday", short: "Fri" },
  { key: "sat", label: "Saturday", short: "Sat" },
  { key: "sun", label: "Sunday", short: "Sun" },
];

interface BatchTimetablePanelProps {
  session: OperationsSession;
  batch: BatchItem;
  onChanged?: () => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export function BatchTimetablePanel({
  session,
  batch,
  onChanged,
  onSuccess,
  onError,
}: BatchTimetablePanelProps) {
  const [slots, setSlots] = useState<TimetableSlotItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [dayOfWeek, setDayOfWeek] = useState<DayOfWeek>("mon");
  const [startTime, setStartTime] = useState("16:00");
  const [endTime, setEndTime] = useState("17:30");
  const [subject, setSubject] = useState(batch.subject || "");
  const [teacherName, setTeacherName] = useState(batch.teacher_name || "");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    setSubject(batch.subject || "");
    setTeacherName(batch.teacher_name || "");
  }, [batch.id, batch.subject, batch.teacher_name]);

  async function loadSlots() {
    setLoading(true);
    try {
      const rows = await listTimetableSlots(session, { batchId: batch.id });
      setSlots(rows);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not load timetable.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSlots();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batch.id]);

  async function handleAddSlot(e: FormEvent) {
    e.preventDefault();
    if (endTime <= startTime) {
      onError("End time must be after start time.");
      return;
    }
    setSaving(true);
    try {
      await createTimetableSlot(session, batch.id, {
        day_of_week: dayOfWeek,
        start_time: startTime,
        end_time: endTime,
        subject: subject.trim() || batch.subject,
        teacher_name: teacherName.trim() || batch.teacher_name,
      });
      onSuccess("Class slot added to weekly timetable.");
      await loadSlots();
      onChanged?.();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to add timetable slot.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(slotId: string) {
    setDeletingId(slotId);
    try {
      await deleteTimetableSlot(session, slotId);
      onSuccess("Timetable slot removed.");
      await loadSlots();
      onChanged?.();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to delete slot.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => void handleAddSlot(e)}
        className="space-y-3 rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4"
      >
        <div className="flex items-center gap-2 text-xs font-extrabold text-[#0F172A]">
          <CalendarDays className="h-4 w-4 text-indigo-600" />
          <span>Add Weekly Class Slot for {batch.name}</span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="block text-xs font-bold text-slate-700">
            Day
            <select
              value={dayOfWeek}
              onChange={(e) => setDayOfWeek(e.target.value as DayOfWeek)}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#0F172A]"
            >
              {DAYS_OF_WEEK.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-bold text-slate-700">
            Start Time
            <input
              type="time"
              required
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#0F172A]"
            />
          </label>

          <label className="block text-xs font-bold text-slate-700">
            End Time
            <input
              type="time"
              required
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#0F172A]"
            />
          </label>

          <label className="block text-xs font-bold text-slate-700">
            Subject
            <input
              type="text"
              maxLength={80}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={batch.subject || "Subject"}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#0F172A]"
            />
          </label>

          <label className="block text-xs font-bold text-slate-700">
            Teacher Name
            <input
              type="text"
              maxLength={120}
              value={teacherName}
              onChange={(e) => setTeacherName(e.target.value)}
              placeholder={batch.teacher_name || "Teacher"}
              className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-[#0F172A]"
            />
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            <span>{saving ? "Adding..." : "Add Slot"}</span>
          </button>
        </div>
      </form>

      {loading ? (
        <div className="flex items-center justify-center py-8 text-xs text-slate-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          Loading weekly timetable...
        </div>
      ) : slots.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center">
          <Clock className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-2 text-sm font-bold text-[#0F172A]">No weekly slots added yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Add class timings above so students and teachers see them in Today&apos;s Classes.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {DAYS_OF_WEEK.map((day) => {
            const daySlots = slots.filter((s) => s.day_of_week === day.key);
            if (daySlots.length === 0) return null;
            return (
              <div
                key={day.key}
                className="rounded-2xl border border-slate-200 bg-white p-3.5"
              >
                <p className="text-xs font-extrabold uppercase tracking-wider text-indigo-700">
                  {day.label}
                </p>
                <div className="mt-2 space-y-2">
                  {daySlots.map((slot) => (
                    <div
                      key={slot.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-[#0F172A]">
                          {slot.start_time} – {slot.end_time}
                          {slot.subject ? ` • ${slot.subject}` : ""}
                        </p>
                        {slot.teacher_name && (
                          <p className="text-[11px] text-slate-500">
                            Teacher: {slot.teacher_name}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={deletingId === slot.id}
                        onClick={() => void handleDelete(slot.id)}
                        aria-label={`Delete ${day.label} ${slot.start_time} slot`}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        {deletingId === slot.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
