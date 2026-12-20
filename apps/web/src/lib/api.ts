import type {
  ApiErrorPayload,
  BatchAttendanceResponse,
  BatchItem,
  CreateBatchPayload,
  CreateBulkBatchFeePayload,
  CreateEnquiryPayload,
  CreateFeePayload,
  CreateInstitutePayload,
  CreateInstituteResponse,
  CreateMaterialPayload,
  CreateNoticePayload,
  CreateStaffPayload,
  CreateStudentPayload,
  CreateTestPayload,
  CreateTimetableSlotPayload,
  DayOfWeek,
  EnquiryItem,
  FeeSettingsItem,
  FeesListResponse,
  FeeStatus,
  GeneratedPaperItem,
  GeneratePaperPayload,
  MeResponse,
  NoticeItem,
  PaymentMode,
  PublicFeePaymentResponse,
  PublicInviteContextResponse,
  PublishedPaperItem,
  PublishPaperPayload,
  SaveAttendancePayload,
  SaveStaffAttendancePayload,
  StaffAttendanceResponse,
  StaffMemberItem,
  StaffPayrollItem,
  StaffPayrollLedgerResponse,
  StaffPinLoginResponse,
  StudentFeeItem,
  StudentItem,
  StudentOverviewResponse,
  StudentPinLoginResponse,
  StudentPortalFeeItem,
  StudyMaterialItem,
  SubmitPaymentProofPayload,
  TestItem,
  TimetableSlotItem,
  UpdateBatchPayload,
  UpdateEnquiryPayload,
  UpdateFeeSettingsPayload,
  UpdateStaffCompensationPayload,
  UpdateStaffPayload,
  UpdateStaffPayrollPayload,
  UpdateStudentPayload,
} from "../types/api";
import { getPublicEnv } from "./env";

export const INSTITUTE_SUBSCRIPTION_EXPIRED_CODE = "INSTITUTE_SUBSCRIPTION_EXPIRED";
export const SUBSCRIPTION_EXPIRED_EVENT = "coachingdesk:subscription-expired";

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  accessToken?: string;
  instituteId?: string;
  teacherMode?: boolean;
  body?: unknown;
  timeoutMs?: number;
}

async function requestJson<T>(path: string, options: RequestOptions): Promise<T> {
  const { apiBaseUrl } = getPublicEnv();
  const headers: Record<string, string> = {};
  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }

  if (options.instituteId) {
    headers["X-Institute-Id"] = options.instituteId;
  }
  if (options.teacherMode) {
    headers["X-Teacher-Mode"] = "true";
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const controller =
    typeof AbortController !== "undefined" && options.timeoutMs
      ? new AbortController()
      : null;
  const timeoutId =
    controller && options.timeoutMs
      ? setTimeout(() => controller.abort(), options.timeoutMs)
      : null;

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller?.signal,
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    throw new ApiRequestError(
      0,
      isAbort ? "timeout" : "network_error",
      isAbort
        ? "Server is waking up. Please wait..."
        : "Unable to connect to server. Please check your internet connection or try again.",
    );
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const errorPayload = parsed as ApiErrorPayload | null;
    const code = errorPayload?.error?.code ?? "http_error";
    const firstDetail = errorPayload?.error?.details?.[0];
    const detailField = firstDetail?.loc?.slice(-1)[0];
    const detailMessage = firstDetail?.msg
      ? detailField && detailField !== "body"
        ? `${detailField.replace(/_/g, " ")}: ${firstDetail.msg}`
        : firstDetail.msg
      : null;
    const baseMessage = errorPayload?.error?.message ?? errorPayload?.detail;
    const message =
      baseMessage === "Invalid request" && detailMessage
        ? detailMessage
        : (baseMessage ?? detailMessage ?? `Request failed (${response.status}). Please try again.`);
    if (
      code === INSTITUTE_SUBSCRIPTION_EXPIRED_CODE &&
      typeof window !== "undefined"
    ) {
      window.dispatchEvent(new CustomEvent(SUBSCRIPTION_EXPIRED_EVENT));
    }
    throw new ApiRequestError(response.status, code, message);
  }

  return parsed as T;
}

export function apiStudentPinLogin(
  phone: string,
  pin: string,
): Promise<StudentPinLoginResponse> {
  return requestJson<StudentPinLoginResponse>("/v1/auth/student-login", {
    method: "POST",
    body: { phone, pin },
  });
}

export function apiStaffPinLogin(
  phone: string,
  pin: string,
): Promise<StaffPinLoginResponse> {
  return requestJson<StaffPinLoginResponse>("/v1/auth/staff-pin-login", {
    method: "POST",
    body: { phone, pin },
  });
}

export function fetchMe(accessToken: string): Promise<MeResponse> {
  return requestJson<MeResponse>("/v1/me", { accessToken, timeoutMs: 20_000 });
}

export function createInstitute(
  accessToken: string,
  payload: CreateInstitutePayload,
): Promise<CreateInstituteResponse> {
  return requestJson<CreateInstituteResponse>("/v1/institutes", {
    method: "POST",
    accessToken,
    body: payload,
  });
}

export function apiListStaff(accessToken: string, instituteId: string) {
  return requestJson<{ staff: StaffMemberItem[] }>("/v1/staff", { accessToken, instituteId });
}

export function apiCreateStaff(
  accessToken: string,
  instituteId: string,
  payload: CreateStaffPayload,
) {
  return requestJson<{ member: StaffMemberItem }>("/v1/staff", {
    method: "POST",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiUpdateStaff(
  accessToken: string,
  instituteId: string,
  staffId: string,
  payload: UpdateStaffPayload,
) {
  return requestJson<{ member: StaffMemberItem }>(`/v1/staff/${staffId}`, {
    method: "PATCH",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiDeleteStaff(accessToken: string, instituteId: string, staffId: string) {
  return requestJson<void>(`/v1/staff/${staffId}`, {
    method: "DELETE",
    accessToken,
    instituteId,
  });
}

export function apiGetPublicInviteContext(instituteId: string, email = "") {
  const query = new URLSearchParams({ instituteId });
  if (email.trim()) {
    query.set("email", email.trim().toLowerCase());
  }
  return requestJson<PublicInviteContextResponse>(`/v1/public/invites/context?${query.toString()}`, {});
}

export function apiListBatches(accessToken: string, instituteId: string, teacherMode = false) {
  return requestJson<{ batches: BatchItem[] }>("/v1/batches", {
    accessToken,
    instituteId,
    teacherMode,
  });
}

export function apiCreateBatch(
  accessToken: string,
  instituteId: string,
  payload: CreateBatchPayload,
) {
  return requestJson<{ batch: BatchItem }>("/v1/batches", {
    method: "POST",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiAssignBatchTeacher(
  accessToken: string,
  instituteId: string,
  batchId: string,
  payload: UpdateBatchPayload,
) {
  return requestJson<{ batch: BatchItem }>(`/v1/batches/${batchId}`, {
    method: "PATCH",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiDeleteBatch(accessToken: string, instituteId: string, batchId: string) {
  return requestJson<void>(`/v1/batches/${batchId}`, {
    method: "DELETE",
    accessToken,
    instituteId,
  });
}

export function apiPromoteBatch(
  accessToken: string,
  instituteId: string,
  batchId: string,
  payload: import("../types/api").PromoteBatchPayload,
) {
  return requestJson<import("../types/api").PromoteBatchResponse>(
    `/v1/batches/${batchId}/promote`,
    {
      method: "POST",
      accessToken,
      instituteId,
      body: payload,
    },
  );
}

export function apiListAcademicHistory(accessToken: string, instituteId: string) {
  return requestJson<{ history: import("../types/api").AcademicHistoryItem[] }>(
    "/v1/academic-history",
    {
      accessToken,
      instituteId,
    },
  );
}

export function apiListStudents(accessToken: string, instituteId: string, teacherMode = false) {
  return requestJson<{ students: StudentItem[] }>("/v1/students", {
    accessToken,
    instituteId,
    teacherMode,
  });
}

export function apiCreateStudent(
  accessToken: string,
  instituteId: string,
  payload: CreateStudentPayload,
) {
  return requestJson<{ student: StudentItem }>("/v1/students", {
    method: "POST",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiUpdateStudent(
  accessToken: string,
  instituteId: string,
  studentId: string,
  payload: UpdateStudentPayload,
) {
  return requestJson<{ student: StudentItem }>(`/v1/students/${studentId}`, {
    method: "PATCH",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiDeleteStudent(accessToken: string, instituteId: string, studentId: string) {
  return requestJson<void>(`/v1/students/${studentId}`, {
    method: "DELETE",
    accessToken,
    instituteId,
  });
}

export function apiEnrollStudentInBatch(
  accessToken: string,
  instituteId: string,
  batchId: string,
  studentId: string,
) {
  return requestJson<void>(`/v1/batches/${batchId}/students`, {
    method: "POST",
    accessToken,
    instituteId,
    body: { student_id: studentId },
  });
}

export function apiGetBatchAttendance(
  accessToken: string,
  instituteId: string,
  batchId: string,
  dateStr: string,
  teacherMode = false,
) {
  return requestJson<BatchAttendanceResponse>(
    `/v1/batches/${batchId}/attendance?date=${encodeURIComponent(dateStr)}`,
    { accessToken, instituteId, teacherMode },
  );
}

export function apiSaveBatchAttendance(
  accessToken: string,
  instituteId: string,
  batchId: string,
  payload: SaveAttendancePayload,
  teacherMode = false,
) {
  return requestJson<BatchAttendanceResponse>(`/v1/batches/${batchId}/attendance`, {
    method: "PUT",
    accessToken,
    instituteId,
    teacherMode,
    body: payload,
  });
}

export function apiListBatchTests(
  accessToken: string,
  instituteId: string,
  batchId: string,
  teacherMode = false,
) {
  return requestJson<{ tests: TestItem[] }>(`/v1/batches/${batchId}/tests`, {
    accessToken,
    instituteId,
    teacherMode,
  });
}

export function apiCreateBatchTest(
  accessToken: string,
  instituteId: string,
  batchId: string,
  payload: CreateTestPayload,
  teacherMode = false,
) {
  return requestJson<{ test: TestItem }>(`/v1/batches/${batchId}/tests`, {
    method: "POST",
    accessToken,
    instituteId,
    teacherMode,
    body: payload,
  });
}

export function apiListBatchMaterials(
  accessToken: string,
  instituteId: string,
  batchId: string,
  teacherMode = false,
) {
  return requestJson<{ materials: StudyMaterialItem[] }>(`/v1/batches/${batchId}/materials`, {
    accessToken,
    instituteId,
    teacherMode,
  });
}

export function apiCreateBatchMaterial(
  accessToken: string,
  instituteId: string,
  batchId: string,
  payload: CreateMaterialPayload,
  teacherMode = false,
) {
  return requestJson<{ material: StudyMaterialItem }>(`/v1/batches/${batchId}/materials`, {
    method: "POST",
    accessToken,
    instituteId,
    teacherMode,
    body: payload,
  });
}

export function apiDeleteMaterial(
  accessToken: string,
  instituteId: string,
  materialId: string,
  teacherMode = false,
) {
  return requestJson<void>(`/v1/materials/${materialId}`, {
    method: "DELETE",
    accessToken,
    instituteId,
    teacherMode,
  });
}

export function apiFetchStudentOverview(accessToken: string) {
  return requestJson<StudentOverviewResponse>("/v1/student/overview", { accessToken });
}

export function apiSubmitStudentFeeProof(
  accessToken: string,
  feeId: string,
  payload: SubmitPaymentProofPayload,
) {
  return requestJson<{ fee: StudentPortalFeeItem }>(`/v1/student/fees/${feeId}/proof`, {
    method: "POST",
    accessToken,
    body: payload,
  });
}

export function apiGetPublicFeeDetails(feeId: string) {
  return requestJson<PublicFeePaymentResponse>(`/v1/public/fees/${feeId}`, {});
}

export function apiSubmitPublicFeeProof(
  feeId: string,
  payload: SubmitPaymentProofPayload,
) {
  return requestJson<{ fee: StudentPortalFeeItem }>(`/v1/public/fees/${feeId}/proof`, {
    method: "POST",
    body: payload,
  });
}

export function apiListFees(accessToken: string, instituteId: string) {
  return requestJson<FeesListResponse>("/v1/fees", { accessToken, instituteId });
}

export function apiSaveFeeSettings(
  accessToken: string,
  instituteId: string,
  payload: UpdateFeeSettingsPayload,
) {
  return requestJson<{ settings: FeeSettingsItem }>("/v1/fees/settings", {
    method: "PUT",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiCreateFee(
  accessToken: string,
  instituteId: string,
  payload: CreateFeePayload,
) {
  return requestJson<{ fee: StudentFeeItem }>("/v1/fees", {
    method: "POST",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiCreateBulkBatchFees(
  accessToken: string,
  instituteId: string,
  payload: CreateBulkBatchFeePayload,
) {
  return requestJson<{ created_count: number; fees: StudentFeeItem[] }>("/v1/fees/bulk", {
    method: "POST",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiGenerateMonthlyFees(
  accessToken: string,
  instituteId: string,
  billingMonth?: string,
) {
  return requestJson<{
    billing_month: string;
    fee_label: string;
    created_count: number;
    skipped_existing_count: number;
    skipped_no_fee_count: number;
    fees: StudentFeeItem[];
  }>("/v1/fees/generate-monthly", {
    method: "POST",
    accessToken,
    instituteId,
    body: billingMonth ? { billing_month: billingMonth } : {},
  });
}

export function apiUpdateFeeStatus(
  accessToken: string,
  instituteId: string,
  feeId: string,
  payload: {
    status: FeeStatus;
    payment_mode: PaymentMode;
    paid_amount_now?: number;
    discount_amount?: number;
  },
) {
  return requestJson<{ fee: StudentFeeItem }>(`/v1/fees/${feeId}/status`, {
    method: "PATCH",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiDeleteFee(accessToken: string, instituteId: string, feeId: string) {
  return requestJson<void>(`/v1/fees/${feeId}`, {
    method: "DELETE",
    accessToken,
    instituteId,
  });
}

export function apiGenerateAiPaper(
  accessToken: string,
  instituteId: string,
  payload: GeneratePaperPayload,
  teacherMode = false,
) {
  return requestJson<{ paper: GeneratedPaperItem }>("/v1/ai-papers/generate", {
    method: "POST",
    accessToken,
    instituteId,
    teacherMode,
    body: payload,
  });
}

export function apiListBatchAiPapers(
  accessToken: string,
  instituteId: string,
  batchId: string,
  teacherMode = false,
) {
  return requestJson<{ papers: PublishedPaperItem[] }>(`/v1/batches/${batchId}/ai-papers`, {
    accessToken,
    instituteId,
    teacherMode,
  });
}

export function apiPublishBatchAiPaper(
  accessToken: string,
  instituteId: string,
  batchId: string,
  payload: PublishPaperPayload,
  teacherMode = false,
) {
  return requestJson<{ paper: PublishedPaperItem }>(`/v1/batches/${batchId}/ai-papers`, {
    method: "POST",
    accessToken,
    instituteId,
    teacherMode,
    body: payload,
  });
}

export function apiToggleAiPaperAnswerKey(
  accessToken: string,
  instituteId: string,
  paperId: string,
  released: boolean,
  teacherMode = false,
) {
  return requestJson<{ paper: PublishedPaperItem }>(`/v1/ai-papers/${paperId}/answer-key`, {
    method: "PATCH",
    accessToken,
    instituteId,
    teacherMode,
    body: { released },
  });
}

export function apiUpdateAiPaperSchedule(
  accessToken: string,
  instituteId: string,
  paperId: string,
  payload: {
    paper_mode?: "practice" | "exam";
    scheduled_start_at: string | null;
    scheduled_end_at: string | null;
  },
  teacherMode = false,
) {
  return requestJson<{ paper: PublishedPaperItem }>(`/v1/ai-papers/${paperId}/schedule`, {
    method: "PATCH",
    accessToken,
    instituteId,
    teacherMode,
    body: payload,
  });
}

export function apiDeleteAiPaper(
  accessToken: string,
  instituteId: string,
  paperId: string,
  teacherMode = false,
) {
  return requestJson<void>(`/v1/ai-papers/${paperId}`, {
    method: "DELETE",
    accessToken,
    instituteId,
    teacherMode,
  });
}

export function apiListNotices(accessToken: string, instituteId: string, teacherMode = false) {
  return requestJson<{ notices: NoticeItem[] }>("/v1/notices", {
    accessToken,
    instituteId,
    teacherMode,
  });
}

export function apiCreateNotice(
  accessToken: string,
  instituteId: string,
  payload: CreateNoticePayload,
  teacherMode = false,
) {
  return requestJson<{ notice: NoticeItem }>("/v1/notices", {
    method: "POST",
    accessToken,
    instituteId,
    teacherMode,
    body: payload,
  });
}

export function apiDeleteNotice(
  accessToken: string,
  instituteId: string,
  noticeId: string,
  teacherMode = false,
) {
  return requestJson<void>(`/v1/notices/${noticeId}`, {
    method: "DELETE",
    accessToken,
    instituteId,
    teacherMode,
  });
}

export function apiGetStaffAttendance(
  accessToken: string,
  instituteId: string,
  dateStr: string,
) {
  return requestJson<StaffAttendanceResponse>(
    `/v1/staff/attendance?date=${encodeURIComponent(dateStr)}`,
    { accessToken, instituteId },
  );
}

export function apiSaveStaffAttendance(
  accessToken: string,
  instituteId: string,
  payload: SaveStaffAttendancePayload,
) {
  return requestJson<StaffAttendanceResponse>("/v1/staff/attendance", {
    method: "PUT",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiGetStaffPayrollLedger(
  accessToken: string,
  instituteId: string,
  month: string,
) {
  return requestJson<StaffPayrollLedgerResponse>(
    `/v1/staff/payroll?month=${encodeURIComponent(month)}`,
    { accessToken, instituteId },
  );
}

export function apiGetMyPayroll(
  accessToken: string,
  instituteId: string,
  month: string,
) {
  return requestJson<StaffPayrollItem>(
    `/v1/staff/my-payroll?month=${encodeURIComponent(month)}`,
    { accessToken, instituteId, teacherMode: true },
  );
}

export function apiUpdateStaffCompensation(
  accessToken: string,
  instituteId: string,
  staffId: string,
  payload: UpdateStaffCompensationPayload,
) {
  return requestJson<void>(`/v1/staff/${staffId}/compensation`, {
    method: "PUT",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiUpdateStaffPayroll(
  accessToken: string,
  instituteId: string,
  staffId: string,
  payload: UpdateStaffPayrollPayload,
) {
  return requestJson<void>(`/v1/staff/${staffId}/payroll`, {
    method: "PUT",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiListEnquiries(accessToken: string, instituteId: string) {
  return requestJson<{ enquiries: EnquiryItem[] }>("/v1/enquiries", {
    accessToken,
    instituteId,
  });
}

export function apiCreateEnquiry(
  accessToken: string,
  instituteId: string,
  payload: CreateEnquiryPayload,
) {
  return requestJson<{ enquiry: EnquiryItem }>("/v1/enquiries", {
    method: "POST",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiUpdateEnquiry(
  accessToken: string,
  instituteId: string,
  enquiryId: string,
  payload: UpdateEnquiryPayload,
) {
  return requestJson<{ enquiry: EnquiryItem }>(`/v1/enquiries/${enquiryId}`, {
    method: "PATCH",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiDeleteEnquiry(
  accessToken: string,
  instituteId: string,
  enquiryId: string,
) {
  return requestJson<void>(`/v1/enquiries/${enquiryId}`, {
    method: "DELETE",
    accessToken,
    instituteId,
  });
}

export function apiListTimetableSlots(
  accessToken: string,
  instituteId: string,
  params?: { batchId?: string; dayOfWeek?: DayOfWeek },
) {
  const qs = new URLSearchParams();
  if (params?.batchId) qs.set("batch_id", params.batchId);
  if (params?.dayOfWeek) qs.set("day_of_week", params.dayOfWeek);
  const query = qs.toString();
  return requestJson<{ slots: TimetableSlotItem[] }>(
    query ? `/v1/timetable?${query}` : "/v1/timetable",
    {
      accessToken,
      instituteId,
    },
  );
}

export function apiCreateTimetableSlot(
  accessToken: string,
  instituteId: string,
  batchId: string,
  payload: CreateTimetableSlotPayload,
) {
  return requestJson<{ slot: TimetableSlotItem }>(`/v1/batches/${batchId}/timetable`, {
    method: "POST",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiDeleteTimetableSlot(
  accessToken: string,
  instituteId: string,
  slotId: string,
) {
  return requestJson<void>(`/v1/timetable/${slotId}`, {
    method: "DELETE",
    accessToken,
    instituteId,
  });
}
