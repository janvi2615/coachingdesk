/**
 * WhatsApp deep-link builders for absentee alerts and staff/student login invites.
 */

export function buildWhatsAppUrl(phoneE164: string, message: string): string {
  const digits = phoneE164.replace(/\D/g, "");
  const encoded = encodeURIComponent(message);
  if (digits.length >= 10) {
    const normalized = digits.length === 10 ? `91${digits}` : digits;
    return `https://wa.me/${normalized}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}

export function buildAbsenteeAlertMessage(params: {
  studentName: string;
  batchName: string;
  date: string;
  instituteName: string;
}): string {
  return (
    `Namaste! Aapke ward ${params.studentName} aaj (${params.date}) ${params.batchName} ` +
    `ki class mein absent rahe hain. Kripya dhyaan dein. - ${params.instituteName}`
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
    `Namaste ${params.studentName}! ${params.instituteName} ne aapko CoachingDesk Student Portal par add kiya hai.\n\n` +
    `1-Click Direct Login Link:\n` +
    `${loginLink}\n\n` +
    `Ya ${baseUrl} par "Student / Parent" tab mein login karein:\n` +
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
      `Namaste ${params.teacherName}! ${params.instituteName} ne aapko CoachingDesk par Teacher ke roop mein add kiya hai.`,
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
      lines.push(`Ya "Owner / Teacher" tab mein Mobile + 4-Digit PIN se turant login karein:`);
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
    `Namaste ${params.teacherName}! ${params.instituteName} ne aapko CoachingDesk par Teacher ke roop mein invite kiya hai.\n\n` +
    `Account activate karne ke liye direct Sign Up link kholein aur apna password set karein (${params.email}):\n` +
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
  const query = new URLSearchParams({ pay_fee: feeId });
  return `${baseUrl}/?${query.toString()}`;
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
    `Namaste ${greetingName} ji! ${params.instituteName} se fee reminder:\n` +
    `Student: ${params.studentName}\n` +
    `Fee: ${params.feeLabel}\n` +
    `Pending Amount: ${amountText}\n` +
    `Due Date: ${params.dueDate}`;

  const upiLine = (params.upiId ?? "").trim() ? `\nUPI ID: ${(params.upiId ?? "").trim()}` : "";
  return (
    `${baseLine}\n\n` +
    `UPI QR Code scan karne, Pay karne aur UTR/Screenshot submit karne ke liye is link par click karein:\n` +
    `${cleanPaymentUrl}${upiLine}\n\n` +
    `Dhanyavaad!`
  );
}

export function buildFeeReceiptMessage(params: {
  parentName: string;
  studentName: string;
  feeLabel: string;
  amount: number;
  paidDate: string;
  paymentMode: string;
  receiptNumber: string;
  instituteName: string;
}): string {
  const greetingName = (params.parentName ?? "").trim() || "Parent";
  const amountText = `₹${params.amount.toLocaleString("en-IN")}`;
  const modeLabel = (params.paymentMode || "upi").toUpperCase();
  return (
    `Namaste ${greetingName} ji! ${params.instituteName} se aapki Fee Receipt:\n\n` +
    `Receipt No: ${params.receiptNumber || "PAID"}\n` +
    `Student: ${params.studentName}\n` +
    `Details: ${params.feeLabel}\n` +
    `Amount Paid: ${amountText}\n` +
    `Paid Date: ${params.paidDate}\n` +
    `Payment Mode: ${modeLabel}\n` +
    `Status: PAID ✅\n\n` +
    `Dhanyavaad!`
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
    `Namaste! ${params.instituteName || "CoachingDesk"} se Test Result Update:\n\n` +
    `Student: ${params.studentName}\n` +
    `Test: ${params.testTitle}${subjectLine}\n` +
    `Batch: ${params.batchName}\n` +
    `Date: ${params.testDate}\n` +
    `Score: ${params.marksObtained}/${params.maxMarks} (${params.percentage}%)${remarkLine}\n\n` +
    `CoachingDesk Student Portal`
  );
}
