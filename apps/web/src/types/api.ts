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
  batch_count?: number;
  student_count?: number;
}

export interface MeResponse {
  user: UserProfile;
  memberships: InstituteMembership[];
  is_super_admin?: boolean;
}

export interface CreateInstitutePayload {
  name: string;
  slug?: string;
  confirm_new_institute?: boolean;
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
  monthly_fee?: number | null;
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
  monthly_fee?: number | null;
  batch_id?: string | null;
}

export interface UpdateStudentPayload {
  full_name?: string;
  phone?: string;
  parent_name?: string;
  parent_phone?: string;
  roll_number?: string;
  course?: string;
  monthly_fee?: number | null;
  clear_monthly_fee?: boolean;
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
  timetable_slots?: TimetableSlotItem[];
  academic_history?: AcademicHistoryItem[];
  portal_unavailable?: boolean;
};

export type FeeStatus = "pending" | "partial" | "verification_pending" | "paid";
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
  paid_amount?: number;
  discount_amount?: number;
  remaining_due?: number;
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
  is_previous_session_due?: boolean;
  session_label?: string;
  created_at: string;
}

export interface FeesSummary {
  total_collected: number;
  total_pending: number;
  upi_collected?: number;
  cash_collected?: number;
  bank_collected?: number;
  paid_count: number;
  pending_count: number;
  verification_pending_count: number;
}

export interface PromoteBatchPayload {
  new_name: string;
  new_monthly_fee?: number | null;
  teacher_user_id?: string | null;
  teacher_name?: string | null;
  schedule_text?: string | null;
  student_ids?: string[];
  session_label?: string;
  archive_prior_session?: boolean;
}

export interface PromoteBatchResponse {
  batch: BatchItem;
  promoted_student_count: number;
  archived_session_id: string | null;
  session_label: string;
  carried_dues_count: number;
  carried_dues_total: number;
}

export interface AcademicHistoryAttendanceItem {
  student_id: string;
  student_name: string;
  roll_number: string;
  present: number;
  absent: number;
  late: number;
  total: number;
  percentage: number;
}

export interface AcademicHistoryTestMarkItem {
  student_id: string;
  student_name: string;
  roll_number: string;
  marks_obtained: number;
  max_marks: number;
  percentage: number;
  remarks: string;
}

export interface AcademicHistoryTestItem {
  test_id: string;
  title: string;
  subject: string;
  test_date: string;
  max_marks: number;
  marks: AcademicHistoryTestMarkItem[];
}

export interface AcademicHistoryReceiptItem {
  fee_id: string;
  student_id: string;
  student_name: string;
  fee_label: string;
  billing_month: string;
  amount: number;
  paid_at: string | null;
  payment_mode: string;
  receipt_number: string;
}

export interface AcademicHistoryNoticeItem {
  notice_id: string;
  title: string;
  message: string;
  priority: string;
  batch_id: string | null;
  created_at: string;
}

export interface AcademicHistoryItem {
  id: string;
  institute_id: string;
  batch_id: string | null;
  session_label: string;
  old_batch_name: string;
  new_batch_name: string;
  archived_at: string;
  summary: {
    student_ids?: string[];
    promoted_student_count?: number;
    carried_dues_count?: number;
    carried_dues_total?: number;
    attendance?: AcademicHistoryAttendanceItem[];
    tests?: AcademicHistoryTestItem[];
    fee_receipts?: AcademicHistoryReceiptItem[];
    notices?: AcademicHistoryNoticeItem[];
  };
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
  paid_amount?: number;
  discount_amount?: number;
  remaining_due?: number;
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
  paid_amount?: number;
  discount_amount?: number;
  remaining_due?: number;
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
  paid_amount?: number;
  discount_amount?: number;
  remaining_due?: number;
  due_date: string;
  status: FeeStatus;
  paid_at: string | null;
  payment_mode: PaymentMode;
  receipt_number: string;
  utr_number: string;
  payment_proof_url: string;
  proof_submitted_at: string | null;
  notes: string;
  is_previous_session_due?: boolean;
  session_label?: string;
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

export type PaperMode = "practice" | "exam";

export interface PublishPaperPayload extends GeneratedPaperItem {
  paper_mode?: PaperMode;
  scheduled_start_at?: string | null;
  scheduled_end_at?: string | null;
}

export interface PublishedPaperItem extends GeneratedPaperItem {
  id: string;
  batch_id: string;
  paper_mode?: PaperMode;
  answer_key_released?: boolean;
  scheduled_start_at?: string | null;
  scheduled_end_at?: string | null;
  created_at: string;
}

export interface StudentPracticePaperItem extends PublishedPaperItem {
  batch_name: string;
  question_count?: number;
  answer_key_visible?: boolean;
  status?: "upcoming" | "open" | "closed";
  is_locked?: boolean;
  lock_reason?: "not_started" | "ended" | null;
  server_now?: string | null;
}

export interface ApiErrorDetail {
  type?: string;
  loc?: string[];
  msg?: string;
}

export interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
    details?: ApiErrorDetail[];
  };
  detail?: string;
}

export type SubscriptionPlanCode = "pro_monthly" | "pro_yearly";
export type SubscriptionStatus =
  | "trialing"
  | "active"
  | "pending_verification"
  | "expired"
  | "locked";

export interface SubscriptionPaymentItem {
  id: string;
  provider: string;
  order_id: string;
  payment_id: string;
  amount_inr: number;
  currency: string;
  status: string;
  plan_code: string;
  created_at: string;
}

export interface SubscriptionStatusResponse {
  institute_id: string;
  plan_code: string;
  status: SubscriptionStatus;
  trial_started_at: string;
  trial_ends_at: string;
  current_period_ends_at: string | null;
  manual_lock: boolean;
  days_remaining: number;
  is_blocked: boolean;
  monthly_price_inr: number;
  yearly_price_inr: number;
  platform_upi_id: string;
  razorpay_key_id: string;
  payments: SubscriptionPaymentItem[];
}

export interface SubscriptionCheckoutResponse {
  order_id: string;
  amount_inr: number;
  currency: string;
  plan_code: SubscriptionPlanCode;
  provider: "razorpay" | "upi";
  razorpay_key_id: string;
  upi_id: string;
  upi_link: string;
  institute_id: string;
}

export interface SuperAdminInstituteItem {
  institute_id: string;
  institute_name: string;
  institute_slug: string;
  owner_email: string;
  owner_name: string;
  student_count: number;
  batch_count: number;
  plan_code: string;
  status: SubscriptionStatus;
  trial_started_at: string;
  trial_ends_at: string;
  current_period_ends_at: string | null;
  manual_lock: boolean;
  days_remaining: number;
  is_blocked: boolean;
  created_at: string;
}

export interface SuperAdminPaymentLogItem {
  id: string;
  institute_id: string;
  institute_name: string;
  provider: string;
  order_id: string;
  payment_id: string;
  amount_inr: number;
  currency: string;
  status: string;
  plan_code: string;
  created_at: string;
  metadata_json?: Record<string, unknown>;
}

export interface SuperAdminOverviewResponse {
  summary: {
    total_institutes: number;
    trialing_count: number;
    active_paid_count: number;
    pending_verification_count?: number;
    expired_or_locked_count: number;
    total_revenue_inr: number;
  };
  institutes: SuperAdminInstituteItem[];
  payment_logs: SuperAdminPaymentLogItem[];
}

export interface InstituteActionResponse {
  institute_id: string;
  status: SubscriptionStatus;
  trial_ends_at: string;
  days_remaining: number;
  manual_lock: boolean;
  is_blocked: boolean;
}

export type StaffAttendanceStatus = "present" | "absent" | "half_day" | "paid_leave";
export type StaffSalaryType = "fixed_monthly" | "per_class";
export type StaffPayrollStatus = "pending" | "paid";
export type StaffPayrollPaymentMode = "" | "cash" | "upi" | "bank_transfer" | "cheque";

export interface StaffAttendanceItem {
  staff_id: string;
  full_name: string;
  role: string;
  phone_e164: string;
  attendance_date: string;
  status: StaffAttendanceStatus | null;
  classes_taken: number;
  notes: string;
}

export interface StaffAttendanceResponse {
  attendance_date: string;
  entries: StaffAttendanceItem[];
}

export interface SaveStaffAttendancePayload {
  attendance_date: string;
  entries: {
    staff_id: string;
    status: StaffAttendanceStatus;
    classes_taken?: number;
    notes?: string;
  }[];
}

export interface UpdateStaffCompensationPayload {
  salary_type: StaffSalaryType;
  monthly_salary: number;
  per_class_rate: number;
  free_paid_leaves_per_month: number;
}

export interface UpdateStaffPayrollPayload {
  payroll_month: string;
  advance_paid?: number;
  status?: StaffPayrollStatus;
  paid_date?: string | null;
  payment_mode?: StaffPayrollPaymentMode;
  notes?: string;
}

export interface StaffPayrollItem {
  staff_id: string;
  full_name: string;
  role: string;
  email: string;
  phone_e164: string;
  payroll_month: string;
  days_in_month: number;
  salary_type: StaffSalaryType;
  monthly_salary: number;
  per_class_rate: number;
  free_paid_leaves_per_month: number;
  per_day_rate: number;
  present_days: number;
  absent_days: number;
  half_days: number;
  paid_leave_days: number;
  classes_taken_total: number;
  excess_absent_days: number;
  base_salary: number;
  deduction_amount: number;
  advance_paid: number;
  net_payable: number;
  status: StaffPayrollStatus;
  paid_date: string | null;
  payment_mode: string;
  notes: string;
}

export interface StaffPayrollSummary {
  payroll_month: string;
  total_base_salary: number;
  total_deductions: number;
  total_advances: number;
  total_net_payable: number;
  total_paid: number;
  pending_count: number;
  paid_count: number;
}

export interface StaffPayrollLedgerResponse {
  payroll_month: string;
  summary: StaffPayrollSummary;
  rows: StaffPayrollItem[];
}

export type EnquiryStatus =
  | "new"
  | "demo_scheduled"
  | "follow_up"
  | "converted"
  | "lost"
  | "closed";

export interface EnquiryItem {
  id: string;
  institute_id: string;
  student_name: string;
  parent_phone: string;
  class_level?: string;
  interested_batch_id: string | null;
  target_batch_id?: string | null;
  interested_batch_name: string;
  demo_date?: string | null;
  follow_up_date: string | null;
  status: EnquiryStatus;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface CreateEnquiryPayload {
  student_name: string;
  parent_phone?: string;
  class_level?: string;
  interested_batch_id?: string | null;
  target_batch_id?: string | null;
  demo_date?: string | null;
  follow_up_date?: string | null;
  status?: EnquiryStatus;
  notes?: string;
}

export interface UpdateEnquiryPayload {
  student_name?: string;
  parent_phone?: string;
  class_level?: string;
  interested_batch_id?: string | null;
  target_batch_id?: string | null;
  clear_interested_batch?: boolean;
  demo_date?: string | null;
  clear_demo_date?: boolean;
  follow_up_date?: string | null;
  clear_follow_up_date?: boolean;
  status?: EnquiryStatus;
  notes?: string;
}

export type DayOfWeek = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export interface TimetableSlotItem {
  id: string;
  institute_id?: string;
  batch_id: string;
  batch_name: string;
  day_of_week: DayOfWeek;
  start_time: string;
  end_time: string;
  subject: string;
  teacher_name: string;
}

export interface CreateTimetableSlotPayload {
  day_of_week: DayOfWeek;
  start_time: string;
  end_time: string;
  subject?: string;
  teacher_name?: string;
}
