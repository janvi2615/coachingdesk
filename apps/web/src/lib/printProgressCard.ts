/**
 * Monthly Progress Card (PDF) generator combining attendance %, test marks, and batch rank.
 */
import type { TestItem } from "../types/api";

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export interface ProgressCardTestRow {
  title: string;
  subject: string;
  testDate: string;
  marksObtained: number;
  maxMarks: number;
  percentage: number;
  remarks: string;
}

export interface ProgressCardData {
  instituteName: string;
  instituteAddress?: string;
  monthLabel: string;
  studentName: string;
  rollNumber?: string;
  batchName: string;
  attendancePercentage: number | null;
  attendancePresent?: number;
  attendanceTotal?: number;
  batchRank: number | null;
  totalStudentsInBatch: number;
  overallMarksPercentage: number | null;
  tests: ProgressCardTestRow[];
}

export function computeBatchRankForStudent(params: {
  studentId: string;
  tests: TestItem[];
}): {
  batchRank: number | null;
  totalStudentsInBatch: number;
  overallMarksPercentage: number | null;
  studentTests: ProgressCardTestRow[];
} {
  const totalsByStudent = new Map<string, { obtained: number; max: number }>();
  const studentTests: ProgressCardTestRow[] = [];

  for (const test of params.tests) {
    for (const mark of test.marks) {
      const prev = totalsByStudent.get(mark.student_id) ?? { obtained: 0, max: 0 };
      totalsByStudent.set(mark.student_id, {
        obtained: prev.obtained + Number(mark.marks_obtained || 0),
        max: prev.max + Number(test.max_marks || 0),
      });

      if (mark.student_id === params.studentId) {
        const pct =
          test.max_marks > 0 ? Math.round((mark.marks_obtained / test.max_marks) * 100) : 0;
        studentTests.push({
          title: test.title,
          subject: test.subject || "",
          testDate: test.test_date,
          marksObtained: mark.marks_obtained,
          maxMarks: test.max_marks,
          percentage: pct,
          remarks: mark.remarks || "",
        });
      }
    }
  }

  if (totalsByStudent.size === 0 || !totalsByStudent.has(params.studentId)) {
    return {
      batchRank: null,
      totalStudentsInBatch: totalsByStudent.size,
      overallMarksPercentage: null,
      studentTests,
    };
  }

  const ranked = Array.from(totalsByStudent.entries())
    .map(([sid, sums]) => ({
      studentId: sid,
      pct: sums.max > 0 ? (sums.obtained / sums.max) * 100 : 0,
    }))
    .sort((a, b) => b.pct - a.pct);

  const index = ranked.findIndex((item) => item.studentId === params.studentId);
  const myPct = index >= 0 ? Math.round(ranked[index].pct) : null;

  return {
    batchRank: index >= 0 ? index + 1 : null,
    totalStudentsInBatch: ranked.length,
    overallMarksPercentage: myPct,
    studentTests,
  };
}

export function printMonthlyProgressCard(data: ProgressCardData): void {
  const win = window.open("", "_blank", "width=880,height=720");
  if (!win) {
    window.print();
    return;
  }

  const attendanceText =
    typeof data.attendancePercentage === "number" ? `${data.attendancePercentage}%` : "N/A";
  const attendanceSub =
    typeof data.attendanceTotal === "number" && data.attendanceTotal > 0
      ? `${data.attendancePresent ?? 0} / ${data.attendanceTotal} classes attended`
      : "No attendance records yet";
  const rankText =
    data.batchRank !== null && data.totalStudentsInBatch > 0
      ? `#${data.batchRank} of ${data.totalStudentsInBatch}`
      : "—";
  const overallText =
    data.overallMarksPercentage !== null ? `${data.overallMarksPercentage}%` : "N/A";

  const testRowsHtml =
    data.tests.length === 0
      ? `<tr><td colspan="5" style="text-align:center;color:#64748b;padding:18px;">No tests recorded for this period.</td></tr>`
      : data.tests
          .map(
            (t) => `
            <tr>
              <td><strong>${escapeHtml(t.title)}</strong>${t.subject ? `<br><span class="sub">${escapeHtml(t.subject)}</span>` : ""}</td>
              <td>${escapeHtml(t.testDate)}</td>
              <td><strong>${t.marksObtained}</strong> / ${t.maxMarks}</td>
              <td><span class="pct-pill">${t.percentage}%</span></td>
              <td>${escapeHtml(t.remarks || "—")}</td>
            </tr>
          `,
          )
          .join("");

  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Monthly Progress Card - ${escapeHtml(data.studentName)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 24px;
      background: #f8fafc;
    }
    .card {
      max-width: 780px;
      margin: 0 auto;
      background: #ffffff;
      border: 2px solid #0f172a;
      border-radius: 16px;
      padding: 26px 30px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2px solid #e2e8f0;
      padding-bottom: 14px;
    }
    .inst { font-size: 21px; font-weight: 800; margin: 0; }
    .addr { font-size: 12px; color: #475569; margin: 4px 0 0; }
    .badge {
      display: inline-block;
      background: #0284c7;
      color: #fff;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.08em;
      padding: 5px 12px;
      border-radius: 999px;
      text-transform: uppercase;
    }
    .month { font-size: 13px; font-weight: 700; color: #334155; margin-top: 6px; text-align: right; }
    .meta {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      margin-top: 16px;
      padding: 12px 14px;
      background: #f8fafc;
      border-radius: 10px;
      border: 1px solid #e2e8f0;
    }
    .meta-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; font-weight: 700; }
    .meta-val { font-size: 14px; font-weight: 800; color: #0f172a; margin-top: 2px; }
    .kpis {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      margin-top: 16px;
    }
    .kpi {
      border: 1.5px solid #cbd5e1;
      border-radius: 12px;
      padding: 14px;
    }
    .kpi-num { font-size: 24px; font-weight: 900; color: #0f172a; margin-top: 4px; }
    .kpi-sub { font-size: 11px; color: #64748b; margin-top: 2px; }
    .kpi.rank { border-color: #0284c7; background: #f0f9ff; }
    .kpi.rank .kpi-num { color: #0369a1; }
    h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.06em; color: #334155; margin: 22px 0 10px; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th, td { border: 1px solid #e2e8f0; padding: 9px 10px; text-align: left; }
    th { background: #f1f5f9; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #475569; }
    .sub { font-size: 11px; color: #64748b; font-weight: 500; }
    .pct-pill { display: inline-block; background: #ecfdf5; color: #047857; font-weight: 800; padding: 2px 8px; border-radius: 999px; font-size: 11px; }
    .footer {
      margin-top: 28px;
      padding-top: 14px;
      border-top: 1.5px dashed #cbd5e1;
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: #64748b;
    }
    @media print {
      body { background: #fff; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div>
        <h1 class="inst">${escapeHtml(data.instituteName || "CoachingDesk Institute")}</h1>
        <p class="addr">${escapeHtml(data.instituteAddress?.trim() || "Monthly Academic Progress Report")}</p>
      </div>
      <div>
        <span class="badge">Progress Card</span>
        <div class="month">${escapeHtml(data.monthLabel)}</div>
      </div>
    </div>

    <div class="meta">
      <div>
        <div class="meta-label">Student Name</div>
        <div class="meta-val">${escapeHtml(data.studentName)}</div>
      </div>
      <div>
        <div class="meta-label">Roll Number</div>
        <div class="meta-val">${escapeHtml(data.rollNumber || "—")}</div>
      </div>
      <div>
        <div class="meta-label">Batch / Class</div>
        <div class="meta-val">${escapeHtml(data.batchName || "Enrolled Batch")}</div>
      </div>
    </div>

    <div class="kpis">
      <div class="kpi">
        <div class="meta-label">Attendance</div>
        <div class="kpi-num">${escapeHtml(attendanceText)}</div>
        <div class="kpi-sub">${escapeHtml(attendanceSub)}</div>
      </div>
      <div class="kpi">
        <div class="meta-label">Overall Score</div>
        <div class="kpi-num">${escapeHtml(overallText)}</div>
        <div class="kpi-sub">${data.tests.length} test(s) evaluated</div>
      </div>
      <div class="kpi rank">
        <div class="meta-label">Batch Rank</div>
        <div class="kpi-num">${escapeHtml(rankText)}</div>
        <div class="kpi-sub">Based on cumulative test marks</div>
      </div>
    </div>

    <h2>Test Marks &amp; Evaluation</h2>
    <table>
      <thead>
        <tr>
          <th>Test / Subject</th>
          <th>Date</th>
          <th>Score</th>
          <th>Percentage</th>
          <th>Remarks</th>
        </tr>
      </thead>
      <tbody>
        ${testRowsHtml}
      </tbody>
    </table>

    <div class="footer">
      <span>Generated on ${escapeHtml(new Date().toLocaleDateString("en-IN"))}</span>
      <span>Authorized by ${escapeHtml(data.instituteName || "CoachingDesk")}</span>
    </div>
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`);
  win.document.close();
}
