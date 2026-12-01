import type {
  AttendanceEntryItem,
  AttendanceStatus,
  BatchAttendanceResponse,
  BatchItem,
  CreateBatchPayload,
  CreateBulkBatchFeePayload,
  CreateFeePayload,
  CreateMaterialPayload,
  CreateStaffPayload,
  CreateStudentPayload,
  CreateTestPayload,
  FeeSettingsItem,
  FeesListResponse,
  FeeStatus,
  GeneratedPaperItem,
  GeneratePaperPayload,
  MeResponse,
  PaymentMode,
  PracticeQuestionItem,
  PublishedPaperItem,
  SaveAttendancePayload,
  StaffMemberItem,
  StudentFeeItem,
  StudentItem,
  StudentOverviewResponse,
  StudyMaterialItem,
  TestItem,
  UpdateFeeSettingsPayload,
} from "../types/api";

type DemoModeRole = "owner" | "teacher" | "student";

const DEMO_STORE_KEY = "coachingdesk_demo_store_v1";

export const DEMO_APEX_INSTITUTE_ID = "demo-inst-apex";
export const DEMO_SANKALP_INSTITUTE_ID = "demo-inst-sankalp";
export const DEMO_STUDENT_PHONE = "+919876543210";

interface DemoAttendanceRow {
  batch_id: string;
  student_id: string;
  attendance_date: string;
  status: AttendanceStatus;
}

interface DemoStoreState {
  staffByInstitute: Record<string, StaffMemberItem[]>;
  batchesByInstitute: Record<string, BatchItem[]>;
  studentsByInstitute: Record<string, StudentItem[]>;
  attendance: DemoAttendanceRow[];
  tests: TestItem[];
  materials: StudyMaterialItem[];
  feeSettingsByInstitute: Record<string, FeeSettingsItem>;
  fees: StudentFeeItem[];
  aiPapers: PublishedPaperItem[];
}

function daysAgoIso(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() - days);
  return dt.toISOString().slice(0, 10);
}

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeDemoPhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "").trim();
  if (!digits) {
    throw new Error("Mobile number is required.");
  }
  const clean = digits.startsWith("0") && digits.length === 11 ? digits.slice(1) : digits;
  const e164 = clean.startsWith("+")
    ? clean
    : clean.length === 10
      ? `+91${clean}`
      : `+${clean}`;
  if (!/^\+[1-9][0-9]{7,14}$/.test(e164)) {
    throw new Error("Please enter a valid 10-digit mobile number (e.g. 9876543210).");
  }
  return e164;
}

function createSeedStore(): DemoStoreState {
  const batchPhysicsId = "demo-batch-phy-12";
  const batchMathsId = "demo-batch-math-11";
  const batchBioId = "demo-batch-bio-12";

  const s1 = "demo-stu-aarav";
  const s2 = "demo-stu-diya";
  const s3 = "demo-stu-kabir";
  const s4 = "demo-stu-ananya";
  const s5 = "demo-stu-rohan";
  const s6 = "demo-stu-priya";

  return {
    staffByInstitute: {
      [DEMO_APEX_INSTITUTE_ID]: [
        {
          id: "demo-staff-owner",
          user_id: "demo-owner-1",
          full_name: "Rajesh Sharma (Director)",
          email: "owner.demo@coachingdesk.in",
          phone_e164: "+919876500000",
          role: "owner",
          status: "active",
        },
        {
          id: "demo-staff-teacher-1",
          user_id: "demo-teacher-1",
          full_name: "Prof. Ananya Verma",
          email: "teacher.demo@coachingdesk.in",
          phone_e164: "+919876511223",
          role: "faculty",
          status: "active",
        },
      ],
      [DEMO_SANKALP_INSTITUTE_ID]: [
        {
          id: "demo-staff-teacher-2",
          user_id: "demo-teacher-1",
          full_name: "Prof. Ananya Verma",
          email: "teacher.demo@coachingdesk.in",
          phone_e164: "+919876511223",
          role: "faculty",
          status: "active",
        },
      ],
    },
    batchesByInstitute: {
      [DEMO_APEX_INSTITUTE_ID]: [
        {
          id: batchPhysicsId,
          institute_id: DEMO_APEX_INSTITUTE_ID,
          name: "Class 12 Physics — Morning",
          subject: "Physics",
          schedule_text: "Mon-Sat • 04:00 PM - 05:30 PM",
          teacher_user_id: "demo-teacher-1",
          teacher_name: "Prof. Ananya Verma",
          student_count: 4,
        },
        {
          id: batchMathsId,
          institute_id: DEMO_APEX_INSTITUTE_ID,
          name: "Class 11 Maths — Foundation",
          subject: "Mathematics",
          schedule_text: "Tue-Thu-Sat • 05:45 PM - 07:00 PM",
          teacher_user_id: "demo-teacher-1",
          teacher_name: "Prof. Ananya Verma",
          student_count: 3,
        },
      ],
      [DEMO_SANKALP_INSTITUTE_ID]: [
        {
          id: batchBioId,
          institute_id: DEMO_SANKALP_INSTITUTE_ID,
          name: "NEET Biology Target",
          subject: "Biology",
          schedule_text: "Mon-Fri • 07:30 AM - 09:00 AM",
          teacher_user_id: "demo-teacher-1",
          teacher_name: "Prof. Ananya Verma",
          student_count: 1,
        },
      ],
    },
    studentsByInstitute: {
      [DEMO_APEX_INSTITUTE_ID]: [
        {
          id: s1,
          institute_id: DEMO_APEX_INSTITUTE_ID,
          full_name: "Aarav Sharma",
          phone_e164: DEMO_STUDENT_PHONE,
          parent_name: "Sanjay Sharma",
          parent_phone_e164: "+919876500101",
          roll_number: "A-101",
          login_pin: "1001",
          batch_ids: [batchPhysicsId, batchMathsId],
        },
        {
          id: s2,
          institute_id: DEMO_APEX_INSTITUTE_ID,
          full_name: "Diya Patel",
          phone_e164: "+919876543211",
          parent_name: "Neha Patel",
          parent_phone_e164: "+919876500102",
          roll_number: "A-102",
          login_pin: "1002",
          batch_ids: [batchPhysicsId],
        },
        {
          id: s3,
          institute_id: DEMO_APEX_INSTITUTE_ID,
          full_name: "Kabir Mehta",
          phone_e164: "+919876543212",
          parent_name: "Suresh Mehta",
          parent_phone_e164: "+919876500103",
          roll_number: "A-103",
          login_pin: "1003",
          batch_ids: [batchPhysicsId],
        },
        {
          id: s4,
          institute_id: DEMO_APEX_INSTITUTE_ID,
          full_name: "Ananya Gupta",
          phone_e164: "+919876543213",
          parent_name: "Vikram Gupta",
          parent_phone_e164: "+919876500104",
          roll_number: "A-104",
          login_pin: "1004",
          batch_ids: [batchPhysicsId],
        },
        {
          id: s5,
          institute_id: DEMO_APEX_INSTITUTE_ID,
          full_name: "Rohan Verma",
          phone_e164: "+919876543214",
          parent_name: "Kavita Verma",
          parent_phone_e164: "+919876500105",
          roll_number: "B-201",
          login_pin: "1005",
          batch_ids: [batchMathsId],
        },
        {
          id: s6,
          institute_id: DEMO_APEX_INSTITUTE_ID,
          full_name: "Priya Nair",
          phone_e164: "+919876543215",
          parent_name: "Manoj Nair",
          parent_phone_e164: "+919876500106",
          roll_number: "B-202",
          login_pin: "1006",
          batch_ids: [batchMathsId],
        },
      ],
      [DEMO_SANKALP_INSTITUTE_ID]: [
        {
          id: "demo-stu-sankalp-1",
          institute_id: DEMO_SANKALP_INSTITUTE_ID,
          full_name: "Ishaan Joshi",
          phone_e164: "+919876543299",
          parent_name: "Alok Joshi",
          parent_phone_e164: "+919876500199",
          roll_number: "N-01",
          login_pin: "1007",
          batch_ids: [batchBioId],
        },
      ],
    },
    attendance: [
      { batch_id: batchPhysicsId, student_id: s1, attendance_date: daysAgoIso(4), status: "present" },
      { batch_id: batchPhysicsId, student_id: s2, attendance_date: daysAgoIso(4), status: "present" },
      { batch_id: batchPhysicsId, student_id: s3, attendance_date: daysAgoIso(4), status: "absent" },
      { batch_id: batchPhysicsId, student_id: s4, attendance_date: daysAgoIso(4), status: "present" },
      { batch_id: batchPhysicsId, student_id: s1, attendance_date: daysAgoIso(3), status: "present" },
      { batch_id: batchPhysicsId, student_id: s2, attendance_date: daysAgoIso(3), status: "late" },
      { batch_id: batchPhysicsId, student_id: s3, attendance_date: daysAgoIso(3), status: "present" },
      { batch_id: batchPhysicsId, student_id: s4, attendance_date: daysAgoIso(3), status: "present" },
      { batch_id: batchPhysicsId, student_id: s1, attendance_date: daysAgoIso(2), status: "absent" },
      { batch_id: batchPhysicsId, student_id: s1, attendance_date: daysAgoIso(1), status: "present" },
      { batch_id: batchMathsId, student_id: s1, attendance_date: daysAgoIso(2), status: "present" },
      { batch_id: batchMathsId, student_id: s5, attendance_date: daysAgoIso(2), status: "present" },
      { batch_id: batchMathsId, student_id: s6, attendance_date: daysAgoIso(2), status: "present" },
    ],
    tests: [
      {
        id: "demo-test-1",
        batch_id: batchPhysicsId,
        title: "Electrostatics — Unit Test 1",
        test_date: daysAgoIso(5),
        max_marks: 50,
        marks: [
          { student_id: s1, student_name: "Aarav Sharma", roll_number: "A-101", marks_obtained: 44, remarks: "Concepts are very clear!" },
          { student_id: s2, student_name: "Diya Patel", roll_number: "A-102", marks_obtained: 47, remarks: "Top scorer" },
          { student_id: s3, student_name: "Kabir Mehta", roll_number: "A-103", marks_obtained: 36, remarks: "Practice more numericals" },
          { student_id: s4, student_name: "Ananya Gupta", roll_number: "A-104", marks_obtained: 41, remarks: "Good effort" },
        ],
      },
      {
        id: "demo-test-2",
        batch_id: batchMathsId,
        title: "Quadratic Equations Quiz",
        test_date: daysAgoIso(2),
        max_marks: 25,
        marks: [
          { student_id: s1, student_name: "Aarav Sharma", roll_number: "A-101", marks_obtained: 22, remarks: "Great speed and accuracy" },
          { student_id: s5, student_name: "Rohan Verma", roll_number: "B-201", marks_obtained: 19, remarks: "Needs revision" },
          { student_id: s6, student_name: "Priya Nair", roll_number: "B-202", marks_obtained: 23, remarks: "Excellent" },
        ],
      },
    ],
    materials: [
      {
        id: "demo-mat-1",
        batch_id: batchPhysicsId,
        title: "Electrostatics Complete Formula Sheet",
        material_type: "notes",
        description: "All important Gauss Law and Capacitance formulas on one page.",
        resource_url: "https://ncert.nic.in/textbook.php",
        created_at: new Date(Date.now() - 86400000 * 3).toISOString(),
      },
      {
        id: "demo-mat-2",
        batch_id: batchPhysicsId,
        title: "CBSE Class 12 Physics Sample Paper 1",
        material_type: "sample_paper",
        description: "3 hours board pattern practice paper with marking scheme.",
        resource_url: "https://cbseacademic.nic.in/",
        created_at: new Date(Date.now() - 86400000 * 1).toISOString(),
      },
      {
        id: "demo-mat-3",
        batch_id: batchMathsId,
        title: "Quadratic Equations 25 Practice Questions",
        material_type: "homework",
        description: "Please solve Q1 to Q15 before tomorrow's class.",
        resource_url: "https://ncert.nic.in/textbook.php",
        created_at: new Date(Date.now() - 86400000 * 1).toISOString(),
      },
    ],
    feeSettingsByInstitute: {
      [DEMO_APEX_INSTITUTE_ID]: {
        institute_id: DEMO_APEX_INSTITUTE_ID,
        upi_id: "apexcoaching@upi",
        upi_payee_name: "Apex Coaching Classes",
        upi_qr_image_url: "",
        default_monthly_fee: 2500,
      },
      [DEMO_SANKALP_INSTITUTE_ID]: {
        institute_id: DEMO_SANKALP_INSTITUTE_ID,
        upi_id: "sankalpacademy@ybl",
        upi_payee_name: "Sankalp Science Academy",
        upi_qr_image_url: "",
        default_monthly_fee: 3000,
      },
    },
    fees: [
      {
        id: "demo-fee-1",
        institute_id: DEMO_APEX_INSTITUTE_ID,
        student_id: s1,
        student_name: "Aarav Sharma",
        roll_number: "A-101",
        phone_e164: DEMO_STUDENT_PHONE,
        parent_name: "Sanjay Sharma",
        parent_phone_e164: "+919876500101",
        fee_label: "November 2026 - Tuition Fee",
        billing_month: "2026-11",
        amount: 2500,
        due_date: daysAgoIso(-2),
        status: "pending",
        paid_at: null,
        payment_mode: "",
        receipt_number: "",
        utr_number: "",
        payment_proof_url: "",
        proof_submitted_at: null,
        notes: "Physics + Maths combined batch",
        created_at: new Date(Date.now() - 86400000 * 4).toISOString(),
      },
      {
        id: "demo-fee-2",
        institute_id: DEMO_APEX_INSTITUTE_ID,
        student_id: s1,
        student_name: "Aarav Sharma",
        roll_number: "A-101",
        phone_e164: DEMO_STUDENT_PHONE,
        parent_name: "Sanjay Sharma",
        parent_phone_e164: "+919876500101",
        fee_label: "October 2026 - Tuition Fee",
        billing_month: "2026-10",
        amount: 2500,
        due_date: daysAgoIso(25),
        status: "paid",
        paid_at: new Date(Date.now() - 86400000 * 24).toISOString(),
        payment_mode: "upi",
        receipt_number: "RCP-202610-A10199",
        utr_number: "",
        payment_proof_url: "",
        proof_submitted_at: null,
        notes: "Paid on time",
        created_at: new Date(Date.now() - 86400000 * 30).toISOString(),
      },
      {
        id: "demo-fee-3",
        institute_id: DEMO_APEX_INSTITUTE_ID,
        student_id: s2,
        student_name: "Diya Patel",
        roll_number: "A-102",
        phone_e164: "+919876543211",
        parent_name: "Neha Patel",
        parent_phone_e164: "+919876500102",
        fee_label: "November 2026 - Tuition Fee",
        billing_month: "2026-11",
        amount: 2500,
        due_date: daysAgoIso(-2),
        status: "paid",
        paid_at: new Date(Date.now() - 86400000 * 2).toISOString(),
        payment_mode: "upi",
        receipt_number: "RCP-202611-D10244",
        utr_number: "",
        payment_proof_url: "",
        proof_submitted_at: null,
        notes: "",
        created_at: new Date(Date.now() - 86400000 * 4).toISOString(),
      },
      {
        id: "demo-fee-4",
        institute_id: DEMO_APEX_INSTITUTE_ID,
        student_id: s3,
        student_name: "Kabir Mehta",
        roll_number: "A-103",
        phone_e164: "+919876543212",
        parent_name: "Suresh Mehta",
        parent_phone_e164: "+919876500103",
        fee_label: "November 2026 - Tuition Fee",
        billing_month: "2026-11",
        amount: 2500,
        due_date: daysAgoIso(1),
        status: "pending",
        paid_at: null,
        payment_mode: "",
        receipt_number: "",
        utr_number: "",
        payment_proof_url: "",
        proof_submitted_at: null,
        notes: "",
        created_at: new Date(Date.now() - 86400000 * 5).toISOString(),
      },
    ],
    aiPapers: [
      {
        id: "demo-paper-1",
        batch_id: batchPhysicsId,
        title: "Class 12 Physics: Electrostatics Quick Practice",
        class_level: "Class 12",
        subject: "Physics",
        topic: "Electrostatics & Gauss Law",
        question_type: "mixed",
        difficulty: "medium",
        total_marks: 6,
        generator_source: "smart_template",
        created_at: new Date(Date.now() - 86400000 * 1).toISOString(),
        questions: [
          {
            id: "q1",
            question_type: "mcq",
            prompt: "What is the SI unit of electric flux (Φ)?",
            marks: 1,
            options: ["N·m²/C", "N/C", "J/C", "C/m²"],
            correct_option_index: 0,
            answer_key: "Option A: N·m²/C",
            explanation: "Electric flux Φ = E·A cosθ. Unit of E is N/C and unit of area A is m², so Φ = N·m²/C.",
          },
          {
            id: "q2",
            question_type: "mcq",
            prompt: "If the net charge inside a closed Gaussian surface is zero, what is the total outward flux?",
            marks: 1,
            options: ["Infinite", "Zero", "Constant positive", "Independent of charge"],
            correct_option_index: 1,
            answer_key: "Option B: Zero",
            explanation: "According to Gauss's Law, Φ = q_in / ε₀. If q_in = 0, then flux = 0.",
          },
          {
            id: "q3",
            question_type: "short_answer",
            prompt: "Write Gauss's Law mathematically and explain what type of Gaussian surface should be chosen.",
            marks: 4,
            options: [],
            correct_option_index: null,
            answer_key: "∮ E · dA = q_enclosed / ε₀. The surface must be closed and match the charge symmetry (sphere or cylinder).",
            explanation: "Choosing a symmetric closed surface keeps E parallel or perpendicular to the area vector, making integration simple.",
          },
        ],
      },
    ],
  };
}

function readDemoStore(): DemoStoreState {
  try {
    const raw = window.localStorage.getItem(DEMO_STORE_KEY);
    if (!raw) {
      const seed = createSeedStore();
      writeDemoStore(seed);
      return seed;
    }
    const parsed = JSON.parse(raw) as Partial<DemoStoreState>;
    if (!parsed || !parsed.batchesByInstitute || !parsed.studentsByInstitute) {
      const seed = createSeedStore();
      writeDemoStore(seed);
      return seed;
    }
    const seed = createSeedStore();
    return {
      staffByInstitute: parsed.staffByInstitute ?? seed.staffByInstitute,
      batchesByInstitute: parsed.batchesByInstitute,
      studentsByInstitute: parsed.studentsByInstitute,
      attendance: parsed.attendance ?? seed.attendance,
      tests: parsed.tests ?? seed.tests,
      materials: parsed.materials ?? seed.materials,
      feeSettingsByInstitute: parsed.feeSettingsByInstitute ?? seed.feeSettingsByInstitute,
      fees: parsed.fees ?? seed.fees,
      aiPapers: parsed.aiPapers ?? seed.aiPapers,
    };
  } catch {
    return createSeedStore();
  }
}

function writeDemoStore(state: DemoStoreState): void {
  try {
    window.localStorage.setItem(DEMO_STORE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in restricted browsers.
  }
}

export function resetDemoStore(): void {
  writeDemoStore(createSeedStore());
}

export function buildDemoProfile(role: DemoModeRole): {
  me: MeResponse;
  initialInstituteId: string | null;
} {
  if (role === "owner") {
    return {
      me: {
        user: { id: "demo-owner-1", email: "owner.demo@coachingdesk.in" },
        memberships: [
          {
            institute_id: DEMO_APEX_INSTITUTE_ID,
            institute_name: "Apex Coaching Classes",
            institute_slug: "apex-coaching-classes",
            role: "owner",
          },
          {
            institute_id: DEMO_SANKALP_INSTITUTE_ID,
            institute_name: "Sankalp Science Academy",
            institute_slug: "sankalp-science-academy",
            role: "faculty",
          },
        ],
      },
      initialInstituteId: DEMO_APEX_INSTITUTE_ID,
    };
  }

  if (role === "teacher") {
    return {
      me: {
        user: { id: "demo-teacher-1", email: "teacher.demo@coachingdesk.in" },
        memberships: [
          {
            institute_id: DEMO_APEX_INSTITUTE_ID,
            institute_name: "Apex Coaching Classes",
            institute_slug: "apex-coaching-classes",
            role: "faculty",
          },
          {
            institute_id: DEMO_SANKALP_INSTITUTE_ID,
            institute_name: "Sankalp Science Academy",
            institute_slug: "sankalp-science-academy",
            role: "faculty",
          },
        ],
      },
      initialInstituteId: DEMO_APEX_INSTITUTE_ID,
    };
  }

  return {
    me: {
      user: { id: "demo-student-1", email: "Aarav Sharma (+91 98765 43210)" },
      memberships: [],
    },
    initialInstituteId: null,
  };
}

export function demoListStaff(instituteId: string): StaffMemberItem[] {
  const store = readDemoStore();
  return store.staffByInstitute[instituteId] ?? [];
}

export function demoCreateStaff(instituteId: string, payload: CreateStaffPayload): StaffMemberItem {
  const store = readDemoStore();
  const list = store.staffByInstitute[instituteId] ?? [];
  const email = payload.email.trim().toLowerCase();
  if (list.some((m) => m.email.toLowerCase() === email)) {
    throw new Error("A teacher with this email has already been added.");
  }
  const phone = payload.phone?.trim() ? normalizeDemoPhone(payload.phone) : "";
  const created: StaffMemberItem = {
    id: makeId("demo-staff"),
    user_id: null,
    full_name: payload.full_name.trim(),
    email,
    phone_e164: phone,
    role: payload.role ?? "faculty",
    status: "pending",
  };
  store.staffByInstitute[instituteId] = [...list, created];
  writeDemoStore(store);
  return created;
}

export function demoListBatches(instituteId: string): BatchItem[] {
  const store = readDemoStore();
  const batches = store.batchesByInstitute[instituteId] ?? [];
  const students = store.studentsByInstitute[instituteId] ?? [];
  return batches.map((b) => ({
    ...b,
    student_count: students.filter((s) => s.batch_ids.includes(b.id)).length,
  }));
}

export function demoCreateBatch(instituteId: string, payload: CreateBatchPayload): BatchItem {
  const store = readDemoStore();
  const list = store.batchesByInstitute[instituteId] ?? [];
  const created: BatchItem = {
    id: makeId("demo-batch"),
    institute_id: instituteId,
    name: payload.name.trim(),
    subject: payload.subject.trim(),
    schedule_text: payload.schedule_text.trim(),
    teacher_user_id: payload.teacher_user_id ?? null,
    teacher_name: (payload.teacher_name ?? "").trim(),
    student_count: 0,
  };
  store.batchesByInstitute[instituteId] = [...list, created];
  writeDemoStore(store);
  return created;
}

export function demoAssignBatchTeacher(
  instituteId: string,
  batchId: string,
  teacherUserId: string | null,
  teacherName: string,
): BatchItem {
  const store = readDemoStore();
  const list = store.batchesByInstitute[instituteId] ?? [];
  const updated = list.map((b) =>
    b.id === batchId
      ? { ...b, teacher_user_id: teacherUserId, teacher_name: teacherName.trim() }
      : b,
  );
  store.batchesByInstitute[instituteId] = updated;
  writeDemoStore(store);
  const found = updated.find((b) => b.id === batchId);
  if (!found) {
    throw new Error("Batch not found.");
  }
  return found;
}

export function demoListStudents(instituteId: string): StudentItem[] {
  const store = readDemoStore();
  return store.studentsByInstitute[instituteId] ?? [];
}

export function demoCreateStudent(
  instituteId: string,
  payload: CreateStudentPayload,
): StudentItem {
  const store = readDemoStore();
  const list = store.studentsByInstitute[instituteId] ?? [];
  const phone = normalizeDemoPhone(payload.phone);
  if (list.some((s) => s.phone_e164 === phone)) {
    throw new Error("A student with this mobile number is already registered.");
  }
  const parentPhone = payload.parent_phone?.trim()
    ? normalizeDemoPhone(payload.parent_phone)
    : "";
  const created: StudentItem = {
    id: makeId("demo-stu"),
    institute_id: instituteId,
    full_name: payload.full_name.trim(),
    phone_e164: phone,
    parent_name: (payload.parent_name ?? "").trim(),
    parent_phone_e164: parentPhone,
    roll_number: (payload.roll_number ?? "").trim(),
    login_pin: "1008",
    batch_ids: payload.batch_id ? [payload.batch_id] : [],
  };
  store.studentsByInstitute[instituteId] = [...list, created];
  writeDemoStore(store);
  return created;
}

export function demoEnrollStudent(
  instituteId: string,
  batchId: string,
  studentId: string,
): void {
  const store = readDemoStore();
  const list = store.studentsByInstitute[instituteId] ?? [];
  store.studentsByInstitute[instituteId] = list.map((s) => {
    if (s.id !== studentId) {
      return s;
    }
    if (s.batch_ids.includes(batchId)) {
      return s;
    }
    return { ...s, batch_ids: [...s.batch_ids, batchId] };
  });
  writeDemoStore(store);
}

export function demoGetBatchAttendance(
  instituteId: string,
  batchId: string,
  dateStr: string,
): BatchAttendanceResponse {
  const store = readDemoStore();
  const students = (store.studentsByInstitute[instituteId] ?? []).filter((s) =>
    s.batch_ids.includes(batchId),
  );
  const statusMap = new Map<string, AttendanceStatus>();
  for (const row of store.attendance) {
    if (row.batch_id === batchId && row.attendance_date === dateStr) {
      statusMap.set(row.student_id, row.status);
    }
  }
  const entries: AttendanceEntryItem[] = students.map((s) => ({
    student_id: s.id,
    full_name: s.full_name,
    roll_number: s.roll_number,
    phone_e164: s.phone_e164,
    parent_name: s.parent_name,
    parent_phone_e164: s.parent_phone_e164,
    status: statusMap.get(s.id) ?? "present",
  }));
  return { batch_id: batchId, attendance_date: dateStr, entries };
}

export function demoSaveBatchAttendance(
  instituteId: string,
  batchId: string,
  payload: SaveAttendancePayload,
): BatchAttendanceResponse {
  const store = readDemoStore();
  const remaining = store.attendance.filter(
    (r) => !(r.batch_id === batchId && r.attendance_date === payload.attendance_date),
  );
  const nextRows: DemoAttendanceRow[] = payload.entries.map((entry) => ({
    batch_id: batchId,
    student_id: entry.student_id,
    attendance_date: payload.attendance_date,
    status: entry.status,
  }));
  store.attendance = [...remaining, ...nextRows];
  writeDemoStore(store);
  return demoGetBatchAttendance(instituteId, batchId, payload.attendance_date);
}

export function demoListBatchTests(batchId: string): TestItem[] {
  const store = readDemoStore();
  return store.tests
    .filter((t) => t.batch_id === batchId)
    .sort((a, b) => b.test_date.localeCompare(a.test_date));
}

export function demoCreateBatchTest(
  instituteId: string,
  batchId: string,
  payload: CreateTestPayload,
): TestItem {
  const store = readDemoStore();
  const students = store.studentsByInstitute[instituteId] ?? [];
  const byId = new Map(students.map((s) => [s.id, s]));
  const created: TestItem = {
    id: makeId("demo-test"),
    batch_id: batchId,
    title: payload.title.trim(),
    test_date: payload.test_date,
    max_marks: payload.max_marks,
    marks: payload.entries.map((e) => {
      const stu = byId.get(e.student_id);
      return {
        student_id: e.student_id,
        student_name: stu?.full_name ?? "Student",
        roll_number: stu?.roll_number ?? "",
        marks_obtained: e.marks_obtained,
        remarks: (e.remarks ?? "").trim(),
      };
    }),
  };
  store.tests = [created, ...store.tests];
  writeDemoStore(store);
  return created;
}

export function demoListBatchMaterials(batchId: string): StudyMaterialItem[] {
  const store = readDemoStore();
  return store.materials
    .filter((m) => m.batch_id === batchId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function demoCreateBatchMaterial(
  batchId: string,
  payload: CreateMaterialPayload,
): StudyMaterialItem {
  const store = readDemoStore();
  const created: StudyMaterialItem = {
    id: makeId("demo-mat"),
    batch_id: batchId,
    title: payload.title.trim(),
    material_type: payload.material_type,
    description: payload.description.trim(),
    resource_url: payload.resource_url.trim(),
    created_at: new Date().toISOString(),
  };
  store.materials = [created, ...store.materials];
  writeDemoStore(store);
  return created;
}

export function demoDeleteMaterial(materialId: string): void {
  const store = readDemoStore();
  store.materials = store.materials.filter((m) => m.id !== materialId);
  writeDemoStore(store);
}

export function demoGetStudentOverview(): StudentOverviewResponse {
  const store = readDemoStore();
  const allStudents = Object.values(store.studentsByInstitute).flat();
  const matchedStudents = allStudents.filter((s) => s.phone_e164 === DEMO_STUDENT_PHONE);

  if (matchedStudents.length === 0) {
    return {
      student_name: "Aarav Sharma",
      phone_e164: DEMO_STUDENT_PHONE,
      attendance_summary: {
        total_classes: 0,
        present_count: 0,
        late_count: 0,
        absent_count: 0,
        percentage: 0,
      },
      batches: [],
      marks: [],
      materials: [],
      fees: [],
      practice_papers: [],
    };
  }

  const studentIds = new Set(matchedStudents.map((s) => s.id));
  const enrolledBatchIds = new Set(matchedStudents.flatMap((s) => s.batch_ids));
  const instituteNames: Record<string, string> = {
    [DEMO_APEX_INSTITUTE_ID]: "Apex Coaching Classes",
    [DEMO_SANKALP_INSTITUTE_ID]: "Sankalp Science Academy",
  };

  const allBatches = Object.values(store.batchesByInstitute).flat();
  const batches = allBatches
    .filter((b) => enrolledBatchIds.has(b.id))
    .map((b) => ({
      id: b.id,
      institute_name: instituteNames[b.institute_id] ?? "Coaching Institute",
      name: b.name,
      subject: b.subject,
      schedule_text: b.schedule_text,
      teacher_name: b.teacher_name,
    }));
  const batchNameMap = new Map(batches.map((b) => [b.id, b.name]));

  const attRows = store.attendance.filter((r) => studentIds.has(r.student_id));
  const total_classes = attRows.length;
  const present_count = attRows.filter((r) => r.status === "present").length;
  const late_count = attRows.filter((r) => r.status === "late").length;
  const absent_count = attRows.filter((r) => r.status === "absent").length;
  const percentage =
    total_classes > 0 ? Math.round(((present_count + late_count) / total_classes) * 100) : 0;

  const marks = store.tests
    .flatMap((test) => {
      const entry = test.marks.find((m) => studentIds.has(m.student_id));
      if (!entry) {
        return [];
      }
      const pct = test.max_marks > 0 ? Math.round((entry.marks_obtained / test.max_marks) * 100) : 0;
      return [
        {
          test_id: test.id,
          batch_id: test.batch_id,
          batch_name: batchNameMap.get(test.batch_id) ?? "",
          title: test.title,
          test_date: test.test_date,
          marks_obtained: entry.marks_obtained,
          max_marks: test.max_marks,
          percentage: pct,
          remarks: entry.remarks,
        },
      ];
    })
    .sort((a, b) => b.test_date.localeCompare(a.test_date));

  const materials = store.materials
    .filter((m) => enrolledBatchIds.has(m.batch_id))
    .map((m) => ({
      id: m.id,
      batch_id: m.batch_id,
      batch_name: batchNameMap.get(m.batch_id) ?? "",
      title: m.title,
      material_type: m.material_type,
      description: m.description,
      resource_url: m.resource_url,
      created_at: m.created_at,
    }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  const fees = store.fees
    .filter((f) => studentIds.has(f.student_id))
    .map((f) => {
      const instName = instituteNames[f.institute_id] ?? "Coaching Institute";
      const setting = store.feeSettingsByInstitute[f.institute_id];
      return {
        id: f.id,
        institute_id: f.institute_id,
        institute_name: instName,
        upi_id: setting?.upi_id ?? "",
        upi_payee_name: setting?.upi_payee_name || instName,
        upi_qr_image_url: setting?.upi_qr_image_url ?? "",
        fee_label: f.fee_label,
        billing_month: f.billing_month,
        amount: f.amount,
        due_date: f.due_date,
        status: f.status,
        paid_at: f.paid_at,
        payment_mode: f.payment_mode,
        receipt_number: f.receipt_number,
        utr_number: f.utr_number,
        payment_proof_url: f.payment_proof_url,
        proof_submitted_at: f.proof_submitted_at,
        notes: f.notes,
      };
    })
    .sort((a, b) => (a.status === b.status ? b.due_date.localeCompare(a.due_date) : a.status === "pending" ? -1 : 1));

  const practice_papers = store.aiPapers
    .filter((p) => enrolledBatchIds.has(p.batch_id))
    .map((p) => ({
      ...p,
      batch_name: batchNameMap.get(p.batch_id) ?? "",
    }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  return {
    student_name: matchedStudents[0].full_name,
    phone_e164: matchedStudents[0].phone_e164,
    attendance_summary: {
      total_classes,
      present_count,
      late_count,
      absent_count,
      percentage,
    },
    batches,
    marks,
    materials,
    fees,
    practice_papers,
  };
}

export function demoListFees(instituteId: string): FeesListResponse {
  const store = readDemoStore();
  const settings: FeeSettingsItem = store.feeSettingsByInstitute[instituteId] ?? {
    institute_id: instituteId,
    upi_id: "",
    upi_payee_name: "Coaching Institute",
    upi_qr_image_url: "",
    default_monthly_fee: 0,
  };
  const fees = store.fees
    .filter((f) => f.institute_id === instituteId)
    .sort((a, b) => (a.status === b.status ? b.due_date.localeCompare(a.due_date) : a.status === "pending" ? -1 : 1));

  const total_collected = fees.filter((f) => f.status === "paid").reduce((acc, f) => acc + f.amount, 0);
  const total_pending = fees.filter((f) => f.status !== "paid").reduce((acc, f) => acc + f.amount, 0);
  const paid_count = fees.filter((f) => f.status === "paid").length;
  const pending_count = fees.filter((f) => f.status === "pending").length;
  const verification_pending_count = fees.filter((f) => f.status === "verification_pending").length;

  return {
    settings,
    summary: { total_collected, total_pending, paid_count, pending_count, verification_pending_count },
    fees,
  };
}

export function demoSaveFeeSettings(
  instituteId: string,
  payload: UpdateFeeSettingsPayload,
): FeeSettingsItem {
  const store = readDemoStore();
  const upi = payload.upi_id.trim();
  if (upi && !/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/.test(upi)) {
    throw new Error("Please enter a valid UPI ID (e.g. apexcoaching@upi or 9876543210@ybl).");
  }
  const updated: FeeSettingsItem = {
    institute_id: instituteId,
    upi_id: upi,
    upi_payee_name: payload.upi_payee_name.trim(),
    upi_qr_image_url: (payload.upi_qr_image_url ?? "").trim(),
    default_monthly_fee: payload.default_monthly_fee,
  };
  store.feeSettingsByInstitute[instituteId] = updated;
  writeDemoStore(store);
  return updated;
}

export function demoCreateFee(instituteId: string, payload: CreateFeePayload): StudentFeeItem {
  const store = readDemoStore();
  const stu = (store.studentsByInstitute[instituteId] ?? []).find((s) => s.id === payload.student_id);
  if (!stu) {
    throw new Error("Student not found.");
  }
  const isPaid = payload.status === "paid";
  const nowIso = new Date().toISOString();
  const created: StudentFeeItem = {
    id: makeId("demo-fee"),
    institute_id: instituteId,
    student_id: stu.id,
    student_name: stu.full_name,
    roll_number: stu.roll_number,
    phone_e164: stu.phone_e164,
    parent_name: stu.parent_name,
    parent_phone_e164: stu.parent_phone_e164,
    fee_label: payload.fee_label.trim(),
    billing_month: payload.billing_month.trim(),
    amount: payload.amount,
    due_date: payload.due_date,
    status: isPaid ? "paid" : "pending",
    paid_at: isPaid ? nowIso : null,
    payment_mode: isPaid ? (payload.payment_mode || "upi") : "",
    receipt_number: isPaid ? `RCP-${nowIso.slice(0, 7).replace("-", "")}-${Math.random().toString(36).slice(2, 8).toUpperCase()}` : "",
    utr_number: "",
    payment_proof_url: "",
    proof_submitted_at: null,
    notes: (payload.notes ?? "").trim(),
    created_at: nowIso,
  };
  store.fees = [created, ...store.fees];
  writeDemoStore(store);
  return created;
}

export function demoCreateBulkBatchFees(
  instituteId: string,
  payload: CreateBulkBatchFeePayload,
): { created_count: number; fees: StudentFeeItem[] } {
  const store = readDemoStore();
  const students = (store.studentsByInstitute[instituteId] ?? []).filter((s) =>
    s.batch_ids.includes(payload.batch_id),
  );
  const nowIso = new Date().toISOString();
  const created: StudentFeeItem[] = students.map((stu) => ({
    id: makeId("demo-fee"),
    institute_id: instituteId,
    student_id: stu.id,
    student_name: stu.full_name,
    roll_number: stu.roll_number,
    phone_e164: stu.phone_e164,
    parent_name: stu.parent_name,
    parent_phone_e164: stu.parent_phone_e164,
    fee_label: payload.fee_label.trim(),
    billing_month: payload.billing_month.trim(),
    amount: payload.amount,
    due_date: payload.due_date,
    status: "pending",
    paid_at: null,
    payment_mode: "",
    receipt_number: "",
    utr_number: "",
    payment_proof_url: "",
    proof_submitted_at: null,
    notes: (payload.notes ?? "").trim(),
    created_at: nowIso,
  }));
  store.fees = [...created, ...store.fees];
  writeDemoStore(store);
  return { created_count: created.length, fees: created };
}

export function demoUpdateFeeStatus(
  instituteId: string,
  feeId: string,
  status: FeeStatus,
  paymentMode: PaymentMode,
): StudentFeeItem {
  const store = readDemoStore();
  const nowIso = new Date().toISOString();
  let updatedItem: StudentFeeItem | null = null;
  store.fees = store.fees.map((f) => {
    if (f.id !== feeId || f.institute_id !== instituteId) {
      return f;
    }
    if (status === "paid") {
      updatedItem = {
        ...f,
        status: "paid",
        paid_at: f.paid_at ?? nowIso,
        payment_mode: paymentMode || f.payment_mode || "upi",
        receipt_number:
          f.receipt_number ||
          `RCP-${nowIso.slice(0, 7).replace("-", "")}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      };
    } else {
      updatedItem = {
        ...f,
        status: "pending",
        paid_at: null,
        payment_mode: "",
        receipt_number: "",
      };
    }
    return updatedItem;
  });
  if (!updatedItem) {
    throw new Error("Fee record not found.");
  }
  writeDemoStore(store);
  return updatedItem;
}

export function demoGenerateAiPaper(payload: GeneratePaperPayload): GeneratedPaperItem {
  const { class_level, subject, topic, num_questions, question_type, difficulty } = payload;
  const diffLabel =
    difficulty === "easy" ? "Foundation" : difficulty === "exam_level" ? "Exam Level" : "Standard";
  const count = Math.max(1, Math.min(25, num_questions));

  const pickType = (idx: number): "mcq" | "short_answer" | "long_answer" => {
    if (question_type !== "mixed") {
      return question_type;
    }
    const cycle = ["mcq", "mcq", "short_answer", "mcq", "long_answer"] as const;
    return cycle[(idx - 1) % cycle.length];
  };

  const questions: PracticeQuestionItem[] = [];
  for (let i = 1; i <= count; i += 1) {
    const qType = pickType(i);
    if (qType === "mcq") {
      const bank = [
        {
          prompt: `[${class_level} • ${subject}] Choose the correct statement based on the core concept of ${topic} (Q${i}):`,
          options: [
            `${topic} follows the standard law along with boundary conditions`,
            `${topic} does not require units`,
            `${topic} only works at zero temperature`,
            "None of the above",
          ],
          correct: 0,
          exp: `The core principle of ${topic} follows conservation laws and SI units in every valid system.`,
        },
        {
          prompt: `[${class_level} • ${subject}] If the main parameter in ${topic} is doubled (Q${i}), what happens to the output?`,
          options: [
            "Output becomes half",
            "Output doubles according to the direct relationship",
            "Always becomes zero",
            "No change",
          ],
          correct: 1,
          exp: `Due to the direct proportionality relationship, the output of ${topic} also doubles.`,
        },
        {
          prompt: `[${class_level} • ${subject}] What is the first step when solving a ${diffLabel} numerical on ${topic} (Q${i})?`,
          options: [
            "Guessing without a formula",
            "Noting down given values, SI units, and the applicable law",
            "Skipping the graph",
            "Ignoring sign conventions",
          ],
          correct: 1,
          exp: "Writing down given data and SI units prevents silly mistakes and helps earn step marks.",
        },
      ];
      const item = bank[(i - 1) % bank.length];
      questions.push({
        id: `q${i}`,
        question_type: "mcq",
        prompt: item.prompt,
        marks: 1,
        options: item.options,
        correct_option_index: item.correct,
        answer_key: `Option ${String.fromCharCode(65 + item.correct)}: ${item.options[item.correct]}`,
        explanation: item.exp,
      });
    } else if (qType === "short_answer") {
      questions.push({
        id: `q${i}`,
        question_type: "short_answer",
        prompt: `(Q${i}) Briefly define ${topic} (${class_level} ${subject}) and write one exam-style example.`,
        marks: 3,
        options: [],
        correct_option_index: null,
        answer_key: `${topic} is a core ${subject} concept. Full 3 marks are awarded for stating the definition, key formula, and one solved example.`,
        explanation: "Marking Scheme: 1M Definition + 1M Formula/Rule + 1M Example.",
      });
    } else {
      questions.push({
        id: `q${i}`,
        question_type: "long_answer",
        prompt: `(Q${i}) Write the step-by-step derivation or detailed explanation of ${topic} (${class_level} ${subject}) with a solved application case.`,
        marks: 5,
        options: [],
        correct_option_index: null,
        answer_key: `Step 1: Diagram and assumptions. Step 2: Apply the main law of ${topic} to derive the equation. Step 3: Special cases and a solved numerical.`,
        explanation: "5-Mark Rubric: Diagram (1M), Derivation steps (2M), Special case (1M), Application (1M).",
      });
    }
  }

  return {
    title: `${class_level} ${subject}: ${topic} (${diffLabel} Practice Paper)`,
    class_level: class_level.trim(),
    subject: subject.trim(),
    topic: topic.trim(),
    question_type,
    difficulty,
    total_marks: questions.reduce((acc, q) => acc + q.marks, 0),
    generator_source: "smart_template",
    questions,
  };
}

export function demoListBatchAiPapers(batchId: string): PublishedPaperItem[] {
  const store = readDemoStore();
  return store.aiPapers
    .filter((p) => p.batch_id === batchId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function demoPublishBatchAiPaper(
  batchId: string,
  payload: GeneratedPaperItem & {
    paper_mode?: "practice" | "exam";
    scheduled_start_at?: string | null;
    scheduled_end_at?: string | null;
  },
): PublishedPaperItem {
  const store = readDemoStore();
  const created: PublishedPaperItem = {
    ...payload,
    id: makeId("demo-paper"),
    batch_id: batchId,
    paper_mode: payload.paper_mode ?? "practice",
    answer_key_released: false,
    scheduled_start_at: payload.scheduled_start_at ?? null,
    scheduled_end_at: payload.scheduled_end_at ?? null,
    total_marks: payload.questions.reduce((acc, q) => acc + q.marks, 0),
    created_at: new Date().toISOString(),
  };
  store.aiPapers = [created, ...store.aiPapers];
  writeDemoStore(store);
  return created;
}

export function demoDeleteAiPaper(paperId: string): void {
  const store = readDemoStore();
  store.aiPapers = store.aiPapers.filter((p) => p.id !== paperId);
  writeDemoStore(store);
}
