import { CheckCircle2, X } from "lucide-react";

interface ConfirmationToastProps {
  message: string | null;
  onClose: () => void;
}

export function ConfirmationToast({ message, onClose }: ConfirmationToastProps) {
  if (!message) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-4 right-4 left-4 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-950 shadow-lg shadow-emerald-900/10 sm:left-auto sm:text-sm"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
        <span className="break-words">{message}</span>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close notification"
        className="inline-flex min-h-[32px] min-w-[32px] shrink-0 items-center justify-center rounded-lg text-emerald-700 transition hover:bg-emerald-100"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
