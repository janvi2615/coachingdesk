import type {
  BatchAttendanceResponse,
  BatchItem,
  CreateBatchPayload,
  CreateBulkBatchFeePayload,
  CreateFeePayload,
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
  NoticeItem,
  PaymentMode,
  PublicFeePaymentResponse,
  PublicInviteContextResponse,
  PublishedPaperItem,
  SaveAttendancePayload,
  StaffMemberItem,
  StudentFeeItem,
  StudentItem,
  StudentOverviewResponse,
  StudentPortalFeeItem,
  StudyMaterialItem,
  SubmitPaymentProofPayload,
  TestItem,
  UpdateBatchPayload,
  UpdateFeeSettingsPayload,
  UpdateStaffPayload,
  UpdateStudentPayload,
} from "../types/api";
import {
  apiAssignBatchTeacher,
  apiCreateBatch,
  apiCreateBatchMaterial,
  apiCreateBatchTest,
  apiCreateBulkBatchFees,
  apiCreateFee,
  apiCreateNotice,
  apiCreateStaff,
  apiCreateStudent,
  apiDeleteAiPaper,
  apiDeleteBatch,
  apiDeleteFee,
  apiDeleteMaterial,
  apiDeleteNotice,
  apiDeleteStaff,
  apiDeleteStudent,
  apiEnrollStudentInBatch,
  apiFetchStudentOverview,
  apiGenerateAiPaper,
  apiGenerateMonthlyFees,
  apiGetBatchAttendance,
  apiGetPublicFeeDetails,
  apiGetPublicInviteContext,
  apiListBatchAiPapers,
  apiListBatches,
  apiListBatchMaterials,
  apiListBatchTests,
  apiListFees,
  apiListNotices,
  apiListStaff,
  apiListStudents,
  apiPublishBatchAiPaper,
  apiSaveBatchAttendance,
  apiSaveFeeSettings,
  apiSubmitPublicFeeProof,
  apiSubmitStudentFeeProof,
  apiUpdateFeeStatus,
  apiUpdateStaff,
  apiUpdateStudent,
} from "./api";

export interface OperationsSession {
  accessToken: string | null;
  instituteId: string;
}

function requireToken(session: OperationsSession): string {
  if (!session.accessToken) {
    throw new Error("Session expire ho gaya hai. Dobara login karein.");
  }
  return session.accessToken;
}

export async function listStaff(session: OperationsSession): Promise<StaffMemberItem[]> {
  const res = await apiListStaff(requireToken(session), session.instituteId);
  return res.staff ?? [];
}

export async function createStaff(
  session: OperationsSession,
  payload: CreateStaffPayload,
): Promise<StaffMemberItem> {
  const res = await apiCreateStaff(requireToken(session), session.instituteId, payload);
  return res.member;
}

export async function updateStaff(
  session: OperationsSession,
  staffId: string,
  payload: UpdateStaffPayload,
): Promise<StaffMemberItem> {
  const res = await apiUpdateStaff(requireToken(session), session.instituteId, staffId, payload);
  return res.member;
}

export async function deleteStaff(session: OperationsSession, staffId: string): Promise<void> {
  await apiDeleteStaff(requireToken(session), session.instituteId, staffId);
}

export async function getPublicInviteContext(
  instituteId: string,
  email = "",
): Promise<PublicInviteContextResponse> {
  return apiGetPublicInviteContext(instituteId, email);
}

export async function listBatches(session: OperationsSession): Promise<BatchItem[]> {
  const res = await apiListBatches(requireToken(session), session.instituteId);
  return res.batches ?? [];
}

export async function createBatch(
  session: OperationsSession,
  payload: CreateBatchPayload,
): Promise<BatchItem> {
  const res = await apiCreateBatch(requireToken(session), session.instituteId, payload);
  return res.batch;
}

export async function assignBatchTeacher(
  session: OperationsSession,
  batchId: string,
  teacherUserId: string | null,
  teacherName: string,
): Promise<BatchItem> {
  const res = await apiAssignBatchTeacher(requireToken(session), session.instituteId, batchId, {
    teacher_user_id: teacherUserId,
    teacher_name: teacherName,
  });
  return res.batch;
}

export async function updateBatch(
  session: OperationsSession,
  batchId: string,
  payload: UpdateBatchPayload,
): Promise<BatchItem> {
  const res = await apiAssignBatchTeacher(
    requireToken(session),
    session.instituteId,
    batchId,
    payload,
  );
  return res.batch;
}

export async function deleteBatch(session: OperationsSession, batchId: string): Promise<void> {
  await apiDeleteBatch(requireToken(session), session.instituteId, batchId);
}

export async function listStudents(session: OperationsSession): Promise<StudentItem[]> {
  const res = await apiListStudents(requireToken(session), session.instituteId);
  return res.students ?? [];
}

export async function createStudent(
  session: OperationsSession,
  payload: CreateStudentPayload,
): Promise<StudentItem> {
  const res = await apiCreateStudent(requireToken(session), session.instituteId, payload);
  return res.student;
}

export async function updateStudent(
  session: OperationsSession,
  studentId: string,
  payload: UpdateStudentPayload,
): Promise<StudentItem> {
  const res = await apiUpdateStudent(
    requireToken(session),
    session.instituteId,
    studentId,
    payload,
  );
  return res.student;
}

export async function deleteStudent(session: OperationsSession, studentId: string): Promise<void> {
  await apiDeleteStudent(requireToken(session), session.instituteId, studentId);
}

export async function enrollStudentInBatch(
  session: OperationsSession,
  batchId: string,
  studentId: string,
): Promise<void> {
  await apiEnrollStudentInBatch(requireToken(session), session.instituteId, batchId, studentId);
}

export async function getBatchAttendance(
  session: OperationsSession,
  batchId: string,
  dateStr: string,
): Promise<BatchAttendanceResponse> {
  return apiGetBatchAttendance(requireToken(session), session.instituteId, batchId, dateStr);
}

export async function saveBatchAttendance(
  session: OperationsSession,
  batchId: string,
  payload: SaveAttendancePayload,
): Promise<BatchAttendanceResponse> {
  return apiSaveBatchAttendance(requireToken(session), session.instituteId, batchId, payload);
}

export async function listBatchTests(
  session: OperationsSession,
  batchId: string,
): Promise<TestItem[]> {
  const res = await apiListBatchTests(requireToken(session), session.instituteId, batchId);
  return res.tests ?? [];
}

export async function createBatchTest(
  session: OperationsSession,
  batchId: string,
  payload: CreateTestPayload,
): Promise<TestItem> {
  const res = await apiCreateBatchTest(requireToken(session), session.instituteId, batchId, payload);
  return res.test;
}

export async function listBatchMaterials(
  session: OperationsSession,
  batchId: string,
): Promise<StudyMaterialItem[]> {
  const res = await apiListBatchMaterials(requireToken(session), session.instituteId, batchId);
  return res.materials ?? [];
}

export async function createBatchMaterial(
  session: OperationsSession,
  batchId: string,
  payload: CreateMaterialPayload,
): Promise<StudyMaterialItem> {
  const res = await apiCreateBatchMaterial(
    requireToken(session),
    session.instituteId,
    batchId,
    payload,
  );
  return res.material;
}

export async function deleteMaterial(
  session: OperationsSession,
  materialId: string,
): Promise<void> {
  await apiDeleteMaterial(requireToken(session), session.instituteId, materialId);
}

export async function fetchStudentOverview(params: {
  accessToken: string | null;
}): Promise<StudentOverviewResponse> {
  if (!params.accessToken) {
    throw new Error("Session expire ho gaya hai. Dobara login karein.");
  }
  return apiFetchStudentOverview(params.accessToken);
}

export async function submitStudentFeeProof(params: {
  accessToken: string | null;
  feeId: string;
  payload: SubmitPaymentProofPayload;
}): Promise<StudentPortalFeeItem> {
  if (!params.accessToken) {
    throw new Error("Session expire ho gaya hai. Dobara login karein.");
  }
  const res = await apiSubmitStudentFeeProof(params.accessToken, params.feeId, params.payload);
  return res.fee;
}

export async function getPublicFeeDetails(feeId: string): Promise<PublicFeePaymentResponse> {
  return apiGetPublicFeeDetails(feeId);
}

export async function submitPublicFeeProof(
  feeId: string,
  payload: SubmitPaymentProofPayload,
): Promise<StudentPortalFeeItem> {
  const res = await apiSubmitPublicFeeProof(feeId, payload);
  return res.fee;
}

export async function listFees(session: OperationsSession): Promise<FeesListResponse> {
  const res = await apiListFees(requireToken(session), session.instituteId);
  return {
    settings: res.settings ?? {
      institute_id: session.instituteId,
      upi_id: "",
      upi_payee_name: "",
      default_monthly_fee: 0,
      upi_qr_image_url: "",
      auto_generate_monthly_fees: false,
      fee_due_day: 10,
      institute_address: "",
    },
    summary: res.summary ?? {
      total_collected: 0,
      total_pending: 0,
      paid_count: 0,
      pending_count: 0,
      verification_pending_count: 0,
    },
    fees: res.fees ?? [],
  };
}

export async function saveFeeSettings(
  session: OperationsSession,
  payload: UpdateFeeSettingsPayload,
): Promise<FeeSettingsItem> {
  const res = await apiSaveFeeSettings(requireToken(session), session.instituteId, payload);
  return res.settings;
}

export async function createFee(
  session: OperationsSession,
  payload: CreateFeePayload,
): Promise<StudentFeeItem> {
  const res = await apiCreateFee(requireToken(session), session.instituteId, payload);
  return res.fee;
}

export async function createBulkBatchFees(
  session: OperationsSession,
  payload: CreateBulkBatchFeePayload,
): Promise<{ created_count: number; fees: StudentFeeItem[] }> {
  return apiCreateBulkBatchFees(requireToken(session), session.instituteId, payload);
}

export async function generateMonthlyFees(
  session: OperationsSession,
  billingMonth?: string,
) {
  return apiGenerateMonthlyFees(requireToken(session), session.instituteId, billingMonth);
}

export async function updateFeeStatus(
  session: OperationsSession,
  feeId: string,
  status: FeeStatus,
  paymentMode: PaymentMode = "upi",
): Promise<StudentFeeItem> {
  const res = await apiUpdateFeeStatus(requireToken(session), session.instituteId, feeId, {
    status,
    payment_mode: paymentMode,
  });
  return res.fee;
}

export async function deleteFee(session: OperationsSession, feeId: string): Promise<void> {
  await apiDeleteFee(requireToken(session), session.instituteId, feeId);
}

export async function generateAiPaper(
  session: OperationsSession,
  payload: GeneratePaperPayload,
): Promise<GeneratedPaperItem> {
  const res = await apiGenerateAiPaper(requireToken(session), session.instituteId, payload);
  return res.paper;
}

export async function listBatchAiPapers(
  session: OperationsSession,
  batchId: string,
): Promise<PublishedPaperItem[]> {
  const res = await apiListBatchAiPapers(requireToken(session), session.instituteId, batchId);
  return res.papers ?? [];
}

export async function publishBatchAiPaper(
  session: OperationsSession,
  batchId: string,
  payload: GeneratedPaperItem,
): Promise<PublishedPaperItem> {
  const res = await apiPublishBatchAiPaper(
    requireToken(session),
    session.instituteId,
    batchId,
    payload,
  );
  return res.paper;
}

export async function deleteAiPaper(session: OperationsSession, paperId: string): Promise<void> {
  await apiDeleteAiPaper(requireToken(session), session.instituteId, paperId);
}

export async function listNotices(session: OperationsSession): Promise<NoticeItem[]> {
  const res = await apiListNotices(requireToken(session), session.instituteId);
  return res.notices ?? [];
}

export async function createNotice(
  session: OperationsSession,
  payload: CreateNoticePayload,
): Promise<NoticeItem> {
  const res = await apiCreateNotice(requireToken(session), session.instituteId, payload);
  return res.notice;
}

export async function deleteNotice(session: OperationsSession, noticeId: string): Promise<void> {
  await apiDeleteNotice(requireToken(session), session.instituteId, noticeId);
}
