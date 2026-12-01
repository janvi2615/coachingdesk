import { LogOut, Wrench } from "lucide-react";

interface PortalMaintenanceScreenProps {
  onSignOut: () => void;
}

/**
 * Neutral maintenance screen shown to Teachers and Students/Parents when
 * an institute's subscription is expired or locked. Never reveals billing details.
 */
export function PortalMaintenanceScreen({ onSignOut }: PortalMaintenanceScreenProps) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-md rounded-3xl border border-slate-200/80 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-700">
          <Wrench className="h-7 w-7" />
        </div>
        <h1 className="mt-5 font-['Plus_Jakarta_Sans',sans-serif] text-xl font-extrabold text-[#0F172A]">
          Portal Temporarily Unavailable
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
          Scheduled maintenance is in progress. Please check back later.
        </p>
        <div className="mt-6 border-t border-slate-100 pt-5">
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
