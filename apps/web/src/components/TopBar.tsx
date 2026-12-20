import { useState } from "react";
import { ArrowLeftRight, Building2, GraduationCap, Loader2, LogOut } from "lucide-react";

import type { InstituteMembership } from "../types/api";
import { InstallAppButton } from "./InstallAppButton";
import { NotificationBell } from "./NotificationBell";

interface TopBarProps {
  userEmail: string | null;
  memberships: InstituteMembership[];
  selectedInstituteId: string | null;
  onSelectInstitute: (instituteId: string) => void;
  onSignOut: () => Promise<void> | void;
  portalLabel?: string;
  switchViewLabel?: string;
  onSwitchView?: () => void;
  trialDaysRemaining?: number | null;
  accessToken?: string | null;
  onNotificationNavigate?: (url: string) => void;
}

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  faculty: "Teacher",
  counselor: "Counselor",
  front_desk: "Front Desk",
};

export function TopBar({
  userEmail,
  memberships,
  selectedInstituteId,
  onSelectInstitute,
  onSignOut,
  portalLabel,
  switchViewLabel,
  onSwitchView,
  trialDaysRemaining,
  accessToken,
  onNotificationNavigate,
}: TopBarProps) {
  const activeMembership = memberships.find((m) => m.institute_id === selectedInstituteId);
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOutClick() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <header className="sticky top-0 z-30 max-w-full overflow-visible border-b border-slate-200/80 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 overflow-visible px-3 py-2 sm:flex-nowrap sm:gap-3 sm:px-6 sm:py-3">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm sm:h-10 sm:w-10">
            <GraduationCap className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span className="truncate text-sm font-extrabold tracking-tight text-slate-900 sm:text-base">
                CoachingDesk
              </span>
              {(activeMembership || portalLabel) && (
                <span className="hidden shrink-0 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700 sm:inline-flex sm:px-2.5 sm:text-xs">
                  {activeMembership
                    ? (ROLE_LABELS[activeMembership.role] ?? activeMembership.role)
                    : portalLabel}
                </span>
              )}
              {typeof trialDaysRemaining === "number" && trialDaysRemaining > 0 && (
                <span className="hidden shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 sm:inline-flex">
                  Free Trial: {trialDaysRemaining}d left
                </span>
              )}
            </div>
            {userEmail && (
              <p className="hidden truncate text-[11px] font-medium text-slate-500 sm:block sm:text-xs">
                {userEmail}
              </p>
            )}
          </div>
        </div>

        <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1.5 overflow-visible sm:flex-nowrap sm:gap-2">
          <div className="hidden sm:block">
            <InstallAppButton />
          </div>
          <NotificationBell
            accessToken={accessToken}
            instituteId={selectedInstituteId}
            onNavigateUrl={onNotificationNavigate}
          />
          {switchViewLabel && onSwitchView && (
            <button
              type="button"
              aria-label={switchViewLabel}
              onClick={onSwitchView}
              className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-[11px] font-bold text-indigo-700 transition hover:bg-indigo-100 sm:min-h-[44px] sm:gap-1.5 sm:px-3 sm:py-2 sm:text-sm"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
              <span className="sm:hidden">
                {switchViewLabel.toLowerCase().includes("owner") ? "Owner View" : "Teacher View"}
              </span>
              <span className="hidden sm:inline">{switchViewLabel}</span>
            </button>
          )}

          {memberships.length > 0 && (
            <label className="flex min-h-[40px] max-w-[152px] items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] sm:min-h-[44px] sm:max-w-[240px] sm:gap-2 sm:px-3 sm:py-1.5 sm:text-sm">
              <Building2 className="h-3.5 w-3.5 shrink-0 text-slate-500 sm:h-4 sm:w-4" />
              <span className="sr-only">Active Coaching</span>
              <select
                aria-label="Active Coaching"
                value={selectedInstituteId ?? memberships[0].institute_id}
                onChange={(event) => onSelectInstitute(event.target.value)}
                className="min-w-0 flex-1 truncate bg-transparent text-[11px] font-semibold text-slate-800 focus:outline-none sm:text-sm"
              >
                {memberships.map((membership) => (
                  <option key={membership.institute_id} value={membership.institute_id}>
                    {memberships.length > 1
                      ? `${membership.institute_name} (${membership.student_count ?? 0} students · ${membership.batch_count ?? 0} batches)`
                      : membership.institute_name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <button
            type="button"
            disabled={signingOut}
            onClick={() => void handleSignOutClick()}
            aria-label={signingOut ? "Signing Out" : "Sign Out"}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[44px] sm:px-3 sm:py-2 sm:text-sm"
          >
            {signingOut ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            ) : (
              <LogOut className="h-4 w-4 shrink-0" />
            )}
            <span className="hidden sm:inline">
              {signingOut ? "Signing Out..." : "Sign Out"}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
