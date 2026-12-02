import type {
  BatchAttendanceResponse,
  BatchItem,
  CreateBatchPayload,
  CreateBulkBatchFeePayload,
  CreateEnquiryPayload,
  CreateFeePayload,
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
  StudentFeeItem,
  StudentItem,
  StudentOverviewResponse,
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
import {
  apiAssignBatchTeacher,
  apiCreateBatch,
  apiCreateBatchMaterial,
  apiCreateBatchTest,
  apiCreateBulkBatchFees,
  apiCreateEnquiry,
  apiCreateFee,
  apiCreateNotice,
  apiCreateStaff,
  apiCreateStudent,
  apiCreateTimetableSlot,
  apiDeleteAiPaper,
  apiDeleteBatch,
  apiDeleteEnquiry,
  apiDeleteFee,
  apiDeleteMaterial,
  apiDeleteNotice,
  apiDeleteStaff,
  apiDeleteStudent,
  apiDeleteTimetableSlot,
  apiEnrollStudentInBatch,
  apiFetchStudentOverview,
  apiGenerateAiPaper,
  apiGenerateMonthlyFees,
  apiGetBatchAttendance,
  apiGetPublicFeeDetails,
  apiGetPublicInviteContext,
  apiGetStaffAttendance,
  apiGetMyPayroll,
  apiGetStaffPayrollLedger,
  apiListAcademicHistory,
  apiListBatchAiPapers,
  apiListBatches,
  apiListBatchMaterials,
  apiListBatchTests,
  apiListEnquiries,
  apiListFees,
  apiListNotices,
  apiListStaff,
  apiListStudents,
  apiListTimetableSlots,
  apiPromoteBatch,
  apiPublishBatchAiPaper,
  apiSaveBatchAttendance,
  apiSaveFeeSettings,
  apiSaveStaffAttendance,
  apiSubmitPublicFeeProof,
  apiSubmitStudentFeeProof,
  apiToggleAiPaperAnswerKey,
  apiUpdateAiPaperSchedule,
  apiUpdateEnquiry,
  apiUpdateFeeStatus,
  apiUpdateStaff,
  apiUpdateStaffCompensation,
  apiUpdateStaffPayroll,
  apiUpdateStudent,
} from "./api";

export interface OperationsSession {
  accessToken: string | null;
  instituteId: string;
  teacherMode?: boolean;
}

function requireToken(session: OperationsSession): string {
  if (!session.accessToken) {
    throw new Error("Your session has expired. Please sign in again.");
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
  const res = await apiListBatches(
    requireToken(session),
    session.instituteId,
    Boolean(session.teacherMode),
  );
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

export async function promoteBatch(
  session: OperationsSession,
  batchId: string,
  payload: import("../types/api").PromoteBatchPayload,
) {
  return apiPromoteBatch(requireToken(session), session.instituteId, batchId, payload);
}

export async function listAcademicHistory(session: OperationsSession) {
  const res = await apiListAcademicHistory(requireToken(session), session.instituteId);
  return res.history ?? [];
}

export async function listStudents(session: OperationsSession): Promise<StudentItem[]> {
  const res = await apiListStudents(
    requireToken(session),
    session.instituteId,
    Boolean(session.teacherMode),
  );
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
  return apiGetBatchAttendance(
    requireToken(session),
    session.instituteId,
    batchId,
    dateStr,
    Boolean(session.teacherMode),
  );
}

export async function saveBatchAttendance(
  session: OperationsSession,
  batchId: string,
  payload: SaveAttendancePayload,
): Promise<BatchAttendanceResponse> {
  return apiSaveBatchAttendance(
    requireToken(session),
    session.instituteId,
    batchId,
    payload,
    Boolean(session.teacherMode),
  );
}

export async function listBatchTests(
  session: OperationsSession,
  batchId: string,
): Promise<TestItem[]> {
  const res = await apiListBatchTests(
    requireToken(session),
    session.instituteId,
    batchId,
    Boolean(session.teacherMode),
  );
  return res.tests ?? [];
}

export async function createBatchTest(
  session: OperationsSession,
  batchId: string,
  payload: CreateTestPayload,
): Promise<TestItem> {
  const res = await apiCreateBatchTest(
    requireToken(session),
    session.instituteId,
    batchId,
    payload,
    Boolean(session.teacherMode),
  );
  return res.test;
}

export async function listBatchMaterials(
  session: OperationsSession,
  batchId: string,
): Promise<StudyMaterialItem[]> {
  const res = await apiListBatchMaterials(
    requireToken(session),
    session.instituteId,
    batchId,
    Boolean(session.teacherMode),
  );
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
    Boolean(session.teacherMode),
  );
  return res.material;
}

export async function deleteMaterial(
  session: OperationsSession,
  materialId: string,
): Promise<void> {
  await apiDeleteMaterial(
    requireToken(session),
    session.instituteId,
    materialId,
    Boolean(session.teacherMode),
  );
}

export async function fetchStudentOverview(params: {
  accessToken: string | null;
}): Promise<StudentOverviewResponse> {
  if (!params.accessToken) {
    throw new Error("Your session has expired. Please sign in again.");
  }
  return apiFetchStudentOverview(params.accessToken);
}

export async function submitStudentFeeProof(params: {
  accessToken: string | null;
  feeId: string;
  payload: SubmitPaymentProofPayload;
}): Promise<StudentPortalFeeItem> {
  if (!params.accessToken) {
    throw new Error("Your session has expired. Please sign in again.");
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
  options?: {
    paidAmountNow?: number;
    discountAmount?: number;
  },
): Promise<StudentFeeItem> {
  const res = await apiUpdateFeeStatus(requireToken(session), session.instituteId, feeId, {
    status,
    payment_mode: paymentMode,
    ...(options?.paidAmountNow !== undefined ? { paid_amount_now: options.paidAmountNow } : {}),
    ...(options?.discountAmount !== undefined ? { discount_amount: options.discountAmount } : {}),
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
  const res = await apiGenerateAiPaper(
    requireToken(session),
    session.instituteId,
    payload,
    Boolean(session.teacherMode),
  );
  return res.paper;
}

export async function listBatchAiPapers(
  session: OperationsSession,
  batchId: string,
): Promise<PublishedPaperItem[]> {
  const res = await apiListBatchAiPapers(
    requireToken(session),
    session.instituteId,
    batchId,
    Boolean(session.teacherMode),
  );
  return res.papers ?? [];
}

export async function publishBatchAiPaper(
  session: OperationsSession,
  batchId: string,
  payload: PublishPaperPayload,
): Promise<PublishedPaperItem> {
  const res = await apiPublishBatchAiPaper(
    requireToken(session),
    session.instituteId,
    batchId,
    payload,
    Boolean(session.teacherMode),
  );
  return res.paper;
}

export async function releaseAiPaperAnswerKey(
  session: OperationsSession,
  paperId: string,
  released = true,
): Promise<PublishedPaperItem> {
  const res = await apiToggleAiPaperAnswerKey(
    requireToken(session),
    session.instituteId,
    paperId,
    released,
    Boolean(session.teacherMode),
  );
  return res.paper;
}

export async function updateAiPaperSchedule(
  session: OperationsSession,
  paperId: string,
  payload: {
    paper_mode?: "practice" | "exam";
    scheduled_start_at: string | null;
    scheduled_end_at: string | null;
  },
): Promise<PublishedPaperItem> {
  const res = await apiUpdateAiPaperSchedule(
    requireToken(session),
    session.instituteId,
    paperId,
    payload,
    Boolean(session.teacherMode),
  );
  return res.paper;
}

export async function deleteAiPaper(session: OperationsSession, paperId: string): Promise<void> {
  await apiDeleteAiPaper(
    requireToken(session),
    session.instituteId,
    paperId,
    Boolean(session.teacherMode),
  );
}

export async function listNotices(session: OperationsSession): Promise<NoticeItem[]> {
  const res = await apiListNotices(
    requireToken(session),
    session.instituteId,
    Boolean(session.teacherMode),
  );
  return res.notices ?? [];
}

export async function createNotice(
  session: OperationsSession,
  payload: CreateNoticePayload,
): Promise<NoticeItem> {
  const res = await apiCreateNotice(
    requireToken(session),
    session.instituteId,
    payload,
    Boolean(session.teacherMode),
  );
  return res.notice;
}

export async function deleteNotice(session: OperationsSession, noticeId: string): Promise<void> {
  await apiDeleteNotice(
    requireToken(session),
    session.instituteId,
    noticeId,
    Boolean(session.teacherMode),
  );
}

export async function getStaffAttendance(
  session: OperationsSession,
  dateStr: string,
): Promise<StaffAttendanceResponse> {
  return apiGetStaffAttendance(requireToken(session), session.instituteId, dateStr);
}

export async function saveStaffAttendance(
  session: OperationsSession,
  payload: SaveStaffAttendancePayload,
): Promise<StaffAttendanceResponse> {
  return apiSaveStaffAttendance(requireToken(session), session.instituteId, payload);
}

export async function getStaffPayrollLedger(
  session: OperationsSession,
  month: string,
): Promise<StaffPayrollLedgerResponse> {
  return apiGetStaffPayrollLedger(requireToken(session), session.instituteId, month);
}

export async function getMyPayroll(
  session: OperationsSession,
  month: string,
): Promise<StaffPayrollItem> {
  return apiGetMyPayroll(requireToken(session), session.instituteId, month);
}

export async function updateStaffCompensation(
  session: OperationsSession,
  staffId: string,
  payload: UpdateStaffCompensationPayload,
): Promise<void> {
  await apiUpdateStaffCompensation(requireToken(session), session.instituteId, staffId, payload);
}

export async function updateStaffPayroll(
  session: OperationsSession,
  staffId: string,
  payload: UpdateStaffPayrollPayload,
): Promise<void> {
  await apiUpdateStaffPayroll(requireToken(session), session.instituteId, staffId, payload);
}

export async function listEnquiries(session: OperationsSession): Promise<EnquiryItem[]> {
  const res = await apiListEnquiries(requireToken(session), session.instituteId);
  return res.enquiries ?? [];
}

export async function createEnquiry(
  session: OperationsSession,
  payload: CreateEnquiryPayload,
): Promise<EnquiryItem> {
  const res = await apiCreateEnquiry(requireToken(session), session.instituteId, payload);
  return res.enquiry;
}

export async function updateEnquiry(
  session: OperationsSession,
  enquiryId: string,
  payload: UpdateEnquiryPayload,
): Promise<EnquiryItem> {
  const res = await apiUpdateEnquiry(requireToken(session), session.instituteId, enquiryId, payload);
  return res.enquiry;
}

export async function deleteEnquiry(session: OperationsSession, enquiryId: string): Promise<void> {
  await apiDeleteEnquiry(requireToken(session), session.instituteId, enquiryId);
}

export async function listTimetableSlots(
  session: OperationsSession,
  params?: { batchId?: string; dayOfWeek?: DayOfWeek },
): Promise<TimetableSlotItem[]> {
  const res = await apiListTimetableSlots(requireToken(session), session.instituteId, params);
  return res.slots ?? [];
}

export async function createTimetableSlot(
  session: OperationsSession,
  batchId: string,
  payload: CreateTimetableSlotPayload,
): Promise<TimetableSlotItem> {
  const res = await apiCreateTimetableSlot(
    requireToken(session),
    session.instituteId,
    batchId,
    payload,
  );
  return res.slot;
}

export async function deleteTimetableSlot(
  session: OperationsSession,
  slotId: string,
): Promise<void> {
  await apiDeleteTimetableSlot(requireToken(session), session.instituteId, slotId);
}
