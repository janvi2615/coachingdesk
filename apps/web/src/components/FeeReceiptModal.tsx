import { createPortal } from "react-dom";
import { CheckCircle2, MessageCircle, Printer, ShieldCheck, X } from "lucide-react";
import { buildFeeReceiptMessage, buildWhatsAppUrl } from "../lib/whatsapp";
import type { StudentFeeItem } from "../types/api";

interface FeeReceiptModalProps {
  fee: StudentFeeItem | null;
  instituteName: string;
  instituteAddress?: string;
  batchNames?: string[];
  onClose: () => void;
}

export function FeeReceiptModal({
  fee,
  instituteName,
  instituteAddress,
  batchNames = [],
  onClose,
}: FeeReceiptModalProps) {
  if (!fee || typeof document === "undefined") return null;

  function handlePrintReceipt() {
    document.body.setAttribute("data-print-target", "receipt");
    const cleanup = () => {
      document.body.removeAttribute("data-print-target");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
    setTimeout(cleanup, 1000);
  }

  const discountAmount = Math.max(0, Number(fee.discount_amount ?? 0));
  const paidAmount =
    fee.paid_amount !== undefined
      ? Math.max(0, Number(fee.paid_amount))
      : fee.status === "paid"
        ? Math.max(0, Number(fee.amount) - discountAmount)
        : 0;
  const remainingDue =
    fee.remaining_due !== undefined
      ? Math.max(0, Number(fee.remaining_due))
      : Math.max(0, Number(fee.amount) - discountAmount - paidAmount);

  const paymentDate =
    (fee.paid_at ? fee.paid_at.slice(0, 10) : fee.due_date) ||
    new Date().toISOString().slice(0, 10);
  const receiptNumber = fee.receipt_number?.trim() || `RCP-${fee.id.slice(0, 8).toUpperCase()}`;
  const resolvedBatches =
    (fee.batch_names && fee.batch_names.length > 0 ? fee.batch_names : batchNames).join(", ") ||
    "Enrolled Batch";
  const paymentMode = (fee.payment_mode || "upi").toUpperCase();
  const targetPhone = fee.parent_phone_e164 || fee.phone_e164 || "";

  const whatsappUrl = buildWhatsAppUrl(
    targetPhone,
    buildFeeReceiptMessage({
      parentName: fee.parent_name,
      studentName: fee.student_name,
      batchName: resolvedBatches,
      billingMonth: fee.billing_month || fee.fee_label,
      feeLabel: fee.fee_label,
      amount: fee.amount,
      paidAmount,
      discountAmount,
      remainingDue,
      paidDate: paymentDate,
      paymentMode: fee.payment_mode || "upi",
      receiptNumber,
      instituteName,
    }),
  );

  return createPortal(
    <div
      className="cd-print-receipt-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Branded Fee Receipt"
    >
      <div className="cd-print-receipt-card relative w-full max-w-lg overflow-hidden rounded-2xl border-2 border-slate-900 bg-white shadow-2xl">
        {/* Top Modal Close Bar (hidden on print) */}
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-5 py-3 print:hidden">
          <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
            Official Fee Receipt
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt modal"
            className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-200 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Printable Branded Receipt Body */}
        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-slate-200 pb-4">
            <div>
              <h2 className="text-lg font-extrabold tracking-tight text-[#0F172A] sm:text-xl">
                {instituteName || "CoachingDesk Institute"}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {instituteAddress?.trim() || "Official Digital Fee Receipt"}
              </p>
            </div>
            <div className="text-left sm:text-right">
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-emerald-700">
                <ShieldCheck className="h-3.5 w-3.5" />
                VERIFIED PAYMENT
              </span>
              <p className="mt-1.5 text-xs font-bold text-slate-700">
                Receipt No: {receiptNumber}
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:gap-4">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Student Name
              </p>
              <p className="mt-0.5 text-sm font-extrabold text-[#0F172A]">{fee.student_name}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Batch / Class
              </p>
              <p className="mt-0.5 text-sm font-bold text-[#0F172A]">{resolvedBatches}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Fee Title / Month
              </p>
              <p className="mt-0.5 font-bold text-slate-800">{fee.fee_label}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Payment Date
              </p>
              <p className="mt-0.5 font-bold text-slate-800">{paymentDate}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Payment Mode
              </p>
              <p className="mt-0.5 font-bold text-slate-800">
                {paymentMode}
                {fee.utr_number ? ` (UTR: ${fee.utr_number})` : ""}
              </p>
            </div>
            {fee.roll_number && (
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Roll Number
                </p>
                <p className="mt-0.5 font-bold text-slate-800">{fee.roll_number}</p>
              </div>
            )}
          </div>

          {/* Financial Breakdown */}
          <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/80 p-4">
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-slate-600">
                <span>Total Fee</span>
                <span className="font-bold text-slate-900">
                  ₹{Number(fee.amount).toLocaleString("en-IN")}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>Discount</span>
                <span className="font-bold text-slate-900">
                  ₹{discountAmount.toLocaleString("en-IN")}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-sm font-extrabold text-emerald-700">
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="h-4 w-4" />
                  Paid Amount
                </span>
                <span>₹{paidAmount.toLocaleString("en-IN")}</span>
              </div>
              <div className="flex items-center justify-between text-xs font-bold text-slate-600">
                <span>Remaining Due</span>
                <span className={remainingDue > 0 ? "text-rose-600" : "text-emerald-700"}>
                  ₹{remainingDue.toLocaleString("en-IN")}
                </span>
              </div>
            </div>
          </div>

          <p className="mt-3 text-center text-[11px] text-slate-400">
            Authorized Digital Receipt • Generated via {instituteName || "CoachingDesk"}
          </p>

          {/* Modal Action Buttons (hidden on print) */}
          <div className="mt-5 flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row print:hidden">
            <button
              type="button"
              onClick={handlePrintReceipt}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white transition hover:bg-slate-800"
            >
              <Printer className="h-4 w-4" />
              Print / Save PDF
            </button>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-700"
            >
              <MessageCircle className="h-4 w-4" />
              Share on WhatsApp
            </a>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
