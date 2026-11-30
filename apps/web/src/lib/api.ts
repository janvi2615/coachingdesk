import type {
  ApiErrorPayload,
  BatchAttendanceResponse,
  BatchItem,
  CreateBatchPayload,
  CreateBulkBatchFeePayload,
  CreateFeePayload,
  CreateInstitutePayload,
  CreateInstituteResponse,
  CreateMaterialPayload,
  CreateNoticePayload,
  CreateStaffPayload,
  CreateStudentPayload,
  CreateTestPayload,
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
  SaveAttendancePayload,
  StaffMemberItem,
  StaffPinLoginResponse,
  StudentFeeItem,
  StudentItem,
  StudentOverviewResponse,
  StudentPinLoginResponse,
  StudentPortalFeeItem,
  StudyMaterialItem,
  SubmitPaymentProofPayload,
  TestItem,
  UpdateBatchPayload,
  UpdateFeeSettingsPayload,
  UpdateStaffPayload,
  UpdateStudentPayload,
} from "../types/api";
import { getPublicEnv } from "./env";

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
  body?: unknown;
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
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiRequestError(
      0,
      "network_error",
      "Unable to connect to server. Please check your internet connection or try again.",
    );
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
    const message =
      errorPayload?.error?.message ?? `Request failed (${response.status}). Please try again.`;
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
  return requestJson<MeResponse>("/v1/me", { accessToken });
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

export function apiListBatches(accessToken: string, instituteId: string) {
  return requestJson<{ batches: BatchItem[] }>("/v1/batches", { accessToken, instituteId });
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

export function apiListStudents(accessToken: string, instituteId: string) {
  return requestJson<{ students: StudentItem[] }>("/v1/students", { accessToken, instituteId });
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
) {
  return requestJson<BatchAttendanceResponse>(
    `/v1/batches/${batchId}/attendance?date=${encodeURIComponent(dateStr)}`,
    { accessToken, instituteId },
  );
}

export function apiSaveBatchAttendance(
  accessToken: string,
  instituteId: string,
  batchId: string,
  payload: SaveAttendancePayload,
) {
  return requestJson<BatchAttendanceResponse>(`/v1/batches/${batchId}/attendance`, {
    method: "PUT",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiListBatchTests(accessToken: string, instituteId: string, batchId: string) {
  return requestJson<{ tests: TestItem[] }>(`/v1/batches/${batchId}/tests`, {
    accessToken,
    instituteId,
  });
}

export function apiCreateBatchTest(
  accessToken: string,
  instituteId: string,
  batchId: string,
  payload: CreateTestPayload,
) {
  return requestJson<{ test: TestItem }>(`/v1/batches/${batchId}/tests`, {
    method: "POST",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiListBatchMaterials(accessToken: string, instituteId: string, batchId: string) {
  return requestJson<{ materials: StudyMaterialItem[] }>(`/v1/batches/${batchId}/materials`, {
    accessToken,
    instituteId,
  });
}

export function apiCreateBatchMaterial(
  accessToken: string,
  instituteId: string,
  batchId: string,
  payload: CreateMaterialPayload,
) {
  return requestJson<{ material: StudyMaterialItem }>(`/v1/batches/${batchId}/materials`, {
    method: "POST",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiDeleteMaterial(accessToken: string, instituteId: string, materialId: string) {
  return requestJson<void>(`/v1/materials/${materialId}`, {
    method: "DELETE",
    accessToken,
    instituteId,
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
  payload: { status: FeeStatus; payment_mode: PaymentMode },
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
) {
  return requestJson<{ paper: GeneratedPaperItem }>("/v1/ai-papers/generate", {
    method: "POST",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiListBatchAiPapers(accessToken: string, instituteId: string, batchId: string) {
  return requestJson<{ papers: PublishedPaperItem[] }>(`/v1/batches/${batchId}/ai-papers`, {
    accessToken,
    instituteId,
  });
}

export function apiPublishBatchAiPaper(
  accessToken: string,
  instituteId: string,
  batchId: string,
  payload: GeneratedPaperItem,
) {
  return requestJson<{ paper: PublishedPaperItem }>(`/v1/batches/${batchId}/ai-papers`, {
    method: "POST",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiDeleteAiPaper(accessToken: string, instituteId: string, paperId: string) {
  return requestJson<void>(`/v1/ai-papers/${paperId}`, {
    method: "DELETE",
    accessToken,
    instituteId,
  });
}

export function apiListNotices(accessToken: string, instituteId: string) {
  return requestJson<{ notices: NoticeItem[] }>("/v1/notices", {
    accessToken,
    instituteId,
  });
}

export function apiCreateNotice(
  accessToken: string,
  instituteId: string,
  payload: CreateNoticePayload,
) {
  return requestJson<{ notice: NoticeItem }>("/v1/notices", {
    method: "POST",
    accessToken,
    instituteId,
    body: payload,
  });
}

export function apiDeleteNotice(accessToken: string, instituteId: string, noticeId: string) {
  return requestJson<void>(`/v1/notices/${noticeId}`, {
    method: "DELETE",
    accessToken,
    instituteId,
  });
}
