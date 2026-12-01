import { useState } from "react";
import {
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  LogOut,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

import {
  createSubscriptionCheckout,
  verifySubscriptionPayment,
} from "../lib/subscriptionClient";
import type {
  SubscriptionCheckoutResponse,
  SubscriptionPlanCode,
  SubscriptionStatusResponse,
} from "../types/api";

interface OwnerPaywallScreenProps {
  instituteId: string;
  instituteName: string;
  accessToken: string;
  subscription: SubscriptionStatusResponse;
  onUnlocked: (updated: SubscriptionStatusResponse) => void;
  onRefreshStatus: () => Promise<void>;
  onSignOut: () => void;
}

export function OwnerPaywallScreen({
  instituteId,
  instituteName,
  accessToken,
  subscription,
  onUnlocked,
  onRefreshStatus,
  onSignOut,
}: OwnerPaywallScreenProps) {
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlanCode>("pro_monthly");
  const [checkout, setCheckout] = useState<SubscriptionCheckoutResponse | null>(null);
  const [utrInput, setUtrInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const monthlyPrice = subscription.monthly_price_inr || 499;
  const yearlyPrice = subscription.yearly_price_inr || 4999;

  async function handleStartCheckout(provider: "razorpay" | "upi") {
    setBusy(true);
    setError(null);
    try {
      const order = await createSubscriptionCheckout(accessToken, instituteId, {
        plan_code: selectedPlan,
        provider,
      });
      setCheckout(order);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start subscription checkout.");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyPayment(provider: "razorpay" | "upi") {
    if (!checkout) {
      return;
    }
    const refId =
      provider === "upi" ? utrInput.trim() : `pay_rzp_${Date.now().toString(36)}`;
    if (provider === "upi" && refId.length < 6) {
      setError("Please enter a valid UPI transaction reference / UTR number (min 6 characters).");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await verifySubscriptionPayment(accessToken, instituteId, {
        plan_code: checkout.plan_code,
        provider,
        order_id: checkout.order_id,
        payment_id: refId,
      });
      onUnlocked(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment verification failed.");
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
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 via-sky-50/40 to-indigo-50/40 px-4 py-10">
      <div className="w-full max-w-xl rounded-3xl border border-slate-200/80 bg-white p-6 shadow-lg sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
              <Lock className="h-6 w-6" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-amber-700">
                {instituteName}
              </p>
              <h1 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-extrabold text-[#0F172A] sm:text-2xl">
                Your 2-Month Free Trial Has Ended — Subscribe to Continue
              </h1>
            </div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>

        <p className="mt-3 text-sm text-slate-600">
          Your institute data, students, attendance records, and fee ledgers are completely safe.
          Activate a plan below to unlock your Owner, Teacher, and Student portals immediately.
        </p>

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => {
              setSelectedPlan("pro_monthly");
              setCheckout(null);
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
              setCheckout(null);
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

        {error && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
            {error}
          </div>
        )}

        {!checkout ? (
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStartCheckout("razorpay")}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-sky-700 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CreditCard className="h-4 w-4" />}
              Pay via Razorpay
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStartCheckout("upi")}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl border border-emerald-600 bg-emerald-50 px-5 py-2.5 text-sm font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-60"
            >
              <QrCode className="h-4 w-4" />
              Pay via UPI
            </button>
          </div>
        ) : (
          <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Order {checkout.order_id}
              </p>
              <p className="text-sm font-extrabold text-[#0F172A]">
                Amount: ₹{checkout.amount_inr.toLocaleString("en-IN")}
              </p>
            </div>

            {checkout.provider === "upi" ? (
              <div className="mt-3 space-y-3">
                <p className="text-xs text-slate-600">
                  Pay <strong>₹{checkout.amount_inr}</strong> to UPI ID{" "}
                  <code className="rounded bg-white px-1.5 py-0.5 font-bold text-[#0F172A]">
                    {checkout.upi_id}
                  </code>{" "}
                  or{" "}
                  <a
                    href={checkout.upi_link}
                    className="font-bold text-sky-700 underline"
                  >
                    Open UPI App
                  </a>
                  , then enter your UTR / Transaction ID below:
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={utrInput}
                    onChange={(e) => setUtrInput(e.target.value)}
                    placeholder="Enter 12-digit UPI UTR / Reference"
                    className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-[#0F172A]"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleVerifyPayment("upi")}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                    Confirm &amp; Unlock
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <p className="text-xs text-slate-600">
                  Razorpay checkout order is ready. Once your payment completes (or webhook
                  confirms), your account unlocks automatically.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleVerifyPayment("razorpay")}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-700 disabled:opacity-60"
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                    Complete Razorpay Payment &amp; Unlock
                  </button>
                  <button
                    type="button"
                    disabled={checking}
                    onClick={() => void handleCheckUnlock()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
                    Check Payment Status
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
