import { useState, type ChangeEvent, type FormEvent } from "react";
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  ImagePlus,
  Loader2,
  QrCode,
  Receipt,
  UploadCloud,
  Wallet,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

import { uploadCoachingAsset } from "../lib/storage";
import type { StudentPortalFeeItem } from "../types/api";

export function buildUpiUri(params: {
  upiId: string;
  payeeName: string;
  amount: number;
  transactionNote?: string;
}): string {
  const query = new URLSearchParams({
    pa: params.upiId.trim(),
    pn: params.payeeName.trim(),
    am: params.amount.toFixed(2),
    cu: "INR",
  });
  if (params.transactionNote) {
    query.set("tn", params.transactionNote.trim());
  }
  return `upi://pay?${query.toString()}`;
}

interface UpiPaymentPanelProps {
  fee: StudentPortalFeeItem;
  studentName?: string;
  onSubmitProof: (
    feeId: string,
    payload: { utr_number?: string; payment_proof_url?: string },
  ) => Promise<StudentPortalFeeItem>;
  onUpdatedFee?: (updated: StudentPortalFeeItem) => void;
}

export function UpiPaymentPanel({
  fee,
  studentName,
  onSubmitProof,
  onUpdatedFee,
}: UpiPaymentPanelProps) {
  const hasUpiId = Boolean(fee.upi_id && fee.upi_id.trim());
  const hasCustomQr = Boolean(fee.upi_qr_image_url && fee.upi_qr_image_url.trim());

  const [qrMode, setQrMode] = useState<"dynamic" | "custom">(() =>
    hasUpiId ? "dynamic" : hasCustomQr ? "custom" : "dynamic",
  );
  const [copied, setCopied] = useState(false);
  const [utrInput, setUtrInput] = useState(fee.utr_number || "");
  const [proofUrl, setProofUrl] = useState(fee.payment_proof_url || "");
  const [uploadingProof, setUploadingProof] = useState(false);
  const [submittingProof, setSubmittingProof] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);
  const [proofSuccess, setProofSuccess] = useState<string | null>(null);

  const payee = fee.upi_payee_name || fee.institute_name || "Coaching Institute";
  const upiUri = hasUpiId
    ? buildUpiUri({
        upiId: fee.upi_id ?? "",
        payeeName: payee,
        amount: fee.amount,
        transactionNote: `${fee.fee_label} - ${studentName || "Student"}`,
      })
    : "";

  async function handleCopyUpi() {
    if (!fee.upi_id) {
      return;
    }
    try {
      await navigator.clipboard.writeText(fee.upi_id);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard write failures.
    }
  }

  async function handleProofImageChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    setProofError(null);
    setUploadingProof(true);
    try {
      const publicUrl = await uploadCoachingAsset(file, "payment-proof", fee.id);
      setProofUrl(publicUrl);
    } catch (err) {
      setProofError(
        err instanceof Error ? err.message : "Failed to upload screenshot. Please try again.",
      );
    } finally {
      setUploadingProof(false);
      event.target.value = "";
    }
  }

  async function handleProofFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProofError(null);
    setProofSuccess(null);

    const cleanedUtr = utrInput.replace(/\s+/g, "").toUpperCase();
    const cleanedUrl = proofUrl.trim();
    if (!cleanedUtr && !cleanedUrl) {
      setProofError("Please enter your 12-digit UTR / Transaction ID or upload a payment screenshot.");
      return;
    }
    if (cleanedUtr && !/^[A-Z0-9]{6,32}$/.test(cleanedUtr)) {
      setProofError("UTR / Transaction ID must be between 6 and 32 characters.");
      return;
    }

    setSubmittingProof(true);
    try {
      const updated = await onSubmitProof(fee.id, {
        utr_number: cleanedUtr,
        payment_proof_url: cleanedUrl,
      });
      onUpdatedFee?.(updated);
      setProofSuccess(
        "Payment proof submitted successfully! Status is now 'Verification Pending'. Receipt will be available once approved by the institute.",
      );
    } catch (err) {
      setProofError(
        err instanceof Error ? err.message : "Failed to submit payment proof. Please try again.",
      );
    } finally {
      setSubmittingProof(false);
    }
  }

  if (fee.status === "paid") {
    return (
      <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-emerald-950">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
            <span className="text-sm font-extrabold">Payment Verified &amp; Paid</span>
          </div>
          {fee.receipt_number && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1 text-xs font-bold text-slate-800 shadow-2xs">
              <Receipt className="h-3.5 w-3.5 text-emerald-600" />
              Receipt: {fee.receipt_number}
            </span>
          )}
        </div>
        <p className="mt-2 text-xs font-medium text-emerald-900">
          Paid on {fee.paid_at ? fee.paid_at.slice(0, 10) : fee.due_date} via{" "}
          {(fee.payment_mode || "upi").toUpperCase()}
          {fee.utr_number ? ` • UTR: ${fee.utr_number}` : ""}
        </p>
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4">
      {fee.status === "verification_pending" && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
          <div className="flex items-center gap-1.5 font-extrabold">
            <Clock className="h-4 w-4 shrink-0 text-amber-600" />
            <span>Verification Pending</span>
          </div>
          <p className="mt-1 leading-relaxed">
            Your payment proof has been submitted and is awaiting approval by the institute owner.
            {fee.utr_number ? ` (UTR: ${fee.utr_number})` : ""}
          </p>
          {fee.payment_proof_url && (
            <a
              href={fee.payment_proof_url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-1 font-bold text-indigo-700 hover:underline"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              View Uploaded Screenshot
            </a>
          )}
        </div>
      )}

      {/* Dynamic Scannable QR Code + Custom Uploaded QR + Quick Actions */}
      {(hasUpiId || hasCustomQr) ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-4 text-center">
            {hasUpiId && hasCustomQr && (
              <div className="mb-3 grid w-full grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setQrMode("dynamic")}
                  className={`min-h-[38px] rounded-lg px-2 text-xs font-bold transition ${
                    qrMode === "dynamic"
                      ? "bg-white text-indigo-700 shadow-2xs"
                      : "text-slate-600"
                  }`}
                >
                  Exact Amount QR
                </button>
                <button
                  type="button"
                  onClick={() => setQrMode("custom")}
                  className={`min-h-[38px] rounded-lg px-2 text-xs font-bold transition ${
                    qrMode === "custom"
                      ? "bg-white text-indigo-700 shadow-2xs"
                      : "text-slate-600"
                  }`}
                >
                  Institute QR
                </button>
              </div>
            )}

            {qrMode === "custom" && hasCustomQr ? (
              <img
                src={fee.upi_qr_image_url}
                alt={`${fee.institute_name} UPI QR Code`}
                className="h-48 w-48 rounded-xl border border-slate-100 object-contain bg-white p-1"
              />
            ) : hasUpiId ? (
              <div
                className="rounded-2xl border border-slate-100 bg-white p-3 shadow-2xs"
                aria-label={`Dynamic UPI QR Code for ₹${fee.amount}`}
              >
                <QRCodeSVG
                  value={upiUri}
                  size={176}
                  level="M"
                  includeMargin={false}
                />
              </div>
            ) : null}

            <div className="mt-3 flex items-center gap-1.5 text-xs font-extrabold text-[#0F172A]">
              <QrCode className="h-4 w-4 text-emerald-600" />
              <span>Scan &amp; Pay ₹{fee.amount.toLocaleString("en-IN")}</span>
            </div>
            <p className="mt-0.5 text-xs text-[#334155]">
              Scan with Google Pay, PhonePe, Paytm, or any UPI app
            </p>
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
            <div className="space-y-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Payee / Coaching Institute
                </p>
                <p className="text-sm font-extrabold text-[#0F172A]">
                  {fee.upi_payee_name || fee.institute_name}
                </p>
              </div>

              {hasUpiId && (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    UPI ID
                  </p>
                  <p className="break-all text-sm font-bold text-indigo-700">{fee.upi_id}</p>
                </div>
              )}

              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Amount Due
                </p>
                <p className="text-2xl font-extrabold text-emerald-700">
                  ₹{fee.amount.toLocaleString("en-IN")}
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              {hasUpiId && (
                <button
                  type="button"
                  onClick={() => void handleCopyUpi()}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-bold text-[#0F172A] transition hover:bg-slate-100"
                >
                  {copied ? (
                    <>
                      <Check className="h-4 w-4 text-emerald-600" />
                      UPI ID Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      Copy UPI ID
                    </>
                  )}
                </button>
              )}

              {hasUpiId && (
                <a
                  href={upiUri}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700"
                >
                  <Wallet className="h-4 w-4" />
                  Pay via UPI App
                </a>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-semibold text-amber-900">
          The institute has not configured a direct UPI ID yet. After transferring via bank or alternate mode, please submit your transaction UTR or receipt below.
        </div>
      )}

      {/* Submit Payment Proof Form */}
      <form
        onSubmit={(e) => void handleProofFormSubmit(e)}
        className="space-y-3.5 rounded-2xl border border-indigo-100 bg-white p-4 sm:p-5"
      >
        <div>
          <h4 className="text-sm font-extrabold text-[#0F172A]">
            Submit Payment Proof (12-Digit UTR / Transaction ID or Screenshot)
          </h4>
          <p className="mt-1 text-xs text-[#334155]">
            After completing your payment, enter your 12-digit UTR reference number or upload a screenshot for verification.
          </p>
        </div>

        {proofError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800"
          >
            {proofError}
          </div>
        )}

        {proofSuccess && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
            {proofSuccess}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-xs font-bold text-[#334155]">
            12-Digit UTR / Transaction ID
            <input
              type="text"
              value={utrInput}
              onChange={(e) => setUtrInput(e.target.value.replace(/[^a-zA-Z0-9]/g, ""))}
              placeholder="e.g. 432198765432"
              maxLength={32}
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm font-semibold tracking-wide text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </label>

          <div className="block text-xs font-bold text-[#334155]">
            <span>Payment Screenshot (Optional)</span>
            <label className="mt-1.5 flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 px-3.5 py-2.5 text-xs font-bold text-indigo-700 transition hover:bg-indigo-50">
              {uploadingProof ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Uploading...</span>
                </>
              ) : (
                <>
                  <ImagePlus className="h-4 w-4" />
                  <span>{proofUrl ? "Screenshot Uploaded ✓ (Change)" : "Upload Screenshot"}</span>
                </>
              )}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={(e) => void handleProofImageChange(e)}
                disabled={uploadingProof}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {proofUrl && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs">
            <a
              href={proofUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-bold text-indigo-700 hover:underline"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Preview Uploaded Screenshot
            </a>
            <button
              type="button"
              onClick={() => setProofUrl("")}
              className="font-bold text-rose-600 hover:text-rose-700"
            >
              Remove
            </button>
          </div>
        )}

        <button
          type="submit"
          disabled={submittingProof || uploadingProof}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-60"
        >
          {submittingProof ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <UploadCloud className="h-4 w-4" />
          )}
          <span>{submittingProof ? "Submitting..." : "Submit Payment Proof"}</span>
        </button>
      </form>
    </div>
  );
}
