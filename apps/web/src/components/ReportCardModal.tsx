import { useState } from "react";
import { Printer, X } from "lucide-react";

import type { ProgressTestPoint } from "./StudentProgressChart";

interface ReportCardModalProps {
  open: boolean;
  onClose: () => void;
  instituteName: string;
  instituteAddress?: string;
  studentName: string;
  rollNumber?: string;
  studentId?: string;
  batchName: string;
  attendancePercentage: number | null;
  attendancePresent?: number;
  attendanceTotal?: number;
  marks: ProgressTestPoint[];
  initialRemarks?: string;
  allowEditRemarks?: boolean;
}

function computeGrade(pct: number | null): string {
  if (pct === null) return "N/A";
  if (pct >= 90) return "A+";
  if (pct >= 80) return "A";
  if (pct >= 70) return "B+";
  if (pct >= 60) return "B";
  if (pct >= 50) return "C";
  if (pct >= 35) return "D";
  return "Needs Improvement";
}

function buildDefaultRemarks(pct: number | null, attPct: number | null): string {
  if (pct === null) {
    return "Regular class participation encouraged. Upcoming test scores will reflect progress.";
  }
  if (pct >= 85 && (attPct === null || attPct >= 80)) {
    return "Excellent academic performance and consistent attendance. Keep up the great work!";
  }
  if (pct >= 65) {
    return "Good steady progress. Focus on revising weak topics and practicing timed mock papers.";
  }
  return "Needs extra practice and regular doubt-clearing sessions to strengthen core concepts.";
}

export function ReportCardModal({
  open,
  onClose,
  instituteName,
  instituteAddress,
  studentName,
  rollNumber,
  studentId,
  batchName,
  attendancePercentage,
  attendancePresent = 0,
  attendanceTotal = 0,
  marks,
  initialRemarks,
  allowEditRemarks = false,
}: ReportCardModalProps) {
  const totalObtained = marks.reduce((sum, m) => sum + Number(m.marks_obtained || 0), 0);
  const totalMax = marks.reduce((sum, m) => sum + Number(m.max_marks || 0), 0);
  const overallPct =
    totalMax > 0
      ? Math.round((totalObtained / totalMax) * 100)
      : marks.length > 0
        ? Math.round(marks.reduce((sum, m) => sum + m.percentage, 0) / marks.length)
        : null;
  const grade = computeGrade(overallPct);

  const [teacherRemarks, setTeacherRemarks] = useState(
    () => initialRemarks || buildDefaultRemarks(overallPct, attendancePercentage),
  );

  if (!open) return null;

  const sortedMarks = [...marks].sort((a, b) => a.test_date.localeCompare(b.test_date));
  const rollOrId = rollNumber?.trim() || (studentId ? studentId.slice(0, 8).toUpperCase() : "—");
  const generatedOn = new Date().toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-xs sm:p-6">
      <style>{`
        @media print {
          @page { size: A4 portrait; margin: 12mm; }
          body * { visibility: hidden !important; }
          #report-card-print-area,
          #report-card-print-area * {
            visibility: visible !important;
          }
          #report-card-print-area {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            max-width: none !important;
            margin: 0 !important;
            padding: 12mm !important;
            background: #ffffff !important;
            box-shadow: none !important;
            border-radius: 0 !important;
          }
          .no-print { display: none !important; }
        }
      `}</style>

      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="no-print flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-extrabold text-[#0F172A]">
              Branded A4 Progress Report Card
            </h2>
            <p className="text-xs text-slate-500">
              Click Print / Save PDF to download an A4 copy
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print / Save PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close report card modal"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto bg-slate-100 p-4 sm:p-6">
          <div
            id="report-card-print-area"
            className="mx-auto max-w-[760px] rounded-2xl border-2 border-slate-900 bg-white p-6 shadow-sm sm:p-8"
          >
            <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-200 pb-4">
              <div>
                <h1 className="text-xl font-black tracking-tight text-slate-900">
                  {instituteName || "CoachingDesk Institute"}
                </h1>
                <p className="mt-0.5 text-xs text-slate-500">
                  {instituteAddress?.trim() || "Official Student Academic Progress Report"}
                </p>
              </div>
              <div className="text-right">
                <span className="inline-block rounded-full bg-indigo-600 px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-white">
                  Progress Report Card
                </span>
                <p className="mt-1.5 text-xs font-semibold text-slate-600">
                  Issued: {generatedOn}
                </p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Student Name
                </p>
                <p className="mt-0.5 text-sm font-extrabold text-slate-900">{studentName}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Batch
                </p>
                <p className="mt-0.5 text-sm font-bold text-slate-800">{batchName || "—"}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Roll / ID
                </p>
                <p className="mt-0.5 text-sm font-bold text-slate-800">{rollOrId}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Attendance
                </p>
                <p className="mt-0.5 text-sm font-extrabold text-emerald-700">
                  {attendancePercentage !== null ? `${attendancePercentage}%` : "N/A"}
                  {attendanceTotal > 0 && (
                    <span className="ml-1 text-[10px] font-semibold text-slate-500">
                      ({attendancePresent}/{attendanceTotal})
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-slate-200 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Total Marks
                </p>
                <p className="mt-1 text-lg font-black text-slate-900">
                  {totalMax > 0 ? `${totalObtained} / ${totalMax}` : "—"}
                </p>
              </div>
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-700">
                  Overall Percentage
                </p>
                <p className="mt-1 text-lg font-black text-indigo-800">
                  {overallPct !== null ? `${overallPct}%` : "N/A"}
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                  Grade
                </p>
                <p className="mt-1 text-lg font-black text-emerald-800">{grade}</p>
              </div>
            </div>

            <div className="mt-5">
              <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wider text-slate-600">
                Exam-wise Marks Breakdown
              </h3>
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 text-left text-[10px] font-bold uppercase tracking-wider text-slate-600">
                    <th className="border border-slate-200 px-3 py-2">Exam / Subject</th>
                    <th className="border border-slate-200 px-3 py-2">Date</th>
                    <th className="border border-slate-200 px-3 py-2">Marks</th>
                    <th className="border border-slate-200 px-3 py-2">%</th>
                    <th className="border border-slate-200 px-3 py-2">Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedMarks.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="border border-slate-200 px-3 py-5 text-center text-slate-500"
                      >
                        No offline exam scores recorded yet.
                      </td>
                    </tr>
                  ) : (
                    sortedMarks.map((m, idx) => (
                      <tr key={`${m.title}-${m.test_date}-${idx}`}>
                        <td className="border border-slate-200 px-3 py-2">
                          <span className="font-bold text-slate-900">{m.title}</span>
                          {m.subject && (
                            <span className="block text-[10px] text-slate-500">{m.subject}</span>
                          )}
                        </td>
                        <td className="border border-slate-200 px-3 py-2 text-slate-700">
                          {m.test_date}
                        </td>
                        <td className="border border-slate-200 px-3 py-2 font-bold text-slate-900">
                          {m.marks_obtained} / {m.max_marks}
                        </td>
                        <td className="border border-slate-200 px-3 py-2 font-extrabold text-indigo-700">
                          {m.percentage}%
                        </td>
                        <td className="border border-slate-200 px-3 py-2 text-slate-600">
                          {m.remarks || "—"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Teacher Remarks
              </p>
              {allowEditRemarks ? (
                <>
                  <textarea
                    rows={2}
                    value={teacherRemarks}
                    onChange={(e) => setTeacherRemarks(e.target.value)}
                    className="no-print mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  />
                  <p className="hidden text-xs font-medium text-slate-800 print:block">
                    {teacherRemarks}
                  </p>
                </>
              ) : (
                <p className="mt-1 text-xs font-medium text-slate-800">{teacherRemarks}</p>
              )}
            </div>

            <div className="mt-7 flex items-end justify-between border-t border-dashed border-slate-300 pt-4 text-[11px] text-slate-500">
              <span>Generated via CoachingDesk</span>
              <div className="text-right">
                <div className="mb-1 h-6 w-36 border-b border-slate-400" />
                <span className="font-semibold text-slate-700">Authorised Signatory</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
