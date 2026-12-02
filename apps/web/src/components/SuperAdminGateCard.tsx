import { useState, type FormEvent } from "react";
import { Loader2, LogOut, Phone, ShieldCheck, UserCheck } from "lucide-react";

import {
  setOwnerFallbackMode,
  setStoredSuperAdminToken,
  verifySuperAdminPhone,
} from "../lib/subscriptionClient";

interface SuperAdminGateCardProps {
  accessToken: string;
  userEmail: string | null;
  onVerified: () => void;
  onFallbackToOwner: () => void;
  onSignOut: () => void;
}

export function SuperAdminGateCard({
  accessToken,
  userEmail,
  onVerified,
  onFallbackToOwner,
  onSignOut,
}: SuperAdminGateCardProps) {
  const [phone, setPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 10) {
      setError("Please enter a valid 10-digit registered mobile number.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const result = await verifySuperAdminPhone(accessToken, digits.slice(-10));
      if (result.verified && result.super_admin_token) {
        setOwnerFallbackMode(false);
        setStoredSuperAdminToken(result.super_admin_token);
        onVerified();
        return;
      }
      setStoredSuperAdminToken(null);
      setOwnerFallbackMode(true);
      onFallbackToOwner();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not verify mobile number. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 text-[#0F172A]">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-white">
          <ShieldCheck className="h-6 w-6" />
        </div>

        <div className="mt-4 text-center">
          <h1 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-extrabold text-slate-900">
            Super Admin Verification
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            Enter your 10-digit Registered Mobile Number to unlock the Platform Super Admin console.
          </p>
          {userEmail && (
            <p className="mt-2 inline-block rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-600">
              {userEmail}
            </p>
          )}
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="super-admin-phone"
              className="block text-xs font-bold text-slate-700"
            >
              10-digit Registered Mobile Number
            </label>
            <div className="relative mt-1.5">
              <Phone className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="super-admin-phone"
                type="tel"
                inputMode="numeric"
                maxLength={10}
                autoComplete="tel"
                placeholder="Enter 10-digit Super Admin mobile"
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                disabled={submitting}
                className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-3.5 pl-10 text-sm font-medium text-slate-900 outline-none transition focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-slate-800 disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Verifying...
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" />
                Verify &amp; Unlock Super Admin
              </>
            )}
          </button>
        </form>

        <div className="mt-4 space-y-2.5 border-t border-slate-100 pt-4">
          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              setStoredSuperAdminToken(null);
              setOwnerFallbackMode(true);
              onFallbackToOwner();
            }}
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
          >
            <UserCheck className="h-4 w-4 text-sky-600" />
            Continue as Normal Coaching Owner
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={onSignOut}
            className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold text-slate-500 transition hover:bg-slate-50 hover:text-rose-600"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
