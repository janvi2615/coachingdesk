import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  ImagePlus,
  Loader2,
  Lock,
  LogOut,
  MessageCircle,
  QrCode,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { QRCodeCanvas } from "qrcode.react";

import { getPublicEnv } from "../lib/env";
import { uploadCoachingAsset } from "../lib/storage";
import {
  createSubscriptionCheckout,
  submitUpiPaymentProof,
  verifySubscriptionPayment,
} from "../lib/subscriptionClient";
import type {
  SubscriptionCheckoutResponse,
  SubscriptionPlanCode,
  SubscriptionStatusResponse,
} from "../types/api";

interface RazorpayHandlerResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayCheckoutInstance {
  open: () => void;
  on: (event: string, handler: (err: { error?: { description?: string } }) => void) => void;
}

interface RazorpayConstructor {
  new (options: Record<string, unknown>): RazorpayCheckoutInstance;
}

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === "undefined") {
    return Promise.resolve(false);
  }
  if (window.Razorpay) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.Razorpay)), { once: true });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

interface OwnerPaywallScreenProps {
  instituteId: string;
  instituteName: string;
  ownerEmail?: string | null;
  accessToken: string;
  subscription: SubscriptionStatusResponse;
  onUnlocked: (updated: SubscriptionStatusResponse) => void;
  onRefreshStatus: () => Promise<void>;
  onSignOut: () => void;
  isRenewalModal?: boolean;
  onClose?: () => void;
}

export function OwnerPaywallScreen({
  instituteId,
  instituteName,
  ownerEmail,
  accessToken,
  subscription,
  onUnlocked,
  onRefreshStatus,
  onSignOut,
  isRenewalModal = false,
  onClose,
}: OwnerPaywallScreenProps) {
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlanCode>("pro_monthly");
  const [upiCheckout, setUpiCheckout] = useState<SubscriptionCheckoutResponse | null>(null);
  const [utrInput, setUtrInput] = useState("");
  const [proofUrl, setProofUrl] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const qrContainerRef = useRef<HTMLDivElement | null>(null);

  const monthlyPrice = subscription.monthly_price_inr || 500;
  const yearlyPrice = subscription.yearly_price_inr || 4999;
  const configuredPlatformUpiId = (
    subscription.platform_upi_id ||
    getPublicEnv().platformUpiId ||
    ""
  ).trim();
  const hasPlatformUpi = Boolean(configuredPlatformUpiId);
  const hasRazorpay = Boolean(subscription.razorpay_key_id && subscription.razorpay_key_id.trim());
  const isPendingVerification = subscription.status === "pending_verification";
  const latestPendingPayment = subscription.payments.find(
    (p) => p.status === "pending_verification",
  );
  const supportWhatsAppDigits =
    (import.meta.env.VITE_SUPPORT_WHATSAPP || "916377850360").replace(/\D/g, "") ||
    "916377850360";
  const paymentRefCode =
    upiCheckout?.order_id ||
    latestPendingPayment?.payment_id ||
    latestPendingPayment?.order_id ||
    instituteId.slice(0, 8).toUpperCase();
  const supportWhatsAppMessage = `Hi CoachingDesk Support, I need help with my subscription payment for ${instituteName}${
    ownerEmail ? ` (${ownerEmail})` : ""
  } (Ref: ${paymentRefCode}).`;
  const supportWhatsAppUrl = `https://wa.me/${supportWhatsAppDigits}?text=${encodeURIComponent(
    supportWhatsAppMessage,
  )}`;

  async function handleStartRazorpay() {
    if (!hasRazorpay) {
      return;
    }
    setBusy(true);
    setError(null);
    setInfoMsg(null);
    try {
      const loaded = await loadRazorpayScript();
      if (!loaded || !window.Razorpay) {
        throw new Error("Could not load Razorpay Checkout. Please check your internet or use UPI.");
      }

      const order = await createSubscriptionCheckout(accessToken, instituteId, {
        plan_code: selectedPlan,
        provider: "razorpay",
      });

      const rzp = new window.Razorpay({
        key: order.razorpay_key_id,
        amount: order.amount_inr * 100,
        currency: order.currency || "INR",
        name: "CoachingDesk",
        description: `${instituteName} — ${selectedPlan === "pro_yearly" ? "Yearly" : "Monthly"} Plan`,
        order_id: order.order_id,
        notes: {
          institute_id: instituteId,
          plan_code: order.plan_code,
        },
        theme: { color: "#0284c7" },
        handler: async (response: RazorpayHandlerResponse) => {
          setBusy(true);
          setError(null);
          try {
            const updated = await verifySubscriptionPayment(accessToken, instituteId, {
              plan_code: order.plan_code,
              provider: "razorpay",
              order_id: response.razorpay_order_id,
              payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
            onUnlocked(updated);
          } catch (err) {
            setError(err instanceof Error ? err.message : "Razorpay signature verification failed.");
          } finally {
            setBusy(false);
          }
        },
      });
      rzp.on("payment.failed", (failure) => {
        setError(failure.error?.description || "Razorpay payment failed. Please try again.");
      });
      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start Razorpay checkout.");
    } finally {
      setBusy(false);
    }
  }

  async function handleStartUpiCheckout() {
    if (!hasPlatformUpi) {
      setError(
        "Platform UPI ID is not configured (PLATFORM_UPI_ID is empty). Please contact support or use Razorpay.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    setInfoMsg(null);
    try {
      const order = await createSubscriptionCheckout(accessToken, instituteId, {
        plan_code: selectedPlan,
        provider: "upi",
      });
      const resolvedUpiId = (order.upi_id || configuredPlatformUpiId).trim();
      if (!resolvedUpiId) {
        throw new Error(
          "Platform UPI ID is not configured on this server. Please contact support.",
        );
      }
      const resolvedUpiLink =
        order.upi_link ||
        `upi://pay?pa=${encodeURIComponent(resolvedUpiId).replace(/%40/g, "@")}&pn=CoachingDesk&am=${order.amount_inr.toFixed(2)}&cu=INR`;
      setUpiCheckout({
        ...order,
        upi_id: resolvedUpiId,
        upi_link: resolvedUpiLink,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not initialize UPI payment.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyUpi(upiId: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(upiId);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = upiId;
        textarea.setAttribute("readonly", "");
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 2000);
    } catch {
      // Ignore clipboard write errors
    }
  }

  function handleDownloadQr() {
    const canvas = qrContainerRef.current?.querySelector("canvas");
    if (!canvas || !upiCheckout) {
      return;
    }
    const dataUrl = canvas.toDataURL("image/png");
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = `coachingdesk-upi-qr-${upiCheckout.amount_inr}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  async function handleProofImageChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    setError(null);
    setUploadingProof(true);
    try {
      const publicUrl = await uploadCoachingAsset(file, "payment-proof", instituteId);
      setProofUrl(publicUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload payment screenshot.");
    } finally {
      setUploadingProof(false);
      event.target.value = "";
    }
  }

  async function handleSubmitUpiProof(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!upiCheckout) {
      return;
    }
    const cleanUtr = utrInput.replace(/\s+/g, "").toUpperCase();
    if (!/^[A-Z0-9]{10,32}$/.test(cleanUtr)) {
      setError(
        "Please enter a valid 12-digit UTR / Transaction Reference ID (10-32 alphanumeric characters).",
      );
      return;
    }
    setBusy(true);
    setError(null);
    setInfoMsg(null);
    try {
      const updated = await submitUpiPaymentProof(accessToken, instituteId, {
        plan_code: upiCheckout.plan_code,
        order_id: upiCheckout.order_id,
        utr_number: cleanUtr,
        payment_proof_url: proofUrl.trim(),
        note: noteInput.trim(),
      });
      setUpiCheckout(null);
      setInfoMsg(
        "UPI proof submitted! Your institute is now Pending Verification and will unlock once Super-Admin verifies the bank credit.",
      );
      onUnlocked(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit UPI payment proof.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckUnlock() {
    setChecking(true);
    setError(null);
    try {
      await onRefreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not refresh subscription status.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <div
      className={
        isRenewalModal
          ? "fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 p-4 backdrop-blur-xs"
          : "flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 via-sky-50/40 to-indigo-50/40 px-4 py-10"
      }
    >
      <div className="my-auto w-full max-w-xl rounded-3xl border border-slate-200/80 bg-white p-6 shadow-lg sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-12 w-12 items-center justify-center rounded-2xl ${
                isPendingVerification
                  ? "bg-indigo-100 text-indigo-700"
                  : isRenewalModal
                    ? "bg-sky-100 text-sky-700"
                    : "bg-amber-100 text-amber-700"
              }`}
            >
              {isPendingVerification ? <Clock className="h-6 w-6" /> : <Lock className="h-6 w-6" />}
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-amber-700">
                {instituteName}
              </p>
              <h1 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-extrabold text-[#0F172A] sm:text-2xl">
                {isPendingVerification
                  ? "Payment Under Verification"
                  : isRenewalModal
                    ? "Renew Your CoachingDesk Subscription"
                    : "Your 2-Month Free Trial Has Ended — Subscribe to Continue"}
              </h1>
            </div>
          </div>
          {isRenewalModal && onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close renewal modal"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          )}
        </div>

        {isPendingVerification ? (
          <div className="mt-5 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4">
            <p className="text-sm font-bold text-indigo-950">
              UPI Payment Submitted — Awaiting Super-Admin Approval
            </p>
            <p className="mt-1 text-xs leading-relaxed text-indigo-900/80">
              We have received your UPI transaction reference
              {latestPendingPayment?.payment_id ? (
                <>
                  {" "}
                  (<code className="rounded bg-white px-1.5 py-0.5 font-bold">{latestPendingPayment.payment_id}</code>)
                </>
              ) : null}
              . Once our team verifies the bank credit, your Owner, Teacher, and Student portals
              will unlock automatically.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={checking}
                onClick={() => void handleCheckUnlock()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
                Refresh Status
              </button>
            </div>
          </div>
        ) : (
          <p className="mt-3 text-sm text-slate-600">
            Your institute data, students, attendance records, and fee ledgers are completely safe.
            Activate a plan below to unlock your Owner, Teacher, and Student portals.
          </p>
        )}

        {infoMsg && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900">
            {infoMsg}
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
            {error}
          </div>
        )}

        {!isPendingVerification && (
          <>
            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedPlan("pro_monthly");
                  setUpiCheckout(null);
                }}
                className={`rounded-2xl border p-4 text-left transition ${
                  selectedPlan === "pro_monthly"
                    ? "border-sky-600 bg-sky-50/60 ring-2 ring-sky-200"
                    : "border-slate-200 hover:border-slate-300"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-sky-700">
                    Monthly Plan
                  </span>
                  {selectedPlan === "pro_monthly" && (
                    <CheckCircle2 className="h-4 w-4 text-sky-600" />
                  )}
                </div>
                <p className="mt-1.5 text-2xl font-black text-[#0F172A]">
                  ₹{monthlyPrice.toLocaleString("en-IN")}
                  <span className="text-xs font-semibold text-slate-500"> / month</span>
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Unlimited students, batches, AI papers & WhatsApp alerts
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedPlan("pro_yearly");
                  setUpiCheckout(null);
                }}
                className={`rounded-2xl border p-4 text-left transition ${
                  selectedPlan === "pro_yearly"
                    ? "border-emerald-600 bg-emerald-50/60 ring-2 ring-emerald-200"
                    : "border-slate-200 hover:border-slate-300"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                    Yearly (Save 2 Months)
                  </span>
                  {selectedPlan === "pro_yearly" && (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  )}
                </div>
                <p className="mt-1.5 text-2xl font-black text-[#0F172A]">
                  ₹{yearlyPrice.toLocaleString("en-IN")}
                  <span className="text-xs font-semibold text-slate-500"> / year</span>
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Full platform access + priority support for 12 months
                </p>
              </button>
            </div>

            {!upiCheckout ? (
              <>
                {!hasPlatformUpi && (
                  <div
                    role="alert"
                    className="mt-5 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-900"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <div>
                      <p className="font-bold">UPI Payment Configuration Missing</p>
                      <p className="mt-0.5 text-amber-800">
                        <code>PLATFORM_UPI_ID</code> is not configured on the server. Please contact
                        CoachingDesk support{hasRazorpay ? " or use Razorpay below" : ""}.
                      </p>
                    </div>
                  </div>
                )}
                <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
                  {hasRazorpay && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleStartRazorpay()}
                      className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-sky-700 disabled:opacity-60"
                    >
                      {busy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <CreditCard className="h-4 w-4" />
                      )}
                      Pay via Razorpay
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy || !hasPlatformUpi}
                    onClick={() => void handleStartUpiCheckout()}
                    className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl border border-emerald-600 bg-emerald-50 px-5 py-2.5 text-sm font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <QrCode className="h-4 w-4" />
                    )}
                    Pay via UPI
                  </button>
                </div>
              </>
            ) : (
              <form
                onSubmit={(e) => void handleSubmitUpiProof(e)}
                className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Ref {upiCheckout.order_id}
                  </p>
                  <p className="text-sm font-extrabold text-[#0F172A]">
                    Amount: ₹{upiCheckout.amount_inr.toLocaleString("en-IN")}
                  </p>
                </div>

                <div className="mt-4 flex flex-col items-center gap-5 sm:flex-row sm:items-start">
                  <div className="flex flex-col items-center gap-2.5">
                    <div
                      ref={qrContainerRef}
                      className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs"
                    >
                      <QRCodeCanvas
                        value={upiCheckout.upi_link}
                        size={220}
                        includeMargin
                        bgColor="#FFFFFF"
                        fgColor="#0F172A"
                        level="M"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleDownloadQr}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-2xs transition hover:bg-slate-100"
                    >
                      <Download className="h-3.5 w-3.5 text-sky-600" />
                      Download QR
                    </button>
                  </div>

                  <div className="w-full flex-1 space-y-3 text-xs text-slate-700">
                    <div className="rounded-xl border border-slate-200 bg-white p-3">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Payable UPI ID
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <code className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-bold text-[#0F172A]">
                          {upiCheckout.upi_id}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopyUpi(upiCheckout.upi_id)}
                          className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                            copiedUpi
                              ? "border border-emerald-300 bg-emerald-100 text-emerald-800"
                              : "bg-sky-600 text-white hover:bg-sky-700"
                          }`}
                        >
                          {copiedUpi ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-700" />
                              Copied!
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Copy UPI ID
                            </>
                          )}
                        </button>
                      </div>
                      <div className="mt-2.5">
                        <a
                          href={upiCheckout.upi_link}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-700"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Open UPI App
                        </a>
                      </div>
                    </div>

                    <ol className="space-y-2 rounded-xl border border-sky-100 bg-sky-50/70 p-3 text-xs text-slate-700">
                      <li className="flex items-start gap-2">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-600 text-[11px] font-bold text-white">
                          1
                        </span>
                        <span>
                          Scan QR or Copy UPI ID &amp; pay{" "}
                          <strong>₹{upiCheckout.amount_inr.toLocaleString("en-IN")}</strong> in
                          PhonePe/GPay/Paytm
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-600 text-[11px] font-bold text-white">
                          2
                        </span>
                        <span>Copy the 12-digit UTR / Ref ID from payment history</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-600 text-[11px] font-bold text-white">
                          3
                        </span>
                        <span>
                          Paste the 12-digit UTR below and click{" "}
                          <strong>&ldquo;Submit Payment for Verification&rdquo;</strong>
                        </span>
                      </li>
                    </ol>
                  </div>
                </div>

                <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700">
                      12-Digit UTR / Transaction Reference ID *
                    </label>
                    <input
                      type="text"
                      required
                      value={utrInput}
                      onChange={(e) => setUtrInput(e.target.value)}
                      placeholder="e.g. 432198765432"
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-[#0F172A]"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-bold text-slate-700">
                        Payment Screenshot (Optional)
                      </label>
                      <label className="mt-1 flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
                        {uploadingProof ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <ImagePlus className="h-4 w-4" />
                        )}
                        {proofUrl ? "Screenshot Uploaded ✓" : "Upload Screenshot"}
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => void handleProofImageChange(e)}
                          className="hidden"
                        />
                      </label>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700">
                        Note (Optional)
                      </label>
                      <input
                        type="text"
                        value={noteInput}
                        onChange={(e) => setNoteInput(e.target.value)}
                        placeholder="e.g. Paid from SBI GPay"
                        className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-[#0F172A]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setUpiCheckout(null)}
                      className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100"
                    >
                      Back
                    </button>
                    <button
                      type="submit"
                      disabled={busy || uploadingProof}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      {busy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-4 w-4" />
                      )}
                      Submit Payment for Verification
                    </button>
                  </div>
                </div>
              </form>
            )}
          </>
        )}

        <div className="mt-5 border-t border-slate-100 pt-4">
          <a
            href={supportWhatsAppUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 sm:text-sm"
          >
            <MessageCircle className="h-4 w-4 text-emerald-600" />
            Need Help? Chat on WhatsApp
          </a>
        </div>
      </div>
    </div>
  );
}
