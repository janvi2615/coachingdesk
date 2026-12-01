import type {
  GeneratedPaperItem,
  PublishedPaperItem,
  QuestionTypeChoice,
  StudentPracticePaperItem,
} from "../types/api";

const TYPE_LABELS: Record<QuestionTypeChoice, string> = {
  mcq: "MCQ Objective",
  short_answer: "Short Answer",
  long_answer: "Long Answer",
  mixed: "Mixed Pattern",
};

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export type PrintPaperMode = "combined" | "paper_only" | "answer_key_only";

/**
 * Open a clean print preview window so teachers/students can print or "Save as PDF".
 * Supports separate Question Paper PDF, Answer Key & Solutions PDF, or Combined mode.
 */
export function printPracticePaper(params: {
  paper: GeneratedPaperItem | PublishedPaperItem | StudentPracticePaperItem;
  instituteName: string;
  includeAnswerKey?: boolean;
  mode?: PrintPaperMode;
}): void {
  const { paper, instituteName, includeAnswerKey = false, mode } = params;
  const studentPaper = paper as StudentPracticePaperItem;
  const keyAllowed =
    studentPaper.answer_key_visible !== false && !studentPaper.is_locked;
  const resolvedMode: PrintPaperMode = !keyAllowed
    ? "paper_only"
    : (mode ?? (includeAnswerKey ? "combined" : "paper_only"));
  const showQuestions = resolvedMode !== "answer_key_only";
  const showAnswerKey =
    keyAllowed && (resolvedMode === "combined" || resolvedMode === "answer_key_only");

  const win = window.open("", "_blank", "width=900,height=700");
  if (!win) {
    window.print();
    return;
  }

  const questionsHtml = showQuestions
    ? paper.questions
        .map((q, idx) => {
          const optionsHtml =
            q.question_type === "mcq" && q.options.length > 0
              ? `<div class="options">${q.options
                  .map(
                    (opt, oIdx) =>
                      `<div class="option"><span>(${String.fromCharCode(65 + oIdx)})</span> ${escapeHtml(opt)}</div>`,
                  )
                  .join("")}</div>`
              : `<div class="answer-space">${
                  q.question_type === "long_answer"
                    ? "Space for detailed answer"
                    : "Space for short answer"
                }</div>`;

          return `
        <div class="question">
          <div class="q-head">
            <span class="q-num">Q${idx + 1}.</span>
            <span class="q-text">${escapeHtml(q.prompt)}</span>
            <span class="q-marks">[${q.marks} ${q.marks === 1 ? "Mark" : "Marks"}]</span>
          </div>
          ${optionsHtml}
        </div>
      `;
        })
        .join("")
    : "";

  const answerKeyHtml = showAnswerKey
    ? `
      <div class="answer-section${resolvedMode === "answer_key_only" ? " standalone-key" : ""}">
        <h2>Answer Key &amp; Step-by-Step Solutions</h2>
        ${paper.questions
          .map(
            (q, idx) => `
            <div class="ans-item">
              <div class="ans-head"><strong>Q${idx + 1}.</strong> <span class="ans-meta">[${q.marks} ${q.marks === 1 ? "Mark" : "Marks"}]</span> ${escapeHtml(q.answer_key)}</div>
              ${q.explanation ? `<div class="ans-exp">Solution: ${escapeHtml(q.explanation)}</div>` : ""}
            </div>
          `,
          )
          .join("")}
      </div>
    `
    : "";

  const docSubtitle =
    resolvedMode === "answer_key_only"
      ? `${paper.title} — Answer Key & Solutions`
      : paper.title;

  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(docSubtitle)}</title>
  <style>
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #0f172a; margin: 28px 36px; line-height: 1.5; }
    .header { border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 18px; }
    .inst { font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; color: #475569; font-weight: 700; }
    h1 { font-size: 20px; margin: 4px 0 6px; }
    .meta { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: #334155; }
    .question { margin-bottom: 16px; page-break-inside: avoid; }
    .q-head { display: flex; gap: 8px; align-items: baseline; }
    .q-num { font-weight: 700; }
    .q-text { flex: 1; font-weight: 600; }
    .q-marks { font-size: 12px; color: #475569; font-weight: 600; white-space: nowrap; }
    .options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 16px; margin: 8px 0 0 24px; font-size: 14px; }
    .option span { font-weight: 600; }
    .answer-space { margin: 8px 0 0 24px; border: 1px dashed #cbd5e1; border-radius: 6px; padding: 14px; font-size: 11px; color: #94a3b8; }
    .answer-section { margin-top: 28px; padding-top: 16px; border-top: 2px dashed #94a3b8; page-break-before: auto; }
    .answer-section.standalone-key { margin-top: 0; padding-top: 0; border-top: none; }
    .answer-section h2 { font-size: 16px; margin: 0 0 12px; }
    .ans-item { margin-bottom: 12px; font-size: 13px; page-break-inside: avoid; }
    .ans-meta { color: #64748b; font-size: 11px; margin-right: 4px; }
    .ans-exp { color: #475569; margin-top: 3px; }
    @media print { body { margin: 16px; } }
  </style>
</head>
<body>
  <div class="header">
    <div class="inst">${escapeHtml(instituteName || "CoachingDesk Practice Paper")}</div>
    <h1>${escapeHtml(docSubtitle)}</h1>
    <div class="meta">
      <span><strong>Class:</strong> ${escapeHtml(paper.class_level)}</span>
      <span><strong>Subject:</strong> ${escapeHtml(paper.subject)}</span>
      <span><strong>Topic:</strong> ${escapeHtml(paper.topic)}</span>
      <span><strong>Pattern:</strong> ${escapeHtml(TYPE_LABELS[paper.question_type])}</span>
      <span><strong>Total Marks:</strong> ${paper.total_marks}</span>
    </div>
  </div>
  ${questionsHtml}
  ${answerKeyHtml}
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`);
  win.document.close();
}
