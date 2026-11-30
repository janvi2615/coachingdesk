import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, GraduationCap, IndianRupee, Loader2, ShieldCheck } from "lucide-react";

import { UpiPaymentPanel } from "../components/UpiPaymentPanel";
import { getPublicFeeDetails, submitPublicFeeProof } from "../lib/operationsClient";
import type { PublicFeePaymentResponse, StudentPortalFeeItem } from "../types/api";

interface PublicFeePayPageProps {
  feeId: string;
  onGoToPortal: () => void;
}

export function PublicFeePayPage({ feeId, onGoToPortal }: PublicFeePayPageProps) {
  const [data, setData] = useState<PublicFeePaymentResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadFee = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getPublicFeeDetails(feeId);
      setData(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load payment link. Please verify the URL.",
      );
    } finally {
      setLoading(false);
    }
  }, [feeId]);

  useEffect(() => {
    void loadFee();
  }, [loadFee]);

  function handleUpdatedFee(updatedFee: StudentPortalFeeItem) {
    setData((prev) => (prev ? { ...prev, fee: updatedFee } : prev));
  }

  return (
    <div className="min-h-screen max-w-full overflow-x-hidden bg-[#F8FAFC] px-3.5 py-6 sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-xl space-y-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-md shadow-emerald-200">
              <GraduationCap className="h-6 w-6" />
            </div>
            <div>
              <p className="text-lg font-extrabold tracking-tight text-[#0F172A]">CoachingDesk</p>
              <p className="text-xs font-semibold text-[#334155]">Verified Fee Payment Portal</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onGoToPortal}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-2xs transition hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Portal Login
          </button>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center rounded-3xl border border-slate-200/90 bg-white p-10 text-center shadow-sm">
            <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
            <p className="mt-4 text-sm font-bold text-[#0F172A]">
              Loading fee invoice and UPI QR code...
            </p>
          </div>
        ) : error || !data ? (
          <div className="rounded-3xl border border-rose-200 bg-white p-6 text-center shadow-sm">
            <p className="text-lg font-bold text-rose-900">Payment Link Unavailable</p>
            <p className="mt-1.5 text-sm text-rose-700">
              {error ?? "This payment link is invalid or expired."}
            </p>
            <button
              type="button"
              onClick={onGoToPortal}
              className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-indigo-700"
            >
              Go to CoachingDesk Home
            </button>
          </div>
        ) : (
          <section className="rounded-3xl border border-slate-200/90 bg-white p-5 shadow-xl shadow-slate-200/50 sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-5">
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">
                  <IndianRupee className="h-3.5 w-3.5" />
                  {data.fee.institute_name}
                </span>
                <h1 className="mt-2.5 break-words text-xl font-extrabold text-[#0F172A] sm:text-2xl">
                  {data.fee.fee_label}
                </h1>
                <p className="mt-1 text-sm text-[#334155]">
                  Student: <strong className="text-[#0F172A]">{data.student_name}</strong> • Due Date:{" "}
                  {data.fee.due_date}
                </p>
              </div>

              <div className="text-left sm:text-right">
                <span
                  className={`inline-block rounded-full px-3 py-1 text-xs font-extrabold ${
                    data.fee.status === "paid"
                      ? "bg-emerald-100 text-emerald-800"
                      : data.fee.status === "verification_pending"
                        ? "bg-indigo-100 text-indigo-800"
                        : "bg-amber-100 text-amber-800"
                  }`}
                >
                  {data.fee.status === "paid"
                    ? "PAID"
                    : data.fee.status === "verification_pending"
                      ? "VERIFICATION PENDING"
                      : "DUE"}
                </span>
                <p className="mt-1.5 text-2xl font-extrabold text-[#0F172A] sm:text-3xl">
                  ₹{data.fee.amount.toLocaleString("en-IN")}
                </p>
              </div>
            </div>

            <UpiPaymentPanel
              fee={data.fee}
              studentName={data.student_name}
              onSubmitProof={submitPublicFeeProof}
              onUpdatedFee={handleUpdatedFee}
            />
          </section>
        )}

        <p className="flex items-center justify-center gap-1.5 text-center text-xs font-medium text-slate-500">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>Direct institute UPI payment — 0% transaction fee. Verified &amp; secure.</span>
        </p>
      </div>
    </div>
  );
}
