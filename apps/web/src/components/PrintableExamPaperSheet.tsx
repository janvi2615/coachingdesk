import { createPortal } from "react-dom";
import type { GeneratedPaperItem, PublishedPaperItem } from "../types/api";

export type ExamPrintVersion = "student" | "teacher";

interface PrintableExamPaperSheetProps {
  paper: GeneratedPaperItem | PublishedPaperItem | null;
  instituteName: string;
  version: ExamPrintVersion | null;
}

export function PrintableExamPaperSheet({
  paper,
  instituteName,
  version,
}: PrintableExamPaperSheetProps) {
  if (!paper || !version || typeof document === "undefined") {
    return null;
  }

  const todayLabel = new Date().toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const estimatedMinutes = Math.max(15, paper.questions.length * 3);
  const timeAllowed =
    estimatedMinutes >= 60
      ? `${Math.floor(estimatedMinutes / 60)} Hr${estimatedMinutes % 60 ? ` ${estimatedMinutes % 60} Mins` : ""}`
      : `${estimatedMinutes} Mins`;

  return createPortal(
    <div className="cd-print-exam-sheet hidden bg-white text-slate-900">
      {/* Formal A4 Exam Header */}
      <header className="border-b-2 border-slate-900 pb-3">
        <div className="text-center">
          <p className="text-xs font-extrabold uppercase tracking-[0.18em] text-slate-600">
            {instituteName || "CoachingDesk Institute"}
          </p>
          <h1 className="mt-1 text-xl font-extrabold text-slate-950">{paper.title}</h1>
          {version === "teacher" && (
            <span className="mt-1 inline-block rounded-full border border-indigo-300 bg-indigo-50 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-indigo-800">
              Teacher Copy + Answer Key
            </span>
          )}
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-300 pt-2 text-xs font-semibold text-slate-700">
          <div>
            <span className="font-bold text-slate-900">Class:</span> {paper.class_level}
          </div>
          <div className="text-center">
            <span className="font-bold text-slate-900">Subject:</span> {paper.subject}
          </div>
          <div className="text-right">
            <span className="font-bold text-slate-900">Date:</span> {todayLabel}
          </div>
          <div>
            <span className="font-bold text-slate-900">Topic:</span> {paper.topic}
          </div>
          <div className="text-center">
            <span className="font-bold text-slate-900">Time Allowed:</span> {timeAllowed}
          </div>
          <div className="text-right">
            <span className="font-bold text-slate-900">Max Marks:</span> {paper.total_marks}
          </div>
        </div>
      </header>

      {/* General Instructions */}
      <section className="mt-3 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-700">
        <p className="font-extrabold uppercase tracking-wider text-slate-900">
          General Instructions:
        </p>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          <li>All questions are compulsory unless stated otherwise.</li>
          <li>Marks allotted to each question are indicated in brackets on the right.</li>
          <li>Write neat, legible answers and show all necessary steps for full credit.</li>
        </ul>
      </section>

      {/* Questions Section (Answers & Explanations Hidden) */}
      <section className="mt-4 space-y-4">
        {paper.questions.map((q, idx) => (
          <div key={q.id} className="break-inside-avoid">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <p className="font-semibold text-slate-950">
                <span className="mr-1.5 font-extrabold">Q{idx + 1}.</span>
                {q.prompt}
              </p>
              <span className="shrink-0 text-xs font-bold text-slate-700">
                [{q.marks} {q.marks === 1 ? "Mark" : "Marks"}]
              </span>
            </div>

            {q.question_type === "mcq" && q.options.length > 0 && (
              <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1.5 pl-6 text-xs text-slate-800">
                {q.options.map((opt, optIdx) => (
                  <div key={`${q.id}-opt-${optIdx}`}>
                    <span className="font-bold">({String.fromCharCode(65 + optIdx)})</span> {opt}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </section>

      {/* Teacher Copy: Answer Key & Step-by-Step Solutions on Clean Page Break */}
      {version === "teacher" && (
        <section className="break-before-page mt-6 border-t-2 border-slate-900 pt-4">
          <div className="border-b border-slate-300 pb-2">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
              {instituteName || "CoachingDesk Institute"} • {paper.subject} ({paper.class_level})
            </p>
            <h2 className="text-lg font-extrabold text-slate-950">
              Answer Key &amp; Step-by-Step Solutions
            </h2>
          </div>

          <div className="mt-4 space-y-3">
            {paper.questions.map((q, idx) => (
              <div
                key={`ans-${q.id}`}
                className="break-inside-avoid rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <p className="font-bold text-slate-900">
                    Q{idx + 1}. <span className="text-emerald-800">{q.answer_key}</span>
                  </p>
                  <span className="shrink-0 text-[11px] font-semibold text-slate-500">
                    [{q.marks} {q.marks === 1 ? "Mark" : "Marks"}]
                  </span>
                </div>
                {q.explanation && (
                  <p className="mt-1 text-slate-700">
                    <span className="font-semibold text-slate-900">Solution:</span> {q.explanation}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>,
    document.body,
  );
}
