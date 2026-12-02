/**
 * Printable A4/A5 Official PDF Fee Receipt generator with green PAID stamp.
 */

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatBillingPeriod(billingMonth?: string, feeLabel?: string): string {
  if (billingMonth && /^\d{4}-\d{2}$/.test(billingMonth)) {
    const [year, month] = billingMonth.split("-");
    const dateObj = new Date(Number(year), Number(month) - 1, 1);
    if (!Number.isNaN(dateObj.getTime())) {
      return dateObj.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
    }
  }
  return feeLabel || "Monthly Tuition Fee";
}

export interface FeeReceiptParams {
  instituteName: string;
  instituteAddress?: string;
  receiptNumber: string;
  studentName: string;
  rollNumber?: string;
  batchOrClass?: string;
  feeLabel: string;
  billingMonth?: string;
  amount: number;
  paidAmount?: number;
  discountAmount?: number;
  remainingDue?: number;
  paymentMode?: string;
  paidAt?: string | null;
  dueDate?: string;
  utrNumber?: string;
}

export function printFeeReceipt(params: FeeReceiptParams): void {
  const {
    instituteName,
    instituteAddress,
    receiptNumber,
    studentName,
    rollNumber,
    batchOrClass,
    feeLabel,
    billingMonth,
    amount,
    paidAmount,
    discountAmount,
    remainingDue,
    paymentMode,
    paidAt,
    dueDate,
    utrNumber,
  } = params;

  const resolvedDiscount = Math.max(0, discountAmount ?? 0);
  const resolvedPaid =
    paidAmount !== undefined ? Math.max(0, paidAmount) : Math.max(0, amount - resolvedDiscount);
  const resolvedRemaining =
    remainingDue !== undefined
      ? Math.max(0, remainingDue)
      : Math.max(0, amount - resolvedDiscount - resolvedPaid);
  const isPartial = resolvedRemaining > 0;

  const win = window.open("", "_blank", "width=820,height=640");
  if (!win) {
    window.print();
    return;
  }

  const resolvedReceiptNo = receiptNumber.trim() || `RCP-${new Date().getFullYear()}-PAID`;
  const paidDateText = (paidAt ? paidAt.slice(0, 10) : dueDate) || new Date().toISOString().slice(0, 10);
  const resolvedMode = (paymentMode || "UPI").toUpperCase();
  const feeMonthText = formatBillingPeriod(billingMonth, feeLabel);

  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Fee Receipt - ${escapeHtml(resolvedReceiptNo)}</title>
  <style>
    @page { size: A5 landscape; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 24px;
      background: #f8fafc;
    }
    .receipt {
      max-width: 720px;
      margin: 0 auto;
      background: #ffffff;
      border: 2px solid #0f172a;
      border-radius: 14px;
      padding: 24px 28px;
      position: relative;
      overflow: hidden;
    }
    .top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2px solid #e2e8f0;
      padding-bottom: 14px;
    }
    .inst-name { font-size: 20px; font-weight: 800; letter-spacing: -0.02em; margin: 0; }
    .inst-addr { font-size: 12px; color: #475569; margin: 4px 0 0; }
    .doc-tag {
      text-align: right;
    }
    .doc-tag .badge {
      display: inline-block;
      background: #0f172a;
      color: #fff;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      padding: 4px 10px;
      border-radius: 999px;
      text-transform: uppercase;
    }
    .doc-tag .rcp {
      margin-top: 6px;
      font-size: 13px;
      font-weight: 700;
      color: #1e293b;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px 20px;
      margin-top: 18px;
      font-size: 13px;
    }
    .field-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; font-weight: 700; }
    .field-val { font-size: 14px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .amount-box {
      margin-top: 20px;
      border: 1.5px solid #cbd5e1;
      border-radius: 10px;
      padding: 14px 18px;
      background: #f8fafc;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
    }
    .amount-title { font-size: 13px; font-weight: 700; color: #334155; }
    .amount-sub { font-size: 12px; color: #64748b; margin-top: 2px; }
    .amount-num { font-size: 24px; font-weight: 900; color: #047857; }
    .bottom {
      margin-top: 22px;
      padding-top: 14px;
      border-top: 1.5px dashed #cbd5e1;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
    }
    .paid-stamp {
      display: inline-block;
      border: 3px solid #059669;
      color: #047857;
      background: #ecfdf5;
      font-size: 16px;
      font-weight: 900;
      letter-spacing: 0.14em;
      padding: 6px 16px;
      border-radius: 8px;
      transform: rotate(-4deg);
      text-transform: uppercase;
    }
    .sig { text-align: right; font-size: 11px; color: #64748b; }
    .sig strong { display: block; color: #0f172a; font-size: 12px; margin-bottom: 2px; }
    @media print {
      body { background: #fff; padding: 0; }
      .receipt { border-width: 1.5px; }
    }
  </style>
</head>
<body>
  <div class="receipt">
    <div class="top">
      <div>
        <h1 class="inst-name">${escapeHtml(instituteName || "CoachingDesk Institute")}</h1>
        ${
          instituteAddress && instituteAddress.trim()
            ? `<p class="inst-addr">${escapeHtml(instituteAddress.trim())}</p>`
            : `<p class="inst-addr">Official Student Fee Payment Receipt</p>`
        }
      </div>
      <div class="doc-tag">
        <span class="badge">Fee Receipt</span>
        <div class="rcp">No: ${escapeHtml(resolvedReceiptNo)}</div>
      </div>
    </div>

    <div class="grid">
      <div>
        <div class="field-label">Student Name</div>
        <div class="field-val">${escapeHtml(studentName)}</div>
      </div>
      <div>
        <div class="field-label">Roll Number</div>
        <div class="field-val">${escapeHtml(rollNumber || "—")}</div>
      </div>
      <div>
        <div class="field-label">Batch / Class</div>
        <div class="field-val">${escapeHtml(batchOrClass || "Enrolled Batch")}</div>
      </div>
      <div>
        <div class="field-label">Fee Month</div>
        <div class="field-val">${escapeHtml(feeMonthText)}</div>
      </div>
      <div>
        <div class="field-label">Payment Mode</div>
        <div class="field-val">${escapeHtml(resolvedMode)}${utrNumber ? ` (UTR: ${escapeHtml(utrNumber)})` : ""}</div>
      </div>
      <div>
        <div class="field-label">Payment Date</div>
        <div class="field-val">${escapeHtml(paidDateText)}</div>
      </div>
    </div>

    <div class="amount-box">
      <div>
        <div class="amount-title">${escapeHtml(feeLabel)}</div>
        <div class="amount-sub">
          Billed: ₹${amount.toLocaleString("en-IN")}
          ${resolvedDiscount > 0 ? ` • Discount: ₹${resolvedDiscount.toLocaleString("en-IN")}` : ""}
          • Balance Remaining: ₹${resolvedRemaining.toLocaleString("en-IN")}
        </div>
      </div>
      <div style="text-align:right">
        <div class="field-label">Amount Paid</div>
        <div class="amount-num">₹${resolvedPaid.toLocaleString("en-IN")}</div>
      </div>
    </div>

    <div class="bottom">
      <div class="paid-stamp" style="${isPartial ? "border-color:#d97706;color:#b45309;background:#fffbeb;" : ""}">${isPartial ? "PARTIAL PAID" : "PAID"}</div>
      <div class="sig">
        <strong>Authorized Digital Receipt</strong>
        Generated via ${escapeHtml(instituteName || "CoachingDesk")}
      </div>
    </div>
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`);
  win.document.close();
}
