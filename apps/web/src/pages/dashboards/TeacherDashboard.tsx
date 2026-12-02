import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Award,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  IndianRupee,
  KeyRound,
  Loader2,
  Lock,
  Megaphone,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  Send,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";

import { BatchTimetablePanel } from "../../components/BatchTimetablePanel";
import { ConfirmationToast } from "../../components/ConfirmationToast";
import { NoticeBoardPanel } from "../../components/NoticeBoardPanel";
import { PortalMaintenanceScreen } from "../../components/PortalMaintenanceScreen";
import { PushPermissionBanner } from "../../components/PushPermissionBanner";
import { TodaysClassesCard } from "../../components/TodaysClassesCard";
import { TopBar } from "../../components/TopBar";
import { SUBSCRIPTION_EXPIRED_EVENT } from "../../lib/api";
import {
  createBatchMaterial,
  createBatchTest,
  deleteAiPaper,
  deleteMaterial,
  generateAiPaper,
  getBatchAttendance,
  getMyPayroll,
  listBatchAiPapers,
  listBatches,
  listBatchMaterials,
  listBatchTests,
  listNotices,
  listTimetableSlots,
  publishBatchAiPaper,
  releaseAiPaperAnswerKey,
  saveBatchAttendance,
  updateAiPaperSchedule,
} from "../../lib/operationsClient";
import { AbsentParentNotifyStrip } from "../../components/AbsentParentNotifyStrip";
import {
  PrintableExamPaperSheet,
  type ExamPrintVersion,
} from "../../components/PrintableExamPaperSheet";
import { printPracticePaper } from "../../lib/printPaper";
import { printSalarySlip } from "../../lib/printSalarySlip";
import { uploadCoachingAsset } from "../../lib/storage";
import { buildAbsenteeAlertMessage, buildWhatsAppUrl } from "../../lib/whatsapp";
import {
  enqueueOfflineAction,
  flushOfflineQueue,
  isLikelyOfflineError,
} from "../../lib/offlineSync";
import type {
  AttendanceEntryItem,
  AttendanceStatus,
  BatchItem,
  GeneratedPaperItem,
  InstituteMembership,
  MaterialType,
  NoticeItem,
  PaperDifficulty,
  PaperMode,
  PublishedPaperItem,
  QuestionTypeChoice,
  StaffPayrollItem,
  StudyMaterialItem,
  TestItem,
  TimetableSlotItem,
} from "../../types/api";

interface TeacherDashboardProps {
  currentUserId?: string;
  userEmail: string | null;
  accessToken: string | null;
  memberships: InstituteMembership[];
  activeMembership: InstituteMembership;
  onSelectInstitute: (instituteId: string) => void;
  onSwitchToOwnerView?: () => void;
  onSignOut: () => void;
}

type TeacherTab = "attendance" | "marks" | "materials" | "ai_generator" | "timetable" | "notices";

const QUESTION_TYPE_LABELS: Record<QuestionTypeChoice, string> = {
  mcq: "MCQ (Objective)",
  short_answer: "Short Answer",
  long_answer: "Long Answer",
  mixed: "Mixed Pattern",
};

const STAFF_TITLES: Record<string, string> = {
  owner: "Teacher Workspace",
  admin: "Teacher Workspace",
  faculty: "Teacher Workspace",
  counselor: "Counselor Desk",
  front_desk: "Front Desk Workspace",
};

const MATERIAL_LABELS: Record<MaterialType, { label: string; badge: string }> = {
  notes: { label: "Class Notes", badge: "bg-indigo-50 text-indigo-700" },
  sample_paper: { label: "Sample Paper", badge: "bg-amber-50 text-amber-800" },
  homework: { label: "Homework / DPP", badge: "bg-emerald-50 text-emerald-700" },
};

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function TeacherDashboard({
  currentUserId,
  userEmail,
  accessToken,
  memberships,
  activeMembership,
  onSelectInstitute,
  onSwitchToOwnerView,
  onSignOut,
}: TeacherDashboardProps) {
  const title = STAFF_TITLES[activeMembership.role] ?? "Teacher Workspace";

  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [timetableSlots, setTimetableSlots] = useState<TimetableSlotItem[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState<string>("");
  const [activeTab, setActiveTab] = useState<TeacherTab>(() => {
    if (typeof window !== "undefined" && window.location.pathname === "/notices") {
      return "notices";
    }
    return "attendance";
  });
  const [loadingBatches, setLoadingBatches] = useState<boolean>(true);
  const [loadingWorkspace, setLoadingWorkspace] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [deletingMaterialId, setDeletingMaterialId] = useState<string | null>(null);
  const [deletingPaperId, setDeletingPaperId] = useState<string | null>(null);
  const [subscriptionExpired, setSubscriptionExpired] = useState<boolean>(false);

  // Private "My Salary" state (strictly for logged-in non-owner staff, hidden in Owner's Teacher View)
  const canViewMySalary = activeMembership.role !== "owner" && !onSwitchToOwnerView;
  const [showMySalary, setShowMySalary] = useState<boolean>(false);
  const [salaryMonth, setSalaryMonth] = useState<string>(() => new Date().toISOString().slice(0, 7));
  const [myPayroll, setMyPayroll] = useState<StaffPayrollItem | null>(null);
  const [loadingSalary, setLoadingSalary] = useState<boolean>(false);
  const [salaryError, setSalaryError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleExpired = () => setSubscriptionExpired(true);
    window.addEventListener(SUBSCRIPTION_EXPIRED_EVENT, handleExpired);
    return () => {
      window.removeEventListener(SUBSCRIPTION_EXPIRED_EVENT, handleExpired);
    };
  }, []);

  // Attendance state
  const [attendanceDate, setAttendanceDate] = useState<string>(todayIso);
  const [attendanceEntries, setAttendanceEntries] = useState<AttendanceEntryItem[]>([]);
  const [savingAttendance, setSavingAttendance] = useState<boolean>(false);
  const [attendanceSavedMessage, setAttendanceSavedMessage] = useState<string | null>(null);
  const [savedAbsentees, setSavedAbsentees] = useState<AttendanceEntryItem[]>([]);
  const [sentAlertStudentIds, setSentAlertStudentIds] = useState<Record<string, boolean>>({});

  // Marks state
  const [tests, setTests] = useState<TestItem[]>([]);
  const [showTestForm, setShowTestForm] = useState<boolean>(false);
  const [testTitle, setTestTitle] = useState<string>("");
  const [testSubject, setTestSubject] = useState<string>("");
  const [testDate, setTestDate] = useState<string>(todayIso);
  const [maxMarks, setMaxMarks] = useState<string>("50");
  const [marksDraft, setMarksDraft] = useState<Record<string, string>>({});
  const [remarksDraft, setRemarksDraft] = useState<Record<string, string>>({});
  const [savingTest, setSavingTest] = useState<boolean>(false);
  const [printExamTarget, setPrintExamTarget] = useState<{
    paper: GeneratedPaperItem | PublishedPaperItem;
    version: ExamPrintVersion;
  } | null>(null);

  function handlePrintExamPaper(
    paper: GeneratedPaperItem | PublishedPaperItem,
    version: ExamPrintVersion,
  ) {
    setPrintExamTarget({ paper, version });
    setTimeout(() => {
      document.body.setAttribute("data-print-target", "exam");
      const cleanup = () => {
        document.body.removeAttribute("data-print-target");
        window.removeEventListener("afterprint", cleanup);
      };
      window.addEventListener("afterprint", cleanup);
      window.print();
      setTimeout(cleanup, 1000);
    }, 60);
  }

  // Notices state
  const [notices, setNotices] = useState<NoticeItem[]>([]);

  // Materials state
  const [materials, setMaterials] = useState<StudyMaterialItem[]>([]);
  const [matTitle, setMatTitle] = useState<string>("");
  const [matType, setMatType] = useState<MaterialType>("notes");
  const [matDesc, setMatDesc] = useState<string>("");
  const [matUrl, setMatUrl] = useState<string>("");
  const [uploadingMaterialFile, setUploadingMaterialFile] = useState<boolean>(false);
  const [uploadedMaterialName, setUploadedMaterialName] = useState<string>("");
  const [materialNotice, setMaterialNotice] = useState<string | null>(null);
  const [savingMaterial, setSavingMaterial] = useState<boolean>(false);

  // AI Test & Sample Paper Generator state (Stage 4)
  const [aiPapers, setAiPapers] = useState<PublishedPaperItem[]>([]);
  const [aiClassLevel, setAiClassLevel] = useState<string>("Class 12");
  const [aiSubject, setAiSubject] = useState<string>("Physics");
  const [aiTopic, setAiTopic] = useState<string>("");
  const [aiNumQuestions, setAiNumQuestions] = useState<string>("5");
  const [aiQuestionType, setAiQuestionType] = useState<QuestionTypeChoice>("mixed");
  const [aiDifficulty, setAiDifficulty] = useState<PaperDifficulty>("medium");
  const [generatingPaper, setGeneratingPaper] = useState<boolean>(false);
  const [publishingPaper, setPublishingPaper] = useState<boolean>(false);
  const [generatedDraft, setGeneratedDraft] = useState<GeneratedPaperItem | null>(null);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [showDraftAnswerKey, setShowDraftAnswerKey] = useState<boolean>(true);
  const [aiStatusMsg, setAiStatusMsg] = useState<string | null>(null);
  const [publishPaperMode, setPublishPaperMode] = useState<PaperMode>("practice");
  const [publishScheduleMode, setPublishScheduleMode] = useState<"anytime" | "scheduled">("anytime");
  const [publishStartAt, setPublishStartAt] = useState<string>("");
  const [publishEndAt, setPublishEndAt] = useState<string>("");
  const [releasingKeyPaperId, setReleasingKeyPaperId] = useState<string | null>(null);
  const [editingSchedulePaperId, setEditingSchedulePaperId] = useState<string | null>(null);
  const [editPaperMode, setEditPaperMode] = useState<PaperMode>("practice");
  const [editScheduleMode, setEditScheduleMode] = useState<"anytime" | "scheduled">("anytime");
  const [editStartAt, setEditStartAt] = useState<string>("");
  const [editEndAt, setEditEndAt] = useState<string>("");
  const [savingSchedulePaperId, setSavingSchedulePaperId] = useState<string | null>(null);

  const session = useMemo(
    () => ({
      accessToken,
      instituteId: activeMembership.institute_id,
      teacherMode: true,
    }),
    [accessToken, activeMembership.institute_id],
  );

  // In-memory SWR Cache: key = `${batchId}:${date}`
  interface BatchCacheItem {
    attendance: AttendanceEntryItem[];
    tests: TestItem[];
    materials: StudyMaterialItem[];
    aiPapers: PublishedPaperItem[];
    notices: NoticeItem[];
    timestamp: number;
  }
  const batchCacheRef = useRef<Map<string, BatchCacheItem>>(new Map());

  useEffect(() => {
    batchCacheRef.current.clear();
  }, [session, currentUserId]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  // Prefetch helper for background batch caching
  const prefetchBatch = useCallback(
    async (batchId: string, date: string) => {
      const key = `${batchId}:${date}`;
      try {
        const [attRes, testsRes, matRes, paperRes] = await Promise.all([
          getBatchAttendance(session, batchId, date),
          listBatchTests(session, batchId),
          listBatchMaterials(session, batchId),
          listBatchAiPapers(session, batchId),
        ]);
        batchCacheRef.current.set(key, {
          attendance: attRes.entries,
          tests: testsRes,
          materials: matRes,
          aiPapers: paperRes,
          notices: notices,
          timestamp: Date.now(),
        });
      } catch {
        // Silently ignore prefetch errors
      }
    },
    [session, notices],
  );

  const loadBatches = useCallback(async () => {
    setLoadingBatches(true);
    setError(null);
    try {
      const rawList = await listBatches(session);
      const assignedList = currentUserId
        ? rawList.filter((b) => b.teacher_user_id === currentUserId)
        : rawList.filter((b) => Boolean(b.teacher_user_id));
      setBatches(assignedList);
      void listTimetableSlots(session)
        .then((slots) => {
          const assignedIds = new Set(assignedList.map((b) => b.id));
          setTimetableSlots(
            assignedIds.size > 0 ? slots.filter((s) => assignedIds.has(s.batch_id)) : slots,
          );
        })
        .catch(() => setTimetableSlots([]));
      const initialBatchId = assignedList[0]?.id ?? "";
      setSelectedBatchId((current) =>
        current && assignedList.some((b) => b.id === current) ? current : initialBatchId,
      );
      // Immediately prefetch first 3 assigned batches in background for instant tab/batch switching
      if (assignedList.length > 0) {
        const today = todayIso();
        assignedList.slice(0, 3).forEach((b) => {
          void prefetchBatch(b.id, today);
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load batches. Please try again.");
    } finally {
      setLoadingBatches(false);
    }
  }, [session, currentUserId, prefetchBatch]);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  const loadMyPayroll = useCallback(async () => {
    if (!canViewMySalary || !showMySalary) {
      return;
    }
    setLoadingSalary(true);
    setSalaryError(null);
    try {
      const data = await getMyPayroll(session, salaryMonth);
      setMyPayroll(data);
    } catch (err) {
      setSalaryError(err instanceof Error ? err.message : "Unable to load your salary details.");
    } finally {
      setLoadingSalary(false);
    }
  }, [canViewMySalary, showMySalary, session, salaryMonth]);

  useEffect(() => {
    void loadMyPayroll();
  }, [loadMyPayroll]);

  const loadBatchData = useCallback(async () => {
    if (!selectedBatchId) {
      setAttendanceEntries([]);
      setTests([]);
      setMaterials([]);
      setAiPapers([]);
      return;
    }

    const cacheKey = `${selectedBatchId}:${attendanceDate}`;
    const cached = batchCacheRef.current.get(cacheKey);

    // If cached data is present, render it instantly (0ms spinner)
    if (cached) {
      setAttendanceEntries(cached.attendance);
      setTests(cached.tests);
      setMaterials(cached.materials);
      setAiPapers(cached.aiPapers);
      if (cached.notices.length > 0) {
        setNotices(cached.notices);
      }
    } else {
      setLoadingWorkspace(true);
    }

    setError(null);
    try {
      const [attRes, testsRes, matRes, paperRes, noticeRes] = await Promise.all([
        getBatchAttendance(session, selectedBatchId, attendanceDate),
        listBatchTests(session, selectedBatchId),
        listBatchMaterials(session, selectedBatchId),
        listBatchAiPapers(session, selectedBatchId),
        listNotices(session).catch(() => []),
      ]);
      setAttendanceEntries(attRes.entries);
      setTests(testsRes);
      setMaterials(matRes);
      setAiPapers(paperRes);
      setNotices(noticeRes);
      setMarksDraft((prev) => {
        const next: Record<string, string> = {};
        for (const student of attRes.entries) {
          next[student.student_id] = prev[student.student_id] ?? "";
        }
        return next;
      });

      // Update SWR cache
      batchCacheRef.current.set(cacheKey, {
        attendance: attRes.entries,
        tests: testsRes,
        materials: matRes,
        aiPapers: paperRes,
        notices: noticeRes,
        timestamp: Date.now(),
      });
    } catch (err) {
      if (!cached) {
        setError(err instanceof Error ? err.message : "Unable to load batch details. Please try again.");
      }
    } finally {
      setLoadingWorkspace(false);
    }
  }, [session, selectedBatchId, attendanceDate]);

  useEffect(() => {
    void loadBatchData();
  }, [loadBatchData]);

  const selectedBatch = useMemo(
    () => batches.find((b) => b.id === selectedBatchId) ?? null,
    [batches, selectedBatchId],
  );

  useEffect(() => {
    if (selectedBatch) {
      setAiSubject(selectedBatch.subject);
    }
  }, [selectedBatch]);

  const totalStudentsCount = useMemo(
    () => batches.reduce((acc, b) => acc + b.student_count, 0),
    [batches],
  );

  const presentCount = attendanceEntries.filter((e) => e.status === "present").length;
  const absentCount = attendanceEntries.filter((e) => e.status === "absent").length;
  const lateCount = attendanceEntries.filter((e) => e.status === "late").length;

  function handleToggleStatus(studentId: string, nextStatus: AttendanceStatus) {
    setAttendanceSavedMessage(null);
    setAttendanceEntries((prev) => {
      const updated = prev.map((entry) =>
        entry.student_id === studentId ? { ...entry, status: nextStatus } : entry,
      );
      // Optimistically update cache as well
      const cacheKey = `${selectedBatchId}:${attendanceDate}`;
      const cached = batchCacheRef.current.get(cacheKey);
      if (cached) {
        batchCacheRef.current.set(cacheKey, { ...cached, attendance: updated });
      }
      return updated;
    });
  }

  function handleMarkAllPresent() {
    setAttendanceSavedMessage(null);
    setAttendanceEntries((prev) => {
      const updated = prev.map((entry) => ({ ...entry, status: "present" as AttendanceStatus }));
      const cacheKey = `${selectedBatchId}:${attendanceDate}`;
      const cached = batchCacheRef.current.get(cacheKey);
      if (cached) {
        batchCacheRef.current.set(cacheKey, { ...cached, attendance: updated });
      }
      return updated;
    });
  }

  async function handleSaveAttendance() {
    if (!selectedBatchId || attendanceEntries.length === 0) {
      return;
    }
    // Optimistic immediate feedback
    const previousEntries = [...attendanceEntries];
    const absentees = attendanceEntries.filter((e) => e.status === "absent");
    setSavedAbsentees(absentees);
    setAttendanceSavedMessage(
      absentees.length > 0
        ? `Attendance saved! ${absentees.length} student(s) absent — you can send WhatsApp alerts below.`
        : "Attendance saved! All students are marked present.",
    );

    setSavingAttendance(true);
    setError(null);
    try {
      const saved = await saveBatchAttendance(session, selectedBatchId, {
        attendance_date: attendanceDate,
        entries: attendanceEntries.map((e) => ({
          student_id: e.student_id,
          status: e.status,
        })),
      });
      setAttendanceEntries(saved.entries);
      const confirmedAbsentees = saved.entries.filter((e) => e.status === "absent");
      setSavedAbsentees(confirmedAbsentees);
      // Update cache with server-confirmed records
      const cacheKey = `${selectedBatchId}:${attendanceDate}`;
      const cached = batchCacheRef.current.get(cacheKey);
      if (cached) {
        batchCacheRef.current.set(cacheKey, { ...cached, attendance: saved.entries });
      }
      setToastMessage(
        confirmedAbsentees.length > 0
          ? `Attendance saved! ${confirmedAbsentees.length} student${confirmedAbsentees.length === 1 ? "" : "s"} marked absent.`
          : "Attendance saved! All students marked present.",
      );
    } catch (err) {
      if (isLikelyOfflineError(err)) {
        enqueueOfflineAction({
          kind: "attendance",
          instituteId: activeMembership.institute_id,
          batchId: selectedBatchId,
          payload: {
            attendance_date: attendanceDate,
            entries: attendanceEntries.map((e) => ({
              student_id: e.student_id,
              status: e.status,
            })),
          },
        });
        setAttendanceSavedMessage(
          "You are offline — attendance has been saved locally and will auto-sync when back online.",
        );
        setToastMessage("Saved offline! Will sync automatically once connected.");
      } else {
        // Rollback on server validation/permission failure
        setAttendanceEntries(previousEntries);
        setAttendanceSavedMessage(null);
        setError(err instanceof Error ? err.message : "Failed to save attendance. Please try again.");
      }
    } finally {
      setSavingAttendance(false);
    }
  }

  useEffect(() => {
    const onOnline = () => {
      void flushOfflineQueue(session).then((res) => {
        if (res.synced > 0) {
          setToastMessage(`Synced ${res.synced} offline record(s) to CoachingDesk.`);
        }
      });
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [session]);

  async function handleSaveTestSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedBatchId) {
      return;
    }
    const maxVal = Number(maxMarks);
    if (!Number.isFinite(maxVal) || maxVal <= 0) {
      setError("Maximum marks must be greater than 0.");
      return;
    }

    const entries = attendanceEntries
      .filter((s) => (marksDraft[s.student_id] ?? "").trim() !== "")
      .map((s) => ({
        student_id: s.student_id,
        marks_obtained: Number(marksDraft[s.student_id]),
        remarks: remarksDraft[s.student_id] ?? "",
      }));

    if (entries.length === 0) {
      setError("Please enter marks for at least one student.");
      return;
    }
    if (entries.some((e) => !Number.isFinite(e.marks_obtained) || e.marks_obtained < 0 || e.marks_obtained > maxVal)) {
      setError(`Marks must be between 0 and ${maxVal}.`);
      return;
    }

    setSavingTest(true);
    setError(null);
    try {
      await createBatchTest(session, selectedBatchId, {
        title: testTitle,
        subject: testSubject.trim() || selectedBatch?.subject || "",
        test_date: testDate,
        max_marks: maxVal,
        entries,
      });
      setTestTitle("");
      setTestSubject("");
      setMarksDraft({});
      setRemarksDraft({});
      setShowTestForm(false);
      setToastMessage("Test marks saved successfully!");
      await loadBatchData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save test marks. Please try again.");
    } finally {
      setSavingTest(false);
    }
  }

  useEffect(() => {
    if (!materialNotice) {
      return;
    }
    const timer = window.setTimeout(() => setMaterialNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [materialNotice]);

  useEffect(() => {
    if (!aiStatusMsg) {
      return;
    }
    const timer = window.setTimeout(() => setAiStatusMsg(null), 4000);
    return () => window.clearTimeout(timer);
  }, [aiStatusMsg]);

  async function handleMaterialFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    setUploadingMaterialFile(true);
    setError(null);
    setMaterialNotice(null);
    try {
      const publicUrl = await uploadCoachingAsset(
        file,
        "study-materials",
        selectedBatchId || activeMembership.institute_id,
      );
      setMatUrl(publicUrl);
      setUploadedMaterialName(file.name);
      if (!matTitle.trim()) {
        const cleanBase = file.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim();
        if (cleanBase) {
          setMatTitle(cleanBase);
        }
      }
      setMaterialNotice(`"${file.name}" uploaded successfully! Click Publish to share with students.`);
      setToastMessage(`"${file.name}" uploaded successfully!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload file. Please try again.");
    } finally {
      setUploadingMaterialFile(false);
    }
  }

  async function handleAddMaterialSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedBatchId) {
      return;
    }
    setSavingMaterial(true);
    setError(null);
    try {
      await createBatchMaterial(session, selectedBatchId, {
        title: matTitle,
        material_type: matType,
        description: matDesc,
        resource_url: matUrl,
      });
      setMatTitle("");
      setMatDesc("");
      setMatUrl("");
      setUploadedMaterialName("");
      setMaterialNotice("Study material published to batch successfully!");
      setToastMessage("Study material published successfully!");
      await loadBatchData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to publish notes. Please try again.");
    } finally {
      setSavingMaterial(false);
    }
  }

  async function handleDeleteMaterial(materialId: string) {
    setDeletingMaterialId(materialId);
    setError(null);
    try {
      await deleteMaterial(session, materialId);
      setToastMessage("Study material deleted.");
      await loadBatchData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete material. Please try again.");
    } finally {
      setDeletingMaterialId(null);
    }
  }

  async function handleGenerateAiPaper(event: React.FormEvent) {
    event.preventDefault();
    const countVal = Number(aiNumQuestions);
    if (!Number.isFinite(countVal) || countVal < 1 || countVal > 25) {
      setError("Number of questions must be between 1 and 25.");
      return;
    }
    setGeneratingPaper(true);
    setError(null);
    setAiStatusMsg(null);
    try {
      const paper = await generateAiPaper(session, {
        class_level: aiClassLevel,
        subject: aiSubject,
        topic: aiTopic,
        num_questions: countVal,
        question_type: aiQuestionType,
        difficulty: aiDifficulty,
      });
      setGeneratedDraft(paper);
      setEditingQuestionId(null);
      setShowDraftAnswerKey(true);
      setToastMessage("Question paper and answer key generated!");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate question paper. Please try again.");
    } finally {
      setGeneratingPaper(false);
    }
  }

  function handleUpdateDraftQuestion(
    questionId: string,
    patch: Partial<GeneratedPaperItem["questions"][number]>,
  ) {
    setGeneratedDraft((prev) => {
      if (!prev) return prev;
      const updatedQuestions = prev.questions.map((item) => {
        if (item.id !== questionId) return item;
        return { ...item, ...patch };
      });
      const updatedTotalMarks = updatedQuestions.reduce(
        (acc, q) => acc + (Number.isFinite(q.marks) && q.marks > 0 ? q.marks : 1),
        0,
      );
      return {
        ...prev,
        questions: updatedQuestions,
        total_marks: updatedTotalMarks,
      };
    });
  }

  async function handlePublishAiPaper() {
    if (!selectedBatchId || !generatedDraft) {
      return;
    }

    let scheduledStartIso: string | null = null;
    let scheduledEndIso: string | null = null;
    if (publishScheduleMode === "scheduled") {
      if (!publishStartAt) {
        setError("Please select a Scheduled Start Date & Time before publishing.");
        return;
      }
      const startDate = new Date(publishStartAt);
      if (Number.isNaN(startDate.getTime())) {
        setError("Invalid Scheduled Start Date & Time.");
        return;
      }
      scheduledStartIso = startDate.toISOString();

      if (publishEndAt) {
        const endDate = new Date(publishEndAt);
        if (Number.isNaN(endDate.getTime()) || endDate <= startDate) {
          setError("Scheduled End Time must be after Start Time.");
          return;
        }
        scheduledEndIso = endDate.toISOString();
      }
    }

    setPublishingPaper(true);
    setError(null);
    setAiStatusMsg(null);
    try {
      const createdPaper = await publishBatchAiPaper(session, selectedBatchId, {
        ...generatedDraft,
        paper_mode: publishPaperMode,
        scheduled_start_at: scheduledStartIso,
        scheduled_end_at: scheduledEndIso,
      });
      const publishedTitle = generatedDraft.title;
      setAiPapers((prev) => [createdPaper, ...prev.filter((p) => p.id !== createdPaper.id)]);
      batchCacheRef.current.delete(`${selectedBatchId}:${attendanceDate}`);
      setAiStatusMsg(
        `"${publishedTitle}" published to student dashboard for ${selectedBatch?.name ?? "this batch"}!`,
      );
      setToastMessage(`"${publishedTitle}" published to students!`);
      setGeneratedDraft(null);
      setAiTopic("");
      setPublishPaperMode("practice");
      setPublishScheduleMode("anytime");
      setPublishStartAt("");
      setPublishEndAt("");
      await loadBatchData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to publish question paper. Please try again.");
    } finally {
      setPublishingPaper(false);
    }
  }

  async function handleToggleAiPaperAnswerKey(paper: PublishedPaperItem) {
    const nextReleased = !paper.answer_key_released;
    setReleasingKeyPaperId(paper.id);
    setError(null);
    try {
      await releaseAiPaperAnswerKey(session, paper.id, nextReleased);
      setToastMessage(
        nextReleased
          ? `Answer key released for "${paper.title}"!`
          : `Answer key hidden again for "${paper.title}".`,
      );
      await loadBatchData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update answer key visibility.");
    } finally {
      setReleasingKeyPaperId(null);
    }
  }

  function toLocalDatetimeInput(iso?: string | null): string {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function openEditPaperSchedule(paper: PublishedPaperItem) {
    setEditingSchedulePaperId(paper.id);
    setEditPaperMode(paper.paper_mode === "exam" ? "exam" : "practice");
    if (paper.scheduled_start_at) {
      setEditScheduleMode("scheduled");
      setEditStartAt(toLocalDatetimeInput(paper.scheduled_start_at));
      setEditEndAt(toLocalDatetimeInput(paper.scheduled_end_at));
    } else {
      setEditScheduleMode("anytime");
      setEditStartAt("");
      setEditEndAt("");
    }
  }

  async function handleSavePaperSchedule(paper: PublishedPaperItem) {
    let scheduledStartIso: string | null = null;
    let scheduledEndIso: string | null = null;
    if (editScheduleMode === "scheduled") {
      if (!editStartAt) {
        setError("Please select a Scheduled Start Date & Time.");
        return;
      }
      const startDate = new Date(editStartAt);
      if (Number.isNaN(startDate.getTime())) {
        setError("Invalid Scheduled Start Date & Time.");
        return;
      }
      scheduledStartIso = startDate.toISOString();
      if (editEndAt) {
        const endDate = new Date(editEndAt);
        if (Number.isNaN(endDate.getTime()) || endDate <= startDate) {
          setError("Scheduled End Time must be after Start Time.");
          return;
        }
        scheduledEndIso = endDate.toISOString();
      }
    }

    setSavingSchedulePaperId(paper.id);
    setError(null);
    try {
      await updateAiPaperSchedule(session, paper.id, {
        paper_mode: editPaperMode,
        scheduled_start_at: scheduledStartIso,
        scheduled_end_at: scheduledEndIso,
      });
      setEditingSchedulePaperId(null);
      setToastMessage(`Schedule updated for "${paper.title}"!`);
      await loadBatchData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update paper schedule.");
    } finally {
      setSavingSchedulePaperId(null);
    }
  }

  async function handleDeleteAiPaper(paperId: string) {
    setDeletingPaperId(paperId);
    setError(null);
    try {
      await deleteAiPaper(session, paperId);
      setToastMessage("Practice paper deleted.");
      await loadBatchData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete paper. Please try again.");
    } finally {
      setDeletingPaperId(null);
    }
  }

  if (subscriptionExpired) {
    return <PortalMaintenanceScreen onSignOut={onSignOut} />;
  }

  return (
    <div className="min-h-screen max-w-full overflow-x-hidden bg-slate-50">
      <ConfirmationToast message={toastMessage} onClose={() => setToastMessage(null)} />
      <TopBar
        userEmail={userEmail}
        memberships={memberships}
        selectedInstituteId={activeMembership.institute_id}
        onSelectInstitute={onSelectInstitute}
        switchViewLabel={onSwitchToOwnerView ? "Back to Owner View" : undefined}
        onSwitchView={onSwitchToOwnerView}
        accessToken={accessToken}
        onNotificationNavigate={(url) => {
          if (url === "/notices") setActiveTab("notices");
        }}
        onSignOut={onSignOut}
      />

      <main className="mx-auto max-w-6xl space-y-5 px-3.5 pt-4 pb-24 sm:space-y-6 sm:px-6 sm:py-8 md:pb-8">
        <PushPermissionBanner
          accessToken={accessToken}
          instituteId={activeMembership.institute_id}
        />
        <TodaysClassesCard slots={timetableSlots} />
        {activeTab === "attendance" && (
          <>
            <section className="rounded-3xl bg-gradient-to-r from-sky-600 to-indigo-600 p-5 text-white shadow-lg shadow-sky-200/60 sm:p-8">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                <div className="min-w-0">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
                    <BookOpen className="h-3.5 w-3.5" />
                    {title}
                  </span>
                  <h1 className="mt-3 break-words text-xl font-extrabold tracking-tight sm:text-3xl">
                    {activeMembership.institute_name}
                  </h1>
                  <p className="mt-1 text-sm text-sky-100">
                    10-second attendance, test marks, study notes, and AI question papers in one place.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 sm:justify-end">
                  {canViewMySalary && (
                    <button
                      type="button"
                      onClick={() => setShowMySalary(true)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/30 bg-white/15 px-4 py-2.5 text-sm font-bold text-white backdrop-blur-xs transition hover:bg-white/25 sm:w-auto"
                    >
                      <IndianRupee className="h-4 w-4" />
                      My Salary
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={batches.length === 0}
                    onClick={() => setActiveTab("attendance")}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-sky-700 shadow-sm transition hover:bg-sky-50 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                  >
                    <ClipboardCheck className="h-4 w-4" />
                    Mark Attendance
                  </button>
                </div>
              </div>

              {!onSwitchToOwnerView && (
                <div className="mt-4 flex items-center gap-2 rounded-xl bg-white/10 px-3.5 py-2 text-xs text-sky-100 backdrop-blur-xs">
                  <span className="font-semibold text-white">Teacher Workspace:</span>
                  <span>Batch creation, student admissions, fee records, and staff settings are managed by your Institute Owner.</span>
                </div>
              )}
            </section>

            {/* Summary Cards (shown only on Attendance tab) */}
            <section className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
              <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500">Active Batches</span>
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                    <CalendarDays className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-2.5 text-xl font-extrabold text-[#0F172A] sm:mt-3">{batches.length} Batches</p>
                <p className="mt-1 text-xs text-slate-500">Tap any batch below to switch</p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500">Today's Attendance</span>
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                    <ClipboardCheck className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-2.5 text-xl font-extrabold text-[#0F172A] sm:mt-3">
                  {presentCount} Present • {absentCount} Absent
                </p>
                <p className="mt-1 truncate text-xs text-slate-500">
                  {selectedBatch ? selectedBatch.name : "Select Batch"}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500">Total Enrollments</span>
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                    <Users className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-2.5 text-xl font-extrabold text-[#0F172A] sm:mt-3">{totalStudentsCount} Students</p>
                <p className="mt-1 text-xs text-slate-500">Across all assigned batches</p>
              </div>
            </section>
          </>
        )}

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-900 sm:text-sm"
          >
            <span className="min-w-0 flex-1">{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="min-h-[36px] font-bold text-rose-700 hover:underline"
            >
              Close
            </button>
          </div>
        )}

        {loadingBatches ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading batches...
          </div>
        ) : batches.length === 0 ? (
          <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center sm:p-8">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
              <Clock className="h-5 w-5" />
            </div>
            <h2 className="mt-3 text-base font-bold text-[#0F172A]">No batches assigned yet</h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
              No batches assigned yet. Please assign a batch from the Owner Dashboard.
            </p>
            {canViewMySalary && (
              <button
                type="button"
                onClick={() => setShowMySalary(true)}
                className="mt-4 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-sky-700"
              >
                <IndianRupee className="h-4 w-4" />
                View My Salary
              </button>
            )}
            {onSwitchToOwnerView && (
              <button
                type="button"
                onClick={onSwitchToOwnerView}
                className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-sky-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-sky-700"
              >
                Back to Owner Dashboard
              </button>
            )}
          </section>
        ) : (
          <div className="space-y-4 sm:space-y-5">
            {/* Batch Selector Pills (Clean horizontal scroll on mobile, wrap on desktop) */}
            <section className="no-scrollbar flex max-w-full gap-2.5 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible">
              {batches.map((batch) => {
                const isSelected = batch.id === selectedBatchId;
                return (
                  <button
                    key={batch.id}
                    type="button"
                    onClick={() => {
                      setSelectedBatchId(batch.id);
                      setAttendanceSavedMessage(null);
                      setSavedAbsentees([]);
                    }}
                    className={`min-h-[52px] shrink-0 rounded-2xl border px-4 py-2.5 text-left transition ${
                      isSelected
                        ? "border-sky-600 bg-sky-600 text-white shadow-sm"
                        : "border-slate-200 bg-white text-[#0F172A] hover:border-sky-300"
                    }`}
                  >
                    <p className="text-sm font-bold whitespace-nowrap">{batch.name}</p>
                    <p className={`text-xs whitespace-nowrap ${isSelected ? "text-sky-100" : "text-slate-500"}`}>
                      {batch.subject} • {batch.student_count} Students
                    </p>
                  </button>
                );
              })}
            </section>

            {/* Selected Batch Workspace */}
            <section className="rounded-3xl border border-slate-200/80 bg-white p-4 shadow-xs sm:p-6">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:border-b md:border-slate-100 md:pb-4">
                <div
                  role="tablist"
                  aria-label="Teacher workspace"
                  className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-slate-200/90 bg-white/95 px-1 pt-1.5 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(15,23,42,0.08)] backdrop-blur md:static md:z-auto md:flex md:flex-wrap md:justify-start md:gap-2 md:border-0 md:bg-transparent md:p-0 md:shadow-none"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "attendance"}
                    onClick={() => setActiveTab("attendance")}
                    className={`flex min-h-[46px] flex-1 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1 text-[10px] font-bold transition md:min-h-[44px] md:flex-initial md:flex-row md:gap-1.5 md:px-4 md:py-2 md:text-sm ${
                      activeTab === "attendance"
                        ? "bg-sky-50 text-sky-700 md:bg-sky-600 md:text-white"
                        : "text-slate-600 hover:bg-slate-100 md:bg-slate-100 md:hover:bg-slate-200/70"
                    }`}
                  >
                    <ClipboardCheck className="h-4 w-4 shrink-0" />
                    <span className="truncate">Attendance</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "marks"}
                    onClick={() => setActiveTab("marks")}
                    className={`flex min-h-[46px] flex-1 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1 text-[10px] font-bold transition md:min-h-[44px] md:flex-initial md:flex-row md:gap-1.5 md:px-4 md:py-2 md:text-sm ${
                      activeTab === "marks"
                        ? "bg-sky-50 text-sky-700 md:bg-sky-600 md:text-white"
                        : "text-slate-600 hover:bg-slate-100 md:bg-slate-100 md:hover:bg-slate-200/70"
                    }`}
                  >
                    <Award className="h-4 w-4 shrink-0" />
                    <span className="truncate">Marks ({tests.length})</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "materials"}
                    onClick={() => setActiveTab("materials")}
                    className={`flex min-h-[46px] flex-1 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1 text-[10px] font-bold transition md:min-h-[44px] md:flex-initial md:flex-row md:gap-1.5 md:px-4 md:py-2 md:text-sm ${
                      activeTab === "materials"
                        ? "bg-sky-50 text-sky-700 md:bg-sky-600 md:text-white"
                        : "text-slate-600 hover:bg-slate-100 md:bg-slate-100 md:hover:bg-slate-200/70"
                    }`}
                  >
                    <FileText className="h-4 w-4 shrink-0" />
                    <span className="truncate">Notes ({materials.length})</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "ai_generator"}
                    onClick={() => setActiveTab("ai_generator")}
                    className={`flex min-h-[46px] flex-1 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1 text-[10px] font-bold transition md:min-h-[44px] md:flex-initial md:flex-row md:gap-1.5 md:px-4 md:py-2 md:text-sm ${
                      activeTab === "ai_generator"
                        ? "bg-indigo-50 text-indigo-700 md:bg-indigo-600 md:text-white"
                        : "text-slate-600 hover:bg-slate-100 md:bg-slate-100 md:hover:bg-slate-200/70"
                    }`}
                  >
                    <Sparkles className="h-4 w-4 shrink-0" />
                    <span className="truncate">AI Paper ({aiPapers.length})</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "timetable"}
                    onClick={() => setActiveTab("timetable")}
                    className={`flex min-h-[46px] flex-1 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1 text-[10px] font-bold transition md:min-h-[44px] md:flex-initial md:flex-row md:gap-1.5 md:px-4 md:py-2 md:text-sm ${
                      activeTab === "timetable"
                        ? "bg-indigo-50 text-indigo-700 md:bg-indigo-600 md:text-white"
                        : "text-slate-600 hover:bg-slate-100 md:bg-slate-100 md:hover:bg-slate-200/70"
                    }`}
                  >
                    <CalendarDays className="h-4 w-4 shrink-0" />
                    <span className="truncate">Timetable</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "notices"}
                    onClick={() => setActiveTab("notices")}
                    className={`flex min-h-[46px] flex-1 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1 text-[10px] font-bold transition md:min-h-[44px] md:flex-initial md:flex-row md:gap-1.5 md:px-4 md:py-2 md:text-sm ${
                      activeTab === "notices"
                        ? "bg-amber-50 text-amber-800 md:bg-amber-600 md:text-white"
                        : "text-slate-600 hover:bg-slate-100 md:bg-slate-100 md:hover:bg-slate-200/70"
                    }`}
                  >
                    <Megaphone className="h-4 w-4 shrink-0" />
                    <span className="truncate">Notices ({notices.length})</span>
                  </button>
                </div>

                {selectedBatch?.schedule_text && (
                  <span className="text-xs font-medium text-slate-500">
                    {selectedBatch.schedule_text}
                  </span>
                )}
              </div>

              {loadingWorkspace ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  Loading batch details...
                </div>
              ) : activeTab === "attendance" ? (
                <div className="mt-4 space-y-4 md:mt-5">
                  <div className="flex flex-col gap-3 rounded-2xl bg-slate-50 p-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                      <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                        <span>Date:</span>
                        <input
                          type="date"
                          value={attendanceDate}
                          onChange={(e) => {
                            setAttendanceDate(e.target.value);
                            setAttendanceSavedMessage(null);
                            setSavedAbsentees([]);
                          }}
                          className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-[#0F172A]"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={handleMarkAllPresent}
                        className="min-h-[44px] w-full rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-100 sm:w-auto"
                      >
                        Mark All Present
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                      <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-emerald-800">
                        {presentCount} Present
                      </span>
                      <span className="rounded-full bg-rose-100 px-2.5 py-1 text-rose-800">
                        {absentCount} Absent
                      </span>
                      {lateCount > 0 && (
                        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-amber-800">
                          {lateCount} Late
                        </span>
                      )}
                    </div>
                  </div>

                  {attendanceEntries.length === 0 ? (
                    <div className="py-10 text-center text-sm text-slate-500">
                      No students enrolled in this batch yet.
                    </div>
                  ) : (
                    <>
                      <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80">
                        {attendanceEntries.map((entry) => (
                          <div
                            key={entry.student_id}
                            className="flex flex-col justify-between gap-3 px-4 py-3.5 sm:flex-row sm:items-center"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold text-[#0F172A]">
                                  {entry.full_name}
                                </span>
                                {entry.roll_number && (
                                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                                    {entry.roll_number}
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 break-words text-xs text-slate-500">
                                {entry.parent_name
                                  ? `Parent: ${entry.parent_name} (${entry.parent_phone_e164 || entry.phone_e164})`
                                  : entry.phone_e164}
                              </p>
                            </div>

                            <div className="flex flex-col gap-2 sm:items-end">
                              <div className="grid grid-cols-3 gap-1.5 sm:flex sm:items-center">
                                {(["present", "absent", "late"] as const).map((statusOption) => {
                                  const active = entry.status === statusOption;
                                  const activeStyle =
                                    statusOption === "present"
                                      ? "bg-emerald-600 text-white border-emerald-600"
                                      : statusOption === "absent"
                                        ? "bg-rose-600 text-white border-rose-600"
                                        : "bg-amber-500 text-white border-amber-500";
                                  return (
                                    <button
                                      key={statusOption}
                                      type="button"
                                      onClick={() =>
                                        handleToggleStatus(entry.student_id, statusOption)
                                      }
                                      className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-bold capitalize transition ${
                                        active
                                          ? activeStyle
                                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                      }`}
                                    >
                                      {statusOption}
                                    </button>
                                  );
                                })}
                              </div>
                              {entry.status === "absent" &&
                                ((entry.parent_phone_e164 || entry.phone_e164 || "").replace(/\D/g, "").length >= 10 ? (
                                  <a
                                    href={buildWhatsAppUrl(
                                      entry.parent_phone_e164 || entry.phone_e164,
                                      buildAbsenteeAlertMessage({
                                        studentName: entry.full_name,
                                        batchName: selectedBatch?.name ?? "Class",
                                        date: attendanceDate,
                                        instituteName: activeMembership.institute_name,
                                      }),
                                    )}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-emerald-700"
                                  >
                                    <MessageCircle className="h-3.5 w-3.5" />
                                    Send Absent WhatsApp Alert
                                  </a>
                                ) : (
                                  <button
                                    type="button"
                                    disabled
                                    title="No phone saved"
                                    className="inline-flex min-h-[38px] cursor-not-allowed items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-400"
                                  >
                                    <MessageCircle className="h-3.5 w-3.5" />
                                    No phone saved
                                  </button>
                                ))}
                            </div>
                          </div>
                        ))}
                      </div>

                      <AbsentParentNotifyStrip
                        absentStudents={attendanceEntries
                          .filter((e) => e.status === "absent")
                          .map((e) => ({
                            studentId: e.student_id,
                            studentName: e.full_name,
                            phone: e.parent_phone_e164 || e.phone_e164 || "",
                          }))}
                        date={attendanceDate}
                        batchName={selectedBatch?.name ?? "Class"}
                        instituteName={activeMembership.institute_name}
                      />

                      {attendanceEntries.some((e) => e.status === "absent") && (
                        <div
                          aria-label="Notify All Absent Parents"
                          className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-extrabold uppercase tracking-wider text-rose-900 sm:text-sm">
                              Notify All Absent Parents (
                              {attendanceEntries.filter((e) => e.status === "absent").length})
                            </p>
                            <span className="text-[11px] font-medium text-rose-700">
                              Click below to open WhatsApp with pre-filled alert
                            </span>
                          </div>
                          <div className="mt-2.5 flex flex-wrap gap-2">
                            {attendanceEntries
                              .filter((e) => e.status === "absent")
                              .map((absentStu) => {
                                const targetPhone =
                                  absentStu.parent_phone_e164 || absentStu.phone_e164 || "";
                                const hasPhone = targetPhone.replace(/\D/g, "").length >= 10;
                                if (!hasPhone) {
                                  return (
                                    <button
                                      key={absentStu.student_id}
                                      type="button"
                                      disabled
                                      title="No phone saved"
                                      className="inline-flex min-h-[38px] cursor-not-allowed items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-400"
                                    >
                                      <MessageCircle className="h-3.5 w-3.5" />
                                      {absentStu.full_name} (No phone saved)
                                    </button>
                                  );
                                }
                                const url = buildWhatsAppUrl(
                                  targetPhone,
                                  buildAbsenteeAlertMessage({
                                    studentName: absentStu.full_name,
                                    batchName: selectedBatch?.name ?? "Class",
                                    date: attendanceDate,
                                    instituteName: activeMembership.institute_name,
                                  }),
                                );
                                return (
                                  <a
                                    key={absentStu.student_id}
                                    href={url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-3 py-1.5 text-xs font-bold text-emerald-800 shadow-2xs transition hover:bg-emerald-50"
                                  >
                                    <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                                    {absentStu.full_name} ({targetPhone})
                                  </a>
                                );
                              })}
                          </div>
                        </div>
                      )}

                      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                        <p className="text-xs text-slate-500">
                          Tip: All students are marked Present by default — tap any student to mark Absent or Late, then click Save Attendance.
                        </p>
                        <button
                          type="button"
                          onClick={() => void handleSaveAttendance()}
                          disabled={savingAttendance}
                          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                        >
                          {savingAttendance ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-4 w-4" />
                          )}
                          {savingAttendance ? "Saving Attendance..." : "Save Attendance"}
                        </button>
                      </div>

                      {attendanceSavedMessage && (
                        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-bold text-emerald-950">
                              {attendanceSavedMessage}
                            </p>
                            {savedAbsentees.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const nextSent: Record<string, boolean> = { ...sentAlertStudentIds };
                                  let openedCount = 0;
                                  savedAbsentees.forEach((absentStu) => {
                                    const targetPhone =
                                      absentStu.parent_phone_e164 || absentStu.phone_e164 || "";
                                    if (targetPhone.replace(/\D/g, "").length < 10) {
                                      return;
                                    }
                                    const whatsappUrl = buildWhatsAppUrl(
                                      targetPhone,
                                      buildAbsenteeAlertMessage({
                                        studentName: absentStu.full_name,
                                        batchName: selectedBatch?.name ?? "Class",
                                        date: attendanceDate,
                                        instituteName: activeMembership.institute_name,
                                      }),
                                    );
                                    window.open(whatsappUrl, "_blank", "noopener,noreferrer");
                                    nextSent[absentStu.student_id] = true;
                                    openedCount += 1;
                                  });
                                  setSentAlertStudentIds(nextSent);
                                  setToastMessage(
                                    openedCount > 0
                                      ? `Opened WhatsApp absent alerts for ${openedCount} parent(s).`
                                      : "No valid parent/student phone numbers saved for these absentees.",
                                  );
                                }}
                                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs transition hover:bg-emerald-700"
                              >
                                <MessageCircle className="h-4 w-4" />
                                Send Absent Alerts ({savedAbsentees.length})
                              </button>
                            )}
                          </div>
                          {savedAbsentees.length > 0 && (
                            <div className="mt-3 space-y-2">
                              {savedAbsentees.map((absentStu) => {
                                const targetPhone =
                                  absentStu.parent_phone_e164 || absentStu.phone_e164 || "";
                                const hasPhone = targetPhone.replace(/\D/g, "").length >= 10;
                                const whatsappUrl = hasPhone
                                  ? buildWhatsAppUrl(
                                      targetPhone,
                                      buildAbsenteeAlertMessage({
                                        studentName: absentStu.full_name,
                                        batchName: selectedBatch?.name ?? "Class",
                                        date: attendanceDate,
                                        instituteName: activeMembership.institute_name,
                                      }),
                                    )
                                  : "";
                                return (
                                  <div
                                    key={absentStu.student_id}
                                    className="flex flex-col justify-between gap-2 rounded-xl bg-white px-3.5 py-3 shadow-2xs sm:flex-row sm:items-center"
                                  >
                                    <div>
                                      <p className="text-xs font-bold text-[#0F172A]">
                                        {absentStu.full_name} (Absent)
                                      </p>
                                      <p className="text-[11px] text-slate-500">
                                        Alert number: {hasPhone ? targetPhone : "No phone saved"}
                                      </p>
                                    </div>
                                    {hasPhone ? (
                                      <a
                                        href={whatsappUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 sm:w-auto"
                                      >
                                        <MessageCircle className="h-4 w-4" />
                                        Send WhatsApp Alert
                                      </a>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled
                                        title="No phone saved"
                                        className="inline-flex min-h-[44px] w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-400 sm:w-auto"
                                      >
                                        <MessageCircle className="h-4 w-4" />
                                        No phone saved
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              ) : activeTab === "marks" ? (
                <div className="mt-4 space-y-5 md:mt-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h2 className="text-base font-bold text-[#0F172A]">Class Test Marks</h2>
                      <p className="text-xs text-slate-500">
                        Create a new test and record scores for all enrolled students in one click.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowTestForm((prev) => !prev)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-sky-700 sm:w-auto"
                    >
                      <Plus className="h-4 w-4" />
                      {showTestForm ? "Hide Form" : "New Test & Marks"}
                    </button>
                  </div>

                  {showTestForm && (
                    <form
                      onSubmit={(e) => void handleSaveTestSubmit(e)}
                      className="space-y-4 rounded-2xl border border-sky-200 bg-sky-50/40 p-4"
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <label className="block text-xs font-semibold text-slate-700">
                          Test Title
                          <input
                            required
                            minLength={2}
                            value={testTitle}
                            onChange={(e) => setTestTitle(e.target.value)}
                            placeholder="e.g. Unit Test 2 — Optics"
                            className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                          />
                        </label>
                        <label className="block text-xs font-semibold text-slate-700">
                          Subject
                          <input
                            value={testSubject}
                            onChange={(e) => setTestSubject(e.target.value)}
                            placeholder={selectedBatch?.subject || "e.g. Physics"}
                            className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                          />
                        </label>
                        <label className="block text-xs font-semibold text-slate-700">
                          Test Date
                          <input
                            type="date"
                            required
                            value={testDate}
                            onChange={(e) => setTestDate(e.target.value)}
                            className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                          />
                        </label>
                        <label className="block text-xs font-semibold text-slate-700">
                          Max Marks
                          <input
                            type="number"
                            min={1}
                            max={1000}
                            required
                            value={maxMarks}
                            onChange={(e) => setMaxMarks(e.target.value)}
                            className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                          />
                        </label>
                      </div>

                      {attendanceEntries.length === 0 ? (
                        <p className="text-xs text-slate-500">No students enrolled in this batch.</p>
                      ) : (
                        <div className="space-y-2.5 md:space-y-0 md:divide-y md:divide-slate-200/70 md:rounded-xl md:border md:border-slate-200 md:bg-white">
                          {attendanceEntries.map((stu) => (
                            <div
                              key={stu.student_id}
                              className="grid grid-cols-1 items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 md:grid-cols-12 md:rounded-none md:border-0 md:px-3.5 md:py-3"
                            >
                              <div className="sm:col-span-5">
                                <p className="text-xs font-bold text-[#0F172A]">{stu.full_name}</p>
                                <p className="text-[11px] text-slate-500">{stu.roll_number}</p>
                              </div>
                              <div className="sm:col-span-3">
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
                                  className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 py-2 text-sm sm:min-h-[38px] sm:text-xs"
                                />
                              </div>
                              <div className="sm:col-span-4">
                                <input
                                  type="text"
                                  placeholder="Remark (Optional)"
                                  value={remarksDraft[stu.student_id] ?? ""}
                                  onChange={(e) =>
                                    setRemarksDraft((prev) => ({
                                      ...prev,
                                      [stu.student_id]: e.target.value,
                                    }))
                                  }
                                  className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 py-2 text-sm sm:min-h-[38px] sm:text-xs"
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={savingTest}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-5 py-2 text-sm font-bold text-white hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                      >
                        {savingTest && <Loader2 className="h-4 w-4 animate-spin" />}
                        {savingTest ? "Saving..." : "Save Test Marks"}
                      </button>
                    </form>
                  )}

                  {tests.length === 0 ? (
                    <div className="py-8 text-center text-sm text-slate-500">
                      No test records found for this batch yet.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {tests.map((test) => (
                        <article
                          key={test.id}
                          className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="break-words text-sm font-bold text-[#0F172A]">
                                  {test.title}
                                </h3>
                                {test.subject && (
                                  <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-bold text-sky-700">
                                    {test.subject}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-500">
                                Date: {test.test_date} • Max Marks: {test.max_marks}
                              </p>
                            </div>
                            <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-slate-700 shadow-2xs">
                              {test.marks.length} Graded
                            </span>
                          </div>
                          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {test.marks.map((m) => {
                              const pct =
                                test.max_marks > 0
                                  ? Math.round((m.marks_obtained / test.max_marks) * 100)
                                  : 0;
                              return (
                                <div
                                  key={m.student_id}
                                  className="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="truncate text-xs font-bold text-[#0F172A]">
                                      {m.student_name}
                                    </span>
                                    <span className="shrink-0 text-xs font-extrabold text-sky-700">
                                      {m.marks_obtained}/{test.max_marks} ({pct}%)
                                    </span>
                                  </div>
                                  {m.remarks && (
                                    <p className="mt-0.5 text-[11px] text-slate-500">{m.remarks}</p>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              ) : activeTab === "materials" ? (
                <div className="mt-4 space-y-5 md:mt-5">
                  <form
                    onSubmit={(e) => void handleAddMaterialSubmit(e)}
                    className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4"
                  >
                    <h2 className="text-sm font-bold text-[#0F172A]">
                      Share Notes, Sample Papers or Assignments
                    </h2>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                        Title
                        <input
                          required
                          minLength={2}
                          value={matTitle}
                          onChange={(e) => setMatTitle(e.target.value)}
                          placeholder="e.g. Ray Optics Formula Sheet"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                        />
                      </label>
                      <label className="block text-xs font-semibold text-slate-700">
                        Type
                        <select
                          value={matType}
                          onChange={(e) => setMatType(e.target.value as MaterialType)}
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                        >
                          <option value="notes">Class Notes</option>
                          <option value="sample_paper">Sample Paper</option>
                          <option value="homework">Homework / DPP</option>
                        </select>
                      </label>
                    </div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Short Description
                      <input
                        value={matDesc}
                        onChange={(e) => setMatDesc(e.target.value)}
                        placeholder="Brief description of what students should study..."
                        className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                      />
                    </label>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="text-xs font-semibold text-slate-700">
                        <span className="block">Upload PDF / Image (Direct)</span>
                        <label className="mt-1 flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-sky-300 bg-sky-50/70 px-3 py-2 text-xs font-bold text-sky-700 transition hover:bg-sky-100">
                          {uploadingMaterialFile ? (
                            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                          ) : (
                            <Upload className="h-4 w-4 shrink-0" />
                          )}
                          <span className="truncate">
                            {uploadingMaterialFile
                              ? "Uploading..."
                              : uploadedMaterialName
                                ? uploadedMaterialName
                                : "Upload PDF / Image (Max 10MB)"}
                          </span>
                          <input
                            type="file"
                            accept="application/pdf,image/png,image/jpeg,image/webp,image/gif"
                            disabled={uploadingMaterialFile}
                            onChange={(e) => void handleMaterialFileChange(e)}
                            className="sr-only"
                          />
                        </label>
                      </div>

                      <label className="block text-xs font-semibold text-slate-700">
                        Or Google Drive / Resource Link (Optional)
                        <input
                          type="url"
                          value={matUrl}
                          onChange={(e) => setMatUrl(e.target.value)}
                          placeholder="https://drive.google.com/..."
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                        />
                      </label>
                    </div>
                    {materialNotice && (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                        <span>{materialNotice}</span>
                        <button
                          type="button"
                          onClick={() => setMaterialNotice(null)}
                          aria-label="Close notice"
                          className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                    <button
                      type="submit"
                      disabled={savingMaterial || uploadingMaterialFile}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-sm font-bold text-white hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                    >
                      {savingMaterial ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                      {savingMaterial ? "Publishing..." : "Publish Study Material"}
                    </button>
                  </form>

                  {materials.length === 0 ? (
                    <div className="py-8 text-center text-sm text-slate-500">
                      No study materials or assignments shared yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {materials.map((mat) => {
                        const meta = MATERIAL_LABELS[mat.material_type] ?? MATERIAL_LABELS.notes;
                        return (
                          <div
                            key={mat.id}
                            className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${meta.badge}`}
                                >
                                  {meta.label}
                                </span>
                                <h3 className="break-words text-sm font-bold text-[#0F172A]">
                                  {mat.title}
                                </h3>
                              </div>
                              {mat.description && (
                                <p className="mt-1 break-words text-xs text-slate-600">
                                  {mat.description}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              {mat.resource_url && (
                                <a
                                  href={mat.resource_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-bold text-sky-700 hover:bg-sky-100 sm:flex-initial"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                  Open Link
                                </a>
                              )}
                              <button
                                type="button"
                                disabled={deletingMaterialId === mat.id}
                                onClick={() => void handleDeleteMaterial(mat.id)}
                                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
                                aria-label={`Delete ${mat.title}`}
                              >
                                {deletingMaterialId === mat.id ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Trash2 className="h-4 w-4" />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : activeTab === "timetable" ? (
                <div className="mt-4 md:mt-5">
                  {selectedBatch ? (
                    <BatchTimetablePanel
                      session={session}
                      batch={selectedBatch}
                      onChanged={() => {
                        void listTimetableSlots(session)
                          .then((slots) => {
                            const assignedIds = new Set(batches.map((b) => b.id));
                            setTimetableSlots(
                              assignedIds.size > 0
                                ? slots.filter((s) => assignedIds.has(s.batch_id))
                                : slots,
                            );
                          })
                          .catch(() => undefined);
                      }}
                      onSuccess={(msg) => {
                        setError(null);
                        setToastMessage(msg);
                      }}
                      onError={(msg) => setError(msg)}
                    />
                  ) : (
                    <p className="py-6 text-center text-sm text-slate-500">
                      Select a batch to manage its weekly timetable.
                    </p>
                  )}
                </div>
              ) : activeTab === "notices" ? (
                <div className="mt-4 md:mt-5">
                  <NoticeBoardPanel
                    session={session}
                    instituteName={activeMembership.institute_name}
                    batches={batches}
                    notices={notices}
                    onNoticeCreated={(created) => setNotices((prev) => [created, ...prev])}
                    onNoticeDeleted={(noticeId) =>
                      setNotices((prev) => prev.filter((item) => item.id !== noticeId))
                    }
                    onError={(msg) => setError(msg)}
                  />
                </div>
              ) : (
                <div className="mt-4 space-y-6 md:mt-5">
                  {/* Generator Form */}
                  <form
                    onSubmit={(e) => void handleGenerateAiPaper(e)}
                    className="space-y-4 rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 sm:p-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="flex items-center gap-2 text-base font-bold text-[#0F172A]">
                          <Sparkles className="h-4 w-4 shrink-0 text-indigo-600" />
                          10-Second AI Test & Sample Paper Generator
                        </h2>
                        <p className="text-xs text-slate-600">
                          Enter class, subject, topic, and question types — AI instantly creates your question paper and answer key.
                        </p>
                      </div>
                      <span className="rounded-full bg-white px-3 py-1 text-[11px] font-bold text-indigo-700 shadow-2xs">
                        Target Batch: {selectedBatch?.name ?? "Select batch"}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className="block text-xs font-semibold text-slate-700">
                        Class / Level
                        <input
                          required
                          value={aiClassLevel}
                          onChange={(e) => setAiClassLevel(e.target.value)}
                          placeholder="e.g. Class 12"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                        />
                      </label>
                      <label className="block text-xs font-semibold text-slate-700">
                        Subject
                        <input
                          required
                          minLength={2}
                          value={aiSubject}
                          onChange={(e) => setAiSubject(e.target.value)}
                          placeholder="e.g. Physics"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                        />
                      </label>
                      <label className="block text-xs font-semibold text-slate-700">
                        Topic / Chapter
                        <input
                          required
                          minLength={2}
                          value={aiTopic}
                          onChange={(e) => setAiTopic(e.target.value)}
                          placeholder="e.g. Electrostatics & Gauss Law"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <label className="block text-xs font-semibold text-slate-700">
                        Question Type
                        <select
                          value={aiQuestionType}
                          onChange={(e) => setAiQuestionType(e.target.value as QuestionTypeChoice)}
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                        >
                          <option value="mcq">MCQ (Objective)</option>
                          <option value="short_answer">Short Answer (3M)</option>
                          <option value="long_answer">Long Answer (5M)</option>
                          <option value="mixed">Mixed (MCQ + Short + Long)</option>
                        </select>
                      </label>
                      <label className="block text-xs font-semibold text-slate-700">
                        Number of Questions
                        <input
                          type="number"
                          min={1}
                          max={25}
                          required
                          value={aiNumQuestions}
                          onChange={(e) => setAiNumQuestions(e.target.value)}
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                        />
                      </label>
                      <label className="block text-xs font-semibold text-slate-700">
                        Difficulty
                        <select
                          value={aiDifficulty}
                          onChange={(e) => setAiDifficulty(e.target.value as PaperDifficulty)}
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                        >
                          <option value="easy">Easy / Foundation</option>
                          <option value="medium">Medium / Board Level</option>
                          <option value="exam_level">Exam / Competitive Level</option>
                        </select>
                      </label>
                      <div className="flex items-end">
                        <button
                          type="submit"
                          disabled={generatingPaper}
                          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {generatingPaper ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Sparkles className="h-4 w-4" />
                          )}
                          {generatingPaper ? "Generating Paper..." : "Generate Question Paper"}
                        </button>
                      </div>
                    </div>
                  </form>

                  {aiStatusMsg && (
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-900 sm:text-sm">
                      {aiStatusMsg}
                    </div>
                  )}

                  {/* Generated Draft Preview */}
                  {generatedDraft && (
                    <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
                      <div className="flex flex-col justify-between gap-3 border-b border-slate-100 pb-4 lg:flex-row lg:items-center">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                              {QUESTION_TYPE_LABELS[generatedDraft.question_type]}
                            </span>
                            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                              Total Marks: {generatedDraft.total_marks}
                            </span>
                            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                              {generatedDraft.generator_source === "gemini"
                                ? "Gemini AI"
                                : "Smart Generator"}
                            </span>
                          </div>
                          <input
                            aria-label="Paper Title"
                            value={generatedDraft.title}
                            onChange={(e) =>
                              setGeneratedDraft((prev) =>
                                prev ? { ...prev, title: e.target.value } : prev,
                              )
                            }
                            className="mt-2 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-1.5 text-base font-extrabold text-[#0F172A] focus:border-indigo-500 focus:outline-none"
                          />
                        </div>

                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                          <button
                            type="button"
                            onClick={() => handlePrintExamPaper(generatedDraft, "student")}
                            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-slate-800 sm:w-auto"
                          >
                            <Printer className="h-4 w-4" />
                            Print Student Paper (PDF)
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePrintExamPaper(generatedDraft, "teacher")}
                            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700 sm:w-auto"
                          >
                            <FileText className="h-4 w-4" />
                            Print Teacher Copy + Answer Key (PDF)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              printPracticePaper({
                                paper: generatedDraft,
                                instituteName: activeMembership.institute_name,
                                mode: "paper_only",
                              })
                            }
                            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-[#0F172A] transition hover:bg-slate-50 sm:w-auto"
                          >
                            <Printer className="h-4 w-4" />
                            Question Paper PDF
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              printPracticePaper({
                                paper: generatedDraft,
                                instituteName: activeMembership.institute_name,
                                mode: "answer_key_only",
                              })
                            }
                            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-bold text-indigo-800 transition hover:bg-indigo-100 sm:w-auto"
                          >
                            <FileText className="h-4 w-4" />
                            Answer Key PDF
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePublishAiPaper()}
                            disabled={publishingPaper}
                            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                          >
                            {publishingPaper ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Send className="h-3.5 w-3.5" />
                            )}
                            {publishingPaper ? "Publishing..." : "Publish to Students"}
                          </button>
                        </div>
                      </div>

                      {/* Exam Security & Access Schedule Controls */}
                      <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 lg:grid-cols-2">
                        <div>
                          <p className="text-xs font-bold text-slate-700">
                            Paper Mode (Answer Key Control)
                          </p>
                          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <button
                              type="button"
                              onClick={() => setPublishPaperMode("practice")}
                              className={`min-h-[44px] rounded-xl border px-3 py-2 text-left text-xs font-bold transition ${
                                publishPaperMode === "practice"
                                  ? "border-indigo-500 bg-indigo-50 text-indigo-900"
                                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                              }`}
                            >
                              Practice Mode (Answer Key Visible)
                            </button>
                            <button
                              type="button"
                              onClick={() => setPublishPaperMode("exam")}
                              className={`min-h-[44px] rounded-xl border px-3 py-2 text-left text-xs font-bold transition ${
                                publishPaperMode === "exam"
                                  ? "border-amber-500 bg-amber-50 text-amber-900"
                                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                              }`}
                            >
                              Exam Mode (Answer Key Hidden)
                            </button>
                          </div>
                        </div>

                        <div>
                          <p className="text-xs font-bold text-slate-700">
                            Access Schedule (Time-Lock)
                          </p>
                          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <button
                              type="button"
                              onClick={() => setPublishScheduleMode("anytime")}
                              className={`min-h-[44px] rounded-xl border px-3 py-2 text-left text-xs font-bold transition ${
                                publishScheduleMode === "anytime"
                                  ? "border-indigo-500 bg-indigo-50 text-indigo-900"
                                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                              }`}
                            >
                              Anytime Access (24x7)
                            </button>
                            <button
                              type="button"
                              onClick={() => setPublishScheduleMode("scheduled")}
                              className={`min-h-[44px] rounded-xl border px-3 py-2 text-left text-xs font-bold transition ${
                                publishScheduleMode === "scheduled"
                                  ? "border-amber-500 bg-amber-50 text-amber-900"
                                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                              }`}
                            >
                              Scheduled Start Date &amp; Time
                            </button>
                          </div>

                          {publishScheduleMode === "scheduled" && (
                            <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                              <label className="block text-[11px] font-semibold text-slate-700">
                                Start Date &amp; Time *
                                <input
                                  type="datetime-local"
                                  required
                                  value={publishStartAt}
                                  onChange={(e) => setPublishStartAt(e.target.value)}
                                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
                                />
                              </label>
                              <label className="block text-[11px] font-semibold text-slate-700">
                                End Date &amp; Time (Optional)
                                <input
                                  type="datetime-local"
                                  value={publishEndAt}
                                  onChange={(e) => setPublishEndAt(e.target.value)}
                                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
                                />
                              </label>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-500">
                          {generatedDraft.questions.length} Questions Preview (Click Edit to modify inline)
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowDraftAnswerKey((prev) => !prev)}
                          className="inline-flex min-h-[36px] items-center gap-1 text-xs font-bold text-indigo-700 hover:underline"
                        >
                          {showDraftAnswerKey ? (
                            <>
                              <EyeOff className="h-3.5 w-3.5" /> Hide Answer Key
                            </>
                          ) : (
                            <>
                              <Eye className="h-3.5 w-3.5" /> Show Answer Key
                            </>
                          )}
                        </button>
                      </div>

                      <div className="space-y-3">
                        {generatedDraft.questions.map((q, idx) => {
                          const isEditing = editingQuestionId === q.id;
                          return (
                            <div
                              key={q.id}
                              className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <p className="break-words text-sm font-bold text-[#0F172A]">
                                  Q{idx + 1}. {q.prompt}
                                </p>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <span className="rounded-lg bg-white px-2 py-0.5 text-[11px] font-bold text-slate-600">
                                    {q.marks}M
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEditingQuestionId(isEditing ? null : q.id)
                                    }
                                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                                  >
                                    <Pencil className="h-3 w-3" />
                                    {isEditing ? "Done" : "Edit"}
                                  </button>
                                </div>
                              </div>

                              {isEditing ? (
                                <div className="mt-3 space-y-2.5 rounded-xl border border-indigo-200 bg-white p-3">
                                  <div>
                                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                      Question Text (Q{idx + 1})
                                    </label>
                                    <textarea
                                      rows={2}
                                      value={q.prompt}
                                      onChange={(e) =>
                                        handleUpdateDraftQuestion(q.id, {
                                          prompt: e.target.value,
                                        })
                                      }
                                      className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-[#0F172A] focus:border-indigo-500 focus:outline-none"
                                    />
                                  </div>

                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                    <div>
                                      <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                        Marks
                                      </label>
                                      <input
                                        type="number"
                                        min={1}
                                        max={20}
                                        value={q.marks}
                                        onChange={(e) =>
                                          handleUpdateDraftQuestion(q.id, {
                                            marks: Math.max(1, Number(e.target.value) || 1),
                                          })
                                        }
                                        className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#0F172A] focus:border-indigo-500 focus:outline-none"
                                      />
                                    </div>
                                    {q.question_type === "mcq" && (
                                      <div>
                                        <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                          Correct Option
                                        </label>
                                        <select
                                          value={q.correct_option_index ?? 0}
                                          onChange={(e) => {
                                            const nextIdx = Number(e.target.value);
                                            const optText = q.options[nextIdx] ?? "";
                                            handleUpdateDraftQuestion(q.id, {
                                              correct_option_index: nextIdx,
                                              answer_key: `(${String.fromCharCode(65 + nextIdx)}) ${optText}`,
                                            });
                                          }}
                                          className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] focus:border-indigo-500 focus:outline-none"
                                        >
                                          {q.options.map((_, oIdx) => (
                                            <option key={oIdx} value={oIdx}>
                                              Option {String.fromCharCode(65 + oIdx)}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                    )}
                                  </div>

                                  {q.question_type === "mcq" && q.options.length > 0 && (
                                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                      {q.options.map((opt, oIdx) => (
                                        <div key={oIdx}>
                                          <label className="text-[11px] font-bold text-slate-500">
                                            Option ({String.fromCharCode(65 + oIdx)})
                                          </label>
                                          <input
                                            type="text"
                                            value={opt}
                                            onChange={(e) => {
                                              const nextOpts = q.options.map((oldOpt, idx2) =>
                                                idx2 === oIdx ? e.target.value : oldOpt,
                                              );
                                              const nextAnswerKey =
                                                q.correct_option_index === oIdx
                                                  ? `(${String.fromCharCode(65 + oIdx)}) ${e.target.value}`
                                                  : q.answer_key;
                                              handleUpdateDraftQuestion(q.id, {
                                                options: nextOpts,
                                                answer_key: nextAnswerKey,
                                              });
                                            }}
                                            className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-[#0F172A] focus:border-indigo-500 focus:outline-none"
                                          />
                                        </div>
                                      ))}
                                    </div>
                                  )}

                                  <div>
                                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                      Answer Key
                                    </label>
                                    <input
                                      type="text"
                                      value={q.answer_key}
                                      onChange={(e) =>
                                        handleUpdateDraftQuestion(q.id, {
                                          answer_key: e.target.value,
                                        })
                                      }
                                      className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-[#0F172A] focus:border-indigo-500 focus:outline-none"
                                    />
                                  </div>

                                  <div>
                                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                      Step-by-Step Solution / Explanation
                                    </label>
                                    <textarea
                                      rows={2}
                                      value={q.explanation}
                                      onChange={(e) =>
                                        handleUpdateDraftQuestion(q.id, {
                                          explanation: e.target.value,
                                        })
                                      }
                                      className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-[#0F172A] focus:border-indigo-500 focus:outline-none"
                                    />
                                  </div>
                                </div>
                              ) : (
                                <>
                                  {q.question_type === "mcq" && q.options.length > 0 && (
                                    <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                                      {q.options.map((opt, oIdx) => {
                                        const isCorrect =
                                          showDraftAnswerKey && q.correct_option_index === oIdx;
                                        return (
                                          <div
                                            key={oIdx}
                                            className={`rounded-lg border px-3 py-2 text-xs ${
                                              isCorrect
                                                ? "border-emerald-300 bg-emerald-50 font-bold text-emerald-900"
                                                : "border-slate-200 bg-white text-slate-700"
                                            }`}
                                          >
                                            ({String.fromCharCode(65 + oIdx)}) {opt}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}

                                  {showDraftAnswerKey && (
                                    <div className="mt-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950">
                                      <p>
                                        <strong>Answer Key:</strong> {q.answer_key}
                                      </p>
                                      {q.explanation && (
                                        <p className="mt-0.5 text-emerald-800">{q.explanation}</p>
                                      )}
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Published Papers List */}
                  <div>
                    <h3 className="text-sm font-bold text-[#0F172A]">
                      Published Practice Papers ({aiPapers.length})
                    </h3>
                    {aiPapers.length === 0 ? (
                      <p className="mt-3 text-xs text-slate-500">
                        No AI practice papers published for this batch yet.
                      </p>
                    ) : (
                      <div className="mt-3 divide-y divide-slate-100 rounded-2xl border border-slate-200/80">
                        {aiPapers.map((paper) => (
                          <div key={paper.id} className="px-4 py-3.5">
                            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                                    {QUESTION_TYPE_LABELS[paper.question_type]}
                                  </span>
                                  {paper.paper_mode === "exam" ? (
                                    <span
                                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                        paper.answer_key_released
                                          ? "bg-emerald-50 text-emerald-700"
                                          : "bg-amber-50 text-amber-800"
                                      }`}
                                    >
                                      {paper.answer_key_released
                                        ? "Exam Mode • Key Released"
                                        : "Exam Mode • Key Hidden"}
                                    </span>
                                  ) : (
                                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                                      Practice Mode
                                    </span>
                                  )}
                                  {paper.scheduled_start_at && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-bold text-sky-800">
                                      <Lock className="h-3 w-3" />
                                      {new Date(paper.scheduled_start_at).toLocaleString("en-IN", {
                                        day: "numeric",
                                        month: "short",
                                        hour: "numeric",
                                        minute: "2-digit",
                                      })}
                                      {paper.scheduled_end_at
                                        ? ` – ${new Date(paper.scheduled_end_at).toLocaleString("en-IN", {
                                            day: "numeric",
                                            month: "short",
                                            hour: "numeric",
                                            minute: "2-digit",
                                          })}`
                                        : ""}
                                    </span>
                                  )}
                                  <span className="text-xs font-semibold text-slate-500">
                                    {paper.class_level} • {paper.questions.length} Qs •{" "}
                                    {paper.total_marks} Marks
                                  </span>
                                </div>
                                <p className="mt-1 break-words text-sm font-bold text-[#0F172A]">
                                  {paper.title}
                                </p>
                                <p className="text-xs text-slate-500">Topic: {paper.topic}</p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                {paper.paper_mode === "exam" && (
                                  <button
                                    type="button"
                                    disabled={releasingKeyPaperId === paper.id}
                                    onClick={() => void handleToggleAiPaperAnswerKey(paper)}
                                    className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-60 sm:flex-initial ${
                                      paper.answer_key_released
                                        ? "border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                                        : "bg-emerald-600 text-white hover:bg-emerald-700"
                                    }`}
                                  >
                                    {releasingKeyPaperId === paper.id ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <KeyRound className="h-3.5 w-3.5" />
                                    )}
                                    {paper.answer_key_released
                                      ? "Hide Answer Key"
                                      : "Release Answer Key"}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    editingSchedulePaperId === paper.id
                                      ? setEditingSchedulePaperId(null)
                                      : openEditPaperSchedule(paper)
                                  }
                                  className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition sm:flex-initial ${
                                    editingSchedulePaperId === paper.id
                                      ? "border-sky-300 bg-sky-50 text-sky-800"
                                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                  }`}
                                >
                                  <Clock className="h-3.5 w-3.5" />
                                  {editingSchedulePaperId === paper.id ? "Close" : "Edit Schedule"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    printPracticePaper({
                                      paper,
                                      instituteName: activeMembership.institute_name,
                                      mode: "paper_only",
                                    })
                                  }
                                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 sm:flex-initial"
                                >
                                  <Printer className="h-3.5 w-3.5" />
                                  Question Paper PDF
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    printPracticePaper({
                                      paper,
                                      instituteName: activeMembership.institute_name,
                                      mode: "answer_key_only",
                                    })
                                  }
                                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800 hover:bg-indigo-100 sm:flex-initial"
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                  Answer Key PDF
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingPaperId === paper.id}
                                  onClick={() => void handleDeleteAiPaper(paper.id)}
                                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
                                  aria-label={`Delete ${paper.title}`}
                                >
                                  {deletingPaperId === paper.id ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-4 w-4" />
                                  )}
                                </button>
                              </div>
                            </div>

                            {editingSchedulePaperId === paper.id && (
                              <div className="mt-3 rounded-2xl border border-sky-200 bg-sky-50/50 p-3.5">
                                <div className="grid gap-3 sm:grid-cols-2">
                                  <div>
                                    <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-600">
                                      Paper Mode
                                    </label>
                                    <div className="mt-1.5 flex gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setEditPaperMode("practice")}
                                        className={`flex-1 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                                          editPaperMode === "practice"
                                            ? "border-indigo-300 bg-indigo-600 text-white"
                                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                        }`}
                                      >
                                        Practice
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditPaperMode("exam")}
                                        className={`flex-1 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                                          editPaperMode === "exam"
                                            ? "border-indigo-300 bg-indigo-600 text-white"
                                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                        }`}
                                      >
                                        Exam
                                      </button>
                                    </div>
                                  </div>

                                  <div>
                                    <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-600">
                                      Availability Window
                                    </label>
                                    <div className="mt-1.5 flex gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setEditScheduleMode("anytime")}
                                        className={`flex-1 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                                          editScheduleMode === "anytime"
                                            ? "border-sky-300 bg-sky-600 text-white"
                                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                        }`}
                                      >
                                        Anytime
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditScheduleMode("scheduled")}
                                        className={`flex-1 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                                          editScheduleMode === "scheduled"
                                            ? "border-sky-300 bg-sky-600 text-white"
                                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                        }`}
                                      >
                                        Scheduled
                                      </button>
                                    </div>
                                  </div>
                                </div>

                                {editScheduleMode === "scheduled" && (
                                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                                    <div>
                                      <label className="block text-[11px] font-semibold text-slate-600">
                                        Start Date &amp; Time
                                      </label>
                                      <input
                                        type="datetime-local"
                                        value={editStartAt}
                                        onChange={(e) => setEditStartAt(e.target.value)}
                                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-sky-500 focus:outline-none"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[11px] font-semibold text-slate-600">
                                        End Date &amp; Time (Optional)
                                      </label>
                                      <input
                                        type="datetime-local"
                                        value={editEndAt}
                                        onChange={(e) => setEditEndAt(e.target.value)}
                                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-sky-500 focus:outline-none"
                                      />
                                    </div>
                                  </div>
                                )}

                                <div className="mt-3 flex flex-wrap justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditingSchedulePaperId(null)}
                                    className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingSchedulePaperId === paper.id}
                                    onClick={() => void handleSavePaperSchedule(paper)}
                                    className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-60"
                                  >
                                    {savingSchedulePaperId === paper.id && (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    )}
                                    Save Schedule
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      {/* Private "My Salary" Modal (Teacher-only) */}
      {canViewMySalary && showMySalary && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={() => setShowMySalary(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="My Salary & Slip"
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-t-3xl bg-white p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                    <IndianRupee className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-base font-extrabold text-[#0F172A] sm:text-lg">My Salary</h2>
                    <p className="text-xs text-slate-500">
                      Private monthly salary &amp; attendance breakdown • {activeMembership.institute_name}
                    </p>
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close My Salary"
                onClick={() => setShowMySalary(false)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
                <span>Select Month:</span>
                <input
                  type="month"
                  value={salaryMonth}
                  onChange={(e) => setSalaryMonth(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-semibold text-[#0F172A]"
                />
              </label>

              {myPayroll && (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold ${
                    myPayroll.status === "paid"
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-amber-100 text-amber-800"
                  }`}
                >
                  {myPayroll.status === "paid" ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Paid{myPayroll.paid_date ? ` • ${myPayroll.paid_date}` : ""}
                    </>
                  ) : (
                    <>
                      <Clock className="h-3.5 w-3.5" />
                      Pending
                    </>
                  )}
                </span>
              )}
            </div>

            {loadingSalary ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm font-semibold text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-sky-600" />
                Loading your salary details...
              </div>
            ) : salaryError ? (
              <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-center">
                <p className="text-xs font-semibold text-rose-800 sm:text-sm">{salaryError}</p>
                <button
                  type="button"
                  onClick={() => void loadMyPayroll()}
                  className="mt-3 inline-flex min-h-[38px] items-center justify-center rounded-xl bg-rose-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
                >
                  Retry
                </button>
              </div>
            ) : myPayroll ? (
              <div className="mt-4 space-y-4">
                {/* Net Payable Card */}
                <div className="rounded-2xl border border-slate-200/80 bg-gradient-to-br from-slate-50 to-sky-50/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-slate-500">Net Payable ({myPayroll.payroll_month})</p>
                      <p className="mt-1 text-2xl font-extrabold text-[#0F172A]">
                        ₹{myPayroll.net_payable.toLocaleString("en-IN")}
                      </p>
                    </div>
                    <div className="text-right text-xs text-slate-600">
                      <p className="font-bold text-[#0F172A]">{myPayroll.full_name}</p>
                      <p className="capitalize">
                        {myPayroll.salary_type === "per_class"
                          ? `Per-Class • ₹${myPayroll.per_class_rate.toLocaleString("en-IN")}/class`
                          : `Fixed Monthly • ₹${myPayroll.monthly_salary.toLocaleString("en-IN")}/mo`}
                      </p>
                    </div>
                  </div>
                  {myPayroll.monthly_salary === 0 && myPayroll.per_class_rate === 0 && (
                    <p className="mt-2.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                      Your salary structure has not been configured yet by your Institute Owner.
                    </p>
                  )}
                </div>

                {/* Attendance Breakdown */}
                <div>
                  <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">
                    Monthly Attendance ({myPayroll.days_in_month} days)
                  </h3>
                  <div className="mt-2 grid grid-cols-4 gap-2">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-center">
                      <p className="text-[11px] font-bold text-emerald-700">P (Present)</p>
                      <p className="mt-0.5 text-lg font-extrabold text-emerald-900">{myPayroll.present_days}</p>
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 text-center">
                      <p className="text-[11px] font-bold text-amber-700">HD (Half Day)</p>
                      <p className="mt-0.5 text-lg font-extrabold text-amber-900">{myPayroll.half_days}</p>
                    </div>
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-2.5 text-center">
                      <p className="text-[11px] font-bold text-indigo-700">PL (Paid Leave)</p>
                      <p className="mt-0.5 text-lg font-extrabold text-indigo-900">{myPayroll.paid_leave_days}</p>
                    </div>
                    <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-2.5 text-center">
                      <p className="text-[11px] font-bold text-rose-700">A (Absent)</p>
                      <p className="mt-0.5 text-lg font-extrabold text-rose-900">{myPayroll.absent_days}</p>
                    </div>
                  </div>
                </div>

                {/* Earnings & Deductions Breakdown */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">
                    Salary &amp; Deduction Breakdown
                  </h3>
                  <dl className="mt-3 space-y-2 text-sm">
                    <div className="flex items-center justify-between">
                      <dt className="text-slate-600">
                        {myPayroll.salary_type === "per_class"
                          ? `Base (${myPayroll.classes_taken_total} classes × ₹${myPayroll.per_class_rate.toLocaleString("en-IN")})`
                          : `Base Monthly Salary (₹${myPayroll.per_day_rate.toLocaleString("en-IN")}/day)`}
                      </dt>
                      <dd className="font-bold text-[#0F172A]">
                        ₹{myPayroll.base_salary.toLocaleString("en-IN")}
                      </dd>
                    </div>
                    {myPayroll.salary_type === "fixed_monthly" && (
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <dt>
                          Free Paid Leaves: {myPayroll.free_paid_leaves_per_month} • Excess Absent Days:{" "}
                          {myPayroll.excess_absent_days}
                        </dt>
                        <dd>Half Days: {myPayroll.half_days}</dd>
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <dt className="text-slate-600">Absent / Half-Day Deduction</dt>
                      <dd className="font-bold text-rose-600">
                        -₹{myPayroll.deduction_amount.toLocaleString("en-IN")}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-slate-600">Advance Paid</dt>
                      <dd className="font-bold text-amber-700">
                        -₹{myPayroll.advance_paid.toLocaleString("en-IN")}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between border-t border-slate-200 pt-2.5 text-base font-extrabold text-[#0F172A]">
                      <dt>Net Payable</dt>
                      <dd>₹{myPayroll.net_payable.toLocaleString("en-IN")}</dd>
                    </div>
                  </dl>
                  {myPayroll.status === "paid" && myPayroll.payment_mode && (
                    <p className="mt-2.5 text-xs font-medium text-emerald-700">
                      Payment Mode: {myPayroll.payment_mode.replace("_", " ").toUpperCase()}
                    </p>
                  )}
                  {myPayroll.notes && (
                    <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
                      <span className="font-bold text-slate-700">Note:</span> {myPayroll.notes}
                    </p>
                  )}
                </div>

                {/* Action Footer */}
                <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setShowMySalary(false)}
                    className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => printSalarySlip(activeMembership.institute_name, myPayroll)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-sm font-bold text-white shadow-xs hover:bg-sky-700"
                  >
                    <Printer className="h-4 w-4" />
                    Print / Save Salary Slip
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      <PrintableExamPaperSheet
        paper={printExamTarget?.paper ?? null}
        instituteName={activeMembership.institute_name}
        version={printExamTarget?.version ?? null}
      />
    </div>
  );
}
