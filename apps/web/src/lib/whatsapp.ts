/**
 * WhatsApp deep-link builders for absentee alerts and staff/student login invites.
 */

export function sanitizeWhatsAppPhone(phone: string): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length === 10) {
    return `91${digits}`;
  }
  if (digits.length > 10) {
    return digits;
  }
  return "";
}

export function buildWhatsAppUrl(phoneE164: string, message: string): string {
  const normalized = sanitizeWhatsAppPhone(phoneE164);
  const encoded = encodeURIComponent(message);
  if (normalized) {
    return `https://wa.me/${normalized}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}

export function buildAbsentParentAlertMessage(params: {
  studentName: string;
  date: string;
  batchName: string;
  instituteName: string;
}): string {
  const inst = (params.instituteName ?? "").trim() || "CoachingDesk";
  const batch = (params.batchName ?? "").trim() || "Class";
  return `Namaste, ${params.studentName} is marked ABSENT today (${params.date}) in ${batch} at ${inst}. Please inform if on leave.`;
}

export function buildAbsenteeAlertMessage(params: {
  studentName: string;
  batchName: string;
  date: string;
  instituteName: string;
}): string {
  return (
    `Hello, this is a gentle update from ${params.instituteName}. ` +
    `${params.studentName} was marked absent for the ${params.batchName} class on ${params.date}. ` +
    `Please let us know if everything is okay.`
  );
}

export function normalizeShareAppUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return "https://coachingdesk.in";
  }
  if (/^https:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (/^http:\/\//i.test(trimmed)) {
    const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(trimmed);
    return isLocal ? trimmed : trimmed.replace(/^http:\/\//i, "https://");
  }
  return `https://${trimmed}`;
}

export function buildStudentLoginUrl(params: {
  appUrl: string;
  phoneE164: string;
  loginPin: string;
}): string {
  const baseUrl = normalizeShareAppUrl(params.appUrl);
  const cleanPhone = /^\+91\d{10}$/.test(params.phoneE164)
    ? params.phoneE164.slice(3)
    : params.phoneE164;
  const query = new URLSearchParams({
    role: "student",
    phone: cleanPhone,
    pin: params.loginPin,
  });
  return `${baseUrl}/?${query.toString()}`;
}

export function buildStudentInviteMessage(params: {
  studentName: string;
  phoneE164: string;
  loginPin: string;
  instituteName: string;
  appUrl: string;
}): string {
  const loginLink = buildStudentLoginUrl({
    appUrl: params.appUrl,
    phoneE164: params.phoneE164,
    loginPin: params.loginPin,
  });
  const baseUrl = normalizeShareAppUrl(params.appUrl);
  return (
    `Hello ${params.studentName}! Welcome to ${params.instituteName} on CoachingDesk.\n\n` +
    `You can check attendance, test marks, study notes, and fee receipts anytime using your 1-click login link:\n` +
    `${loginLink}\n\n` +
    `Or open ${baseUrl}, select the "Student / Parent" tab, and sign in with:\n` +
    `Mobile Number: ${params.phoneE164}\n` +
    `4-Digit PIN: ${params.loginPin}`
  );
}

export function buildTeacherInviteUrl(params: {
  appUrl: string;
  email: string;
  instituteId: string;
}): string {
  const baseUrl = normalizeShareAppUrl(params.appUrl);
  const query = new URLSearchParams({
    inviteEmail: params.email.trim().toLowerCase(),
    instituteId: params.instituteId,
  });
  return `${baseUrl}/signup?${query.toString()}`;
}

export function buildTeacherDirectLoginUrl(params: {
  appUrl: string;
  phoneE164?: string;
  loginPin?: string;
}): string {
  const baseUrl = normalizeShareAppUrl(params.appUrl);
  if (params.phoneE164 && params.loginPin) {
    const cleanPhone = /^\+91\d{10}$/.test(params.phoneE164)
      ? params.phoneE164.slice(3)
      : params.phoneE164;
    const query = new URLSearchParams({
      role: "staff",
      phone: cleanPhone,
      pin: params.loginPin,
    });
    return `${baseUrl}/?${query.toString()}`;
  }
  return `${baseUrl}/`;
}

export function buildTeacherInviteMessage(params: {
  teacherName: string;
  email: string;
  instituteName: string;
  instituteId?: string;
  appUrl: string;
  phoneE164?: string;
  loginPin?: string;
  temporaryPassword?: string;
  authReady?: boolean;
}): string {
  const baseUrl = normalizeShareAppUrl(params.appUrl);
  const rootUrl = `${baseUrl}/`;
  const hasDirectCredentials = Boolean(params.authReady || params.loginPin || params.temporaryPassword);

  if (hasDirectCredentials) {
    const lines = [
      `Hello ${params.teacherName}! ${params.instituteName} has added you as a Teacher on CoachingDesk.`,
      ``,
      `Direct Login URL:`,
      rootUrl,
      ``,
    ];
    if (params.authReady && params.temporaryPassword) {
      lines.push(`Email Login: ${params.email}`);
      lines.push(`Temporary Password: ${params.temporaryPassword}`);
    } else if (params.email) {
      lines.push(`Registered Email: ${params.email}`);
    }
    if (params.phoneE164 && params.loginPin) {
      lines.push(``);
      lines.push(`Or visit the "Institute / Teacher" tab and sign in directly using your Mobile Number and 4-Digit PIN:`);
      lines.push(`Mobile Number: ${params.phoneE164}`);
      lines.push(`4-Digit PIN: ${params.loginPin}`);
      lines.push(
        `1-Click Login Link: ${buildTeacherDirectLoginUrl({
          appUrl: params.appUrl,
          phoneE164: params.phoneE164,
          loginPin: params.loginPin,
        })}`,
      );
    }
    return lines.join("\n");
  }

  const inviteLink = params.instituteId
    ? buildTeacherInviteUrl({
        appUrl: params.appUrl,
        email: params.email,
        instituteId: params.instituteId,
      })
    : rootUrl;
  return (
    `Hello ${params.teacherName}! ${params.instituteName} has invited you to join as a Teacher on CoachingDesk.\n\n` +
    `Please open this sign-up link and set your password to activate your account (${params.email}):\n` +
    `${inviteLink}`
  );
}

export function buildUpiPaymentLink(params: {
  upiId: string;
  payeeName: string;
  amount: number;
  note: string;
}): string {
  const pa = encodeURIComponent(params.upiId.trim());
  const pn = encodeURIComponent(params.payeeName.trim() || "CoachingDesk");
  const am = encodeURIComponent(params.amount.toFixed(2));
  const tn = encodeURIComponent(params.note.trim().slice(0, 60));
  return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
}

export function buildFeePaymentUrl(appUrl: string, feeId: string): string {
  const baseUrl = normalizeShareAppUrl(appUrl);
  return `${baseUrl}/pay/${encodeURIComponent(feeId)}`;
}

export function buildFeeReminderMessage(params: {
  parentName: string;
  studentName: string;
  feeLabel: string;
  amount: number;
  dueDate: string;
  instituteName: string;
  upiId: string;
  paymentUrl: string;
}): string {
  const greetingName = (params.parentName ?? "").trim() || "Parent";
  const amountText = `₹${params.amount.toLocaleString("en-IN")}`;
  const cleanPaymentUrl = (params.paymentUrl ?? "").trim();
  const baseLine =
    `Hello ${greetingName}, this is a friendly fee reminder from ${params.instituteName}.\n\n` +
    `Student: ${params.studentName}\n` +
    `Fee Details: ${params.feeLabel}\n` +
    `Amount Due: ${amountText}\n` +
    `Due Date: ${params.dueDate}`;

  const upiLine = (params.upiId ?? "").trim() ? `\nUPI ID: ${(params.upiId ?? "").trim()}` : "";
  return (
    `${baseLine}\n\n` +
    `Please open the link below to scan the UPI QR code, complete your payment, and submit your transaction reference or screenshot:\n` +
    `${cleanPaymentUrl}${upiLine}\n\n` +
    `Thank you!`
  );
}

export function buildFeeReceiptMessage(params: {
  parentName: string;
  studentName: string;
  batchName?: string;
  billingMonth?: string;
  feeLabel: string;
  amount: number;
  paidAmount?: number;
  discountAmount?: number;
  remainingDue?: number;
  paidDate: string;
  paymentMode: string;
  receiptNumber: string;
  instituteName: string;
}): string {
  const greetingName = (params.parentName ?? "").trim() || "Parent";
  const resolvedDiscount = Math.max(0, params.discountAmount ?? 0);
  const resolvedPaid =
    params.paidAmount !== undefined
      ? Math.max(0, params.paidAmount)
      : Math.max(0, params.amount - resolvedDiscount);
  const resolvedRemaining =
    params.remainingDue !== undefined
      ? Math.max(0, params.remainingDue)
      : Math.max(0, params.amount - resolvedDiscount - resolvedPaid);

  const amountText = `₹${resolvedPaid.toLocaleString("en-IN")}`;
  const modeLabel = (params.paymentMode || "upi").toUpperCase();
  const batchLine = params.batchName?.trim() ? `\nBatch: ${params.batchName.trim()}` : "";
  const monthLine = params.billingMonth?.trim() ? `\nMonth: ${params.billingMonth.trim()}` : "";
  const discountLine =
    resolvedDiscount > 0 ? `\nDiscount: ₹${resolvedDiscount.toLocaleString("en-IN")}` : "";
  const balanceLine = `\nBalance Remaining: ₹${resolvedRemaining.toLocaleString("en-IN")}`;
  const statusLabel = resolvedRemaining > 0 ? "PARTIAL PAID" : "PAID";
  return (
    `Hello ${greetingName}, thank you for your fee payment to ${params.instituteName}. Here are your fee receipt details:\n\n` +
    `Receipt No: ${params.receiptNumber || "PAID"}\n` +
    `Student: ${params.studentName}${batchLine}${monthLine}\n` +
    `Fee Details: ${params.feeLabel}\n` +
    `Total Fee: ₹${params.amount.toLocaleString("en-IN")}${discountLine}\n` +
    `Amount Paid: ${amountText}${balanceLine}\n` +
    `Payment Mode: ${modeLabel}\n` +
    `Date: ${params.paidDate}\n` +
    `Status: ${statusLabel}\n\n` +
    `Thank you!`
  );
}

export function buildStudentFullDueSummaryMessage(params: {
  parentName: string;
  studentName: string;
  batchName?: string;
  totalPaid: number;
  totalDiscount: number;
  totalBalanceDue: number;
  pendingItems: Array<{ label: string; remainingDue: number; dueDate?: string }>;
  instituteName: string;
}): string {
  const greetingName = (params.parentName ?? "").trim() || "Parent";
  const batchLine = params.batchName?.trim() ? ` (${params.batchName.trim()})` : "";
  const itemLines =
    params.pendingItems.length > 0
      ? params.pendingItems
          .map(
            (item, idx) =>
              `${idx + 1}. ${item.label}: ₹${item.remainingDue.toLocaleString("en-IN")}${
                item.dueDate ? ` (Due: ${item.dueDate})` : ""
              }`,
          )
          .join("\n")
      : "No pending fee items.";
  const discountLine =
    params.totalDiscount > 0
      ? `\nTotal Discount: ₹${params.totalDiscount.toLocaleString("en-IN")}`
      : "";
  return (
    `Hello ${greetingName}, here is the Fee Passbook Summary from ${params.instituteName}.\n\n` +
    `Student: ${params.studentName}${batchLine}\n` +
    `Total Paid: ₹${params.totalPaid.toLocaleString("en-IN")}${discountLine}\n` +
    `Total Balance Due: ₹${params.totalBalanceDue.toLocaleString("en-IN")}\n\n` +
    `Pending Fee Details:\n${itemLines}\n\n` +
    `Please clear the pending balance at your earliest convenience. Thank you!`
  );
}

export function buildNoticeBroadcastMessage(params: {
  instituteName: string;
  categoryLabel: string;
  title: string;
  dateText: string;
  batchName?: string;
  message: string;
}): string {
  const batchLine = params.batchName?.trim() ? `\nBatch: ${params.batchName.trim()}` : "\nBatch: All Batches";
  return (
    `*${params.instituteName || "CoachingDesk"} — ${params.categoryLabel} Notice*\n\n` +
    `*${params.title}*\n` +
    `Date: ${params.dateText}${batchLine}\n\n` +
    `${params.message.trim()}\n\n` +
    `Please take note. Thank you!`
  );
}

export function buildEnquiryFollowUpMessage(params: {
  studentName: string;
  instituteName: string;
  batchName?: string;
  classLevel?: string;
  demoDate?: string | null;
}): string {
  const classPart = params.classLevel?.trim() ? ` (${params.classLevel.trim()})` : "";
  const batchPart = params.batchName?.trim()
    ? ` for our *${params.batchName.trim()}* batch`
    : "";
  const demoPart = params.demoDate?.trim()
    ? `\n\nYour demo class is scheduled for *${params.demoDate.trim()}*.`
    : " Please let us know a convenient time to schedule a demo class or share any questions you may have.";
  return (
    `Hello! Warm greetings from *${params.instituteName || "CoachingDesk"}*.\n\n` +
    `Thank you for enquiring about admission for *${params.studentName}*${classPart}${batchPart}.${demoPart}`
  );
}

export function buildSalarySlipMessage(params: {
  instituteName: string;
  staffName: string;
  monthLabel: string;
  salaryType: "fixed_monthly" | "per_class";
  baseSalary: number;
  presentDays: number;
  absentDays: number;
  halfDays: number;
  paidLeaveDays: number;
  deductionAmount: number;
  advancePaid: number;
  netPayable: number;
  status: "pending" | "paid";
  paidDate?: string | null;
  paymentMode?: string;
}): string {
  const fmt = (n: number) => `₹${n.toLocaleString("en-IN")}`;
  const statusText =
    params.status === "paid"
      ? `PAID${params.paidDate ? ` on ${params.paidDate}` : ""}${params.paymentMode ? ` (${params.paymentMode.toUpperCase()})` : ""}`
      : "PENDING";
  return (
    `*${params.instituteName || "CoachingDesk"} — Salary Slip (${params.monthLabel})*\n\n` +
    `Staff: *${params.staffName}*\n` +
    `Type: ${params.salaryType === "per_class" ? "Per-Class" : "Fixed Monthly"}\n` +
    `Attendance: ${params.presentDays}P / ${params.halfDays}HD / ${params.paidLeaveDays}PL / ${params.absentDays}A\n` +
    `Base Salary: ${fmt(params.baseSalary)}\n` +
    `Absent/Half-Day Deduction: -${fmt(params.deductionAmount)}\n` +
    `Advance Paid: -${fmt(params.advancePaid)}\n` +
    `*Net Payable: ${fmt(params.netPayable)}*\n` +
    `Status: ${statusText}`
  );
}

export function buildTestResultMessage(params: {
  studentName: string;
  testTitle: string;
  subject?: string;
  batchName: string;
  testDate: string;
  marksObtained: number;
  maxMarks: number;
  percentage: number;
  remarks?: string;
  instituteName: string;
}): string {
  const subjectLine = params.subject?.trim() ? `\nSubject: ${params.subject.trim()}` : "";
  const remarkLine = params.remarks?.trim() ? `\nTeacher Remark: ${params.remarks.trim()}` : "";
  return (
    `Hello, here is the test result update from ${params.instituteName || "CoachingDesk"}:\n\n` +
    `Student: ${params.studentName}\n` +
    `Test: ${params.testTitle}${subjectLine}\n` +
    `Batch: ${params.batchName}\n` +
    `Date: ${params.testDate}\n` +
    `Score: ${params.marksObtained}/${params.maxMarks} (${params.percentage}%)${remarkLine}\n\n` +
    `CoachingDesk Student Portal`
  );
}
