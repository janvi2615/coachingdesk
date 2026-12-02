import { CalendarClock, Clock } from "lucide-react";

import type { DayOfWeek, TimetableSlotItem } from "../types/api";

const JS_DAY_TO_KEY: Record<number, { key: DayOfWeek; label: string }> = {
  0: { key: "sun", label: "Sunday" },
  1: { key: "mon", label: "Monday" },
  2: { key: "tue", label: "Tuesday" },
  3: { key: "wed", label: "Wednesday" },
  4: { key: "thu", label: "Thursday" },
  5: { key: "fri", label: "Friday" },
  6: { key: "sat", label: "Saturday" },
};

interface TodaysClassesCardProps {
  slots: TimetableSlotItem[];
  emptyHint?: string;
}

export function TodaysClassesCard({
  slots,
  emptyHint = "No classes scheduled for today.",
}: TodaysClassesCardProps) {
  const todayInfo = JS_DAY_TO_KEY[new Date().getDay()] ?? { key: "mon", label: "Monday" };
  const todaysSlots = slots
    .filter((s) => s.day_of_week === todayInfo.key)
    .sort((a, b) => a.start_time.localeCompare(b.start_time));

  return (
    <section className="rounded-2xl border border-indigo-200/80 bg-gradient-to-r from-indigo-50/90 via-white to-sky-50/70 p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600 text-white">
            <CalendarClock className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-extrabold text-[#0F172A]">Today&apos;s Classes</h2>
            <p className="text-[11px] font-medium text-slate-500">{todayInfo.label} Schedule</p>
          </div>
        </div>
        <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-bold text-indigo-800">
          {todaysSlots.length} {todaysSlots.length === 1 ? "class" : "classes"}
        </span>
      </div>

      {todaysSlots.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500">{emptyHint}</p>
      ) : (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {todaysSlots.map((slot) => (
            <div
              key={slot.id}
              className="flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5"
            >
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" />
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-[#0F172A]">
                  {slot.start_time} – {slot.end_time}
                </p>
                <p className="truncate text-xs font-semibold text-indigo-700">
                  {slot.batch_name}
                  {slot.subject ? ` • ${slot.subject}` : ""}
                </p>
                {slot.teacher_name && (
                  <p className="truncate text-[11px] text-slate-500">{slot.teacher_name}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
