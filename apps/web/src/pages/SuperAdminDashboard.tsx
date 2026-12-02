import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  Building2,
  CalendarPlus,
  CheckCircle2,
  IndianRupee,
  Loader2,
  Lock,
  LogOut,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  UserCheck,
} from "lucide-react";

import { NotificationBell } from "../components/NotificationBell";
import { PushPermissionBanner } from "../components/PushPermissionBanner";
import {
  ApiHttpError,
  fetchSuperAdminOverview,
  setOwnerFallbackMode,
  setStoredSuperAdminToken,
  superAdminApproveUpi,
  superAdminExtendTrial,
  superAdminLockInstitute,
  superAdminUnlockInstitute,
  verifySuperAdminPhone,
} from "../lib/subscriptionClient";
import type { SuperAdminInstituteItem, SuperAdminOverviewResponse } from "../types/api";

interface SuperAdminDashboardProps {
  userEmail: string | null;
  accessToken: string;
  isSuperAdmin?: boolean;
  onExitSuperAdmin: () => void;
  onLockSuperAdmin?: () => void;
  onSignOut: () => Promise<void> | void;
}

const STATUS_BADGE: Record<
  SuperAdminInstituteItem["status"],
  { label: string; className: string }
> = {
  trialing: {
    label: "60-Day Trial",
    className: "border-sky-200 bg-sky-50 text-sky-800",
  },
  active: {
    label: "Paid Active",
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  pending_verification: {
    label: "Pending Verification",
    className: "border-indigo-200 bg-indigo-50 text-indigo-800",
  },
  expired: {
    label: "Trial Expired",
    className: "border-amber-200 bg-amber-50 text-amber-800",
  },
  locked: {
    label: "Locked",
    className: "border-rose-200 bg-rose-50 text-rose-800",
  },
};

export function SuperAdminDashboard({
  userEmail,
  accessToken,
  isSuperAdmin = false,
  onExitSuperAdmin,
  onLockSuperAdmin,
  onSignOut,
}: SuperAdminDashboardProps) {
  const [overview, setOverview] = useState<SuperAdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsMobileVerification, setNeedsMobileVerification] = useState(false);
  const [mobileInput, setMobileInput] = useState("");
  const [verifyingMobile, setVerifyingMobile] = useState(false);
  const [mobileVerifyError, setMobileVerifyError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const pendingApprovalsRef = useRef<HTMLElement | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNeedsMobileVerification(false);
    try {
      const data = await fetchSuperAdminOverview(accessToken);
      setOverview(data);
    } catch (err) {
      if (err instanceof ApiHttpError && err.status === 423) {
        setStoredSuperAdminToken(null);
        setNeedsMobileVerification(true);
        if (onLockSuperAdmin) {
          onLockSuperAdmin();
        }
      }
      setError(err instanceof Error ? err.message : "Failed to load Super-Admin overview.");
    } finally {
      setLoading(false);
    }
  }, [accessToken, onLockSuperAdmin]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const filteredInstitutes = useMemo(() => {
    const list = overview?.institutes ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (inst) =>
        inst.institute_name.toLowerCase().includes(q) ||
        inst.institute_slug.toLowerCase().includes(q) ||
        inst.owner_email.toLowerCase().includes(q) ||
        inst.owner_name.toLowerCase().includes(q),
    );
  }, [overview, searchQuery]);

  async function handleExtendTrial(inst: SuperAdminInstituteItem) {
    setActionBusyId(inst.institute_id);
    setToast(null);
    setError(null);
    try {
      await superAdminExtendTrial(accessToken, inst.institute_id, 30);
      setToast(`Extended free trial by 30 days for ${inst.institute_name}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not extend trial.");
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleToggleLock(inst: SuperAdminInstituteItem) {
    setActionBusyId(inst.institute_id);
    setToast(null);
    setError(null);
    try {
      if (inst.manual_lock || inst.status === "locked") {
        await superAdminUnlockInstitute(accessToken, inst.institute_id);
        setToast(`Unlocked ${inst.institute_name}.`);
      } else {
        await superAdminLockInstitute(accessToken, inst.institute_id);
        setToast(`Locked ${inst.institute_name}.`);
      }
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update lock state.");
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleApproveUpi(
    instituteId: string,
    instituteName: string,
    paymentRecordId?: string,
  ) {
    setActionBusyId(instituteId);
    setToast(null);
    setError(null);
    try {
      await superAdminApproveUpi(accessToken, instituteId, {
        payment_record_id: paymentRecordId,
      });
      setToast(`Approved UPI payment and activated ${instituteName}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not approve UPI payment.");
    } finally {
      setActionBusyId(null);
    }
  }

  const pendingUpiLogs = useMemo(
    () =>
      (overview?.payment_logs ?? []).filter(
        (log) => log.status === "pending_verification",
      ),
    [overview],
  );

  const handleNotificationNavigate = useCallback(
    (_url: string) => {
      void loadOverview().then(() => {
        window.setTimeout(() => {
          pendingApprovalsRef.current?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          });
        }, 80);
      });
    },
    [loadOverview],
  );

  async function handleVerifyMobileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const digits = mobileInput.replace(/\D/g, "");
    if (digits.length < 10) {
      setMobileVerifyError("Please enter a valid 10-digit registered mobile number.");
      return;
    }

    setVerifyingMobile(true);
    setMobileVerifyError(null);
    try {
      const result = await verifySuperAdminPhone(accessToken, digits.slice(-10));
      if (result.verified && result.super_admin_token) {
        setOwnerFallbackMode(false);
        setStoredSuperAdminToken(result.super_admin_token);
        setNeedsMobileVerification(false);
        await loadOverview();
        return;
      }
      setStoredSuperAdminToken(null);
      setOwnerFallbackMode(true);
      onExitSuperAdmin();
    } catch (err) {
      setMobileVerifyError(
        err instanceof Error
          ? err.message
          : "Could not verify mobile number. Please try again.",
      );
    } finally {
      setVerifyingMobile(false);
    }
  }

  if (loading && !overview) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="flex items-center gap-2.5 rounded-2xl border border-slate-200 bg-white px-5 py-4 text-sm font-bold text-slate-700 shadow-xs">
          <Loader2 className="h-4 w-4 animate-spin text-sky-600" />
          Loading Super-Admin Console...
        </div>
      </div>
    );
  }

  if (error && !overview) {
    const showMobileGate =
      isSuperAdmin &&
      (needsMobileVerification || error.toLowerCase().includes("mobile verification"));

    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
        <div className="w-full max-w-md rounded-3xl border border-rose-200 bg-white p-7 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-100 text-rose-700">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-4 font-['Plus_Jakarta_Sans',sans-serif] text-lg font-extrabold text-[#0F172A]">
            Platform Owner Access Only
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">{error}</p>

          {showMobileGate ? (
            <form
              onSubmit={(e) => void handleVerifyMobileSubmit(e)}
              className="mt-5 space-y-3 text-left"
            >
              <div>
                <label
                  htmlFor="platform-owner-mobile"
                  className="block text-xs font-bold text-slate-700"
                >
                  10-digit Super Admin Mobile
                </label>
                <div className="relative mt-1.5">
                  <Phone className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="platform-owner-mobile"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    autoComplete="tel"
                    placeholder="Enter 10-digit Super Admin mobile"
                    value={mobileInput}
                    onChange={(e) =>
                      setMobileInput(e.target.value.replace(/\D/g, "").slice(0, 10))
                    }
                    disabled={verifyingMobile}
                    className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-3.5 pl-10 text-sm font-medium text-slate-900 outline-none transition focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
                  />
                </div>
              </div>

              {mobileVerifyError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                  {mobileVerifyError}
                </div>
              )}

              <button
                type="submit"
                disabled={verifyingMobile}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-slate-800 disabled:opacity-60"
              >
                {verifyingMobile ? (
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

              <button
                type="button"
                disabled={verifyingMobile}
                onClick={() => {
                  setStoredSuperAdminToken(null);
                  setOwnerFallbackMode(true);
                  onExitSuperAdmin();
                }}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
              >
                <UserCheck className="h-4 w-4 text-sky-600" />
                Continue as Normal Coaching Owner
              </button>

              <button
                type="button"
                disabled={verifyingMobile}
                onClick={() => void onSignOut()}
                className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold text-slate-500 transition hover:bg-slate-50 hover:text-rose-600"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </form>
          ) : (
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={onExitSuperAdmin}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-700"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Workspace
              </button>
              <button
                type="button"
                onClick={() => void onSignOut()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const summary = overview?.summary;

  return (
    <div className="min-h-screen bg-slate-50 text-[#0F172A]">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-['Plus_Jakarta_Sans',sans-serif] text-base font-extrabold text-slate-900 sm:text-lg">
                  CoachingDesk Super-Admin
                </h1>
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                  Platform Owner
                </span>
              </div>
              {userEmail && <p className="text-xs text-slate-500">{userEmail}</p>}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <NotificationBell
              accessToken={accessToken}
              onNavigateUrl={handleNotificationNavigate}
            />
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loading}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={onExitSuperAdmin}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Workspace
            </button>
            <button
              type="button"
              onClick={() => {
                setStoredSuperAdminToken(null);
                if (onLockSuperAdmin) {
                  onLockSuperAdmin();
                } else {
                  onExitSuperAdmin();
                }
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100"
            >
              <Lock className="h-3.5 w-3.5" />
              Lock / Switch
            </button>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        <PushPermissionBanner accessToken={accessToken} />
        {toast && (
          <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-900">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {toast}
          </div>
        )}
        {error && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">
            {error}
          </div>
        )}

        {/* KPI Cards */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Institutes
            </p>
            <p className="mt-1 text-2xl font-black text-slate-900">
              {summary?.total_institutes ?? 0}
            </p>
          </div>
          <div className="rounded-2xl border border-sky-200 bg-sky-50/50 p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-sky-700">
              In 60-Day Trial
            </p>
            <p className="mt-1 text-2xl font-black text-sky-900">
              {summary?.trialing_count ?? 0}
            </p>
          </div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              Paid Active
            </p>
            <p className="mt-1 text-2xl font-black text-emerald-900">
              {summary?.active_paid_count ?? 0}
            </p>
          </div>
          <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-rose-700">
              Expired / Locked
            </p>
            <p className="mt-1 text-2xl font-black text-rose-900">
              {summary?.expired_or_locked_count ?? 0}
            </p>
          </div>
          <div className="col-span-2 rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 sm:col-span-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-700">
              Revenue
            </p>
            <p className="mt-1 flex items-center gap-0.5 text-2xl font-black text-indigo-900">
              <IndianRupee className="h-5 w-5" />
              {(summary?.total_revenue_inr ?? 0).toLocaleString("en-IN")}
            </p>
          </div>
        </section>

        {/* Pending UPI Verifications */}
        {pendingUpiLogs.length > 0 && (
          <section
            id="pending-upi-approvals"
            ref={pendingApprovalsRef}
            className="rounded-3xl border border-indigo-200 bg-indigo-50/50 p-5 shadow-2xs"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-base font-extrabold text-indigo-950">
                Pending UPI Verifications ({pendingUpiLogs.length})
              </h2>
              <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-bold text-indigo-800">
                Manual Bank Check Required
              </span>
            </div>
            <div className="mt-3 space-y-2.5">
              {pendingUpiLogs.map((log) => {
                const isBusy = actionBusyId === log.institute_id;
                const proofUrl =
                  typeof log.metadata_json?.payment_proof_url === "string"
                    ? log.metadata_json.payment_proof_url
                    : "";
                const note =
                  typeof log.metadata_json?.note === "string" ? log.metadata_json.note : "";
                const daysLabel = log.plan_code.includes("yearly") ? "+365d" : "+30d";
                return (
                  <div
                    key={log.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200/80 bg-white p-4"
                  >
                    <div className="space-y-1 text-xs">
                      <p className="font-bold text-slate-900">
                        {log.institute_name} •{" "}
                        <span className="text-emerald-700">
                          ₹{log.amount_inr.toLocaleString("en-IN")}
                        </span>{" "}
                        <span className="text-slate-500">({log.plan_code})</span>
                      </p>
                      <p className="text-slate-600">
                        UTR:{" "}
                        <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-bold text-slate-900">
                          {log.payment_id}
                        </code>
                        {note ? ` • Note: ${note}` : ""}
                      </p>
                      {proofUrl && (
                        <p>
                          <a
                            href={proofUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="font-bold text-sky-700 underline"
                          >
                            View Payment Screenshot
                          </a>
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void handleApproveUpi(log.institute_id, log.institute_name, log.id)
                      }
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Approve &amp; Activate ({daysLabel})
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Registered Institutes */}
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-sky-600" />
              <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-base font-extrabold text-slate-900">
                Registered Institutes ({filteredInstitutes.length})
              </h2>
            </div>
            <label className="relative flex w-full items-center sm:w-72">
              <Search className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search institute or owner email..."
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs font-medium text-slate-900"
              />
            </label>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 pr-3">Institute</th>
                  <th className="py-2.5 pr-3">Owner</th>
                  <th className="py-2.5 pr-3">Usage</th>
                  <th className="py-2.5 pr-3">Status &amp; Countdown</th>
                  <th className="py-2.5 text-right">1-Click Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInstitutes.map((inst) => {
                  const badge = STATUS_BADGE[inst.status] ?? STATUS_BADGE.trialing;
                  const isBusy = actionBusyId === inst.institute_id;
                  const isLocked = inst.manual_lock || inst.status === "locked";
                  return (
                    <tr key={inst.institute_id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-3">
                        <p className="font-bold text-slate-900">{inst.institute_name}</p>
                        <p className="text-[11px] text-slate-500">/{inst.institute_slug}</p>
                      </td>
                      <td className="py-3 pr-3">
                        <p className="font-semibold text-slate-800">{inst.owner_name || "Owner"}</p>
                        <p className="text-[11px] text-slate-500">{inst.owner_email || "—"}</p>
                      </td>
                      <td className="py-3 pr-3 text-slate-700">
                        <span className="font-bold">{inst.student_count}</span> students •{" "}
                        <span className="font-bold">{inst.batch_count}</span> batches
                      </td>
                      <td className="py-3 pr-3">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        <p className="mt-1 text-[11px] text-slate-500">
                          {inst.days_remaining > 0
                            ? `${inst.days_remaining} day(s) left`
                            : `Ended ${inst.trial_ends_at.slice(0, 10)}`}
                        </p>
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {inst.status === "pending_verification" && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleApproveUpi(inst.institute_id, inst.institute_name)
                              }
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Approve &amp; Activate (+30d)
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleExtendTrial(inst)}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-bold text-sky-800 hover:bg-sky-100 disabled:opacity-60"
                          >
                            <CalendarPlus className="h-3.5 w-3.5" />
                            Extend +30d
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleLock(inst)}
                            className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-bold disabled:opacity-60 ${
                              isLocked
                                ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                                : "border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100"
                            }`}
                          >
                            {isLocked ? (
                              <>
                                <Unlock className="h-3.5 w-3.5" />
                                Unlock
                              </>
                            ) : (
                              <>
                                <Lock className="h-3.5 w-3.5" />
                                Lock
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredInstitutes.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-xs text-slate-500">
                      No institutes match your search.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Payment Transaction Logs */}
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-base font-extrabold text-slate-900">
            Payment Transaction Logs ({overview?.payment_logs.length ?? 0})
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 pr-3">Date</th>
                  <th className="py-2.5 pr-3">Institute</th>
                  <th className="py-2.5 pr-3">Provider / Plan</th>
                  <th className="py-2.5 pr-3">Reference</th>
                  <th className="py-2.5 pr-3">Amount</th>
                  <th className="py-2.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(overview?.payment_logs ?? []).map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 pr-3 text-slate-600">{log.created_at.slice(0, 10)}</td>
                    <td className="py-2.5 pr-3 font-bold text-slate-900">{log.institute_name}</td>
                    <td className="py-2.5 pr-3 uppercase text-slate-600">
                      {log.provider} • {log.plan_code}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600">
                      {log.payment_id || log.order_id || "—"}
                    </td>
                    <td className="py-2.5 pr-3 font-bold text-slate-900">
                      ₹{log.amount_inr.toLocaleString("en-IN")}
                    </td>
                    <td className="py-2.5 text-right">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          log.status === "paid"
                            ? "bg-emerald-50 text-emerald-700"
                            : log.status === "failed"
                              ? "bg-rose-50 text-rose-700"
                              : "bg-amber-50 text-amber-700"
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {(overview?.payment_logs ?? []).length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                      No subscription payments recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
