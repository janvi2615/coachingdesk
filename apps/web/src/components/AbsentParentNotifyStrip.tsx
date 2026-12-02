import { MessageCircle } from "lucide-react";
import {
  buildAbsentParentAlertMessage,
  buildWhatsAppUrl,
  sanitizeWhatsAppPhone,
} from "../lib/whatsapp";

export interface AbsentStudentAlertItem {
  studentId: string;
  studentName: string;
  phone?: string;
}

interface AbsentParentNotifyStripProps {
  absentStudents: AbsentStudentAlertItem[];
  date: string;
  batchName: string;
  instituteName: string;
}

export function AbsentParentNotifyStrip({
  absentStudents,
  date,
  batchName,
  instituteName,
}: AbsentParentNotifyStripProps) {
  if (absentStudents.length === 0) return null;

  return (
    <div
      aria-label="Absent Students — Notify Parents"
      className="mt-3 rounded-2xl border border-rose-200 bg-rose-50/70 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-extrabold uppercase tracking-wider text-rose-900">
          Absent Students — Notify Parents ({absentStudents.length})
        </p>
        <span className="text-[11px] font-medium text-rose-700">
          1-tap WhatsApp alert for {date}
        </span>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {absentStudents.map((stu) => {
          const sanitized = sanitizeWhatsAppPhone(stu.phone || "");
          if (!sanitized) {
            return (
              <div
                key={stu.studentId}
                className="inline-flex items-center gap-2 rounded-xl border border-rose-200/80 bg-white px-3 py-1.5 text-xs"
              >
                <span className="font-bold text-slate-800">{stu.studentName}</span>
                <span className="text-[11px] text-slate-400">No phone saved</span>
              </div>
            );
          }

          const waUrl = buildWhatsAppUrl(
            stu.phone || "",
            buildAbsentParentAlertMessage({
              studentName: stu.studentName,
              date,
              batchName,
              instituteName,
            }),
          );

          return (
            <div
              key={stu.studentId}
              className="inline-flex items-center gap-2 rounded-xl border border-rose-200/80 bg-white px-3 py-1.5 text-xs shadow-2xs"
            >
              <span className="font-bold text-[#0F172A]">{stu.studentName}</span>
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-emerald-700"
              >
                <MessageCircle className="h-3 w-3" />
                WhatsApp Parent
              </a>
            </div>
          );
        })}
      </div>
    </div>
  );
}
