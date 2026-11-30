export type StaffRole = "owner" | "admin" | "faculty" | "counselor" | "front_desk";

export type LoginPortalTab = "staff" | "student";

export type AttendanceStatus = "present" | "absent" | "late";

export type MaterialType = "notes" | "sample_paper" | "homework";

export interface StudentPinLoginResponse {
  access_token: string;
  token_type: string;
  student: {
    id: string;
    full_name: string;
    phone_e164: string;
  };
}

export interface StaffPinLoginResponse {
  access_token: string;
  token_type: string;
  staff: {
    user_id: string;
    full_name: string;
    email: string;
    phone_e164: string;
  };
}

export interface UserProfile {
  id: string;
  email: string | null;
}

export interface InstituteMembership {
  institute_id: string;
  institute_name: string;
  institute_slug: string;
  role: StaffRole;
}

export interface MeResponse {
  user: UserProfile;
  memberships: InstituteMembership[];
}

export interface CreateInstitutePayload {
  name: string;
  slug?: string;
}

export interface CreateInstituteResponse {
  institute: InstituteMembership;
}

export interface StaffMemberItem {
  id: string;
  user_id: string | null;
  full_name: string;
  email: string;
  phone_e164: string;
  role: StaffRole;
  status: "active" | "pending";
  assigned_batch_ids?: string[];
  login_pin?: string;
  auth_ready?: boolean;
}

export interface CreateStaffPayload {
  full_name: string;
  email: string;
  phone?: string;
  temporary_password?: string;
  role?: "admin" | "faculty" | "counselor" | "front_desk";
  assigned_batch_ids?: string[];
}

export interface UpdateStaffPayload {
  full_name?: string;
  phone?: string;
  role?: "admin" | "faculty" | "counselor" | "front_desk";
  assigned_batch_ids?: string[];
}

export interface PublicInviteContextResponse {
  institute_id: string;
  institute_name: string;
  invited_email: string;
  full_name: string;
  role: string;
  status: string;
}

export interface BatchItem {
  id: string;
  institute_id: string;
  name: string;
  subject: string;
  schedule_text: string;
  teacher_user_id: string | null;
  teacher_name: string;
  student_count: number;
  monthly_fee?: number | null;
}

export interface CreateBatchPayload {
  name: string;
  subject: string;
  schedule_text: string;
  teacher_user_id?: string | null;
  teacher_name?: string;
  monthly_fee?: number | null;
}

export interface UpdateBatchPayload {
  name?: string;
  subject?: string;
  schedule_text?: string;
  monthly_fee?: number | null;
  teacher_user_id?: string | null;
  teacher_name?: string;
}

export interface StudentItem {
  id: string;
  institute_id: string;
  full_name: string;
  phone_e164: string;
  parent_name: string;
  parent_phone_e164: string;
  roll_number: string;
  course?: string;
  login_pin: string;
  batch_ids: string[];
  attendance_percentage?: number | null;
  attendance_present?: number;
  attendance_total?: number;
}

export interface CreateStudentPayload {
  full_name: string;
  phone: string;
  parent_name?: string;
  parent_phone?: string;
  roll_number?: string;
  course?: string;
  batch_id?: string | null;
}

export interface UpdateStudentPayload {
  full_name?: string;
  phone?: string;
  parent_name?: string;
  parent_phone?: string;
  roll_number?: string;
  course?: string;
  batch_ids?: string[];
}

export interface AttendanceEntryItem {
  student_id: string;
  full_name: string;
  roll_number: string;
  phone_e164: string;
  parent_name: string;
  parent_phone_e164: string;
  status: AttendanceStatus;
}

export type BatchAttendanceStudent = AttendanceEntryItem;

export interface BatchAttendanceResponse {
  batch_id: string;
  attendance_date: string;
  entries: AttendanceEntryItem[];
}

export interface SaveAttendancePayload {
  attendance_date: string;
  entries: { student_id: string; status: AttendanceStatus }[];
}

export interface TestMarkItem {
  student_id: string;
  student_name: string;
  roll_number: string;
  marks_obtained: number;
  remarks: string;
}

export interface TestItem {
  id: string;
  batch_id: string;
  title: string;
  subject?: string;
  test_date: string;
  max_marks: number;
  marks: TestMarkItem[];
}

export interface CreateTestPayload {
  title: string;
  subject?: string;
  test_date: string;
  max_marks: number;
  entries: { student_id: string; marks_obtained: number; remarks?: string }[];
}

export interface StudyMaterialItem {
  id: string;
  batch_id: string;
  title: string;
  material_type: MaterialType;
  description: string;
  resource_url: string;
  created_at: string;
}

export interface CreateMaterialPayload {
  title: string;
  material_type: MaterialType;
  description: string;
  resource_url: string;
}

export interface StudentAttendanceSummary {
  total_classes: number;
  present_count: number;
  late_count: number;
  absent_count: number;
  percentage: number;
}

export interface StudentBatchItem {
  id: string;
  institute_name: string;
  name: string;
  subject: string;
  schedule_text: string;
  teacher_name: string;
}

export interface StudentTestResultItem {
  test_id: string;
  batch_id: string;
  batch_name: string;
  title: string;
  subject?: string;
  test_date: string;
  marks_obtained: number;
  max_marks: number;
  percentage: number;
  remarks: string;
}

export type NoticePriority = "general" | "exam" | "holiday" | "extra_class";

export interface NoticeItem {
  id: string;
  institute_id: string;
  batch_id: string | null;
  batch_name: string;
  title: string;
  message: string;
  priority: NoticePriority;
  is_active: boolean;
  created_by_name: string;
  created_at: string;
}

export interface CreateNoticePayload {
  title: string;
  message: string;
  batch_id: string | null;
  priority: NoticePriority;
}

export interface StudentNoticeItem {
  id: string;
  batch_id: string | null;
  batch_name: string;
  title: string;
  message: string;
  priority: NoticePriority;
  created_by_name: string;
  created_at: string;
}

export interface StudentMaterialItem {
  id: string;
  batch_id: string;
  batch_name: string;
  title: string;
  material_type: MaterialType;
  description: string;
  resource_url: string;
  created_at: string;
}

export type StudentOverviewResponse = {
  student_id?: string | null;
  institute_id?: string | null;
  institute_name?: string;
  student_name: string | null;
  phone_e164: string | null;
  roll_number?: string;
  course?: string;
  parent_name?: string;
  parent_phone_e164?: string;
  login_pin?: string;
  attendance_summary: StudentAttendanceSummary;
  batches: StudentBatchItem[];
  marks: StudentTestResultItem[];
  materials: StudentMaterialItem[];
  fees: StudentPortalFeeItem[];
  practice_papers: StudentPracticePaperItem[];
  notices?: StudentNoticeItem[];
};

export type FeeStatus = "pending" | "verification_pending" | "paid";
export type PaymentMode = "" | "upi" | "cash" | "bank";

export interface FeeSettingsItem {
  institute_id: string;
  upi_id: string;
  upi_payee_name: string;
  default_monthly_fee: number;
  upi_qr_image_url: string;
  auto_generate_monthly_fees?: boolean;
  fee_due_day?: number;
  institute_address?: string;
}

export interface UpdateFeeSettingsPayload {
  upi_id: string;
  upi_payee_name: string;
  default_monthly_fee: number;
  upi_qr_image_url?: string;
  auto_generate_monthly_fees?: boolean;
  fee_due_day?: number;
  institute_address?: string;
}

export interface GenerateMonthlyFeesResponse {
  billing_month: string;
  fee_label: string;
  created_count: number;
  skipped_existing_count: number;
  skipped_no_fee_count: number;
  fees: StudentFeeItem[];
}

export interface StudentFeeItem {
  id: string;
  institute_id: string;
  student_id: string;
  student_name: string;
  roll_number: string;
  phone_e164: string;
  parent_name: string;
  parent_phone_e164: string;
  fee_label: string;
  billing_month: string;
  amount: number;
  due_date: string;
  status: FeeStatus;
  paid_at: string | null;
  payment_mode: PaymentMode;
  receipt_number: string;
  utr_number: string;
  payment_proof_url: string;
  proof_submitted_at: string | null;
  batch_names?: string[];
  notes: string;
  created_at: string;
}

export interface FeesSummary {
  total_collected: number;
  total_pending: number;
  paid_count: number;
  pending_count: number;
  verification_pending_count: number;
}

export interface FeesListResponse {
  settings: FeeSettingsItem;
  summary: FeesSummary;
  fees: StudentFeeItem[];
}

export interface CreateFeePayload {
  student_id: string;
  fee_label: string;
  billing_month: string;
  amount: number;
  due_date: string;
  status?: FeeStatus;
  payment_mode?: PaymentMode;
  notes?: string;
}

export interface CreateBulkBatchFeePayload {
  batch_id: string;
  fee_label: string;
  billing_month: string;
  amount: number;
  due_date: string;
  notes?: string;
}

export interface StudentPortalFeeItem {
  id: string;
  institute_id: string;
  institute_name: string;
  institute_address?: string;
  batch_names?: string[];
  upi_id: string;
  upi_payee_name: string;
  upi_qr_image_url: string;
  fee_label: string;
  billing_month: string;
  amount: number;
  due_date: string;
  status: FeeStatus;
  paid_at: string | null;
  payment_mode: PaymentMode;
  receipt_number: string;
  utr_number: string;
  payment_proof_url: string;
  proof_submitted_at: string | null;
  notes: string;
}

export interface SubmitPaymentProofPayload {
  utr_number?: string;
  payment_proof_url?: string;
}

export interface PublicFeePaymentResponse {
  student_name: string;
  fee: StudentPortalFeeItem;
}

export type QuestionTypeChoice = "mcq" | "short_answer" | "long_answer" | "mixed";
export type ItemQuestionType = "mcq" | "short_answer" | "long_answer";
export type PaperDifficulty = "easy" | "medium" | "exam_level";

export interface PracticeQuestionItem {
  id: string;
  question_type: ItemQuestionType;
  prompt: string;
  marks: number;
  options: string[];
  correct_option_index: number | null;
  answer_key: string;
  explanation: string;
}

export interface GeneratePaperPayload {
  class_level: string;
  subject: string;
  topic: string;
  num_questions: number;
  question_type: QuestionTypeChoice;
  difficulty: PaperDifficulty;
}

export interface GeneratedPaperItem {
  title: string;
  class_level: string;
  subject: string;
  topic: string;
  question_type: QuestionTypeChoice;
  difficulty: PaperDifficulty;
  total_marks: number;
  generator_source: "gemini" | "smart_template";
  questions: PracticeQuestionItem[];
}

export interface PublishedPaperItem extends GeneratedPaperItem {
  id: string;
  batch_id: string;
  created_at: string;
}

export interface StudentPracticePaperItem extends PublishedPaperItem {
  batch_name: string;
}

export interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
  };
}
