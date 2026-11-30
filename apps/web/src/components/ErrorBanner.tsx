import { AlertTriangle, LogOut, RefreshCw } from "lucide-react";

interface ErrorBannerProps {
  title: string;
  message: string;
  onRetry?: () => void;
  onSignOut?: () => void;
}

export function ErrorBanner({ title, message, onRetry, onSignOut }: ErrorBannerProps) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-4">
      <div className="w-full max-w-md rounded-3xl border border-rose-200/90 bg-white p-6 shadow-xl shadow-slate-200/50 sm:p-8">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-xl font-extrabold text-[#0F172A]">{title}</h2>
        <p className="mt-2 text-sm leading-relaxed text-[#334155]">{message}</p>
        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:gap-3">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 sm:w-auto"
            >
              <RefreshCw className="h-4 w-4" />
              Try Again
            </button>
          )}
          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50 sm:w-auto"
            >
              <LogOut className="h-4 w-4" />
              Sign Out
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
