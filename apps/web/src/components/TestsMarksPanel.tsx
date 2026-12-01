import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Award, Loader2, Plus } from "lucide-react";

import { ConfirmationToast } from "./ConfirmationToast";
import { createBatchTest, getBatchAttendance, listBatchTests, type OperationsSession } from "../lib/operationsClient";
import { enqueueOfflineAction, isLikelyOfflineError } from "../lib/offlineSync";
import type { AttendanceEntryItem, BatchItem, TestItem, TestMarkItem } from "../types/api";

interface TestsMarksPanelProps {
  session: OperationsSession;
  batches: BatchItem[];
  onError: (msg: string) => void;
}

export function TestsMarksPanel({ session, batches, onError }: TestsMarksPanelProps) {
  const [selectedBatchId, setSelectedBatchId] = useState<string>(() => batches[0]?.id || "");
  const [students, setStudents] = useState<AttendanceEntryItem[]>([]);
  const [tests, setTests] = useState<TestItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [testTitle, setTestTitle] = useState("");
  const [testSubject, setTestSubject] = useState("");
  const [maxMarks, setMaxMarks] = useState<string>("50");
  const [testDate, setTestDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [marksDraft, setMarksDraft] = useState<Record<string, string>>({});
  const [remarksDraft, setRemarksDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!successMsg) return;
    const timer = window.setTimeout(() => setSuccessMsg(null), 4000);
    return () => window.clearTimeout(timer);
  }, [successMsg]);

  const activeBatch = batches.find((b) => b.id === selectedBatchId);

  useEffect(() => {
    if (!selectedBatchId && batches[0]?.id) {
      setSelectedBatchId(batches[0].id);
      setTestSubject(batches[0].subject || "");
    }
  }, [batches, selectedBatchId]);

  const loadBatchData = useCallback(
    async (batchId: string) => {
      if (!batchId) {
        setStudents([]);
        setTests([]);
        return;
      }
      setLoading(true);
      const today = new Date().toISOString().slice(0, 10);
      try {
        const [attRes, testRows] = await Promise.all([
          getBatchAttendance(session, batchId, today),
          listBatchTests(session, batchId),
        ]);
        setStudents(attRes.entries);
        setTests(testRows);
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to load tests and marks. Please try again.");
      } finally {
        setLoading(false);
      }
    },
    [onError, session],
  );

  useEffect(() => {
    void loadBatchData(selectedBatchId);
  }, [loadBatchData, selectedBatchId]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedBatchId) {
      onError("Please select a batch first.");
      return;
    }
    const maxVal = Number(maxMarks);
    if (!Number.isFinite(maxVal) || maxVal <= 0) {
      onError("Maximum marks must be greater than 0.");
      return;
    }
    const entries = students
      .filter((stu) => (marksDraft[stu.student_id] ?? "").trim() !== "")
      .map((stu) => ({
        student_id: stu.student_id,
        marks_obtained: Number(marksDraft[stu.student_id]),
        remarks: (remarksDraft[stu.student_id] ?? "").trim(),
      }));

    if (entries.length === 0) {
      onError("Please enter marks for at least one student.");
      return;
    }
    if (entries.some((entry) => Number.isNaN(entry.marks_obtained) || entry.marks_obtained < 0 || entry.marks_obtained > maxVal)) {
      onError(`Marks must be between 0 and ${maxVal}.`);
      return;
    }

    setSaving(true);
    setSuccessMsg(null);
    try {
      const created = await createBatchTest(session, selectedBatchId, {
        title: testTitle.trim(),
        subject: testSubject.trim() || activeBatch?.subject || "",
        test_date: testDate,
        max_marks: maxVal,
        entries,
      });
      setTests((prev) => [created, ...prev]);
      setTestTitle("");
      setMarksDraft({});
      setRemarksDraft({});
      setSuccessMsg("Test marks saved successfully! Students can now view their scores.");
    } catch (err) {
      if (isLikelyOfflineError(err)) {
        enqueueOfflineAction({
          kind: "test_marks",
          instituteId: session.instituteId,
          batchId: selectedBatchId,
          payload: {
            title: testTitle.trim(),
            subject: testSubject.trim() || activeBatch?.subject || "",
            test_date: testDate,
            max_marks: maxVal,
            entries,
          },
        });
        setTestTitle("");
        setMarksDraft({});
        setRemarksDraft({});
        setSuccessMsg("Saved offline! Test marks will auto-sync when back online.");
      } else {
        onError(err instanceof Error ? err.message : "Failed to save test marks. Please try again.");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4">
      <ConfirmationToast message={successMsg} onClose={() => setSuccessMsg(null)} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700 shadow-2xs">
            <Award className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-[#0F172A] sm:text-lg">Tests &amp; Marks</h2>
            <p className="text-xs text-[#334155]">
              Select a batch to record new test scores for all students in one click.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select batch for tests"
            value={selectedBatchId}
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedBatchId(nextId);
              const nextBatch = batches.find((b) => b.id === nextId);
              setTestSubject(nextBatch?.subject ?? "");
            }}
            className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-[#0F172A] sm:w-auto"
          >
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.subject})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-indigo-700 sm:w-auto"
          >
            <Plus className="h-4 w-4" />
            {showForm ? "Hide Form" : "New Test"}
          </button>
        </div>
      </div>

      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">
          {successMsg}
        </div>
      )}

      {batches.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm font-medium text-slate-500">
          Create a batch first to record tests and student scores.
        </div>
      ) : (
        <>
          {showForm && (
            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs sm:p-5"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="block text-xs font-bold text-[#334155]">
                  Test Name
                  <input
                    required
                    minLength={2}
                    value={testTitle}
                    onChange={(e) => setTestTitle(e.target.value)}
                    placeholder="e.g. Unit Test 2 - Optics"
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />
                </label>

                <label className="block text-xs font-bold text-[#334155]">
                  Subject
                  <input
                    value={testSubject}
                    onChange={(e) => setTestSubject(e.target.value)}
                    placeholder={activeBatch?.subject || "e.g. Physics"}
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />
                </label>

                <label className="block text-xs font-bold text-[#334155]">
                  Max Marks
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    required
                    value={maxMarks}
                    onChange={(e) => setMaxMarks(e.target.value)}
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />
                </label>

                <label className="block text-xs font-bold text-[#334155]">
                  Test Date
                  <input
                    type="date"
                    required
                    value={testDate}
                    onChange={(e) => setTestDate(e.target.value)}
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />
                </label>
              </div>

              {loading ? (
                <p className="text-xs text-slate-500">Loading enrolled students...</p>
              ) : students.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                  No students enrolled in this batch yet.
                </p>
              ) : (
                <div className="space-y-2.5 md:space-y-0 md:divide-y md:divide-slate-200/70 md:rounded-xl md:border md:border-slate-200 md:bg-slate-50/40">
                  {students.map((stu) => (
                    <div
                      key={stu.student_id}
                      className="grid grid-cols-1 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3 md:grid-cols-12 md:rounded-none md:border-0 md:bg-transparent md:px-3.5 md:py-2.5"
                    >
                      <div className="md:col-span-5">
                        <p className="text-sm font-bold text-[#0F172A]">{stu.full_name}</p>
                        <p className="text-xs text-slate-500">{stu.roll_number || "No Roll"}</p>
                      </div>
                      <div className="md:col-span-3">
                        <input
                          type="number"
                          min={0}
                          max={Number(maxMarks) || 1000}
                          step="0.5"
                          placeholder={`Marks / ${maxMarks}`}
                          value={marksDraft[stu.student_id] ?? ""}
                          onChange={(e) =>
                            setMarksDraft((prev) => ({
                              ...prev,
                              [stu.student_id]: e.target.value,
                            }))
                          }
                          className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-[#0F172A]"
                        />
                      </div>
                      <div className="md:col-span-4">
                        <input
                          type="text"
                          placeholder="Teacher Remark (Optional)"
                          value={remarksDraft[stu.student_id] ?? ""}
                          onChange={(e) =>
                            setRemarksDraft((prev) => ({
                              ...prev,
                              [stu.student_id]: e.target.value,
                            }))
                          }
                          className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-[#0F172A]"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving || students.length === 0}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{saving ? "Saving..." : "Save Test Marks"}</span>
                </button>
              </div>
            </form>
          )}

          {tests.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm font-medium text-slate-500">
              No test records found for this batch yet.
            </div>
          ) : (
            <div className="space-y-3">
              {tests.map((test) => (
                <article
                  key={test.id}
                  className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="break-words text-sm font-bold text-[#0F172A]">
                          {test.title}
                        </h3>
                        {test.subject && (
                          <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                            {test.subject}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        Date: {test.test_date} • Max Marks: {test.max_marks}
                      </p>
                    </div>
                    <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700">
                      {test.marks.length} Graded
                    </span>
                  </div>

                  <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {test.marks.map((m: TestMarkItem) => {
                      const pct =
                        test.max_marks > 0 ? Math.round((m.marks_obtained / test.max_marks) * 100) : 0;
                      return (
                        <div
                          key={m.student_id}
                          className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-bold text-[#0F172A]">
                              {m.student_name}
                            </span>
                            <span className="shrink-0 text-xs font-extrabold text-indigo-700">
                              {m.marks_obtained}/{test.max_marks} ({pct}%)
                            </span>
                          </div>
                          {m.remarks && (
                            <p className="mt-1 text-[11px] text-slate-500">{m.remarks}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
