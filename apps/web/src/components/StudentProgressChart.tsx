import { FileDown, TrendingUp, UserCheck } from "lucide-react";

export interface ProgressTestPoint {
  test_id?: string;
  title: string;
  subject?: string;
  test_date: string;
  marks_obtained: number;
  max_marks: number;
  percentage: number;
  remarks?: string;
}

interface StudentProgressChartProps {
  marks: ProgressTestPoint[];
  attendancePercentage: number | null;
  attendancePresent?: number;
  attendanceTotal?: number;
  onOpenReportCard?: () => void;
  title?: string;
}

export function StudentProgressChart({
  marks,
  attendancePercentage,
  attendancePresent = 0,
  attendanceTotal = 0,
  onOpenReportCard,
  title = "Test Score Trend & Attendance",
}: StudentProgressChartProps) {
  const sorted = [...marks]
    .sort((a, b) => a.test_date.localeCompare(b.test_date))
    .slice(-8);

  const totalObtained = marks.reduce((sum, m) => sum + Number(m.marks_obtained || 0), 0);
  const totalMax = marks.reduce((sum, m) => sum + Number(m.max_marks || 0), 0);
  const overallPct =
    totalMax > 0
      ? Math.round((totalObtained / totalMax) * 100)
      : marks.length > 0
        ? Math.round(marks.reduce((sum, m) => sum + m.percentage, 0) / marks.length)
        : null;

  const width = 560;
  const height = 175;
  const padLeft = 36;
  const padRight = 24;
  const padTop = 22;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const points = sorted.map((m, idx) => {
    const clamped = Math.max(0, Math.min(100, Number(m.percentage || 0)));
    const x =
      sorted.length === 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (sorted.length - 1)) * plotW;
    const y = padTop + plotH - (clamped / 100) * plotH;
    return { x, y, pct: clamped, label: m.title, date: m.test_date };
  });

  const polylinePoints = points.map((p) => `${p.x},${p.y}`).join(" ");
  const areaPoints =
    points.length > 0
      ? `${points[0].x},${padTop + plotH} ${polylinePoints} ${points[points.length - 1].x},${padTop + plotH}`
      : "";

  return (
    <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700">
            <TrendingUp className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-[#0F172A]">{title}</h3>
            <p className="text-[11px] text-slate-500">
              Recent offline exam performance & attendance overview
            </p>
          </div>
        </div>

        {onOpenReportCard && (
          <button
            type="button"
            onClick={onOpenReportCard}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700"
          >
            <FileDown className="h-3.5 w-3.5" />
            <span>Download Report Card (PDF)</span>
          </button>
        )}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200/80 bg-white p-3.5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Overall Test Score
            </p>
            <p className="mt-1 text-2xl font-black text-indigo-700">
              {overallPct !== null ? `${overallPct}%` : "N/A"}
            </p>
            <p className="text-[11px] text-slate-500">
              {marks.length > 0
                ? `${totalObtained} / ${totalMax} across ${marks.length} exam(s)`
                : "No offline exams graded yet"}
            </p>
          </div>

          <div className="border-t border-slate-100 pt-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700">
              <span className="inline-flex items-center gap-1">
                <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                Attendance
              </span>
              <span className="text-emerald-700">
                {attendancePercentage !== null ? `${attendancePercentage}%` : "N/A"}
              </span>
            </div>
            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{
                  width: `${Math.max(0, Math.min(100, attendancePercentage ?? 0))}%`,
                }}
              />
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              {attendanceTotal > 0
                ? `${attendancePresent} / ${attendanceTotal} classes attended`
                : "No attendance records yet"}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/80 bg-white p-3 lg:col-span-2">
          {points.length === 0 ? (
            <div className="flex h-[165px] items-center justify-center text-xs text-slate-500">
              Test score trend will appear once offline exam marks are entered.
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${width} ${height}`}
                className="h-[175px] w-full min-w-[340px]"
                role="img"
                aria-label="Test score percentage trend chart"
              >
                <defs>
                  <linearGradient id="scoreTrendFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="#4f46e5" stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                {[0, 50, 75, 100].map((tick) => {
                  const y = padTop + plotH - (tick / 100) * plotH;
                  return (
                    <g key={tick}>
                      <line
                        x1={padLeft}
                        y1={y}
                        x2={width - padRight}
                        y2={y}
                        stroke="#e2e8f0"
                        strokeDasharray={tick === 0 ? undefined : "3 3"}
                        strokeWidth="1"
                      />
                      <text
                        x={padLeft - 6}
                        y={y + 3}
                        textAnchor="end"
                        fontSize="9.5"
                        fill="#64748b"
                      >
                        {tick}%
                      </text>
                    </g>
                  );
                })}

                {points.length > 1 && (
                  <>
                    <polygon points={areaPoints} fill="url(#scoreTrendFill)" />
                    <polyline
                      fill="none"
                      stroke="#4f46e5"
                      strokeWidth="2.5"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      points={polylinePoints}
                    />
                  </>
                )}

                {points.map((pt, idx) => {
                  const shortLabel =
                    pt.label.length > 10 ? `${pt.label.slice(0, 9)}…` : pt.label;
                  return (
                    <g key={`${pt.date}-${idx}`}>
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r="4.5"
                        fill="#ffffff"
                        stroke="#4f46e5"
                        strokeWidth="2.5"
                      />
                      <text
                        x={pt.x}
                        y={pt.y - 9}
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight="700"
                        fill="#1e1b4b"
                      >
                        {pt.pct}%
                      </text>
                      <text
                        x={pt.x}
                        y={height - 18}
                        textAnchor="middle"
                        fontSize="9.5"
                        fontWeight="600"
                        fill="#475569"
                      >
                        {shortLabel}
                      </text>
                      <text
                        x={pt.x}
                        y={height - 6}
                        textAnchor="middle"
                        fontSize="8.5"
                        fill="#94a3b8"
                      >
                        {pt.date.slice(5)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
