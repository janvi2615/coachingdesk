/**
 * Printable / Save-as-PDF CoachingDesk Subscription Payment Receipt generator.
 * Uses native browser print-to-PDF with a mobile- and desktop-friendly action bar.
 */

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatDisplayDate(rawDate?: string | null): string {
  if (!rawDate) {
    return "—";
  }
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) {
    return rawDate.slice(0, 10);
  }
  return parsed.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatPlanLabel(planCode: string, amountInr: number): string {
  if (planCode === "pro_yearly") {
    return `Yearly Plan (₹${amountInr.toLocaleString("en-IN")})`;
  }
  if (planCode === "pro_monthly") {
    return `Monthly Plan (₹${amountInr.toLocaleString("en-IN")})`;
  }
  return `${planCode} (₹${amountInr.toLocaleString("en-IN")})`;
}

export interface SubscriptionReceiptParams {
  receiptNumber: string;
  paymentDate: string;
  instituteName: string;
  ownerEmail?: string | null;
  planCode: string;
  amountInr: number;
  utrOrPaymentId: string;
  paymentMethod: string;
  status: string;
  validUntil?: string | null;
}

export function printSubscriptionReceipt(params: SubscriptionReceiptParams): void {
  const {
    receiptNumber,
    paymentDate,
    instituteName,
    ownerEmail,
    planCode,
    amountInr,
    utrOrPaymentId,
    paymentMethod,
    status,
    validUntil,
  } = params;

  const win = window.open("", "_blank", "width=840,height=720");
  if (!win) {
    window.print();
    return;
  }

  const resolvedReceiptNo = receiptNumber.trim() || `CD-RCP-${new Date().getFullYear()}`;
  const resolvedPlan = formatPlanLabel(planCode, amountInr);
  const resolvedMethod = (paymentMethod || "UPI").toUpperCase();
  const resolvedStatus = (status || "PAID").toUpperCase();
  const resolvedPaymentDate = formatDisplayDate(paymentDate);
  const resolvedValidUntil = formatDisplayDate(validUntil);

  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CoachingDesk Payment Receipt - ${escapeHtml(resolvedReceiptNo)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 20px 16px 36px;
      background: #f1f5f9;
    }
    .toolbar {
      max-width: 720px;
      margin: 0 auto 14px;
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      flex-wrap: wrap;
    }
    .btn {
      appearance: none;
      border: 0;
      border-radius: 10px;
      padding: 10px 16px;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      min-height: 42px;
    }
    .btn-primary {
      background: #4f46e5;
      color: #ffffff;
    }
    .btn-secondary {
      background: #ffffff;
      color: #334155;
      border: 1px solid #cbd5e1;
    }
    .receipt {
      max-width: 720px;
      margin: 0 auto;
      background: #ffffff;
      border: 1.5px solid #cbd5e1;
      border-radius: 16px;
      padding: 28px;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.06);
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2px solid #e2e8f0;
      padding-bottom: 18px;
      flex-wrap: wrap;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .brand-mark {
      width: 42px;
      height: 42px;
      border-radius: 12px;
      background: #4f46e5;
      color: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 900;
      font-size: 18px;
    }
    .brand-title {
      font-size: 20px;
      font-weight: 800;
      letter-spacing: -0.02em;
      margin: 0;
      color: #0f172a;
    }
    .brand-sub {
      font-size: 12px;
      color: #64748b;
      margin: 2px 0 0;
    }
    .doc-meta {
      text-align: right;
    }
    .badge {
      display: inline-block;
      background: #0f172a;
      color: #ffffff;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      padding: 4px 10px;
      border-radius: 999px;
      text-transform: uppercase;
    }
    .rcp-no {
      margin-top: 6px;
      font-size: 13px;
      font-weight: 700;
      color: #1e293b;
      word-break: break-all;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px 24px;
      margin-top: 22px;
    }
    .field-label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #64748b;
      font-weight: 700;
    }
    .field-val {
      font-size: 14px;
      font-weight: 700;
      color: #0f172a;
      margin-top: 4px;
      word-break: break-word;
    }
    .amount-box {
      margin-top: 24px;
      border: 1.5px solid #cbd5e1;
      border-radius: 12px;
      padding: 16px 20px;
      background: #f8fafc;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      flex-wrap: wrap;
    }
    .amount-title { font-size: 14px; font-weight: 700; color: #1e293b; }
    .amount-sub { font-size: 12px; color: #64748b; margin-top: 3px; }
    .amount-num { font-size: 26px; font-weight: 900; color: #047857; }
    .footer {
      margin-top: 24px;
      padding-top: 16px;
      border-top: 1.5px dashed #cbd5e1;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      flex-wrap: wrap;
    }
    .paid-stamp {
      display: inline-block;
      border: 2.5px solid #059669;
      color: #047857;
      background: #ecfdf5;
      font-size: 15px;
      font-weight: 900;
      letter-spacing: 0.14em;
      padding: 6px 16px;
      border-radius: 8px;
      text-transform: uppercase;
    }
    .note {
      font-size: 11px;
      color: #64748b;
      text-align: right;
    }
    .note strong {
      display: block;
      color: #0f172a;
      font-size: 12px;
      margin-bottom: 2px;
    }
    @media (max-width: 540px) {
      .receipt { padding: 18px; }
      .grid { grid-template-columns: 1fr; }
      .doc-meta, .note { text-align: left; }
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .no-print { display: none !important; }
      .receipt { box-shadow: none; border-color: #94a3b8; }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <button type="button" class="btn btn-secondary" onclick="window.close()">Close</button>
    <button type="button" class="btn btn-primary" onclick="window.print()">Print / Save as PDF</button>
  </div>

  <div class="receipt">
    <div class="header">
      <div class="brand">
        <div class="brand-mark">CD</div>
        <div>
          <h1 class="brand-title">CoachingDesk</h1>
          <p class="brand-sub">Official SaaS Subscription Payment Receipt</p>
        </div>
      </div>
      <div class="doc-meta">
        <span class="badge">Payment Receipt</span>
        <div class="rcp-no">Receipt #: ${escapeHtml(resolvedReceiptNo)}</div>
      </div>
    </div>

    <div class="grid">
      <div>
        <div class="field-label">Institute Name</div>
        <div class="field-val">${escapeHtml(instituteName || "CoachingDesk Institute")}</div>
      </div>
      <div>
        <div class="field-label">Owner Email</div>
        <div class="field-val">${escapeHtml(ownerEmail || "—")}</div>
      </div>
      <div>
        <div class="field-label">Payment Date</div>
        <div class="field-val">${escapeHtml(resolvedPaymentDate)}</div>
      </div>
      <div>
        <div class="field-label">Subscription Valid Until</div>
        <div class="field-val">${escapeHtml(resolvedValidUntil)}</div>
      </div>
      <div>
        <div class="field-label">Plan Name</div>
        <div class="field-val">${escapeHtml(resolvedPlan)}</div>
      </div>
      <div>
        <div class="field-label">Payment Method</div>
        <div class="field-val">${escapeHtml(resolvedMethod)}</div>
      </div>
      <div>
        <div class="field-label">12-Digit UTR / Transaction Ref</div>
        <div class="field-val">${escapeHtml(utrOrPaymentId || "—")}</div>
      </div>
      <div>
        <div class="field-label">Payment Status</div>
        <div class="field-val">${escapeHtml(resolvedStatus)}</div>
      </div>
    </div>

    <div class="amount-box">
      <div>
        <div class="amount-title">Total Subscription Amount Paid</div>
        <div class="amount-sub">${escapeHtml(resolvedPlan)} &bull; ${escapeHtml(resolvedMethod)}</div>
      </div>
      <div class="amount-num">₹${amountInr.toLocaleString("en-IN")}</div>
    </div>

    <div class="footer">
      <div class="paid-stamp">${escapeHtml(resolvedStatus)}</div>
      <div class="note">
        <strong>CoachingDesk Billing</strong>
        Computer-generated receipt. No physical signature required.
      </div>
    </div>
  </div>

  <script>
    window.addEventListener("load", function () {
      setTimeout(function () {
        try { window.print(); } catch (e) {}
      }, 250);
    });
  </script>
</body>
</html>`);
  win.document.close();
}
