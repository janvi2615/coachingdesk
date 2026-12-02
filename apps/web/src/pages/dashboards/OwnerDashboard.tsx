import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Award,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  GraduationCap,
  History,
  ImagePlus,
  IndianRupee,
  KeyRound,
  Loader2,
  Megaphone,
  MessageCircle,
  MoreHorizontal,
  MoreVertical,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
  Zap,
} from "lucide-react";

import { ConfirmationToast } from "../../components/ConfirmationToast";
import { EnquiriesPanel } from "../../components/EnquiriesPanel";
import { NoticeBoardPanel } from "../../components/NoticeBoardPanel";
import { OwnerPaywallScreen } from "../../components/OwnerPaywallScreen";
import { OwnerStaffPayrollPanel } from "../../components/OwnerStaffPayrollPanel";
import { TestsMarksPanel } from "../../components/TestsMarksPanel";
import { TopBar } from "../../components/TopBar";
import { getPublicEnv } from "../../lib/env";
import { printFeeReceipt } from "../../lib/printReceipt";
import { printSubscriptionReceipt } from "../../lib/printSubscriptionReceipt";
import { computeBatchRankForStudent, printMonthlyProgressCard } from "../../lib/printProgressCard";
import { uploadCoachingAsset } from "../../lib/storage";
import {
  assignBatchTeacher,
  createBatch,
  createBulkBatchFees,
  createFee,
  createStaff,
  createStudent,
  deleteBatch,
  deleteFee,
  deleteStaff,
  deleteStudent,
  enrollStudentInBatch,
  generateMonthlyFees,
  getBatchAttendance,
  listAcademicHistory,
  listBatches,
  listBatchTests,
  listEnquiries,
  listFees,
  listNotices,
  listStaff,
  listStudents,
  promoteBatch,
  saveFeeSettings,
  updateBatch,
  updateEnquiry,
  updateFeeStatus,
  updateStaff,
  updateStudent,
} from "../../lib/operationsClient";
import {
  buildAbsenteeAlertMessage,
  buildFeePaymentUrl,
  buildFeeReceiptMessage,
  buildFeeReminderMessage,
  buildStudentInviteMessage,
  buildTeacherInviteMessage,
  buildTeacherInviteUrl,
  buildWhatsAppUrl,
} from "../../lib/whatsapp";
import type {
  AcademicHistoryItem,
  AttendanceEntryItem,
  BatchItem,
  EnquiryItem,
  FeesSummary,
  FeeStatus,
  InstituteMembership,
  NoticeItem,
  PaymentMode,
  StaffMemberItem,
  StudentFeeItem,
  StudentItem,
  SubscriptionStatusResponse,
  TestItem,
} from "../../types/api";

interface OwnerDashboardProps {
  userEmail: string | null;
  accessToken: string | null;
  memberships: InstituteMembership[];
  activeMembership: InstituteMembership;
  onSelectInstitute: (instituteId: string) => void;
  onSwitchToTeacherView?: () => void;
  onSignOut: () => void;
  trialDaysRemaining?: number | null;
  subscriptionStatus?: SubscriptionStatusResponse | null;
  onSubscriptionUpdated?: (updated: SubscriptionStatusResponse) => void;
  onRefreshSubscription?: () => Promise<void>;
}

type OwnerTab = "batches" | "students" | "tests" | "notices" | "fees" | "staff" | "history" | "billing";
type ActiveModal = "batch" | "student" | "teacher" | null;
type FeeFilter = "all" | FeeStatus;
type BatchDetailTab = "students" | "attendance" | "marks";

interface DeleteConfirmTarget {
  kind: "batch" | "student" | "staff" | "fee";
  id: string;
  name: string;
}

interface WhatsAppShareBanner {
  title: string;
  subtitle: string;
  url: string;
  inviteLink?: string;
}

function formatProperName(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (word.length > 1 ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word.toUpperCase()))
    .join(" ");
}

function lastTenDigits(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
}

function generateTempTeacherPassword(): string {
  const digits = Math.floor(1000 + Math.random() * 9000);
  return `Teach@${digits}`;
}

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  faculty: "Teacher",
  counselor: "Counselor",
  front_desk: "Front Desk",
};

export function OwnerDashboard({
  userEmail,
  accessToken,
  memberships,
  activeMembership,
  onSelectInstitute,
  onSwitchToTeacherView,
  onSignOut,
  trialDaysRemaining,
  subscriptionStatus,
  onSubscriptionUpdated,
  onRefreshSubscription,
}: OwnerDashboardProps) {
  const [activeTab, setActiveTab] = useState<OwnerTab>("batches");
  const [showMoreNav, setShowMoreNav] = useState<boolean>(false);
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [showRenewalModal, setShowRenewalModal] = useState<boolean>(false);

  const isSubscriptionExpiringSoon = Boolean(
    subscriptionStatus &&
      !subscriptionStatus.is_blocked &&
      (subscriptionStatus.status === "active" || subscriptionStatus.status === "trialing") &&
      subscriptionStatus.days_remaining >= 0 &&
      subscriptionStatus.days_remaining <= 3,
  );
  const subscriptionExpiryDate =
    subscriptionStatus?.status === "active"
      ? subscriptionStatus.current_period_ends_at || subscriptionStatus.trial_ends_at
      : subscriptionStatus?.trial_ends_at || null;

  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [enquiries, setEnquiries] = useState<EnquiryItem[]>([]);
  const [studentsSubView, setStudentsSubView] = useState<"students" | "enquiries">("students");
  const [convertingEnquiryId, setConvertingEnquiryId] = useState<string | null>(null);
  const [staff, setStaff] = useState<StaffMemberItem[]>([]);
  const [notices, setNotices] = useState<NoticeItem[]>([]);
  const [academicHistory, setAcademicHistory] = useState<AcademicHistoryItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedStudentFolderId, setSelectedStudentFolderId] = useState<string | null>(null);
  const [shareBanner, setShareBanner] = useState<WhatsAppShareBanner | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteConfirmTarget | null>(null);
  const [deletingItem, setDeletingItem] = useState<boolean>(false);

  // Batch form state (create & edit)
  const [editingBatch, setEditingBatch] = useState<BatchItem | null>(null);
  const [batchName, setBatchName] = useState("");
  const [batchSubject, setBatchSubject] = useState("");
  const [batchSchedule, setBatchSchedule] = useState("");
  const [batchMonthlyFee, setBatchMonthlyFee] = useState("");
  const [batchTeacherKey, setBatchTeacherKey] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Batch Detail modal state (Students / Attendance / Marks)
  const [detailBatch, setDetailBatch] = useState<BatchItem | null>(null);
  const [detailTab, setDetailTab] = useState<BatchDetailTab>("students");
  const [detailDate, setDetailDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [detailAttendance, setDetailAttendance] = useState<AttendanceEntryItem[]>([]);
  const [detailTests, setDetailTests] = useState<TestItem[]>([]);
  const [loadingBatchDetail, setLoadingBatchDetail] = useState<boolean>(false);

  // Student form state (create & edit) & Student Details modal state
  const [modalError, setModalError] = useState<string | null>(null);
  const [detailStudent, setDetailStudent] = useState<StudentItem | null>(null);
  const [openStudentMenuId, setOpenStudentMenuId] = useState<string | null>(null);
  const [generatingProgressCardId, setGeneratingProgressCardId] = useState<string | null>(null);
  const [copiedCredStudentId, setCopiedCredStudentId] = useState<string | null>(null);
  const [editingStudent, setEditingStudent] = useState<StudentItem | null>(null);
  const [stuName, setStuName] = useState("");
  const [stuPhone, setStuPhone] = useState("");
  const [stuRoll, setStuRoll] = useState("");
  const [stuCourse, setStuCourse] = useState("");
  const [stuParentName, setStuParentName] = useState("");
  const [stuParentPhone, setStuParentPhone] = useState("");
  const [stuBatchId, setStuBatchId] = useState("");
  const [stuMonthlyFee, setStuMonthlyFee] = useState("");
  const [stuEditBatchIds, setStuEditBatchIds] = useState<string[]>([]);

  // 1-Click Batch Promotion modal state
  const [promotingBatch, setPromotingBatch] = useState<BatchItem | null>(null);
  const [promoNewName, setPromoNewName] = useState("");
  const [promoMonthlyFee, setPromoMonthlyFee] = useState("");
  const [promoSchedule, setPromoSchedule] = useState("");
  const [promoTeacherKey, setPromoTeacherKey] = useState("");
  const [promoSessionLabel, setPromoSessionLabel] = useState("2025-26");
  const [promoArchiveSession, setPromoArchiveSession] = useState(true);
  const [promoSelectedStudentIds, setPromoSelectedStudentIds] = useState<string[]>([]);
  const [promoting, setPromoting] = useState(false);

  // Teacher / Staff form state (invite & edit)
  const [editingStaff, setEditingStaff] = useState<StaffMemberItem | null>(null);
  const [teachName, setTeachName] = useState("");
  const [teachEmail, setTeachEmail] = useState("");
  const [teachPhone, setTeachPhone] = useState("");
  const [teachTempPassword, setTeachTempPassword] = useState(() => generateTempTeacherPassword());
  const [showTeachPassword, setShowTeachPassword] = useState(false);
  const [teachRole, setTeachRole] = useState<"faculty" | "admin" | "front_desk">("faculty");
  const [teachBatchIds, setTeachBatchIds] = useState<string[]>([]);

  // Enroll existing student & quick action loading states
  const [enrollTargetByBatch, setEnrollTargetByBatch] = useState<Record<string, string>>({});
  const [enrollingBatchId, setEnrollingBatchId] = useState<string | null>(null);
  const [updatingBatchTeacherId, setUpdatingBatchTeacherId] = useState<string | null>(null);
  const [updatingFeeId, setUpdatingFeeId] = useState<string | null>(null);

  // Fees & Receipts state (Stage 4)
  const [fees, setFees] = useState<StudentFeeItem[]>([]);
  const [feeSummary, setFeeSummary] = useState<FeesSummary>({
    total_collected: 0,
    total_pending: 0,
    paid_count: 0,
    pending_count: 0,
    verification_pending_count: 0,
  });
  const [upiId, setUpiId] = useState("");
  const [savedUpiId, setSavedUpiId] = useState("");
  const [upiPayeeName, setUpiPayeeName] = useState(activeMembership.institute_name);
  const [upiQrImageUrl, setUpiQrImageUrl] = useState("");
  const [uploadingQr, setUploadingQr] = useState(false);
  const [defaultMonthlyFee, setDefaultMonthlyFee] = useState("");
  const [instituteAddress, setInstituteAddress] = useState("");
  const [autoGenerateMonthlyFees, setAutoGenerateMonthlyFees] = useState(false);
  const [feeDueDay, setFeeDueDay] = useState("10");
  const [generatingMonthlyFees, setGeneratingMonthlyFees] = useState(false);
  const [savingUpi, setSavingUpi] = useState(false);
  const [upiSavedMsg, setUpiSavedMsg] = useState<string | null>(null);
  const [feeFilter, setFeeFilter] = useState<FeeFilter>("all");
  const [selectedFeeFolderId, setSelectedFeeFolderId] = useState<string | null>(null);
  const [pendingBreakdownOpen, setPendingBreakdownOpen] = useState(false);
  const [feeSearch, setFeeSearch] = useState("");
  const [feeModeByRow, setFeeModeByRow] = useState<Record<string, PaymentMode>>({});

  // Add single / bulk fee form state (kept separate & clear)
  const [feeFormMode, setFeeFormMode] = useState<"none" | "single" | "bulk">("none");
  const [feeStudentFilterBatchId, setFeeStudentFilterBatchId] = useState("");
  const [feeStudentSearch, setFeeStudentSearch] = useState("");
  const [feeStudentId, setFeeStudentId] = useState("");
  const [feeBatchId, setFeeBatchId] = useState("");
  const [feeLabel, setFeeLabel] = useState("");
  const [feeAmount, setFeeAmount] = useState("");
  const [feeDueDate, setFeeDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [feeEntryStatus, setFeeEntryStatus] = useState<"pending" | "paid">("pending");
  const [feeEntryPaymentMode, setFeeEntryPaymentMode] = useState<PaymentMode>("cash");
  const [feeNotes, setFeeNotes] = useState("");
  const [feeFormError, setFeeFormError] = useState<string | null>(null);
  const [savingFee, setSavingFee] = useState(false);

  const session = useMemo(
    () => ({
      accessToken,
      instituteId: activeMembership.institute_id,
    }),
    [accessToken, activeMembership.institute_id],
  );

  const loadAll = useCallback(async () => {
    // Only show full-screen spinner on first initialization; silent revalidate if data already present
    if (batches.length === 0) {
      setLoading(true);
    }
    setError(null);
    try {
      const [batchRows, studentRows, staffRows, feeRes, noticeRows, historyRows, enquiryRows] =
        await Promise.all([
          listBatches(session),
          listStudents(session),
          listStaff(session),
          listFees(session),
          listNotices(session).catch(() => []),
          listAcademicHistory(session).catch(() => []),
          listEnquiries(session).catch(() => []),
        ]);
      setBatches(batchRows);
      setStudents(studentRows);
      setStaff(staffRows);
      setNotices(noticeRows);
      setAcademicHistory(historyRows);
      setEnquiries(enquiryRows);
      setFees(feeRes.fees ?? []);
      setFeeSummary(
        feeRes.summary ?? {
          total_collected: 0,
          total_pending: 0,
          paid_count: 0,
          pending_count: 0,
          verification_pending_count: 0,
        },
      );
      const settingsObj = feeRes.settings;
      const loadedUpi = settingsObj?.upi_id ?? "";
      setUpiId(loadedUpi);
      setSavedUpiId(loadedUpi);
      setUpiPayeeName(settingsObj?.upi_payee_name || activeMembership.institute_name);
      setUpiQrImageUrl(settingsObj?.upi_qr_image_url ?? "");
      const defaultFee = settingsObj?.default_monthly_fee ?? 0;
      setDefaultMonthlyFee(defaultFee > 0 ? String(defaultFee) : "");
      setInstituteAddress(settingsObj?.institute_address ?? "");
      setAutoGenerateMonthlyFees(Boolean(settingsObj?.auto_generate_monthly_fees));
      setFeeDueDay(String(settingsObj?.fee_due_day ?? 10));
      setFeeAmount((current) => (!current && defaultFee > 0 ? String(defaultFee) : current));
      setStuBatchId((current) => current || batchRows[0]?.id || "");
      setFeeBatchId((current) =>
        current && batchRows.some((b) => b.id === current) ? current : (batchRows[0]?.id ?? ""),
      );
      setFeeStudentId((current) =>
        current && studentRows.some((s) => s.id === current) ? current : (studentRows[0]?.id ?? ""),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load coaching data. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [session, activeMembership.institute_name, batches.length]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!shareBanner) {
      return;
    }
    const timer = window.setTimeout(() => setShareBanner(null), 4000);
    return () => window.clearTimeout(timer);
  }, [shareBanner]);

  useEffect(() => {
    if (!actionBanner) {
      return;
    }
    const timer = window.setTimeout(() => setActionBanner(null), 4000);
    return () => window.clearTimeout(timer);
  }, [actionBanner]);

  useEffect(() => {
    if (!upiSavedMsg) {
      return;
    }
    const timer = window.setTimeout(() => setUpiSavedMsg(null), 4000);
    return () => window.clearTimeout(timer);
  }, [upiSavedMsg]);

  const teachersOnly = useMemo(
    () => staff.filter((m) => m.role === "faculty" || m.role === "owner" || m.role === "admin"),
    [staff],
  );

  const batchMap = useMemo(() => new Map(batches.map((b) => [b.id, b])), [batches]);
  const studentMap = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);

  const uniqueStudents = useMemo(
    () => Array.from(new Map(students.map((s) => [s.id, s])).values()),
    [students],
  );

  const selectableFeeStudents = useMemo(() => {
    const q = feeStudentSearch.trim().toLowerCase();
    return uniqueStudents.filter((s) => {
      if (feeStudentFilterBatchId && !s.batch_ids.includes(feeStudentFilterBatchId)) {
        return false;
      }
      if (!q) {
        return true;
      }
      const batchNames = s.batch_ids
        .map((bId) => batchMap.get(bId)?.name ?? "")
        .join(" ")
        .toLowerCase();
      return (
        s.full_name.toLowerCase().includes(q) ||
        s.roll_number.toLowerCase().includes(q) ||
        s.phone_e164.toLowerCase().includes(q) ||
        batchNames.includes(q)
      );
    });
  }, [uniqueStudents, feeStudentFilterBatchId, feeStudentSearch, batchMap]);

  useEffect(() => {
    if (selectableFeeStudents.length === 0) {
      setFeeStudentId("");
      return;
    }
    if (!selectableFeeStudents.some((s) => s.id === feeStudentId)) {
      setFeeStudentId(selectableFeeStudents[0].id);
    }
  }, [selectableFeeStudents, feeStudentId]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return uniqueStudents;
    }
    return uniqueStudents.filter(
      (s) =>
        s.full_name.toLowerCase().includes(q) ||
        s.phone_e164.toLowerCase().includes(q) ||
        (s.roll_number ?? "").toLowerCase().includes(q),
    );
  }, [uniqueStudents, searchQuery]);

  const unassignedStudents = useMemo(
    () => uniqueStudents.filter((s) => !s.batch_ids.some((id) => batchMap.has(id))),
    [uniqueStudents, batchMap],
  );

  const folderStudents = useMemo(() => {
    if (!selectedStudentFolderId) {
      return [];
    }
    if (selectedStudentFolderId === "unassigned") {
      return unassignedStudents;
    }
    return uniqueStudents.filter((s) => s.batch_ids.includes(selectedStudentFolderId));
  }, [selectedStudentFolderId, uniqueStudents, unassignedStudents]);

  const computedFeeSummary = useMemo(() => {
    let totalCollected = 0;
    let upiCollected = 0;
    let cashCollected = 0;
    let bankCollected = 0;
    let totalPending = 0;
    let paidCount = 0;
    let pendingCount = 0;
    let verificationPendingCount = 0;
    for (const f of fees) {
      if (f.status === "paid") {
        totalCollected += f.amount;
        paidCount += 1;
        const mode = (f.payment_mode || "upi").toLowerCase();
        if (mode === "cash") {
          cashCollected += f.amount;
        } else if (mode === "bank") {
          bankCollected += f.amount;
        } else {
          upiCollected += f.amount;
        }
      } else {
        totalPending += f.amount;
        if (f.status === "verification_pending") {
          verificationPendingCount += 1;
        } else {
          pendingCount += 1;
        }
      }
    }
    if (fees.length === 0) {
      return {
        ...feeSummary,
        upi_collected: feeSummary.upi_collected ?? 0,
        cash_collected: feeSummary.cash_collected ?? 0,
        bank_collected: feeSummary.bank_collected ?? 0,
      };
    }
    return {
      total_collected: Math.round(totalCollected * 100) / 100,
      upi_collected: Math.round(upiCollected * 100) / 100,
      cash_collected: Math.round(cashCollected * 100) / 100,
      bank_collected: Math.round(bankCollected * 100) / 100,
      total_pending: Math.round(totalPending * 100) / 100,
      paid_count: paidCount,
      pending_count: pendingCount,
      verification_pending_count: verificationPendingCount,
    };
  }, [fees, feeSummary]);

  const pendingBreakdown = useMemo(() => {
    const unpaid = fees.filter((f) => f.status !== "paid");
    const byBatch = new Map<string, { batchName: string; amount: number; count: number }>();
    for (const f of unpaid) {
      const stuBatches = (studentMap.get(f.student_id)?.batch_ids ?? [])
        .map((id) => batchMap.get(id)?.name)
        .filter((n): n is string => Boolean(n));
      const names = f.batch_names && f.batch_names.length > 0 ? f.batch_names : stuBatches;
      const label = names.length > 0 ? names.join(", ") : "Unassigned";
      const cur = byBatch.get(label) ?? { batchName: label, amount: 0, count: 0 };
      cur.amount = Math.round((cur.amount + f.amount) * 100) / 100;
      cur.count += 1;
      byBatch.set(label, cur);
    }
    const byStudent = new Map<
      string,
      { studentId: string; studentName: string; batchLabel: string; amount: number; count: number }
    >();
    for (const f of unpaid) {
      const stuBatches = (studentMap.get(f.student_id)?.batch_ids ?? [])
        .map((id) => batchMap.get(id)?.name)
        .filter((n): n is string => Boolean(n));
      const names = f.batch_names && f.batch_names.length > 0 ? f.batch_names : stuBatches;
      const cur = byStudent.get(f.student_id) ?? {
        studentId: f.student_id,
        studentName: f.student_name,
        batchLabel: names.join(", ") || "Unassigned",
        amount: 0,
        count: 0,
      };
      cur.amount = Math.round((cur.amount + f.amount) * 100) / 100;
      cur.count += 1;
      byStudent.set(f.student_id, cur);
    }
    return {
      batches: Array.from(byBatch.values()).sort((a, b) => b.amount - a.amount),
      students: Array.from(byStudent.values()).sort((a, b) => b.amount - a.amount),
    };
  }, [fees, studentMap, batchMap]);

  const feeMatchesFolder = useMemo(() => {
    return (f: StudentFeeItem, folderId: string): boolean => {
      const stuBatchIds = studentMap.get(f.student_id)?.batch_ids ?? [];
      const activeBatchIds = stuBatchIds.filter((id) => batchMap.has(id));
      if (folderId === "unassigned") {
        return activeBatchIds.length === 0;
      }
      if (activeBatchIds.includes(folderId)) {
        return true;
      }
      const targetBatchName = batchMap.get(folderId)?.name;
      return Boolean(targetBatchName && (f.batch_names ?? []).includes(targetBatchName));
    };
  }, [studentMap, batchMap]);

  const feeFolderStats = useMemo(() => {
    const byBatchId = new Map<
      string,
      {
        totalFees: number;
        paidStudentsCount: number;
        pendingStudentsCount: number;
        totalPendingAmount: number;
      }
    >();

    for (const b of batches) {
      const batchFees = fees.filter((f) => feeMatchesFolder(f, b.id));
      const paidStudentIds = new Set(
        batchFees.filter((f) => f.status === "paid").map((f) => f.student_id),
      );
      const pendingFees = batchFees.filter((f) => f.status !== "paid");
      const pendingStudentIds = new Set(pendingFees.map((f) => f.student_id));
      const totalPendingAmount = Math.round(
        pendingFees.reduce((sum, f) => sum + f.amount, 0) * 100,
      ) / 100;
      byBatchId.set(b.id, {
        totalFees: batchFees.length,
        paidStudentsCount: paidStudentIds.size,
        pendingStudentsCount: pendingStudentIds.size,
        totalPendingAmount,
      });
    }

    const unassignedFees = fees.filter((f) => feeMatchesFolder(f, "unassigned"));
    const unassignedPaidIds = new Set(
      unassignedFees.filter((f) => f.status === "paid").map((f) => f.student_id),
    );
    const unassignedPending = unassignedFees.filter((f) => f.status !== "paid");
    const unassignedPendingIds = new Set(unassignedPending.map((f) => f.student_id));

    return {
      byBatchId,
      unassigned: {
        totalFees: unassignedFees.length,
        paidStudentsCount: unassignedPaidIds.size,
        pendingStudentsCount: unassignedPendingIds.size,
        totalPendingAmount:
          Math.round(unassignedPending.reduce((sum, f) => sum + f.amount, 0) * 100) / 100,
      },
    };
  }, [batches, fees, feeMatchesFolder]);

  const folderScopedFees = useMemo(() => {
    if (selectedFeeFolderId === null) {
      return fees;
    }
    return fees.filter((f) => feeMatchesFolder(f, selectedFeeFolderId));
  }, [fees, selectedFeeFolderId, feeMatchesFolder]);

  const folderFeeCounts = useMemo(() => {
    let paid = 0;
    let pending = 0;
    let verificationPending = 0;
    for (const f of folderScopedFees) {
      if (f.status === "paid") {
        paid += 1;
      } else if (f.status === "verification_pending") {
        verificationPending += 1;
      } else {
        pending += 1;
      }
    }
    return {
      all: folderScopedFees.length,
      paid,
      pending,
      verificationPending,
    };
  }, [folderScopedFees]);

  const filteredFees = useMemo(() => {
    const q = feeSearch.trim().toLowerCase();
    return folderScopedFees.filter((f) => {
      if (feeFilter !== "all" && f.status !== feeFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      const fallbackBatches = (studentMap.get(f.student_id)?.batch_ids ?? [])
        .map((id) => batchMap.get(id)?.name ?? "")
        .filter(Boolean);
      const batchText = [...(f.batch_names ?? []), ...fallbackBatches].join(" ").toLowerCase();
      return (
        f.student_name.toLowerCase().includes(q) ||
        f.roll_number.toLowerCase().includes(q) ||
        f.fee_label.toLowerCase().includes(q) ||
        f.receipt_number.toLowerCase().includes(q) ||
        f.utr_number.toLowerCase().includes(q) ||
        batchText.includes(q)
      );
    });
  }, [folderScopedFees, feeFilter, feeSearch, studentMap, batchMap]);

  const appUrl =
    getPublicEnv().publicAppUrl ||
    (typeof window !== "undefined" ? window.location.origin : "https://coachingdesk.in");
  const teacherShareOrigin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : appUrl;

  const matchingPhonesWarning = useMemo(() => {
    const s10 = lastTenDigits(stuPhone);
    const p10 = lastTenDigits(stuParentPhone);
    return Boolean(s10 && p10 && s10 === p10);
  }, [stuPhone, stuParentPhone]);

  const loadBatchDetailData = useCallback(
    async (batchId: string, dateStr: string) => {
      setLoadingBatchDetail(true);
      try {
        const [attRes, testRows] = await Promise.all([
          getBatchAttendance(session, batchId, dateStr),
          listBatchTests(session, batchId),
        ]);
        setDetailAttendance(attRes.entries ?? []);
        setDetailTests(testRows ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to load batch details. Please try again.");
      } finally {
        setLoadingBatchDetail(false);
      }
    },
    [session],
  );

  function openBatchDetail(batch: BatchItem) {
    const today = new Date().toISOString().slice(0, 10);
    setDetailBatch(batch);
    setDetailTab("students");
    setDetailDate(today);
    setDetailAttendance([]);
    setDetailTests([]);
    void loadBatchDetailData(batch.id, today);
  }

  function openCreateBatchModal() {
    setError(null);
    setEditingBatch(null);
    setBatchName("");
    setBatchSubject("");
    setBatchSchedule("");
    setBatchMonthlyFee("");
    setBatchTeacherKey("");
    setActiveModal("batch");
  }

  function openEditBatchModal(batch: BatchItem) {
    setError(null);
    setEditingBatch(batch);
    setBatchName(batch.name);
    setBatchSubject(batch.subject);
    setBatchSchedule(batch.schedule_text);
    setBatchMonthlyFee(batch.monthly_fee !== undefined && batch.monthly_fee !== null ? String(batch.monthly_fee) : "");
    const matchedTeacher = teachersOnly.find(
      (t) =>
        (batch.teacher_user_id && t.user_id === batch.teacher_user_id) ||
        (batch.teacher_name && t.full_name === batch.teacher_name),
    );
    setBatchTeacherKey(matchedTeacher?.id ?? "");
    setActiveModal("batch");
  }

  function openStudentModal(preselectedBatchId?: string) {
    setError(null);
    setModalError(null);
    setEditingStudent(null);
    setConvertingEnquiryId(null);
    setStuName("");
    setStuPhone("");
    setStuRoll("");
    setStuCourse("");
    setStuParentName("");
    setStuParentPhone("");
    const defaultBatchId = preselectedBatchId ?? batches[0]?.id ?? "";
    setStuBatchId(defaultBatchId);
    const matchedBatch = batches.find((b) => b.id === defaultBatchId);
    setStuMonthlyFee(
      matchedBatch?.monthly_fee !== undefined && matchedBatch?.monthly_fee !== null
        ? String(matchedBatch.monthly_fee)
        : "",
    );
    setStuEditBatchIds([]);
    setActiveModal("student");
  }

  function handleConvertEnquiryToAdmission(enquiry: EnquiryItem) {
    openStudentModal(enquiry.interested_batch_id ?? undefined);
    setStuName(enquiry.student_name);
    setStuPhone(enquiry.parent_phone);
    setStuParentPhone(enquiry.parent_phone);
    setConvertingEnquiryId(enquiry.id);
  }

  async function handleGenerateProgressCard(stu: StudentItem) {
    setGeneratingProgressCardId(stu.id);
    try {
      const primaryBatchId = stu.batch_ids[0];
      const primaryBatchName = primaryBatchId
        ? (batchMap.get(primaryBatchId)?.name ?? "Enrolled Batch")
        : stu.course || "Enrolled Batch";
      const tests = primaryBatchId ? await listBatchTests(session, primaryBatchId) : [];
      const rankStats = computeBatchRankForStudent({
        studentId: stu.id,
        tests,
      });
      const monthLabel = new Date().toLocaleDateString("en-IN", {
        month: "long",
        year: "numeric",
      });
      printMonthlyProgressCard({
        instituteName: activeMembership.institute_name,
        instituteAddress: instituteAddress || undefined,
        monthLabel,
        studentName: stu.full_name,
        rollNumber: stu.roll_number || undefined,
        batchName: primaryBatchName,
        attendancePercentage:
          typeof stu.attendance_percentage === "number" ? stu.attendance_percentage : null,
        attendancePresent: stu.attendance_present ?? 0,
        attendanceTotal: stu.attendance_total ?? 0,
        batchRank: rankStats.batchRank,
        totalStudentsInBatch: rankStats.totalStudentsInBatch,
        overallMarksPercentage: rankStats.overallMarksPercentage,
        tests: rankStats.studentTests,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate Monthly Progress Card.");
    } finally {
      setGeneratingProgressCardId(null);
    }
  }

  function openEditStudentModal(student: StudentItem) {
    setError(null);
    setModalError(null);
    setDetailStudent(null);
    setEditingStudent(student);
    setStuName(student.full_name);
    setStuPhone(student.phone_e164.replace(/^\+91/, ""));
    setStuRoll(student.roll_number);
    setStuCourse(student.course ?? "");
    setStuParentName(student.parent_name);
    setStuParentPhone(student.parent_phone_e164.replace(/^\+91/, ""));
    setStuMonthlyFee(
      student.monthly_fee !== undefined && student.monthly_fee !== null
        ? String(student.monthly_fee)
        : "",
    );
    setStuEditBatchIds(student.batch_ids);
    setActiveModal("student");
  }

  function openPromoteBatchModal(batch: BatchItem) {
    setError(null);
    setPromotingBatch(batch);
    const nextClassMatch = batch.name.match(/^(.*?\bClass\s+)(\d+)(.*)$/i);
    const suggestedName = nextClassMatch
      ? `${nextClassMatch[1]}${Number(nextClassMatch[2]) + 1}${nextClassMatch[3]}`
      : `${batch.name} (Next Session)`;
    setPromoNewName(suggestedName);
    setPromoMonthlyFee(
      batch.monthly_fee !== undefined && batch.monthly_fee !== null
        ? String(batch.monthly_fee)
        : "",
    );
    setPromoSchedule(batch.schedule_text ?? "");
    const matchedTeacher = staff.find(
      (s) =>
        (batch.teacher_user_id && s.user_id === batch.teacher_user_id) ||
        (batch.teacher_name && s.full_name.toLowerCase() === batch.teacher_name.toLowerCase()),
    );
    setPromoTeacherKey(matchedTeacher?.id ?? "");
    const nowYear = new Date().getFullYear();
    setPromoSessionLabel(`${nowYear - 1}-${String(nowYear).slice(-2)}`);
    setPromoArchiveSession(true);
    const enrolled = students
      .filter((s) => s.batch_ids.includes(batch.id))
      .map((s) => s.id);
    setPromoSelectedStudentIds(enrolled);
  }

  async function handlePromoteBatchSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!promotingBatch) {
      return;
    }
    setPromoting(true);
    setError(null);
    try {
      const selectedStaff = staff.find((s) => s.id === promoTeacherKey);
      const parsedFee = promoMonthlyFee.trim() ? Number(promoMonthlyFee.trim()) : null;
      const result = await promoteBatch(session, promotingBatch.id, {
        new_name: promoNewName.trim(),
        new_monthly_fee: parsedFee !== null && !Number.isNaN(parsedFee) ? parsedFee : null,
        teacher_user_id: selectedStaff?.user_id ?? null,
        teacher_name: selectedStaff?.full_name ?? "",
        schedule_text: promoSchedule.trim(),
        student_ids: promoSelectedStudentIds,
        session_label: promoSessionLabel.trim(),
        archive_prior_session: promoArchiveSession,
      });
      setPromotingBatch(null);
      setActionBanner(
        `Promoted ${result.promoted_student_count} student(s) to ${result.batch.name}!` +
          (result.carried_dues_count > 0
            ? ` ${result.carried_dues_count} unpaid due(s) carried as Previous Session Dues.`
            : ""),
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to promote batch. Please try again.");
    } finally {
      setPromoting(false);
    }
  }

  async function handleCopyStudentCredentials(student: StudentItem) {
    const cleanPhone = student.phone_e164.replace(/^\+91/, "");
    const quickUrl = `${appUrl}/?role=student&phone=${encodeURIComponent(cleanPhone)}&pin=${encodeURIComponent(student.login_pin)}`;
    const text = [
      `${activeMembership.institute_name} — Student Portal Login`,
      `Name: ${student.full_name}`,
      student.roll_number ? `Roll No: ${student.roll_number}` : "",
      `Mobile: ${student.phone_e164}`,
      `4-Digit PIN: ${student.login_pin || "N/A"}`,
      `Login Link: ${quickUrl}`,
    ]
      .filter(Boolean)
      .join("\n");
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      setCopiedCredStudentId(student.id);
      setActionBanner(`Copied login credentials for ${student.full_name}!`);
      setTimeout(() => setCopiedCredStudentId((curr) => (curr === student.id ? null : curr)), 2500);
    } catch {
      setActionBanner(`Mobile: ${student.phone_e164} | PIN: ${student.login_pin}`);
    }
  }

  function openInviteTeacherModal() {
    setError(null);
    setEditingStaff(null);
    setTeachName("");
    setTeachEmail("");
    setTeachPhone("");
    setTeachTempPassword(generateTempTeacherPassword());
    setShowTeachPassword(false);
    setTeachRole("faculty");
    setTeachBatchIds([]);
    setActiveModal("teacher");
  }

  function openEditStaffModal(member: StaffMemberItem) {
    setError(null);
    setEditingStaff(member);
    setTeachName(member.full_name);
    setTeachEmail(member.email);
    setTeachPhone(member.phone_e164.replace(/^\+91/, ""));
    setTeachRole(
      member.role === "admin" || member.role === "front_desk" ? member.role : "faculty",
    );
    setTeachBatchIds(member.assigned_batch_ids ?? []);
    setActiveModal("teacher");
  }

  async function handleSaveBatchSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const chosenTeacher = teachersOnly.find((t) => t.id === batchTeacherKey);
      const parsedFee = batchMonthlyFee.trim() === "" ? null : Number(batchMonthlyFee);
      if (editingBatch) {
        await updateBatch(session, editingBatch.id, {
          name: batchName,
          subject: batchSubject,
          schedule_text: batchSchedule,
          monthly_fee: parsedFee,
          teacher_user_id: chosenTeacher?.user_id ?? null,
          teacher_name: chosenTeacher?.full_name ?? "",
        });
        setActionBanner(`Batch "${batchName.trim()}" updated successfully.`);
      } else {
        await createBatch(session, {
          name: batchName,
          subject: batchSubject,
          schedule_text: batchSchedule,
          monthly_fee: parsedFee,
          teacher_user_id: chosenTeacher?.user_id ?? null,
          teacher_name: chosenTeacher?.full_name ?? "",
        });
        setActionBanner(`New batch "${batchName.trim()}" created successfully.`);
      }
      setEditingBatch(null);
      setBatchName("");
      setBatchSubject("");
      setBatchSchedule("");
      setBatchMonthlyFee("");
      setBatchTeacherKey("");
      setActiveModal(null);
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : editingBatch
            ? "Failed to update batch. Please try again."
            : "Failed to create batch. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveStudentSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setModalError(null);
    const formattedName = formatProperName(stuName);
    const formattedParentName = formatProperName(stuParentName);
    const trimmedPhone = stuPhone.trim();
    const trimmedParentPhone = stuParentPhone.trim();
    const trimmedRoll = stuRoll.trim();
    const trimmedCourse = stuCourse.trim();
    const trimmedFee = stuMonthlyFee.trim();

    if (formattedName.length < 2) {
      setModalError("Please enter the student's full name (at least 2 characters).");
      return;
    }
    if (trimmedPhone.replace(/\D/g, "").length < 8) {
      setModalError("Please enter a valid student mobile number (at least 8 digits).");
      return;
    }
    const parsedStudentFee = trimmedFee ? Number(trimmedFee) : null;
    if (
      parsedStudentFee !== null &&
      (!Number.isFinite(parsedStudentFee) || parsedStudentFee < 0 || parsedStudentFee > 500000)
    ) {
      setModalError("Monthly fee must be a valid amount between ₹0 and ₹5,00,000.");
      return;
    }

    setSubmitting(true);
    try {
      if (editingStudent) {
        await updateStudent(session, editingStudent.id, {
          full_name: formattedName,
          phone: trimmedPhone,
          parent_name: formattedParentName,
          parent_phone: trimmedParentPhone,
          roll_number: trimmedRoll,
          course: trimmedCourse,
          monthly_fee: parsedStudentFee,
          clear_monthly_fee: parsedStudentFee === null,
          batch_ids: stuEditBatchIds,
        });
        setActionBanner(`Updated details for ${formattedName}.`);
      } else {
        const created = await createStudent(session, {
          full_name: formattedName,
          phone: trimmedPhone,
          parent_name: formattedParentName,
          parent_phone: trimmedParentPhone,
          roll_number: trimmedRoll,
          course: trimmedCourse,
          monthly_fee: parsedStudentFee,
          batch_id: stuBatchId || null,
        });
        const msg = buildStudentInviteMessage({
          studentName: created.full_name,
          phoneE164: created.phone_e164,
          loginPin: created.login_pin,
          instituteName: activeMembership.institute_name,
          appUrl,
        });
        setShareBanner({
          title: `${created.full_name} added! (PIN: ${created.login_pin})`,
          subtitle:
            "Share 1-click login link, mobile number, and 4-digit PIN with the student via WhatsApp.",
          url: buildWhatsAppUrl(created.parent_phone_e164 || created.phone_e164, msg),
        });
        if (convertingEnquiryId) {
          try {
            await updateEnquiry(session, convertingEnquiryId, { status: "converted" });
          } catch {
            // Non-blocking: student is already created
          }
          setConvertingEnquiryId(null);
          setStudentsSubView("students");
        }
      }
      setEditingStudent(null);
      setStuName("");
      setStuPhone("");
      setStuRoll("");
      setStuCourse("");
      setStuParentName("");
      setStuParentPhone("");
      setStuEditBatchIds([]);
      setModalError(null);
      setActiveModal(null);
      setActiveTab("students");
      await loadAll();
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : editingStudent
            ? "Failed to update student. Please try again."
            : "Failed to add student. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveTeacherSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    const formattedName = formatProperName(teachName);
    try {
      if (editingStaff) {
        await updateStaff(session, editingStaff.id, {
          full_name: formattedName,
          phone: editingStaff.status === "pending" ? teachPhone : undefined,
          role: editingStaff.role === "owner" ? undefined : teachRole,
          assigned_batch_ids: teachBatchIds,
        });
        setActionBanner(`Updated details for ${formattedName}.`);
      } else {
        const created = await createStaff(session, {
          full_name: formattedName,
          email: teachEmail,
          phone: teachPhone,
          temporary_password: teachTempPassword.trim(),
          role: teachRole,
          assigned_batch_ids: teachBatchIds,
        });
        const inviteUrl = buildTeacherInviteUrl({
          appUrl: teacherShareOrigin,
          email: created.email,
          instituteId: activeMembership.institute_id,
        });
        const msg = buildTeacherInviteMessage({
          teacherName: created.full_name,
          email: created.email,
          instituteName: activeMembership.institute_name,
          instituteId: activeMembership.institute_id,
          appUrl: teacherShareOrigin,
          phoneE164: created.phone_e164,
          loginPin: created.login_pin,
          temporaryPassword: teachTempPassword.trim(),
          authReady: created.auth_ready,
        });
        setShareBanner({
          title: created.auth_ready
            ? `${created.full_name}'s Teacher account has been activated!`
            : `${created.full_name} added!${created.login_pin ? ` (PIN: ${created.login_pin})` : ""}`,
          subtitle: created.auth_ready
            ? "Share email and temporary password via WhatsApp for direct login."
            : created.phone_e164 && created.login_pin
              ? "Share Teacher Mobile number + 4-digit PIN or sign-up link via WhatsApp."
              : "Share or copy direct teacher signup link via WhatsApp.",
          url: buildWhatsAppUrl(created.phone_e164, msg),
          inviteLink: created.auth_ready ? `${teacherShareOrigin}/` : inviteUrl,
        });
      }
      setEditingStaff(null);
      setTeachName("");
      setTeachEmail("");
      setTeachPhone("");
      setTeachBatchIds([]);
      setActiveModal(null);
      setActiveTab("staff");
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : editingStaff
            ? "Failed to update staff member. Please try again."
            : "Failed to add teacher. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) {
      return;
    }
    setDeletingItem(true);
    setError(null);
    try {
      if (deleteTarget.kind === "batch") {
        await deleteBatch(session, deleteTarget.id);
        if (detailBatch?.id === deleteTarget.id) {
          setDetailBatch(null);
        }
        setActionBanner(`Batch "${deleteTarget.name}" removed successfully.`);
      } else if (deleteTarget.kind === "student") {
        await deleteStudent(session, deleteTarget.id);
        setActionBanner(`Student "${deleteTarget.name}" removed successfully.`);
      } else if (deleteTarget.kind === "fee") {
        await deleteFee(session, deleteTarget.id);
        setActionBanner(`Fee record "${deleteTarget.name}" deleted successfully.`);
      } else {
        await deleteStaff(session, deleteTarget.id);
        setActionBanner(`"${deleteTarget.name}" removed from staff list.`);
      }
      setDeleteTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete item. Please try again.");
    } finally {
      setDeletingItem(false);
    }
  }

  async function handleChangeBatchTeacher(batchId: string, staffId: string) {
    const selected = teachersOnly.find((t) => t.id === staffId);
    setUpdatingBatchTeacherId(batchId);
    setError(null);
    try {
      await assignBatchTeacher(
        session,
        batchId,
        selected?.user_id ?? null,
        selected?.full_name ?? "",
      );
      setActionBanner(
        selected
          ? `Assigned ${selected.full_name} to the batch.`
          : "Removed teacher assignment from the batch.",
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update teacher. Please try again.");
    } finally {
      setUpdatingBatchTeacherId(null);
    }
  }

  async function handleEnrollExisting(batchId: string) {
    const studentId = enrollTargetByBatch[batchId];
    if (!studentId) {
      return;
    }
    setEnrollingBatchId(batchId);
    setError(null);
    try {
      await enrollStudentInBatch(session, batchId, studentId);
      setEnrollTargetByBatch((prev) => ({ ...prev, [batchId]: "" }));
      setActionBanner("Student enrolled in batch successfully.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to enroll student in batch. Please try again.");
    } finally {
      setEnrollingBatchId(null);
    }
  }

  function normalizedDueDay(): number {
    const parsed = Number(feeDueDay);
    if (!Number.isFinite(parsed)) {
      return 10;
    }
    return Math.min(28, Math.max(1, Math.round(parsed)));
  }

  async function persistQrImageChange(nextQrUrl: string, successText: string) {
    const trimmedUpi = upiId.trim();
    const validUpi = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/.test(trimmedUpi)
      ? trimmedUpi
      : savedUpiId;
    const saved = await saveFeeSettings(session, {
      upi_id: validUpi,
      upi_payee_name: upiPayeeName || activeMembership.institute_name,
      default_monthly_fee: Number(defaultMonthlyFee) || 0,
      upi_qr_image_url: nextQrUrl,
      auto_generate_monthly_fees: autoGenerateMonthlyFees,
      fee_due_day: normalizedDueDay(),
      institute_address: instituteAddress.trim(),
    });
    setUpiQrImageUrl(saved.upi_qr_image_url ?? nextQrUrl);
    setUpiSavedMsg(successText);
  }

  async function handleQrFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    setUploadingQr(true);
    setError(null);
    setFeeFormError(null);
    setUpiSavedMsg(null);
    try {
      const publicUrl = await uploadCoachingAsset(
        file,
        "upi-qr",
        activeMembership.institute_id,
      );
      setUpiQrImageUrl(publicUrl);
      await persistQrImageChange(
        publicUrl,
        "Custom UPI QR image uploaded and saved successfully!",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to upload QR image. Please try again.";
      setError(msg);
      setFeeFormError(msg);
    } finally {
      setUploadingQr(false);
      event.target.value = "";
    }
  }

  async function handleRemoveQrImage() {
    setUploadingQr(true);
    setError(null);
    setFeeFormError(null);
    setUpiSavedMsg(null);
    try {
      setUpiQrImageUrl("");
      await persistQrImageChange("", "Custom UPI QR image removed successfully.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to remove QR image. Please try again.";
      setError(msg);
      setFeeFormError(msg);
    } finally {
      setUploadingQr(false);
    }
  }

  async function handleToggleAutoMonthlyFees(enabled: boolean) {
    setAutoGenerateMonthlyFees(enabled);
    setSavingUpi(true);
    setError(null);
    setFeeFormError(null);
    setUpiSavedMsg(null);
    try {
      const trimmedUpi = upiId.trim();
      const validUpi = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/.test(trimmedUpi)
        ? trimmedUpi
        : savedUpiId;
      const saved = await saveFeeSettings(session, {
        upi_id: validUpi,
        upi_payee_name: upiPayeeName || activeMembership.institute_name,
        default_monthly_fee: Number(defaultMonthlyFee) || 0,
        upi_qr_image_url: upiQrImageUrl,
        auto_generate_monthly_fees: enabled,
        fee_due_day: normalizedDueDay(),
        institute_address: instituteAddress.trim(),
      });
      setAutoGenerateMonthlyFees(Boolean(saved.auto_generate_monthly_fees));
      setUpiSavedMsg(
        enabled
          ? "Auto-Generate Monthly Fees enabled! Monthly pending fees will generate automatically."
          : "Auto-Generate Monthly Fees disabled.",
      );
      if (enabled) {
        await loadAll();
      }
    } catch (err) {
      setAutoGenerateMonthlyFees(!enabled);
      const msg = err instanceof Error ? err.message : "Failed to update auto-fee settings. Please try again.";
      setError(msg);
      setFeeFormError(msg);
    } finally {
      setSavingUpi(false);
    }
  }

  async function handleGenerateMonthlyFeesNow() {
    setGeneratingMonthlyFees(true);
    setError(null);
    setFeeFormError(null);
    setUpiSavedMsg(null);
    try {
      const result = await generateMonthlyFees(session);
      await loadAll();
      if (result.created_count > 0) {
        setUpiSavedMsg(
          `Generated pending fees for ${result.created_count} student${result.created_count === 1 ? "" : "s"} for ${result.billing_month} (${result.fee_label})!` +
            (result.skipped_existing_count > 0
              ? ` (${result.skipped_existing_count} already existing skipped)`
              : ""),
        );
      } else {
        setUpiSavedMsg(
          `No new duplicate fees created for ${result.billing_month} (` +
            `${result.skipped_existing_count} already generated, ${result.skipped_no_fee_count} without batch/default fee).`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to generate monthly fees. Please try again.";
      setError(msg);
      setFeeFormError(msg);
    } finally {
      setGeneratingMonthlyFees(false);
    }
  }

  async function handleSaveUpiSettings(event: React.FormEvent) {
    event.preventDefault();
    setSavingUpi(true);
    setError(null);
    setFeeFormError(null);
    setUpiSavedMsg(null);
    try {
      const saved = await saveFeeSettings(session, {
        upi_id: upiId,
        upi_payee_name: upiPayeeName || activeMembership.institute_name,
        default_monthly_fee: Number(defaultMonthlyFee) || 0,
        upi_qr_image_url: upiQrImageUrl,
        auto_generate_monthly_fees: autoGenerateMonthlyFees,
        fee_due_day: normalizedDueDay(),
        institute_address: instituteAddress.trim(),
      });
      setUpiId(saved.upi_id);
      setSavedUpiId(saved.upi_id);
      setUpiPayeeName(saved.upi_payee_name);
      setUpiQrImageUrl(saved.upi_qr_image_url ?? "");
      setInstituteAddress(saved.institute_address ?? instituteAddress.trim());
      setAutoGenerateMonthlyFees(Boolean(saved.auto_generate_monthly_fees));
      setFeeDueDay(String(saved.fee_due_day ?? normalizedDueDay()));
      setUpiSavedMsg(
        saved.upi_id
          ? `UPI ID (${saved.upi_id}) and fee settings saved successfully!`
          : "Fee and receipt settings saved successfully!",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save UPI settings. Please try again.";
      setError(msg);
      setFeeFormError(msg);
    } finally {
      setSavingUpi(false);
    }
  }

  function openSingleFeeForm() {
    setFeeFormError(null);
    setError(null);
    setFeeStudentFilterBatchId("");
    setFeeStudentSearch("");
    setFeeEntryStatus("pending");
    setFeeEntryPaymentMode("cash");
    setFeeFormMode((prev) => (prev === "single" ? "none" : "single"));
  }

  function openBulkFeeForm() {
    setFeeFormError(null);
    setError(null);
    const targetBatchId = feeBatchId || batches[0]?.id || "";
    if (targetBatchId) {
      setFeeBatchId(targetBatchId);
      const batchFee = batchMap.get(targetBatchId)?.monthly_fee;
      if (batchFee !== undefined && batchFee !== null && batchFee > 0) {
        setFeeAmount(String(batchFee));
      } else if (defaultMonthlyFee) {
        setFeeAmount(defaultMonthlyFee);
      }
    }
    setFeeFormMode((prev) => (prev === "bulk" ? "none" : "bulk"));
  }

  function handleBulkBatchSelectChange(nextBatchId: string) {
    setFeeBatchId(nextBatchId);
    const batchFee = batchMap.get(nextBatchId)?.monthly_fee;
    if (batchFee !== undefined && batchFee !== null && batchFee > 0) {
      setFeeAmount(String(batchFee));
    }
  }

  async function handleCreateFeeSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFeeFormError(null);
    setError(null);
    const cleanLabel = feeLabel.trim();
    if (cleanLabel.length < 2) {
      setFeeFormError("Fee description must be at least 2 characters long.");
      return;
    }
    const amountVal = Number(feeAmount);
    if (!Number.isFinite(amountVal) || amountVal <= 0) {
      setFeeFormError("Fee amount must be greater than 0.");
      return;
    }
    setSavingFee(true);
    try {
      if (feeFormMode === "bulk") {
        if (!feeBatchId) {
          setFeeFormError("Please select a batch first.");
          return;
        }
        const bulkRes = await createBulkBatchFees(session, {
          batch_id: feeBatchId,
          fee_label: cleanLabel,
          billing_month: feeDueDate.slice(0, 7),
          amount: amountVal,
          due_date: feeDueDate,
          notes: feeNotes,
        });
        const batchName = batchMap.get(feeBatchId)?.name ?? "Batch";
        setActionBanner(
          bulkRes.created_count > 0
            ? `Generated fees for ${bulkRes.created_count} student${bulkRes.created_count === 1 ? "" : "s"} in ${batchName}`
            : `Fee "${cleanLabel}" already exists for all students in ${batchName}.`,
        );
      } else {
        if (!feeStudentId) {
          setFeeFormError("Please select a student from the list.");
          return;
        }
        const created = await createFee(session, {
          student_id: feeStudentId,
          fee_label: cleanLabel,
          billing_month: feeDueDate.slice(0, 7),
          amount: amountVal,
          due_date: feeDueDate,
          status: feeEntryStatus,
          payment_mode: feeEntryStatus === "paid" ? feeEntryPaymentMode : "",
          notes: feeNotes,
        });
        setActionBanner(
          `Saved "${created.fee_label}" fee for ${created.student_name}!`,
        );
      }
      setFeeLabel("");
      setFeeNotes("");
      setFeeStudentSearch("");
      setFeeFormMode("none");
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save fee entry. Please try again.";
      setFeeFormError(msg);
      setError(msg);
    } finally {
      setSavingFee(false);
    }
  }

  async function handleToggleFeeStatus(
    fee: StudentFeeItem,
    nextStatus: FeeStatus,
    explicitMode?: PaymentMode,
  ) {
    setUpdatingFeeId(fee.id);
    setError(null);
    setFeeFormError(null);
    try {
      const mode = explicitMode || feeModeByRow[fee.id] || "upi";
      const updatedFee = await updateFeeStatus(
        session,
        fee.id,
        nextStatus,
        nextStatus === "paid" ? mode : "",
      );
      if (nextStatus === "paid" && updatedFee) {
        try {
          printFeeReceipt({
            instituteName: activeMembership.institute_name,
            instituteAddress,
            receiptNumber: updatedFee.receipt_number || "PAID",
            studentName: updatedFee.student_name,
            rollNumber: updatedFee.roll_number,
            batchOrClass:
              updatedFee.batch_names?.join(", ") ||
              studentMap.get(updatedFee.student_id)?.course ||
              "",
            feeLabel: updatedFee.fee_label,
            billingMonth: updatedFee.billing_month,
            amount: updatedFee.amount,
            paymentMode: updatedFee.payment_mode || mode,
            paidAt: updatedFee.paid_at,
            dueDate: updatedFee.due_date,
            utrNumber: updatedFee.utr_number,
          });
        } catch {
          // Ignore popup-blocked environments
        }
      }
      setActionBanner(
        nextStatus === "paid"
          ? `Marked ${fee.student_name}'s fee as PAID (${mode.toUpperCase()})! Official receipt ${updatedFee?.receipt_number ?? ""} generated.`
          : `Marked ${fee.student_name}'s fee as PENDING.`,
      );
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to update fee status. Please try again.";
      setError(msg);
      setFeeFormError(msg);
    } finally {
      setUpdatingFeeId(null);
    }
  }

  const stats = [
    {
      label: "Active Batches",
      value: String(batches.length),
      hint: "Active schedules & assigned faculty",
      icon: BookOpen,
      tone: "bg-sky-50 text-sky-600",
    },
    {
      label: "Total Students",
      value: String(students.length),
      hint: "Enrolled across all active batches",
      icon: Users,
      tone: "bg-indigo-50 text-indigo-600",
    },
    {
      label: "Teachers & Staff",
      value: String(staff.length),
      hint: "Active & invited faculty members",
      icon: UserCheck,
      tone: "bg-emerald-50 text-emerald-600",
    },
    {
      label: "Setup Status",
      value: batches.length > 0 && students.length > 0 ? "Live" : "Setup",
      hint: "Ready for attendance & test marks",
      icon: CheckCircle2,
      tone: "bg-amber-50 text-amber-600",
    },
  ];

  function renderStudentRow(stu: StudentItem) {
    const inviteUrl = buildWhatsAppUrl(
      stu.parent_phone_e164 || stu.phone_e164,
      buildStudentInviteMessage({
        studentName: stu.full_name,
        phoneE164: stu.phone_e164,
        loginPin: stu.login_pin,
        instituteName: activeMembership.institute_name,
        appUrl,
      }),
    );
    const stuFees = fees.filter((f) => f.student_id === stu.id);
    const hasPendingFee = stuFees.some((f) => f.status !== "paid");
    const hasPaidFee = stuFees.length > 0 && !hasPendingFee;
    const isMenuOpen = openStudentMenuId === stu.id;

    return (
      <div
        key={stu.id}
        className="relative flex items-center justify-between gap-2 py-2.5 px-1"
      >
        <button
          type="button"
          onClick={() => {
            setOpenStudentMenuId(null);
            setDetailStudent(stu);
          }}
          className="min-w-0 flex-1 text-left transition hover:opacity-85"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-extrabold text-[#0F172A]">
              {stu.full_name}
            </span>
            {stu.roll_number && (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                #{stu.roll_number}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
            {typeof stu.attendance_percentage === "number" && (
              <span className="rounded bg-sky-50 px-1.5 py-0.5 font-bold text-sky-700">
                Att: {stu.attendance_percentage}%
              </span>
            )}
            {hasPendingFee ? (
              <span className="rounded bg-amber-50 px-1.5 py-0.5 font-bold text-amber-800">
                Fee Pending
              </span>
            ) : hasPaidFee ? (
              <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-bold text-emerald-700">
                Fee Paid
              </span>
            ) : (
              <span className="text-slate-500">{stu.phone_e164}</span>
            )}
            {searchQuery.trim() !== "" &&
              stu.batch_ids.map((bId) => (
                <span
                  key={bId}
                  className="rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700"
                >
                  {batchMap.get(bId)?.name ?? "Batch"}
                </span>
              ))}
          </div>
        </button>

        <div className="relative flex shrink-0 items-center gap-1">
          <a
            href={inviteUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Share login on WhatsApp for ${stu.full_name}`}
            title="Share Login on WhatsApp"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-100"
          >
            <MessageCircle className="h-4 w-4" />
          </a>
          <button
            type="button"
            aria-label={`More actions for ${stu.full_name}`}
            aria-expanded={isMenuOpen}
            onClick={() => setOpenStudentMenuId(isMenuOpen ? null : stu.id)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50"
          >
            <MoreVertical className="h-4 w-4" />
          </button>

          {isMenuOpen && (
            <div className="absolute top-10 right-0 z-30 w-44 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-lg">
              <button
                type="button"
                onClick={() => {
                  setOpenStudentMenuId(null);
                  setDetailStudent(stu);
                }}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[#0F172A] hover:bg-slate-50"
              >
                <Eye className="h-3.5 w-3.5 text-indigo-600" />
                <span>View Details</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenStudentMenuId(null);
                  void handleCopyStudentCredentials(stu);
                }}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[#0F172A] hover:bg-slate-50"
              >
                <Copy className="h-3.5 w-3.5 text-slate-600" />
                <span>{copiedCredStudentId === stu.id ? "Copied PIN!" : "Copy Login PIN"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenStudentMenuId(null);
                  openEditStudentModal(stu);
                }}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[#0F172A] hover:bg-slate-50"
              >
                <Pencil className="h-3.5 w-3.5 text-slate-600" />
                <span>Edit Student</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenStudentMenuId(null);
                  setDeleteTarget({
                    kind: "student",
                    id: stu.id,
                    name: stu.full_name,
                  });
                }}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-rose-600 hover:bg-rose-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete Student</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen max-w-full overflow-x-hidden bg-slate-50">
      <ConfirmationToast message={actionBanner} onClose={() => setActionBanner(null)} />
      <TopBar
        userEmail={userEmail}
        memberships={memberships}
        selectedInstituteId={activeMembership.institute_id}
        onSelectInstitute={onSelectInstitute}
        switchViewLabel={onSwitchToTeacherView ? "Switch to Teacher View" : undefined}
        onSwitchView={onSwitchToTeacherView}
        trialDaysRemaining={trialDaysRemaining}
        onSignOut={onSignOut}
      />

      <main className="mx-auto max-w-6xl space-y-5 px-3.5 pt-4 pb-24 sm:space-y-6 sm:px-6 sm:py-8 md:pb-8">
        {/* 3-Day Subscription Expiry Warning Banner */}
        {isSubscriptionExpiringSoon && subscriptionStatus && (
          <div
            role="alert"
            className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3.5 text-amber-950 shadow-xs sm:flex-row sm:items-center"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <p className="text-xs font-semibold leading-relaxed sm:text-sm">
                Your CoachingDesk subscription expires in{" "}
                <strong className="font-extrabold">
                  {subscriptionStatus.days_remaining} day(s)
                </strong>
                . Renew now to avoid automatic lock of Owner, Teacher, and Student portals.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowRenewalModal(true)}
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-amber-700 sm:text-sm"
            >
              <Zap className="h-4 w-4" />
              Renew Now
            </button>
          </div>
        )}

        {/* Welcome Hero (shown only on primary Batches/Home tab) */}
        {activeTab === "batches" && (
          <section className="rounded-3xl bg-gradient-to-r from-indigo-600 via-indigo-600 to-violet-600 p-5 text-white shadow-lg shadow-indigo-200/60 sm:p-8">
            <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
                  <Sparkles className="h-3.5 w-3.5" />
                  Owner Control Center
                </span>
                <h1 className="mt-3 break-words text-xl font-extrabold tracking-tight sm:text-3xl">
                  {activeMembership.institute_name}
                </h1>
                <p className="mt-1 text-sm text-indigo-100">
                  Manage batches, track attendance, collect fees, and generate tests effortlessly.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:flex sm:flex-wrap">
                <button
                  type="button"
                  onClick={openCreateBatchModal}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-indigo-700 shadow-sm transition hover:bg-indigo-50 sm:w-auto"
                >
                  <Plus className="h-4 w-4" />
                  New Batch
                </button>
                <button
                  type="button"
                  onClick={() => openStudentModal()}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/30 bg-white/15 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/25 sm:w-auto"
                >
                  <GraduationCap className="h-4 w-4" />
                  Add Student
                </button>
                <button
                  type="button"
                  onClick={openInviteTeacherModal}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/20 sm:w-auto"
                >
                  <UserPlus className="h-4 w-4" />
                  Invite Teacher
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Compact Auto-Closing Success / Invite Banner (4s) */}
        {shareBanner && (
          <div
            role="status"
            className="flex flex-col justify-between gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 sm:flex-row sm:items-center"
          >
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-emerald-950 sm:text-sm">
                {shareBanner.title}
              </p>
              <p className="truncate text-[11px] text-emerald-800">{shareBanner.subtitle}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {shareBanner.inviteLink && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(shareBanner.inviteLink ?? "");
                    setActionBanner("Login link copied to clipboard!");
                  }}
                  className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                >
                  <Copy className="h-3.5 w-3.5 shrink-0" />
                  <span>Copy Link</span>
                </button>
              )}
              <a
                href={shareBanner.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700"
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                <span>Share Login on WhatsApp</span>
              </a>
              <button
                type="button"
                onClick={() => setShareBanner(null)}
                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl text-emerald-800 hover:bg-emerald-100"
                aria-label="Close notice"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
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

        {/* Top Daily Actions (shown only on Home/Batches overview tab) */}
        {activeTab === "batches" && (
          <section className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-xs">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                  <Zap className="h-4 w-4" />
                </div>
                <h2 className="text-sm font-extrabold text-[#0F172A] tracking-tight sm:text-base">
                  Top Daily Actions
                </h2>
              </div>
              <span className="text-xs font-semibold text-slate-500">Quick 1-Tap Shortcuts</span>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:gap-4">
              <button
                type="button"
                aria-label="Quick Mark Attendance"
                onClick={() => {
                  if (onSwitchToTeacherView) {
                    onSwitchToTeacherView();
                  } else if (batches.length > 0) {
                    openBatchDetail(batches[0]);
                    setDetailTab("attendance");
                  }
                }}
                className="group flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-indigo-100 bg-indigo-50/50 p-2.5 sm:p-4 text-center transition hover:bg-indigo-100/70 hover:border-indigo-300 active:scale-[0.98]"
              >
                <div className="flex h-9 w-9 sm:h-11 sm:w-11 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm shadow-indigo-200 transition group-hover:scale-105">
                  <ClipboardCheck className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <div>
                  <span className="block text-xs sm:text-sm font-bold text-[#0F172A]">Mark Attendance</span>
                  <span className="hidden sm:block text-[11px] text-slate-500 mt-0.5">10-sec daily roll call</span>
                </div>
              </button>

              <button
                type="button"
                aria-label="Quick Collect Fee"
                onClick={openSingleFeeForm}
                className="group flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-emerald-100 bg-emerald-50/50 p-2.5 sm:p-4 text-center transition hover:bg-emerald-100/70 hover:border-emerald-300 active:scale-[0.98]"
              >
                <div className="flex h-9 w-9 sm:h-11 sm:w-11 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm shadow-emerald-200 transition group-hover:scale-105">
                  <IndianRupee className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <div>
                  <span className="block text-xs sm:text-sm font-bold text-[#0F172A]">Collect Fee</span>
                  <span className="hidden sm:block text-[11px] text-slate-500 mt-0.5">Instant PDF receipt &amp; UPI</span>
                </div>
              </button>

              <button
                type="button"
                aria-label="New Admission Entry"
                onClick={() => openStudentModal()}
                className="group flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-sky-100 bg-sky-50/50 p-2.5 sm:p-4 text-center transition hover:bg-sky-100/70 hover:border-sky-300 active:scale-[0.98]"
              >
                <div className="flex h-9 w-9 sm:h-11 sm:w-11 items-center justify-center rounded-xl bg-sky-600 text-white shadow-sm shadow-sky-200 transition group-hover:scale-105">
                  <UserPlus className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <div>
                  <span className="block text-xs sm:text-sm font-bold text-[#0F172A]">New Admission</span>
                  <span className="hidden sm:block text-[11px] text-slate-500 mt-0.5">Fast admission entry</span>
                </div>
              </button>
            </div>
          </section>
        )}

        {/* Overview KPIs (shown only on Home/Batches screen) */}
        {activeTab === "batches" && (
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
            {stats.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs sm:p-5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] leading-tight font-semibold text-slate-500 sm:text-xs">{item.label}</span>
                    <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl sm:h-9 sm:w-9 ${item.tone}`}>
                      <Icon className="h-4 w-4" />
                    </div>
                  </div>
                  <p className="mt-2.5 text-xl font-extrabold text-[#0F172A] sm:mt-3 sm:text-2xl">
                    {item.value}
                  </p>
                  <p className="mt-1 line-clamp-2 text-[11px] text-slate-500 sm:text-xs">{item.hint}</p>
                </div>
              );
            })}
          </section>
        )}

        {/* Workspace Card + Responsive Bottom/Top Tabs */}
        <section className="rounded-3xl border border-slate-200/80 bg-white p-4 shadow-xs sm:p-6">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:border-b md:border-slate-100 md:pb-4">
            {/* Sticky bottom navigation on mobile (< 768px): 4 primary tabs + More; full pill tabs on desktop (>= 768px) */}
            <div
              role="tablist"
              aria-label="Owner sections"
              className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 items-center gap-1 border-t border-slate-200/90 bg-white/95 px-1.5 pt-1.5 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(15,23,42,0.08)] backdrop-blur md:static md:z-auto md:flex md:flex-wrap md:justify-start md:gap-2 md:border-0 md:bg-transparent md:p-0 md:shadow-none"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "batches"}
                onClick={() => {
                  setActiveTab("batches");
                  setShowMoreNav(false);
                }}
                className={`flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] font-bold transition md:min-h-[44px] md:flex-initial md:flex-row md:gap-2 md:px-4 md:py-2 md:text-sm ${
                  activeTab === "batches"
                    ? "bg-indigo-50 text-indigo-700 md:bg-indigo-600 md:text-white md:shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 md:bg-slate-100 md:hover:bg-slate-200/70"
                }`}
              >
                <BookOpen className="h-4 w-4 shrink-0" />
                <span className="truncate md:hidden">Batches</span>
                <span className="hidden truncate md:inline">Batches ({batches.length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "students"}
                onClick={() => {
                  setActiveTab("students");
                  setSelectedStudentFolderId(null);
                  setShowMoreNav(false);
                }}
                className={`flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] font-bold transition md:min-h-[44px] md:flex-initial md:flex-row md:gap-2 md:px-4 md:py-2 md:text-sm ${
                  activeTab === "students"
                    ? "bg-indigo-50 text-indigo-700 md:bg-indigo-600 md:text-white md:shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 md:bg-slate-100 md:hover:bg-slate-200/70"
                }`}
              >
                <Users className="h-4 w-4 shrink-0" />
                <span className="truncate md:hidden">Students</span>
                <span className="hidden truncate md:inline">Students ({students.length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "fees"}
                onClick={() => {
                  setActiveTab("fees");
                  setSelectedFeeFolderId(null);
                  setShowMoreNav(false);
                }}
                className={`relative flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] font-bold transition md:min-h-[44px] md:flex-initial md:flex-row md:gap-2 md:px-4 md:py-2 md:text-sm ${
                  activeTab === "fees"
                    ? "bg-indigo-50 text-indigo-700 md:bg-indigo-600 md:text-white md:shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 md:bg-slate-100 md:hover:bg-slate-200/70"
                }`}
              >
                <IndianRupee className="h-4 w-4 shrink-0" />
                <span className="truncate">Fees &amp; UPI</span>
                {feeSummary.pending_count + feeSummary.verification_pending_count > 0 && (
                  <span
                    className={`absolute top-1 right-1.5 rounded-full px-1.5 py-0.5 text-[9px] font-extrabold md:static md:text-[10px] ${
                      activeTab === "fees"
                        ? "bg-indigo-600 text-white md:bg-white/20"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {feeSummary.pending_count + feeSummary.verification_pending_count}
                  </span>
                )}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "staff"}
                onClick={() => setActiveTab("staff")}
                className={`hidden min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition md:flex ${
                  activeTab === "staff"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                }`}
              >
                <UserCheck className="h-4 w-4 shrink-0" />
                <span className="truncate">Staff ({staff.length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "tests"}
                onClick={() => {
                  setActiveTab("tests");
                  setShowMoreNav(false);
                }}
                className={`flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] font-bold transition md:min-h-[44px] md:flex-initial md:flex-row md:gap-2 md:px-4 md:py-2 md:text-sm ${
                  activeTab === "tests"
                    ? "bg-indigo-50 text-indigo-700 md:bg-indigo-600 md:text-white md:shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 md:bg-slate-100 md:hover:bg-slate-200/70"
                }`}
              >
                <Award className="h-4 w-4 shrink-0" />
                <span className="truncate md:hidden">Tests</span>
                <span className="hidden truncate md:inline">Tests &amp; Marks</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "notices"}
                onClick={() => setActiveTab("notices")}
                className={`hidden min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition md:flex ${
                  activeTab === "notices"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                }`}
              >
                <Megaphone className="h-4 w-4 shrink-0" />
                <span className="truncate">Notices ({notices.length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "history"}
                onClick={() => setActiveTab("history")}
                className={`hidden min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition md:flex ${
                  activeTab === "history"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                }`}
              >
                <History className="h-4 w-4 shrink-0" />
                <span className="truncate">Academic History</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "billing"}
                onClick={() => setActiveTab("billing")}
                className={`hidden min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition md:flex ${
                  activeTab === "billing"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                }`}
              >
                <CreditCard className="h-4 w-4 shrink-0" />
                <span className="truncate">Plan &amp; Billing</span>
              </button>

              {/* Mobile-only 5th tab: More Drawer */}
              <button
                type="button"
                aria-expanded={showMoreNav}
                aria-label="More sections"
                onClick={() => setShowMoreNav((prev) => !prev)}
                className={`flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] font-bold transition md:hidden ${
                  showMoreNav || ["staff", "notices", "history", "billing"].includes(activeTab)
                    ? "bg-indigo-50 text-indigo-700"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                <MoreHorizontal className="h-4 w-4 shrink-0" />
                <span className="truncate">More</span>
              </button>
            </div>

            {/* Mobile "More" Bottom Sheet Drawer */}
            {showMoreNav && (
              <div
                className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-[1px] md:hidden"
                onClick={() => setShowMoreNav(false)}
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="More owner sections"
                  className="w-full rounded-t-3xl border-t border-slate-200 bg-white px-4 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-extrabold text-[#0F172A]">More Sections</h3>
                    <button
                      type="button"
                      onClick={() => setShowMoreNav(false)}
                      aria-label="Close more menu"
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-100"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab("staff");
                        setShowMoreNav(false);
                      }}
                      className={`flex min-h-[54px] items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left text-xs font-bold transition ${
                        activeTab === "staff"
                          ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                          : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <UserCheck className="h-4 w-4 shrink-0" />
                      <span>Staff ({staff.length})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab("notices");
                        setShowMoreNav(false);
                      }}
                      className={`flex min-h-[54px] items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left text-xs font-bold transition ${
                        activeTab === "notices"
                          ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                          : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <Megaphone className="h-4 w-4 shrink-0" />
                      <span>Notices ({notices.length})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab("history");
                        setShowMoreNav(false);
                      }}
                      className={`flex min-h-[54px] items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left text-xs font-bold transition ${
                        activeTab === "history"
                          ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                          : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <History className="h-4 w-4 shrink-0" />
                      <span>Academic History</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab("billing");
                        setShowMoreNav(false);
                      }}
                      className={`flex min-h-[54px] items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left text-xs font-bold transition ${
                        activeTab === "billing"
                          ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                          : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <CreditCard className="h-4 w-4 shrink-0" />
                      <span>Plan &amp; Billing</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Loading coaching records...
            </div>
          ) : activeTab === "batches" ? (
            batches.length === 0 ? (
              <div className="py-12 text-center">
                <BookOpen className="mx-auto h-10 w-10 text-slate-300" />
                <h2 className="mt-3 text-base font-bold text-[#0F172A]">No batches created yet</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Click "New Batch" above to set up your first batch.
                </p>
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-1 gap-4 md:mt-5 md:grid-cols-2">
                {batches.map((batch) => {
                  const notEnrolled = students.filter((s) => !s.batch_ids.includes(batch.id));
                  const selectedStaffMatch = teachersOnly.find(
                    (t) =>
                      (batch.teacher_user_id && t.user_id === batch.teacher_user_id) ||
                      (batch.teacher_name && t.full_name === batch.teacher_name),
                  );
                  return (
                    <article
                      key={batch.id}
                      onClick={() => openBatchDetail(batch)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openBatchDetail(batch);
                        }
                      }}
                      className="flex cursor-pointer flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/50 p-4 text-left transition hover:border-indigo-300 hover:bg-white hover:shadow-md sm:p-5"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                                {batch.subject}
                              </span>
                              {batch.monthly_fee !== undefined && batch.monthly_fee !== null && (
                                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
                                  ₹{batch.monthly_fee}/mo
                                </span>
                              )}
                            </div>
                            <h3 className="mt-2 break-words text-base font-bold text-[#0F172A]">
                              {batch.name}
                            </h3>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <span className="rounded-xl bg-white px-2.5 py-1 text-xs font-bold text-slate-700 shadow-xs">
                              {batch.student_count} Students
                            </span>
                            <button
                              type="button"
                              aria-label={`Edit batch ${batch.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                openEditBatchModal(batch);
                              }}
                              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-indigo-50 hover:text-indigo-700"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete batch ${batch.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteTarget({
                                  kind: "batch",
                                  id: batch.id,
                                  name: batch.name,
                                });
                              }}
                              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-rose-200 bg-white text-rose-600 transition hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {batch.schedule_text && (
                          <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-600">
                            <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <span>{batch.schedule_text}</span>
                          </p>
                        )}
                        <p className="mt-1.5 text-[11px] font-semibold text-indigo-600">
                          Tap batch card to view students, attendance & marks →
                        </p>

                        <div
                          className="mt-3"
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          <label className="block text-xs font-semibold text-slate-500">
                            Assigned Teacher
                            <select
                              disabled={updatingBatchTeacherId === batch.id}
                              value={selectedStaffMatch?.id ?? ""}
                              onChange={(e) => void handleChangeBatchTeacher(batch.id, e.target.value)}
                              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-[#0F172A] focus:border-indigo-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              <option value="">
                                {batch.teacher_name
                                  ? `${batch.teacher_name} (Assigned)`
                                  : "Select Teacher..."}
                              </option>
                              {teachersOnly.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.full_name} ({ROLE_LABELS[t.role] ?? t.role})
                                </option>
                              ))}
                            </select>
                          </label>
                          <button
                            type="button"
                            onClick={() => openPromoteBatchModal(batch)}
                            className="mt-2.5 inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-3 py-1.5 text-xs font-bold text-indigo-700 transition hover:bg-indigo-50"
                          >
                            <ArrowUpRight className="h-3.5 w-3.5" />
                            Promote Batch
                          </button>
                        </div>
                      </div>

                      <div
                        className="mt-4 flex flex-col gap-2 border-t border-slate-200/70 pt-3 sm:flex-row sm:flex-wrap sm:items-center"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => openStudentModal(batch.id)}
                          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-indigo-700 sm:w-auto"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          New Student
                        </button>

                        {notEnrolled.length > 0 && (
                          <div className="flex w-full flex-1 items-center gap-1.5 sm:w-auto">
                            <select
                              aria-label={`Enroll student in ${batch.name}`}
                              value={enrollTargetByBatch[batch.id] ?? ""}
                              onChange={(e) =>
                                setEnrollTargetByBatch((prev) => ({
                                  ...prev,
                                  [batch.id]: e.target.value,
                                }))
                              }
                              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-700 sm:text-sm"
                            >
                              <option value="">Enroll existing student...</option>
                              {notEnrolled.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.full_name}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => void handleEnrollExisting(batch.id)}
                              disabled={!enrollTargetByBatch[batch.id] || enrollingBatchId === batch.id}
                              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              {enrollingBatchId === batch.id && (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              )}
                              {enrollingBatchId === batch.id ? "Adding..." : "Add"}
                            </button>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : activeTab === "students" ? (
            <div className="mt-4 space-y-4 md:mt-5">
              {/* Sub-view Switcher: Students vs Enquiries */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
                  <button
                    type="button"
                    onClick={() => setStudentsSubView("students")}
                    className={`min-h-[38px] rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                      studentsSubView === "students"
                        ? "bg-white text-indigo-700 shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]"
                    }`}
                  >
                    Students ({uniqueStudents.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStudentsSubView("enquiries")}
                    className={`min-h-[38px] rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                      studentsSubView === "enquiries"
                        ? "bg-white text-indigo-700 shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]"
                    }`}
                  >
                    Enquiries ({enquiries.length})
                  </button>
                </div>
              </div>

              {studentsSubView === "enquiries" ? (
                <EnquiriesPanel
                  session={session}
                  instituteName={activeMembership.institute_name}
                  batches={batches}
                  enquiries={enquiries}
                  students={uniqueStudents}
                  onEnquiriesChanged={loadAll}
                  onConvertToAdmission={handleConvertEnquiryToAdmission}
                  onSuccess={setActionBanner}
                  onError={setError}
                />
              ) : (
                <>
                  {/* Top Global Search Bar */}
                  <div className="relative">
                <Search className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search any student across all classes..."
                  className="min-h-[46px] w-full rounded-2xl border border-slate-200 bg-slate-50 py-2.5 pr-10 pl-10 text-base text-[#0F172A] transition focus:border-indigo-500 focus:bg-white focus:outline-none sm:text-sm"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear student search"
                    onClick={() => setSearchQuery("")}
                    className="absolute top-2.5 right-2.5 inline-flex h-8 w-8 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              {searchQuery.trim() !== "" ? (
                filteredStudents.length === 0 ? (
                  <div className="py-10 text-center">
                    <Users className="mx-auto h-10 w-10 text-slate-300" />
                    <h2 className="mt-3 text-base font-bold text-[#0F172A]">No matching students</h2>
                    <p className="mt-1 text-sm text-slate-500">
                      No students found matching "{searchQuery.trim()}".
                    </p>
                  </div>
                ) : (
                  <div>
                    <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-500">
                      <span>Search results ({filteredStudents.length})</span>
                      <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        className="font-bold text-indigo-600 hover:underline"
                      >
                        Clear search
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {filteredStudents.map((stu) => renderStudentRow(stu))}
                    </div>
                  </div>
                )
              ) : selectedStudentFolderId !== null ? (
                (() => {
                  const selectedFolderBatch =
                    selectedStudentFolderId === "unassigned"
                      ? null
                      : batchMap.get(selectedStudentFolderId) ?? null;
                  return (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-indigo-100 bg-indigo-50/50 px-3.5 py-2.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => setSelectedStudentFolderId(null)}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-[#0F172A] shadow-2xs transition hover:bg-slate-50"
                          >
                            <ArrowLeft className="h-3.5 w-3.5" />
                            <span>Back to All Classes</span>
                          </button>
                          <div>
                            <h2 className="text-sm font-extrabold text-[#0F172A] sm:text-base">
                              {selectedFolderBatch ? selectedFolderBatch.name : "Unassigned Students"}
                            </h2>
                            <p className="text-xs text-slate-500">
                              {folderStudents.length}{" "}
                              {folderStudents.length === 1 ? "Student" : "Students"}
                              {selectedFolderBatch?.monthly_fee !== undefined &&
                              selectedFolderBatch?.monthly_fee !== null
                                ? ` • ₹${selectedFolderBatch.monthly_fee}/mo`
                                : ""}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => openStudentModal(selectedFolderBatch?.id)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white shadow-2xs transition hover:bg-indigo-700"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add Student</span>
                        </button>
                      </div>

                      {folderStudents.length === 0 ? (
                        <div className="py-10 text-center">
                          <Users className="mx-auto h-10 w-10 text-slate-300" />
                          <h3 className="mt-3 text-base font-bold text-[#0F172A]">
                            No students in this class yet
                          </h3>
                          <p className="mt-1 text-sm text-slate-500">
                            Click "Add Student" above to enroll students in this batch.
                          </p>
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {folderStudents.map((stu) => renderStudentRow(stu))}
                        </div>
                      )}
                    </div>
                  );
                })()
              ) : batches.length === 0 && uniqueStudents.length === 0 ? (
                <div className="py-12 text-center">
                  <Users className="mx-auto h-10 w-10 text-slate-300" />
                  <h2 className="mt-3 text-base font-bold text-[#0F172A]">No students found</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    Click "Add Student" above to register your first admission.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {batches.map((batch) => {
                    const classCount = uniqueStudents.filter((s) =>
                      s.batch_ids.includes(batch.id),
                    ).length;
                    return (
                      <button
                        key={batch.id}
                        type="button"
                        onClick={() => setSelectedStudentFolderId(batch.id)}
                        className="group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-slate-50/70 p-4 text-left transition hover:border-indigo-300 hover:bg-indigo-50/40 hover:shadow-xs"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 transition group-hover:bg-indigo-600 group-hover:text-white">
                              <FolderOpen className="h-5 w-5" />
                            </div>
                            <div className="min-w-0">
                              <h3 className="truncate text-sm font-extrabold text-[#0F172A] sm:text-base">
                                {batch.name}
                              </h3>
                              <p className="truncate text-xs text-slate-500">
                                {batch.subject || "General"}
                              </p>
                            </div>
                          </div>
                        </div>
                        <div className="mt-3 flex items-center justify-between border-t border-slate-200/70 pt-2.5 text-xs">
                          <span className="font-bold text-indigo-700">
                            {classCount} {classCount === 1 ? "Student" : "Students"}
                          </span>
                          <span className="rounded-lg bg-white px-2 py-0.5 font-semibold text-slate-700 shadow-2xs">
                            {batch.monthly_fee !== undefined && batch.monthly_fee !== null
                              ? `₹${batch.monthly_fee}/mo`
                              : "Fee not set"}
                          </span>
                        </div>
                      </button>
                    );
                  })}

                  {unassignedStudents.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedStudentFolderId("unassigned")}
                      className="group flex flex-col justify-between rounded-2xl border border-amber-200/90 bg-amber-50/50 p-4 text-left transition hover:border-amber-300 hover:bg-amber-50 hover:shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 transition group-hover:bg-amber-600 group-hover:text-white">
                            <FolderOpen className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="truncate text-sm font-extrabold text-[#0F172A] sm:text-base">
                              Unassigned Students
                            </h3>
                            <p className="truncate text-xs text-slate-500">Not enrolled in a batch</p>
                          </div>
                        </div>
                      </div>
                      <div className="mt-3 flex items-center justify-between border-t border-amber-200/70 pt-2.5 text-xs">
                        <span className="font-bold text-amber-800">
                          {unassignedStudents.length}{" "}
                          {unassignedStudents.length === 1 ? "Student" : "Students"}
                        </span>
                        <span className="rounded-lg bg-white px-2 py-0.5 font-semibold text-slate-600 shadow-2xs">
                          No Batch
                        </span>
                      </div>
                    </button>
                  )}
                </div>
              )}
                </>
              )}
            </div>
          ) : activeTab === "fees" ? (
            <div className="mt-4 space-y-5 md:mt-5">
              {/* UPI Settings Card */}
              <form
                onSubmit={(e) => void handleSaveUpiSettings(e)}
                className="rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Wallet className="h-4 w-4 shrink-0 text-indigo-600" />
                    <h2 className="text-sm font-bold text-[#0F172A]">
                      Coaching UPI ID & Fee Setup
                    </h2>
                  </div>
                  {upiId && (
                    <span className="rounded-full bg-emerald-100 px-3 py-0.5 text-xs font-bold text-emerald-800">
                      Active UPI: {upiId}
                    </span>
                  )}
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="block text-xs font-semibold text-slate-700">
                    Coaching UPI ID
                    <input
                      value={upiId}
                      onChange={(e) => setUpiId(e.target.value)}
                      placeholder="e.g. apexcoaching@upi"
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Payee Name
                    <input
                      value={upiPayeeName}
                      onChange={(e) => setUpiPayeeName(e.target.value)}
                      placeholder={activeMembership.institute_name}
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Default Monthly Fee (₹)
                    <input
                      type="number"
                      min={0}
                      value={defaultMonthlyFee}
                      onChange={(e) => setDefaultMonthlyFee(e.target.value)}
                      placeholder="e.g. 1500"
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                    />
                  </label>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={savingUpi || uploadingQr}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {savingUpi && <Loader2 className="h-4 w-4 animate-spin" />}
                      {savingUpi ? "Saving..." : "Save UPI Settings"}
                    </button>
                  </div>
                </div>

                {/* Automated Monthly Fees & Official Receipt Address */}
                <div className="mt-3 grid grid-cols-1 gap-3 rounded-xl border border-indigo-100 bg-white/85 p-3.5 sm:grid-cols-2 lg:grid-cols-12">
                  <label className="block text-xs font-semibold text-slate-700 lg:col-span-5">
                    Institute Address (for PDF Receipts)
                    <input
                      value={instituteAddress}
                      onChange={(e) => setInstituteAddress(e.target.value)}
                      placeholder="e.g. 2nd Floor, Station Road, Jaipur"
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700 lg:col-span-3">
                    Monthly Fee Due Date (e.g., 10th of every month)
                    <input
                      type="number"
                      min={1}
                      max={28}
                      value={feeDueDay}
                      onChange={(e) => setFeeDueDay(e.target.value)}
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                    />
                  </label>
                  <div className="flex flex-col justify-end lg:col-span-2">
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-[#0F172A]">
                      <input
                        type="checkbox"
                        checked={autoGenerateMonthlyFees}
                        onChange={(e) => void handleToggleAutoMonthlyFees(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>Auto-Generate Monthly Fees (1st of every month)</span>
                    </label>
                  </div>
                  <div className="flex items-end lg:col-span-2">
                    <button
                      type="button"
                      disabled={generatingMonthlyFees || savingUpi}
                      onClick={() => void handleGenerateMonthlyFeesNow()}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {generatingMonthlyFees ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                      ) : (
                        <CalendarClock className="h-4 w-4 shrink-0" />
                      )}
                      <span>
                        {generatingMonthlyFees
                          ? "Generating..."
                          : "Generate Current Month Fees Now"}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Custom UPI QR Image Upload (Optional) */}
                <div className="mt-4 flex flex-col gap-3 rounded-xl border border-indigo-100 bg-white/80 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3">
                    {upiQrImageUrl ? (
                      <img
                        src={upiQrImageUrl}
                        alt="Custom Coaching UPI QR"
                        className="h-14 w-14 shrink-0 rounded-xl border border-slate-200 bg-white object-contain p-0.5"
                      />
                    ) : (
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 text-slate-400">
                        <QrCode className="h-6 w-6" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#0F172A]">
                        Custom UPI QR Code Image (Optional)
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Students automatically see dynamic UPI QR codes with exact amounts generated from your UPI ID.
                        You can also optionally upload your custom bank or UPI QR image.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-bold text-indigo-700 transition hover:bg-indigo-100">
                      {uploadingQr ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>Uploading...</span>
                        </>
                      ) : (
                        <>
                          <ImagePlus className="h-3.5 w-3.5" />
                          <span>{upiQrImageUrl ? "Change QR Image" : "Upload QR Image"}</span>
                        </>
                      )}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={(e) => void handleQrFileUpload(e)}
                        disabled={uploadingQr}
                        className="sr-only"
                      />
                    </label>

                    {upiQrImageUrl && (
                      <button
                        type="button"
                        disabled={uploadingQr}
                        onClick={() => void handleRemoveQrImage()}
                        className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
                      >
                        Remove QR
                      </button>
                    )}
                  </div>
                </div>

                {upiSavedMsg && (
                  <div
                    role="status"
                    className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800"
                  >
                    <span>{upiSavedMsg}</span>
                    <button
                      type="button"
                      onClick={() => setUpiSavedMsg(null)}
                      aria-label="Close UPI notice"
                      className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </form>

              {/* Fee Summary Cards */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/60 p-4">
                  <span className="text-xs font-semibold text-emerald-800">Total Collected</span>
                  <p className="mt-1 text-2xl font-extrabold text-emerald-950">
                    ₹{computedFeeSummary.total_collected.toLocaleString("en-IN")}
                  </p>
                  <p className="text-xs text-emerald-700">
                    {computedFeeSummary.paid_count} fee(s) paid
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold">
                    <span className="rounded-lg bg-white/90 px-2 py-0.5 text-emerald-800 ring-1 ring-emerald-200">
                      UPI: ₹{(computedFeeSummary.upi_collected ?? 0).toLocaleString("en-IN")}
                    </span>
                    <span className="rounded-lg bg-white/90 px-2 py-0.5 text-emerald-800 ring-1 ring-emerald-200">
                      Cash: ₹{(computedFeeSummary.cash_collected ?? 0).toLocaleString("en-IN")}
                    </span>
                    {(computedFeeSummary.bank_collected ?? 0) > 0 && (
                      <span className="rounded-lg bg-white/90 px-2 py-0.5 text-emerald-800 ring-1 ring-emerald-200">
                        Bank: ₹{(computedFeeSummary.bank_collected ?? 0).toLocaleString("en-IN")}
                      </span>
                    )}
                  </div>
                </div>
                <div className="rounded-2xl border border-amber-200/80 bg-amber-50/60 p-4">
                  <button
                    type="button"
                    onClick={() => setPendingBreakdownOpen((prev) => !prev)}
                    aria-expanded={pendingBreakdownOpen}
                    className="flex w-full items-start justify-between gap-2 text-left"
                  >
                    <div>
                      <span className="text-xs font-semibold text-amber-800">Total Pending</span>
                      <p className="mt-1 text-2xl font-extrabold text-amber-950">
                        ₹{computedFeeSummary.total_pending.toLocaleString("en-IN")}
                      </p>
                      <p className="text-xs text-amber-700">
                        {computedFeeSummary.pending_count} pending •{" "}
                        {computedFeeSummary.verification_pending_count} awaiting approval
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2 py-1 text-[11px] font-bold text-amber-900">
                      {pendingBreakdownOpen ? "Hide" : "Breakdown"}
                      {pendingBreakdownOpen ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </span>
                  </button>
                </div>
                <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <span className="text-xs font-semibold text-slate-600">Quick Fee Entry</span>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
                    <button
                      type="button"
                      onClick={openSingleFeeForm}
                      className={`inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition sm:w-auto ${
                        feeFormMode === "single"
                          ? "bg-indigo-700 text-white ring-2 ring-indigo-300"
                          : "bg-indigo-600 text-white hover:bg-indigo-700"
                      }`}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Student Fee
                    </button>
                    <button
                      type="button"
                      onClick={openBulkFeeForm}
                      className={`inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition sm:w-auto ${
                        feeFormMode === "bulk"
                          ? "border-indigo-600 bg-indigo-50 text-indigo-800 ring-2 ring-indigo-200"
                          : "border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50"
                      }`}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Bulk Batch Fee
                    </button>
                  </div>
                </div>
              </div>

              {feeFormError && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-900 sm:text-sm"
                >
                  <span>{feeFormError}</span>
                  <button
                    type="button"
                    onClick={() => setFeeFormError(null)}
                    aria-label="Close fee error"
                    className="rounded-lg p-1 text-rose-700 hover:bg-rose-100"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              {/* Separate Single Student Fee / Bulk Batch Fee Forms */}
              {feeFormMode !== "none" && (
                <form
                  onSubmit={(e) => void handleCreateFeeSubmit(e)}
                  className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:p-5"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-extrabold text-[#0F172A]">
                      {feeFormMode === "bulk"
                        ? "Bulk Batch Fee — Generate Fee for All Students"
                        : "Single Student Fee Entry"}
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        setFeeFormMode("none");
                        setFeeFormError(null);
                      }}
                      className="min-h-[36px] text-xs font-bold text-slate-500 hover:text-[#0F172A]"
                    >
                      Cancel
                    </button>
                  </div>

                  {feeFormMode === "single" ? (
                    <div className="space-y-3 rounded-2xl border border-indigo-100 bg-white p-3.5">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="block text-xs font-semibold text-slate-700">
                          Filter by Batch (Optional)
                          <select
                            aria-label="Filter fee students by batch"
                            value={feeStudentFilterBatchId}
                            onChange={(e) => setFeeStudentFilterBatchId(e.target.value)}
                            className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-[#0F172A]"
                          >
                            <option value="">All Batches ({uniqueStudents.length} Students)</option>
                            {batches.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name} ({b.student_count} students)
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="block text-xs font-semibold text-slate-700">
                          Search Student (Name / Roll No / Mobile)
                          <div className="relative mt-1">
                            <Search className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-slate-400" />
                            <input
                              type="text"
                              value={feeStudentSearch}
                              onChange={(e) => setFeeStudentSearch(e.target.value)}
                              placeholder="Type name or roll no..."
                              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-8 pl-9 text-sm text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none"
                            />
                            {feeStudentSearch && (
                              <button
                                type="button"
                                onClick={() => setFeeStudentSearch("")}
                                aria-label="Clear student search"
                                className="absolute top-2 right-2 rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </label>
                      </div>

                      <label className="block text-xs font-semibold text-slate-700">
                        Select Student ({selectableFeeStudents.length} available)
                        <select
                          aria-label="Select Student"
                          value={feeStudentId}
                          onChange={(e) => setFeeStudentId(e.target.value)}
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-[#0F172A] focus:border-indigo-500 focus:outline-none"
                        >
                          {selectableFeeStudents.length === 0 ? (
                            <option value="">No matching student found</option>
                          ) : (
                            selectableFeeStudents.map((s) => {
                              const studentBatchText = s.batch_ids
                                .map((bId) => batchMap.get(bId)?.name)
                                .filter((name): name is string => Boolean(name))
                                .join(", ");
                              const metaParts = [
                                studentBatchText || "No Batch",
                                s.roll_number || undefined,
                              ].filter(Boolean);
                              return (
                                <option key={s.id} value={s.id}>
                                  {s.full_name} ({metaParts.join(" - ")})
                                </option>
                              );
                            })
                          )}
                        </select>
                      </label>
                    </div>
                  ) : (
                    <label className="block text-xs font-semibold text-slate-700">
                      Select Batch
                      <select
                        aria-label="Bulk Select Batch"
                        value={feeBatchId}
                        onChange={(e) => handleBulkBatchSelectChange(e.target.value)}
                        className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-[#0F172A] focus:border-indigo-500 focus:outline-none"
                      >
                        {batches.length === 0 ? (
                          <option value="">No batches created yet</option>
                        ) : (
                          batches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name} ({b.student_count} students
                              {b.monthly_fee !== undefined && b.monthly_fee !== null
                                ? ` • ₹${b.monthly_fee}/mo`
                                : ""}
                              )
                            </option>
                          ))
                        )}
                      </select>
                    </label>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="block text-xs font-semibold text-slate-700">
                      Fee Description
                      <input
                        required
                        minLength={2}
                        value={feeLabel}
                        onChange={(e) => setFeeLabel(e.target.value)}
                        placeholder={
                          feeFormMode === "bulk"
                            ? "e.g. December Tuition Fee"
                            : "e.g. Monthly Tuition Fee"
                        }
                        className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">
                      Amount (₹)
                      <input
                        type="number"
                        min={1}
                        required
                        value={feeAmount}
                        onChange={(e) => setFeeAmount(e.target.value)}
                        placeholder="e.g. 1500"
                        className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">
                      Due Date
                      <input
                        type="date"
                        required
                        value={feeDueDate}
                        onChange={(e) => setFeeDueDate(e.target.value)}
                        className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                      />
                    </label>

                    {feeFormMode === "single" ? (
                      <label className="block text-xs font-semibold text-slate-700">
                        Fee Status
                        <select
                          aria-label="Fee Status"
                          value={feeEntryStatus}
                          onChange={(e) =>
                            setFeeEntryStatus(e.target.value as "pending" | "paid")
                          }
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-[#0F172A]"
                        >
                          <option value="pending">Pending</option>
                          <option value="paid">Paid</option>
                        </select>
                      </label>
                    ) : (
                      <label className="block text-xs font-semibold text-slate-700">
                        Note (Optional)
                        <input
                          value={feeNotes}
                          onChange={(e) => setFeeNotes(e.target.value)}
                          placeholder="e.g. Monthly batch fee"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                        />
                      </label>
                    )}
                  </div>

                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                    {feeFormMode === "single" && feeEntryStatus === "paid" && (
                      <label className="block text-xs font-semibold text-slate-700 sm:w-44">
                        Payment Mode
                        <select
                          aria-label="Payment Mode"
                          value={feeEntryPaymentMode}
                          onChange={(e) => setFeeEntryPaymentMode(e.target.value as PaymentMode)}
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                        >
                          <option value="cash">Cash</option>
                          <option value="upi">UPI</option>
                          <option value="bank">Bank</option>
                        </select>
                      </label>
                    )}

                    {feeFormMode === "single" && (
                      <label className="block flex-1 text-xs font-semibold text-slate-700">
                        Month / Note (Optional)
                        <input
                          value={feeNotes}
                          onChange={(e) => setFeeNotes(e.target.value)}
                          placeholder="e.g. Physics batch monthly fee"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
                        />
                      </label>
                    )}

                    <button
                      type="submit"
                      disabled={savingFee}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60 sm:ml-auto sm:w-auto"
                    >
                      {savingFee && <Loader2 className="h-4 w-4 animate-spin" />}
                      {savingFee ? "Saving fee..." : feeFormMode === "bulk" ? "Generate Entire Batch Fee" : "Save Fee Record"}
                    </button>
                  </div>
                </form>
              )}

              {/* Expandable Total Pending Breakdown */}
              {pendingBreakdownOpen && (
                <div className="grid grid-cols-1 gap-4 rounded-2xl border border-amber-200 bg-amber-50/40 p-4 lg:grid-cols-2">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-amber-900">
                      Batch-Wise Pending Breakdown
                    </h4>
                    {pendingBreakdown.batches.length === 0 ? (
                      <p className="mt-2 text-xs text-slate-500">No pending dues across batches.</p>
                    ) : (
                      <div className="mt-2 space-y-1.5">
                        {pendingBreakdown.batches.map((b) => (
                          <div
                            key={b.batchName}
                            className="flex items-center justify-between rounded-xl border border-amber-100 bg-white px-3 py-2 text-xs"
                          >
                            <span className="font-semibold text-[#0F172A]">
                              {b.batchName}{" "}
                              <span className="text-slate-500">({b.count} invoice(s))</span>
                            </span>
                            <span className="font-extrabold text-amber-800">
                              ₹{b.amount.toLocaleString("en-IN")}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-amber-900">
                      Student-Wise Pending Breakdown
                    </h4>
                    {pendingBreakdown.students.length === 0 ? (
                      <p className="mt-2 text-xs text-slate-500">All student fees are cleared.</p>
                    ) : (
                      <div className="mt-2 max-h-56 space-y-1.5 overflow-y-auto pr-1">
                        {pendingBreakdown.students.map((s) => (
                          <div
                            key={s.studentId}
                            className="flex items-center justify-between rounded-xl border border-amber-100 bg-white px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-[#0F172A]">
                                {s.studentName}
                              </p>
                              <p className="truncate text-[11px] text-slate-500">
                                {s.batchLabel} • {s.count} pending
                              </p>
                            </div>
                            <span className="shrink-0 font-extrabold text-amber-800">
                              ₹{s.amount.toLocaleString("en-IN")}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Top Search Bar (always find any student directly across all batches) */}
              {selectedFeeFolderId === null && (
                <div className="relative">
                  <Search className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={feeSearch}
                    onChange={(e) => setFeeSearch(e.target.value)}
                    placeholder="Search student name, roll no, or fee..."
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-9 pl-10 text-base text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none sm:text-sm"
                  />
                  {feeSearch && (
                    <button
                      type="button"
                      onClick={() => setFeeSearch("")}
                      aria-label="Reset fee search"
                      className="absolute top-2.5 right-2.5 rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              )}

              {/* Batch-Wise Fee Folder Cards (Default View when no folder is open & no search query) */}
              {selectedFeeFolderId === null && !feeSearch.trim() ? (
                batches.length === 0 && feeFolderStats.unassigned.totalFees === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-500">
                    No batches or fee records yet. Create a batch or click "Generate Current Month Fees Now" above.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {batches.map((b) => {
                      const stats = feeFolderStats.byBatchId.get(b.id) ?? {
                        totalFees: 0,
                        paidStudentsCount: 0,
                        pendingStudentsCount: 0,
                        totalPendingAmount: 0,
                      };
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => {
                            setSelectedFeeFolderId(b.id);
                            setFeeFilter("all");
                          }}
                          className="group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-slate-50/70 p-4 text-left transition hover:border-indigo-300 hover:bg-indigo-50/40 hover:shadow-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-3">
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 transition group-hover:bg-indigo-600 group-hover:text-white">
                                <FolderOpen className="h-5 w-5" />
                              </div>
                              <div className="min-w-0">
                                <h3 className="truncate text-sm font-extrabold text-[#0F172A] sm:text-base">
                                  {b.name}
                                </h3>
                                <p className="truncate text-xs text-slate-500">
                                  {b.subject || "General"}
                                </p>
                              </div>
                            </div>
                            <span className="shrink-0 rounded-lg bg-white px-2 py-0.5 text-[11px] font-bold text-slate-700 shadow-2xs ring-1 ring-slate-200/70">
                              {b.monthly_fee !== undefined && b.monthly_fee !== null
                                ? `₹${b.monthly_fee.toLocaleString("en-IN")}/mo`
                                : "Fee not set"}
                            </span>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 text-xs">
                            <div className="flex items-center gap-2">
                              <span className="rounded-md bg-emerald-100/80 px-2 py-0.5 font-bold text-emerald-800">
                                Paid: {stats.paidStudentsCount}
                              </span>
                              <span className="rounded-md bg-amber-100/80 px-2 py-0.5 font-bold text-amber-800">
                                Pending: {stats.pendingStudentsCount}
                              </span>
                            </div>
                            <span className="font-extrabold text-amber-900">
                              ₹{stats.totalPendingAmount.toLocaleString("en-IN")} pending
                            </span>
                          </div>
                        </button>
                      );
                    })}

                    {feeFolderStats.unassigned.totalFees > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFeeFolderId("unassigned");
                          setFeeFilter("all");
                        }}
                        className="group flex flex-col justify-between rounded-2xl border border-amber-200/90 bg-amber-50/50 p-4 text-left transition hover:border-amber-300 hover:bg-amber-50 hover:shadow-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 transition group-hover:bg-amber-600 group-hover:text-white">
                              <FolderOpen className="h-5 w-5" />
                            </div>
                            <div className="min-w-0">
                              <h3 className="truncate text-sm font-extrabold text-[#0F172A] sm:text-base">
                                Unassigned / Other Fees
                              </h3>
                              <p className="truncate text-xs text-slate-500">
                                Students not enrolled in an active batch
                              </p>
                            </div>
                          </div>
                        </div>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-amber-200/70 pt-2.5 text-xs">
                          <div className="flex items-center gap-2">
                            <span className="rounded-md bg-emerald-100/80 px-2 py-0.5 font-bold text-emerald-800">
                              Paid: {feeFolderStats.unassigned.paidStudentsCount}
                            </span>
                            <span className="rounded-md bg-amber-100/80 px-2 py-0.5 font-bold text-amber-800">
                              Pending: {feeFolderStats.unassigned.pendingStudentsCount}
                            </span>
                          </div>
                          <span className="font-extrabold text-amber-900">
                            ₹{feeFolderStats.unassigned.totalPendingAmount.toLocaleString("en-IN")} pending
                          </span>
                        </div>
                      </button>
                    )}
                  </div>
                )
              ) : (
                <>
                  {/* Opened Batch Folder Header */}
                  {selectedFeeFolderId !== null && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-indigo-100 bg-indigo-50/50 px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedFeeFolderId(null);
                            setFeeFilter("all");
                          }}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-[#0F172A] shadow-2xs transition hover:bg-slate-50"
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                          <span>Back to All Batches</span>
                        </button>
                        <div>
                          <h3 className="text-sm font-extrabold text-[#0F172A] sm:text-base">
                            {selectedFeeFolderId === "unassigned"
                              ? "Unassigned / Other Fees"
                              : (batchMap.get(selectedFeeFolderId)?.name ?? "Batch Fees")}
                          </h3>
                          <p className="text-xs text-slate-500">
                            {folderFeeCounts.all} fee record(s)
                            {selectedFeeFolderId !== "unassigned" &&
                            batchMap.get(selectedFeeFolderId)?.monthly_fee !== undefined &&
                            batchMap.get(selectedFeeFolderId)?.monthly_fee !== null
                              ? ` • ₹${batchMap.get(selectedFeeFolderId)?.monthly_fee?.toLocaleString("en-IN")}/mo`
                              : ""}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Filter + Search */}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { key: "all", label: `All (${folderFeeCounts.all})` },
                          {
                            key: "verification_pending",
                            label: `Verification Pending (${folderFeeCounts.verificationPending})`,
                          },
                          { key: "pending", label: `Pending (${folderFeeCounts.pending})` },
                          { key: "paid", label: `Paid (${folderFeeCounts.paid})` },
                        ] as const
                      ).map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => setFeeFilter(item.key)}
                          className={`min-h-[40px] rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                            feeFilter === item.key
                              ? "bg-indigo-600 text-white"
                              : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                    {selectedFeeFolderId !== null && (
                      <div className="relative w-full sm:w-72">
                        <Search className="pointer-events-none absolute top-3.5 left-3 h-4 w-4 text-slate-400" />
                        <input
                          type="text"
                          value={feeSearch}
                          onChange={(e) => setFeeSearch(e.target.value)}
                          placeholder="Search student name, roll no, or fee..."
                          className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-9 pl-9 text-base text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none sm:text-sm"
                        />
                        {feeSearch && (
                          <button
                            type="button"
                            onClick={() => setFeeSearch("")}
                            aria-label="Reset fee search"
                            className="absolute top-2.5 right-2 rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Fee Ledger Cards */}
                  {filteredFees.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-500">
                      No fee records found for this filter.
                    </div>
                  ) : (
                    <div className="space-y-3">
                  {filteredFees.map((fee) => {
                    const targetPhone = fee.parent_phone_e164 || fee.phone_e164;
                    const fallbackBatches = (studentMap.get(fee.student_id)?.batch_ids ?? [])
                      .map((id) => batchMap.get(id)?.name)
                      .filter((name): name is string => Boolean(name));
                    const feeBatches =
                      fee.batch_names && fee.batch_names.length > 0
                        ? fee.batch_names
                        : fallbackBatches;
                    const paymentUrl = buildFeePaymentUrl(appUrl, fee.id);
                    const reminderUrl = buildWhatsAppUrl(
                      targetPhone,
                      buildFeeReminderMessage({
                        parentName: fee.parent_name,
                        studentName: fee.student_name,
                        feeLabel: fee.fee_label,
                        amount: fee.amount,
                        dueDate: fee.due_date,
                        instituteName: activeMembership.institute_name,
                        upiId,
                        paymentUrl,
                      }),
                    );
                    const paidDateLabel = fee.paid_at
                      ? fee.paid_at.slice(0, 10)
                      : new Date().toISOString().slice(0, 10);
                    const receiptUrl = buildWhatsAppUrl(
                      targetPhone,
                      buildFeeReceiptMessage({
                        parentName: fee.parent_name,
                        studentName: fee.student_name,
                        batchName:
                          feeBatches.join(", ") ||
                          studentMap.get(fee.student_id)?.course ||
                          "",
                        billingMonth: fee.billing_month || fee.fee_label,
                        feeLabel: fee.fee_label,
                        amount: fee.amount,
                        paidDate: paidDateLabel,
                        paymentMode: fee.payment_mode || "upi",
                        receiptNumber: fee.receipt_number || "PAID",
                        instituteName: activeMembership.institute_name,
                      }),
                    );

                    return (
                      <article
                        key={fee.id}
                        className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200/90 bg-slate-50/40 p-4 transition hover:border-indigo-200 hover:bg-white lg:flex-row lg:items-center"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-extrabold text-[#0F172A] sm:text-base">
                              {fee.student_name}
                            </span>
                            {feeBatches.map((bName) => (
                              <span
                                key={bName}
                                className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700"
                              >
                                {bName}
                              </span>
                            ))}
                            {fee.roll_number && (
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                                Roll: {fee.roll_number}
                              </span>
                            )}
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                                fee.status === "paid"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : fee.status === "verification_pending"
                                    ? "bg-indigo-100 text-indigo-800"
                                    : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {fee.status === "paid"
                                ? "Paid"
                                : fee.status === "verification_pending"
                                  ? "Verification Pending"
                                  : "Pending"}
                            </span>
                            {fee.status === "paid" && fee.receipt_number && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                <Receipt className="h-3 w-3" />
                                {fee.receipt_number}
                              </span>
                            )}
                            {fee.is_previous_session_due && fee.status !== "paid" && (
                              <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                                Previous Session Dues{fee.session_label ? ` (${fee.session_label})` : ""}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 break-words text-xs text-slate-700 sm:text-sm">
                            <strong className="text-[#0F172A]">
                              ₹{fee.amount.toLocaleString("en-IN")}
                            </strong>{" "}
                            • {fee.fee_label} • Due: {fee.due_date}
                          </p>
                          <p className="mt-0.5 break-words text-[11px] text-slate-500">
                            {targetPhone ? `Mobile: ${targetPhone}` : ""}
                            {fee.parent_name ? ` • Parent: ${fee.parent_name}` : ""}
                            {fee.status === "paid" && fee.paid_at
                              ? ` • Paid on ${fee.paid_at.slice(0, 10)} (${(fee.payment_mode || "upi").toUpperCase()})`
                              : ""}
                          </p>
                          {(fee.utr_number || fee.payment_proof_url) && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                              {fee.utr_number && (
                                <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-bold text-indigo-800">
                                  UTR: {fee.utr_number}
                                </span>
                              )}
                              {fee.payment_proof_url && (
                                <a
                                  href={fee.payment_proof_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 font-bold text-indigo-700 hover:bg-slate-50"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  View Screenshot
                                </a>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                          {fee.status === "verification_pending" ? (
                            <>
                              <button
                                type="button"
                                disabled={updatingFeeId === fee.id}
                                onClick={() => void handleToggleFeeStatus(fee, "paid")}
                                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                              >
                                {updatingFeeId === fee.id ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="h-4 w-4" />
                                )}
                                {updatingFeeId === fee.id ? "Updating..." : "Approve & Mark Paid"}
                              </button>
                              <button
                                type="button"
                                disabled={updatingFeeId === fee.id}
                                onClick={() => void handleToggleFeeStatus(fee, "pending")}
                                className="min-h-[44px] w-full rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                              >
                                Reject / Mark Pending
                              </button>
                            </>
                          ) : fee.status === "pending" ? (
                            <>
                              <div
                                role="group"
                                aria-label={`Payment mode for ${fee.student_name}`}
                                className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1"
                              >
                                {(
                                  [
                                    { value: "upi", label: "UPI" },
                                    { value: "cash", label: "Cash" },
                                    { value: "bank", label: "Bank" },
                                  ] as const
                                ).map((opt) => {
                                  const activeMode = (feeModeByRow[fee.id] || "upi") === opt.value;
                                  return (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      disabled={updatingFeeId === fee.id}
                                      onClick={() =>
                                        setFeeModeByRow((prev) => ({
                                          ...prev,
                                          [fee.id]: opt.value,
                                        }))
                                      }
                                      className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                                        activeMode
                                          ? "bg-indigo-600 text-white shadow-xs"
                                          : "text-slate-600 hover:bg-white"
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                              <button
                                type="button"
                                disabled={updatingFeeId === fee.id}
                                onClick={() => void handleToggleFeeStatus(fee, "paid")}
                                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                              >
                                {updatingFeeId === fee.id ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="h-4 w-4" />
                                )}
                                {updatingFeeId === fee.id ? "Updating..." : "Mark Paid"}
                              </button>
                              <a
                                href={reminderUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 sm:w-auto"
                              >
                                <MessageCircle className="h-4 w-4" />
                                Send Fee Reminder
                              </a>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  printFeeReceipt({
                                    instituteName: activeMembership.institute_name,
                                    instituteAddress,
                                    receiptNumber: fee.receipt_number,
                                    studentName: fee.student_name,
                                    rollNumber: fee.roll_number,
                                    batchOrClass:
                                      fee.batch_names?.join(", ") ||
                                      studentMap.get(fee.student_id)?.course ||
                                      "",
                                    feeLabel: fee.fee_label,
                                    billingMonth: fee.billing_month,
                                    amount: fee.amount,
                                    paymentMode: fee.payment_mode,
                                    paidAt: fee.paid_at,
                                    dueDate: fee.due_date,
                                    utrNumber: fee.utr_number,
                                  })
                                }
                                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-slate-800 sm:w-auto"
                              >
                                <Printer className="h-4 w-4" />
                                Download Receipt (PDF)
                              </button>
                              <a
                                href={receiptUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 sm:w-auto"
                              >
                                <MessageCircle className="h-4 w-4" />
                                WhatsApp Receipt
                              </a>
                              <button
                                type="button"
                                disabled={updatingFeeId === fee.id}
                                onClick={() => void handleToggleFeeStatus(fee, "pending")}
                                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                              >
                                {updatingFeeId === fee.id && (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                )}
                                {updatingFeeId === fee.id ? "Updating..." : "Mark Pending"}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            aria-label={`Delete fee for ${fee.student_name}`}
                            onClick={() =>
                              setDeleteTarget({
                                kind: "fee",
                                id: fee.id,
                                name: `${fee.student_name} (${fee.fee_label})`,
                              })
                            }
                            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-rose-200 bg-white text-rose-600 transition hover:bg-rose-50"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </article>
                    );
                  })}
                    </div>
                  )}
                </>
              )}
            </div>
          ) : activeTab === "tests" ? (
            <div className="mt-4 md:mt-5">
              <TestsMarksPanel
                session={session}
                batches={batches}
                onError={(msg) => setError(msg)}
              />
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
          ) : activeTab === "history" ? (
            <div className="mt-4 space-y-4 md:mt-5">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <h2 className="text-base font-bold text-[#0F172A]">
                  Academic History (Read-Only Archive)
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Prior session attendance, test marks, paid fee receipts, and notices archived during batch promotions.
                </p>
              </div>
              {academicHistory.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-500">
                  No archived academic sessions yet. Use "Promote / Bulk Update Batch" on any batch card at session end.
                </div>
              ) : (
                <div className="space-y-4">
                  {academicHistory.map((item) => (
                    <article
                      key={item.id}
                      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <div>
                          <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                            Session: {item.session_label}
                          </span>
                          <h3 className="mt-1.5 text-base font-bold text-[#0F172A]">
                            {item.old_batch_name} → {item.new_batch_name}
                          </h3>
                          <p className="text-xs text-slate-500">
                            Archived on {item.archived_at.slice(0, 10)} •{" "}
                            {item.summary.promoted_student_count ?? 0} student(s) promoted
                            {(item.summary.carried_dues_count ?? 0) > 0
                              ? ` • ${item.summary.carried_dues_count} unpaid due(s) carried (₹${(item.summary.carried_dues_total ?? 0).toLocaleString("en-IN")})`
                              : ""}
                          </p>
                        </div>
                      </div>

                      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
                        <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                          <h4 className="text-xs font-bold text-slate-700">
                            Attendance Summary ({item.summary.attendance?.length ?? 0})
                          </h4>
                          <div className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs">
                            {(item.summary.attendance ?? []).map((att) => (
                              <div
                                key={att.student_id}
                                className="flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5"
                              >
                                <span className="font-semibold text-[#0F172A]">
                                  {att.student_name}
                                </span>
                                <span className="font-bold text-indigo-700">
                                  {att.percentage}% ({att.present + att.late}/{att.total})
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                          <h4 className="text-xs font-bold text-slate-700">
                            Fee Receipts ({item.summary.fee_receipts?.length ?? 0})
                          </h4>
                          <div className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs">
                            {(item.summary.fee_receipts ?? []).length === 0 ? (
                              <p className="text-slate-500">No paid receipts archived.</p>
                            ) : (
                              (item.summary.fee_receipts ?? []).map((rcp) => (
                                <div
                                  key={rcp.fee_id}
                                  className="flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5"
                                >
                                  <span className="truncate font-semibold text-[#0F172A]">
                                    {rcp.student_name} • {rcp.receipt_number || rcp.fee_label}
                                  </span>
                                  <span className="shrink-0 font-bold text-emerald-700">
                                    ₹{rcp.amount.toLocaleString("en-IN")}
                                  </span>
                                </div>
                              ))
                            )}
                          </div>
                        </div>

                        <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                          <h4 className="text-xs font-bold text-slate-700">
                            Tests &amp; Marks ({item.summary.tests?.length ?? 0})
                          </h4>
                          <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto text-xs">
                            {(item.summary.tests ?? []).length === 0 ? (
                              <p className="text-slate-500">No test marks archived.</p>
                            ) : (
                              (item.summary.tests ?? []).map((t) => (
                                <div key={t.test_id} className="rounded-lg bg-white px-2.5 py-1.5">
                                  <p className="font-bold text-[#0F172A]">
                                    {t.title} ({t.test_date})
                                  </p>
                                  <p className="text-[11px] text-slate-500">
                                    {t.marks.length} student mark(s) recorded
                                  </p>
                                </div>
                              ))
                            )}
                          </div>
                        </div>

                        <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                          <h4 className="text-xs font-bold text-slate-700">
                            Notices ({item.summary.notices?.length ?? 0})
                          </h4>
                          <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto text-xs">
                            {(item.summary.notices ?? []).length === 0 ? (
                              <p className="text-slate-500">No notices archived.</p>
                            ) : (
                              (item.summary.notices ?? []).map((n) => (
                                <div key={n.notice_id} className="rounded-lg bg-white px-2.5 py-1.5">
                                  <p className="font-bold text-[#0F172A]">{n.title}</p>
                                  <p className="line-clamp-2 text-[11px] text-slate-500">
                                    {n.message}
                                  </p>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          ) : activeTab === "billing" ? (
            <div className="mt-4 space-y-5 md:mt-5">
              <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center sm:p-5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-extrabold text-[#0F172A]">
                      CoachingDesk Subscription &amp; Billing
                    </h2>
                    {subscriptionStatus && (
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                          subscriptionStatus.status === "active"
                            ? "bg-emerald-100 text-emerald-800"
                            : subscriptionStatus.status === "trialing"
                              ? "bg-sky-100 text-sky-800"
                              : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {subscriptionStatus.status.replace("_", " ")}
                      </span>
                    )}
                  </div>
                  {subscriptionStatus ? (
                    <p className="mt-1 text-xs text-slate-600">
                      Current Plan:{" "}
                      <strong className="text-[#0F172A]">
                        {subscriptionStatus.status === "trialing"
                          ? "60-Day Free Trial"
                          : subscriptionStatus.plan_code === "pro_yearly"
                            ? `Yearly Plan (₹${(subscriptionStatus.yearly_price_inr || 4999).toLocaleString("en-IN")})`
                            : `Monthly Plan (₹${(subscriptionStatus.monthly_price_inr || 500).toLocaleString("en-IN")})`}
                      </strong>
                      {subscriptionExpiryDate ? (
                        <>
                          {" "}
                          &bull; Valid Until:{" "}
                          <strong className="text-[#0F172A]">
                            {new Date(subscriptionExpiryDate).toLocaleDateString("en-IN", {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                            })}
                          </strong>
                        </>
                      ) : null}{" "}
                      &bull; {subscriptionStatus.days_remaining} day(s) remaining
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-slate-500">
                      Subscription details are unavailable right now.
                    </p>
                  )}
                </div>
                {subscriptionStatus && accessToken && (
                  <button
                    type="button"
                    onClick={() => setShowRenewalModal(true)}
                    className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700"
                  >
                    <Zap className="h-4 w-4" />
                    Renew / Upgrade Plan
                  </button>
                )}
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white">
                <div className="border-b border-slate-100 px-4 py-3 sm:px-5">
                  <h3 className="text-sm font-extrabold text-[#0F172A]">
                    Subscription Payment History
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Download official PDF receipts for all verified PAID subscription payments.
                  </p>
                </div>

                {!subscriptionStatus || subscriptionStatus.payments.length === 0 ? (
                  <div className="py-10 text-center text-sm text-slate-500">
                    No subscription payments recorded yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {subscriptionStatus.payments.map((payment) => {
                      const isPaid = payment.status.toUpperCase() === "PAID";
                      const planLabel =
                        payment.plan_code === "pro_yearly"
                          ? `Yearly (₹${payment.amount_inr.toLocaleString("en-IN")})`
                          : `Monthly (₹${payment.amount_inr.toLocaleString("en-IN")})`;
                      return (
                        <div
                          key={payment.id}
                          className="flex flex-col justify-between gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:px-5"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-[#0F172A]">{planLabel}</span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                                  isPaid
                                    ? "bg-emerald-100 text-emerald-800"
                                    : payment.status === "pending_verification"
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-slate-100 text-slate-700"
                                }`}
                              >
                                {payment.status.replace("_", " ").toUpperCase()}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600">
                              Date:{" "}
                              {new Date(payment.created_at).toLocaleDateString("en-IN", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                              })}{" "}
                              &bull; Method: {(payment.provider || "UPI").toUpperCase()} &bull; UTR/Ref:{" "}
                              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-800">
                                {payment.payment_id || payment.order_id}
                              </code>
                            </p>
                          </div>

                          {isPaid && (
                            <button
                              type="button"
                              onClick={() =>
                                printSubscriptionReceipt({
                                  receiptNumber:
                                    payment.order_id ||
                                    `CD-${payment.id.slice(0, 8).toUpperCase()}`,
                                  paymentDate: payment.created_at,
                                  instituteName: activeMembership.institute_name,
                                  ownerEmail: userEmail,
                                  planCode: payment.plan_code,
                                  amountInr: payment.amount_inr,
                                  utrOrPaymentId: payment.payment_id || payment.order_id,
                                  paymentMethod: (payment.provider || "UPI").toUpperCase(),
                                  status: "PAID",
                                  validUntil: subscriptionExpiryDate,
                                })
                              }
                              className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100"
                            >
                              <Download className="h-3.5 w-3.5" />
                              Download Receipt
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : staff.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              No teachers or staff members invited yet.
            </div>
          ) : (
            <div className="mt-4 divide-y divide-slate-100 md:mt-5">
              {staff.map((member) => {
                const inviteLink = buildTeacherInviteUrl({
                  appUrl: teacherShareOrigin,
                  email: member.email,
                  instituteId: activeMembership.institute_id,
                });
                const inviteUrl = buildWhatsAppUrl(
                  member.phone_e164,
                  buildTeacherInviteMessage({
                    teacherName: member.full_name,
                    email: member.email,
                    instituteName: activeMembership.institute_name,
                    instituteId: activeMembership.institute_id,
                    appUrl: teacherShareOrigin,
                    phoneE164: member.phone_e164,
                    loginPin: member.login_pin,
                    authReady: member.auth_ready,
                  }),
                );
                const memberBatches = (member.assigned_batch_ids ?? [])
                  .map((bId) => batchMap.get(bId)?.name)
                  .filter((name): name is string => Boolean(name));
                return (
                  <div
                    key={member.id}
                    className="flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-[#0F172A]">
                          {formatProperName(member.full_name) || member.full_name}
                        </span>
                        <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                          {ROLE_LABELS[member.role] ?? member.role}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            member.status === "active"
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-amber-50 text-amber-700"
                          }`}
                        >
                          {member.status === "active" ? "Active" : "Invited"}
                        </span>
                        {member.login_pin && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-extrabold text-emerald-800">
                            <KeyRound className="h-3 w-3" />
                            PIN: {member.login_pin}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 break-all text-xs text-slate-500">
                        {member.email || userEmail || "Registered Owner"}
                        {member.phone_e164 ? ` • ${member.phone_e164}` : ""}
                      </p>
                      {memberBatches.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {memberBatches.map((bName) => (
                            <span
                              key={bName}
                              className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700"
                            >
                              {bName}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
                      {member.role !== "owner" && (
                        <>
                          {member.status === "pending" && (
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(inviteLink);
                                setActionBanner(`Invite signup link copied for ${member.full_name}.`);
                              }}
                              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 transition hover:bg-indigo-100"
                            >
                              <Copy className="h-3.5 w-3.5 shrink-0" />
                              <span>Copy Invite Link</span>
                            </button>
                          )}
                          <a
                            href={inviteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 sm:flex-initial"
                          >
                            <MessageCircle className="h-4 w-4 shrink-0" />
                            <span>Share Login on WhatsApp</span>
                          </a>
                        </>
                      )}
                      <button
                        type="button"
                        aria-label={`Edit staff ${member.full_name}`}
                        onClick={() => openEditStaffModal(member)}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-indigo-50 hover:text-indigo-700"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      {member.role !== "owner" && (
                        <button
                          type="button"
                          aria-label={`Delete staff ${member.full_name}`}
                          onClick={() =>
                            setDeleteTarget({
                              kind: "staff",
                              id: member.id,
                              name: member.full_name,
                            })
                          }
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-rose-200 bg-white text-rose-600 transition hover:bg-rose-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {activeTab === "staff" && activeMembership.role === "owner" && (
            <OwnerStaffPayrollPanel
              session={session}
              instituteName={activeMembership.institute_name}
              onSuccess={setActionBanner}
              onError={setError}
            />
          )}
        </section>
      </main>

      {/* Modals for Batch, Student, Teacher (Create & Edit) */}
      {activeModal && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-[#0F172A]">
                {activeModal === "batch"
                  ? editingBatch
                    ? "Edit Batch"
                    : "Create New Batch"
                  : activeModal === "student"
                    ? editingStudent
                      ? "Edit Student"
                      : "Add New Student"
                    : editingStaff
                      ? "Edit Faculty / Staff"
                      : "Invite Faculty / Staff"}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setModalError(null);
                  setActiveModal(null);
                  setEditingBatch(null);
                  setEditingStudent(null);
                  setEditingStaff(null);
                }}
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="Close modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {activeModal === "batch" && (
              <form onSubmit={(e) => void handleSaveBatchSubmit(e)} className="mt-4 space-y-4">
                <label className="block text-xs font-semibold text-slate-700">
                  Batch Name
                  <input
                    required
                    minLength={2}
                    value={batchName}
                    onChange={(e) => setBatchName(e.target.value)}
                    placeholder="e.g. Class 12 Physics — Morning"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                  />
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Subject
                    <input
                      required
                      minLength={2}
                      value={batchSubject}
                      onChange={(e) => setBatchSubject(e.target.value)}
                      placeholder="e.g. Physics"
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                    />
                  </label>

                  <label className="block text-xs font-semibold text-slate-700">
                    Monthly Fee (₹)
                    <input
                      type="number"
                      min={0}
                      value={batchMonthlyFee}
                      onChange={(e) => setBatchMonthlyFee(e.target.value)}
                      placeholder="e.g. 1500"
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                    />
                  </label>
                </div>

                <label className="block text-xs font-semibold text-slate-700">
                  Class Timing
                  <input
                    value={batchSchedule}
                    onChange={(e) => setBatchSchedule(e.target.value)}
                    placeholder="e.g. Mon-Sat • 04:00 PM - 05:30 PM"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                  />
                </label>

                <label className="block text-xs font-semibold text-slate-700">
                  Assign Teacher (Optional)
                  <select
                    value={batchTeacherKey}
                    onChange={(e) => setBatchTeacherKey(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">Assign later</option>
                    {teachersOnly.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {submitting
                    ? "Saving..."
                    : editingBatch
                      ? "Update Batch"
                      : "Save Batch"}
                </button>
              </form>
            )}

            {activeModal === "student" && (
              <form noValidate onSubmit={(e) => void handleSaveStudentSubmit(e)} className="mt-4 space-y-3.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Student Full Name
                  <input
                    required
                    minLength={2}
                    value={stuName}
                    onChange={(e) => setStuName(e.target.value)}
                    placeholder="e.g. Aarav Sharma"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                  />
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Student Mobile (Login Number)
                    <input
                      required
                      type="tel"
                      inputMode="numeric"
                      value={stuPhone}
                      onChange={(e) => setStuPhone(e.target.value)}
                      placeholder="10-digit mobile number"
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Roll Number (Optional)
                    <input
                      value={stuRoll}
                      onChange={(e) => setStuRoll(e.target.value)}
                      placeholder="e.g. A-105"
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                    />
                  </label>
                </div>

                <label className="block text-xs font-semibold text-slate-700">
                  Class / Course (Optional)
                  <input
                    value={stuCourse}
                    onChange={(e) => setStuCourse(e.target.value)}
                    placeholder="e.g. Class 12 Science / JEE Foundation"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                  />
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Parent Name
                    <input
                      value={stuParentName}
                      onChange={(e) => setStuParentName(e.target.value)}
                      placeholder="e.g. Rajesh Sharma"
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Parent WhatsApp Mobile
                    <input
                      type="tel"
                      inputMode="numeric"
                      value={stuParentPhone}
                      onChange={(e) => setStuParentPhone(e.target.value)}
                      placeholder="10-digit WhatsApp number"
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                    />
                  </label>
                </div>

                {matchingPhonesWarning && (
                  <p
                    role="status"
                    className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span>
                      Student mobile and Parent WhatsApp mobile are the same — alerts will be sent to this number.
                    </span>
                  </p>
                )}

                {editingStudent ? (
                  <div>
                    <span className="block text-xs font-semibold text-slate-700">
                      Enrolled Batches
                    </span>
                    <div className="mt-1.5 max-h-36 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2.5">
                      {batches.length === 0 ? (
                        <p className="text-xs text-slate-500">No batches created yet.</p>
                      ) : (
                        batches.map((b) => {
                          const checked = stuEditBatchIds.includes(b.id);
                          return (
                            <label
                              key={b.id}
                              className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#0F172A]"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setStuEditBatchIds((prev) =>
                                    checked
                                      ? prev.filter((id) => id !== b.id)
                                      : [...prev, b.id],
                                  )
                                }
                                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                              />
                              <span>
                                {b.name} ({b.subject})
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : (
                  <label className="block text-xs font-semibold text-slate-700">
                    Select Batch
                    <select
                      value={stuBatchId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setStuBatchId(nextId);
                        const b = batches.find((item) => item.id === nextId);
                        setStuMonthlyFee(
                          b?.monthly_fee !== undefined && b?.monthly_fee !== null
                            ? String(b.monthly_fee)
                            : "",
                        );
                      }}
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="">No batch assigned (assign later)</option>
                      {batches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.subject}
                          {b.monthly_fee !== undefined && b.monthly_fee !== null
                            ? ` • ₹${b.monthly_fee}/mo`
                            : ""}
                          )
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="block text-xs font-semibold text-slate-700">
                  Monthly Fee (₹) — Auto-assigned from batch (Optional Override)
                  <input
                    type="number"
                    min={0}
                    max={500000}
                    step="1"
                    value={stuMonthlyFee}
                    onChange={(e) => setStuMonthlyFee(e.target.value)}
                    placeholder="Auto from batch fee (leave blank to inherit)"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                  />
                </label>

                {!editingStudent && (
                  <p className="rounded-xl bg-emerald-50 px-3 py-2 text-[11px] font-semibold text-emerald-800">
                    A 4-digit Login PIN will be generated automatically when you save.
                  </p>
                )}

                {modalError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                    <span>{modalError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {submitting
                    ? "Saving..."
                    : editingStudent
                      ? "Update Student"
                      : "Save Student"}
                </button>
              </form>
            )}

            {activeModal === "teacher" && (
              <form onSubmit={(e) => void handleSaveTeacherSubmit(e)} className="mt-4 space-y-3.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Teacher / Staff Full Name
                  <input
                    required
                    minLength={2}
                    value={teachName}
                    onChange={(e) => setTeachName(e.target.value)}
                    placeholder="e.g. Prof. Rohan Verma"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                  />
                </label>

                <label className="block text-xs font-semibold text-slate-700">
                  Email Address (for Login)
                  <input
                    required
                    type="email"
                    disabled={Boolean(editingStaff)}
                    value={teachEmail}
                    onChange={(e) => setTeachEmail(e.target.value)}
                    placeholder="teacher@coaching.in"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-base focus:border-indigo-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 sm:text-sm"
                  />
                </label>

                {(!editingStaff || editingStaff.role !== "owner") && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {(!editingStaff || editingStaff.status === "pending") && (
                      <label className="block text-xs font-semibold text-slate-700">
                        WhatsApp Mobile (Optional)
                        <input
                          type="tel"
                          inputMode="numeric"
                          value={teachPhone}
                          onChange={(e) => setTeachPhone(e.target.value)}
                          placeholder="10-digit WhatsApp number"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                        />
                      </label>
                    )}
                    <label className="block text-xs font-semibold text-slate-700">
                      Role
                      <select
                        value={teachRole}
                        onChange={(e) =>
                          setTeachRole(e.target.value as "faculty" | "admin" | "front_desk")
                        }
                        className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                      >
                        <option value="faculty">Teacher (Faculty)</option>
                        <option value="admin">Admin</option>
                        <option value="front_desk">Front Desk</option>
                      </select>
                    </label>
                  </div>
                )}

                {!editingStaff && (
                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="teach-temp-password"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Temporary Password (for Direct Login)
                      </label>
                      <button
                        type="button"
                        onClick={() => setTeachTempPassword(generateTempTeacherPassword())}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-700"
                      >
                        <RefreshCw className="h-3 w-3" />
                        New Password
                      </button>
                    </div>
                    <div className="relative mt-1">
                      <input
                        id="teach-temp-password"
                        type={showTeachPassword ? "text" : "password"}
                        minLength={6}
                        value={teachTempPassword}
                        onChange={(e) => setTeachTempPassword(e.target.value)}
                        placeholder="e.g. Teach@4829"
                        className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 pr-10 text-base focus:border-indigo-500 focus:outline-none sm:text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setShowTeachPassword((prev) => !prev)}
                        aria-label={showTeachPassword ? "Hide password" : "Show password"}
                        className="absolute inset-y-0 right-1 flex min-w-[36px] items-center justify-center text-slate-400 hover:text-slate-700"
                      >
                        {showTeachPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Both Email/Password and Mobile + PIN login details will be ready to share via WhatsApp.
                    </p>
                  </div>
                )}

                {(!editingStaff || editingStaff.role !== "owner") && (
                  <div>
                    <span className="block text-xs font-semibold text-slate-700">
                      Assign Batch(es) (Optional)
                    </span>
                    <div className="mt-1.5 max-h-36 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2.5">
                      {batches.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          No batches created yet — you can assign batches later.
                        </p>
                      ) : (
                        batches.map((b) => {
                          const checked = teachBatchIds.includes(b.id);
                          return (
                            <label
                              key={b.id}
                              className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#0F172A]"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setTeachBatchIds((prev) =>
                                    checked
                                      ? prev.filter((id) => id !== b.id)
                                      : [...prev, b.id],
                                  )
                                }
                                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                              />
                              <span>
                                {b.name} ({b.subject})
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {submitting
                    ? "Saving..."
                    : editingStaff
                      ? "Save Changes"
                      : "Add Teacher"}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Clickable Batch Detail Modal (Students / Attendance / Marks) */}
      {detailBatch && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`${detailBatch.name} details`}
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl sm:p-6">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                    {detailBatch.subject}
                  </span>
                  {detailBatch.monthly_fee !== undefined && detailBatch.monthly_fee !== null && (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
                      ₹{detailBatch.monthly_fee}/mo
                    </span>
                  )}
                </div>
                <h2 className="mt-1.5 text-lg font-extrabold text-[#0F172A]">
                  {detailBatch.name}
                </h2>
                <p className="text-xs text-slate-500">
                  {detailBatch.schedule_text || "No schedule configured"}
                  {detailBatch.teacher_name ? ` • Teacher: ${detailBatch.teacher_name}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailBatch(null)}
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="Close batch details"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex gap-2 border-b border-slate-100 pb-3">
              {(
                [
                  { id: "students", label: "Students", icon: Users },
                  { id: "attendance", label: "Attendance", icon: ClipboardCheck },
                  { id: "marks", label: "Marks", icon: Award },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = detailTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDetailTab(tab.id)}
                    className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition sm:flex-initial sm:text-sm ${
                      active
                        ? "bg-indigo-600 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-4">
              {detailTab === "students" ? (
                (() => {
                  const batchStudents = students.filter((s) =>
                    s.batch_ids.includes(detailBatch.id),
                  );
                  if (batchStudents.length === 0) {
                    return (
                      <p className="py-8 text-center text-sm text-slate-500">
                        No students enrolled in this batch yet.
                      </p>
                    );
                  }
                  return (
                    <div className="divide-y divide-slate-100">
                      {batchStudents.map((s) => (
                        <div
                          key={s.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setDetailBatch(null);
                              setDetailStudent(s);
                            }}
                            className="text-left transition hover:opacity-80"
                          >
                            <p className="text-sm font-bold text-[#0F172A] underline-offset-2 hover:underline">
                              {s.full_name}
                            </p>
                            <p className="text-xs text-slate-500">
                              {s.phone_e164}
                              {s.roll_number ? ` • Roll ${s.roll_number}` : ""}
                              {s.course ? ` • ${s.course}` : ""}
                            </p>
                          </button>
                          <div className="flex items-center gap-1.5">
                            {typeof s.attendance_percentage === "number" && (
                              <span className="rounded-md bg-sky-50 px-2 py-0.5 text-xs font-bold text-sky-700">
                                Att: {s.attendance_percentage}%
                              </span>
                            )}
                            {s.login_pin && (
                              <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700">
                                PIN: {s.login_pin}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()
              ) : detailTab === "attendance" ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                      <span>Date:</span>
                      <input
                        type="date"
                        value={detailDate}
                        onChange={(e) => {
                          setDetailDate(e.target.value);
                          void loadBatchDetailData(detailBatch.id, e.target.value);
                        }}
                        className="min-h-[40px] rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#0F172A]"
                      />
                    </label>
                    <div className="flex gap-2 text-xs font-bold">
                      <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-700">
                        {detailAttendance.filter((a) => a.status === "present").length} Present
                      </span>
                      <span className="rounded-full bg-rose-50 px-2.5 py-1 text-rose-700">
                        {detailAttendance.filter((a) => a.status === "absent").length} Absent
                      </span>
                    </div>
                  </div>
                  {loadingBatchDetail ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      Loading attendance...
                    </p>
                  ) : detailAttendance.length === 0 ? (
                    <p className="py-6 text-center text-sm text-slate-500">
                      No attendance records found for this date.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200">
                      {detailAttendance.map((entry) => {
                        const studentObj = studentMap.get(entry.student_id);
                        const absentPhone = studentObj?.parent_phone_e164 || studentObj?.phone_e164 || "";
                        const hasAbsentPhone = absentPhone.replace(/\D/g, "").length >= 10;
                        const absentAlertUrl =
                          entry.status === "absent" && hasAbsentPhone
                            ? buildWhatsAppUrl(
                                absentPhone,
                                buildAbsenteeAlertMessage({
                                  studentName: entry.full_name,
                                  batchName: detailBatch.name,
                                  date: detailDate,
                                  instituteName: activeMembership.institute_name,
                                }),
                              )
                            : "";
                        return (
                          <div
                            key={entry.student_id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                          >
                            <span className="text-xs font-bold text-[#0F172A] sm:text-sm">
                              {entry.full_name}
                            </span>
                            <div className="flex items-center gap-2">
                              {entry.status === "absent" &&
                                (hasAbsentPhone ? (
                                  <a
                                    href={absentAlertUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-rose-700"
                                  >
                                    <MessageCircle className="h-3 w-3" />
                                    Send Absent WhatsApp Alert
                                  </a>
                                ) : (
                                  <button
                                    type="button"
                                    disabled
                                    title="No phone saved"
                                    className="inline-flex min-h-[34px] cursor-not-allowed items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-400"
                                  >
                                    <MessageCircle className="h-3 w-3" />
                                    No phone saved
                                  </button>
                                ))}
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize ${
                                  entry.status === "present"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : entry.status === "absent"
                                      ? "bg-rose-100 text-rose-800"
                                      : "bg-amber-100 text-amber-800"
                                }`}
                              >
                                {entry.status}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : loadingBatchDetail ? (
                <p className="py-6 text-center text-xs text-slate-500">Loading test marks...</p>
              ) : detailTests.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  No test marks recorded for this batch yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {detailTests.map((test) => (
                    <div
                      key={test.id}
                      className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-[#0F172A]">{test.title}</h3>
                        <span className="text-xs font-semibold text-slate-500">
                          {test.test_date} • Max {test.max_marks}
                        </span>
                      </div>
                      <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {test.marks.map((m) => (
                          <div
                            key={m.student_id}
                            className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs"
                          >
                            <span className="font-semibold text-[#0F172A]">{m.student_name}</span>
                            <span className="font-extrabold text-indigo-700">
                              {m.marks_obtained}/{test.max_marks}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Student Details Modal */}
      {detailStudent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={`Student details for ${detailStudent.full_name}`}
        >
          {(() => {
            const stuFees = fees.filter((f) => f.student_id === detailStudent.id);
            const totalPaid = stuFees
              .filter((f) => f.status === "paid")
              .reduce((acc, f) => acc + f.amount, 0);
            const pendingFees = stuFees.filter((f) => f.status !== "paid");
            const totalPending = pendingFees.reduce((acc, f) => acc + f.amount, 0);
            const nextDue = pendingFees
              .map((f) => f.due_date)
              .filter(Boolean)
              .sort()[0];
            const inviteUrl = buildWhatsAppUrl(
              detailStudent.parent_phone_e164 || detailStudent.phone_e164,
              buildStudentInviteMessage({
                studentName: detailStudent.full_name,
                phoneE164: detailStudent.phone_e164,
                loginPin: detailStudent.login_pin,
                instituteName: activeMembership.institute_name,
                appUrl,
              }),
            );

            return (
              <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl sm:p-6">
                <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-extrabold text-[#0F172A]">
                        {detailStudent.full_name}
                      </h2>
                      {detailStudent.roll_number && (
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">
                          Roll: {detailStudent.roll_number}
                        </span>
                      )}
                      {detailStudent.course && (
                        <span className="rounded-md bg-violet-50 px-2 py-0.5 text-xs font-bold text-violet-700">
                          {detailStudent.course}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {detailStudent.batch_ids.length > 0
                        ? detailStudent.batch_ids
                            .map((bId) => batchMap.get(bId)?.name ?? "Batch")
                            .join(", ")
                        : "Not enrolled in any batch yet"}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Close student details"
                    onClick={() => setDetailStudent(null)}
                    className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5">
                    <p className="font-semibold text-slate-500">Login Credentials</p>
                    <p className="mt-1 text-sm font-bold text-[#0F172A]">
                      Mobile: {detailStudent.phone_e164}
                    </p>
                    <p className="mt-0.5 font-extrabold text-emerald-700">
                      4-Digit PIN: {detailStudent.login_pin || "Not set"}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5">
                    <p className="font-semibold text-slate-500">Parent / Guardian Contact</p>
                    <p className="mt-1 text-sm font-bold text-[#0F172A]">
                      {detailStudent.parent_name || "No parent name provided"}
                    </p>
                    <p className="mt-0.5 text-slate-600">
                      WhatsApp: {detailStudent.parent_phone_e164 || detailStudent.phone_e164}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5">
                    <p className="font-semibold text-slate-500">Attendance Summary</p>
                    <p className="mt-1 text-lg font-extrabold text-sky-700">
                      {typeof detailStudent.attendance_percentage === "number"
                        ? `${detailStudent.attendance_percentage}%`
                        : "No classes yet"}
                    </p>
                    <p className="text-[11px] text-slate-600">
                      {detailStudent.attendance_total
                        ? `${detailStudent.attendance_present ?? 0} / ${detailStudent.attendance_total} classes attended`
                        : "Attendance will appear here once marked"}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5">
                    <p className="font-semibold text-slate-500">Fee Summary</p>
                    <p className="mt-1 font-bold text-emerald-700">
                      Paid: ₹{totalPaid.toLocaleString("en-IN")}
                    </p>
                    <p className="font-bold text-amber-700">
                      Pending: ₹{totalPending.toLocaleString("en-IN")}
                    </p>
                    {nextDue && (
                      <p className="mt-0.5 text-[11px] text-slate-600">Next Due: {nextDue}</p>
                    )}
                  </div>
                </div>

                {stuFees.length > 0 && (
                  <div className="mt-4">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Fee Records ({stuFees.length})
                    </p>
                    <div className="mt-2 divide-y divide-slate-100 rounded-2xl border border-slate-200/80">
                      {stuFees.slice(0, 5).map((f) => (
                        <div
                          key={f.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                        >
                          <div>
                            <p className="font-bold text-[#0F172A]">{f.fee_label}</p>
                            <p className="text-[11px] text-slate-500">Due: {f.due_date}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-extrabold text-[#0F172A]">
                              ₹{f.amount.toLocaleString("en-IN")}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                f.status === "paid"
                                  ? "bg-emerald-50 text-emerald-700"
                                  : f.status === "verification_pending"
                                    ? "bg-indigo-50 text-indigo-700"
                                    : "bg-amber-50 text-amber-700"
                              }`}
                            >
                              {f.status.replace("_", " ")}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    onClick={() => void handleGenerateProgressCard(detailStudent)}
                    disabled={generatingProgressCardId === detailStudent.id}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-bold text-sky-800 hover:bg-sky-100 disabled:opacity-60"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    {generatingProgressCardId === detailStudent.id
                      ? "Preparing PDF..."
                      : "Monthly Progress Card (PDF)"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyStudentCredentials(detailStudent)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copiedCredStudentId === detailStudent.id ? "Copied!" : "Copy Credentials"}
                  </button>
                  <a
                    href={inviteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    Share on WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={() => openEditStudentModal(detailStudent)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit Student
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* 1-Click Batch Promotion & Academic Session Archive Modal */}
      {promotingBatch && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Promote or Bulk Update Batch"
        >
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-[#0F172A]">
                  Promote Batch
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Update class name, fee, timing, and teacher for {promotingBatch.name} in 1 click.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPromotingBatch(null)}
                aria-label="Close promote batch modal"
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handlePromoteBatchSubmit(e)} className="mt-4 space-y-3.5">
              <label className="block text-xs font-semibold text-slate-700">
                New Batch / Class Name
                <input
                  required
                  minLength={2}
                  value={promoNewName}
                  onChange={(e) => setPromoNewName(e.target.value)}
                  placeholder="e.g. Class 9"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-700">
                  New Monthly Fee (₹)
                  <input
                    type="number"
                    min={0}
                    max={500000}
                    value={promoMonthlyFee}
                    onChange={(e) => setPromoMonthlyFee(e.target.value)}
                    placeholder="e.g. 2500"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  Prior Session Label
                  <input
                    value={promoSessionLabel}
                    onChange={(e) => setPromoSessionLabel(e.target.value)}
                    placeholder="e.g. 2025-26"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Timing / Schedule
                  <input
                    value={promoSchedule}
                    onChange={(e) => setPromoSchedule(e.target.value)}
                    placeholder="e.g. Mon-Sat 4:00 PM"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  Assigned Teacher
                  <select
                    value={promoTeacherKey}
                    onChange={(e) => setPromoTeacherKey(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">Unassigned</option>
                    {teachersOnly.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 text-xs font-semibold text-indigo-950">
                <input
                  type="checkbox"
                  checked={promoArchiveSession}
                  onChange={(e) => setPromoArchiveSession(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-indigo-300 text-indigo-600"
                />
                <span>
                  Archive prior session (attendance, marks, receipts, notices) to Academic History, start new session at 0% attendance, and carry unpaid dues as "Previous Session Dues".
                </span>
              </label>

              <div>
                <span className="block text-xs font-semibold text-slate-700">
                  Students to Promote ({promoSelectedStudentIds.length})
                </span>
                <div className="mt-1.5 max-h-36 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2.5">
                  {students.filter((s) => s.batch_ids.includes(promotingBatch.id)).length === 0 ? (
                    <p className="text-xs text-slate-500">No students enrolled in this batch.</p>
                  ) : (
                    students
                      .filter((s) => s.batch_ids.includes(promotingBatch.id))
                      .map((s) => {
                        const checked = promoSelectedStudentIds.includes(s.id);
                        return (
                          <label
                            key={s.id}
                            className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#0F172A]"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setPromoSelectedStudentIds((prev) =>
                                  checked ? prev.filter((id) => id !== s.id) : [...prev, s.id],
                                )
                              }
                              className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                            />
                            <span>
                              {s.full_name}
                              {s.roll_number ? ` (#${s.roll_number})` : ""}
                            </span>
                          </label>
                        );
                      })
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={promoting}
                  onClick={() => setPromotingBatch(null)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={promoting}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {promoting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {promoting ? "Promoting..." : "Confirm 1-Click Promotion"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete"
        >
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl sm:p-6">
            <h2 className="text-base font-extrabold text-[#0F172A]">
              Confirm Delete
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Are you sure you want to delete{" "}
              <strong className="text-[#0F172A]">{deleteTarget.name}</strong>? This action cannot be undone.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingItem}
                onClick={() => setDeleteTarget(null)}
                className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingItem}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {deletingItem && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {deletingItem ? "Deleting..." : "Confirm Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subscription Renewal Modal */}
      {showRenewalModal && subscriptionStatus && accessToken && (
        <OwnerPaywallScreen
          instituteId={activeMembership.institute_id}
          instituteName={activeMembership.institute_name}
          ownerEmail={userEmail}
          accessToken={accessToken}
          subscription={subscriptionStatus}
          isRenewalModal
          onClose={() => setShowRenewalModal(false)}
          onUnlocked={(updated) => {
            onSubscriptionUpdated?.(updated);
            if (updated.status === "active") {
              setShowRenewalModal(false);
              setActionBanner("Subscription renewed successfully!");
            }
          }}
          onRefreshStatus={async () => {
            await onRefreshSubscription?.();
          }}
          onSignOut={onSignOut}
        />
      )}
    </div>
  );
}
