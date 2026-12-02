import { useEffect, useState } from "react";
import { BellRing, CheckCircle2, Loader2, X } from "lucide-react";

import {
  enableBrowserPushNotifications,
  isPushSupported,
  syncExistingPushSubscription,
} from "../lib/notificationsClient";

interface PushPermissionBannerProps {
  accessToken: string | null;
  instituteId?: string | null;
}

export function PushPermissionBanner({
  accessToken,
  instituteId,
}: PushPermissionBannerProps) {
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">(() =>
    isPushSupported() ? Notification.permission : "unsupported",
  );
  const [dismissed, setDismissed] = useState(false);
  const [subscribing, setSubscribing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken || !isPushSupported()) return;
    setPermission(Notification.permission);
    if (Notification.permission === "granted") {
      void syncExistingPushSubscription({ accessToken, instituteId }).catch(() => {
        // Ignore silent sync errors
      });
    }
  }, [accessToken, instituteId]);

  if (!accessToken || dismissed || permission !== "default") {
    if (statusMessage) {
      return (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            {statusMessage}
          </span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100"
            aria-label="Close alert"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      );
    }
    return null;
  }

  async function handleEnable() {
    if (!accessToken || subscribing) return;
    setSubscribing(true);
    try {
      const result = await enableBrowserPushNotifications({ accessToken, instituteId });
      if (result === "granted") {
        setPermission("granted");
        setStatusMessage("Mobile push notifications enabled! You'll get instant alerts.");
      } else if (result === "denied") {
        setPermission("denied");
      } else if (result === "missing_vapid") {
        setPermission("granted");
        setStatusMessage("Notifications enabled in browser (server VAPID key pending).");
      }
    } catch {
      setStatusMessage("Could not enable push alerts right now. Please try again.");
    } finally {
      setSubscribing(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-sky-200 bg-gradient-to-r from-sky-50 via-indigo-50/70 to-white p-3.5 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:px-4">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-600 text-white shadow-sm">
          <BellRing className="h-4 w-4" />
        </div>
        <div>
          <p className="text-xs font-extrabold text-slate-900 sm:text-sm">
            Enable Mobile Notifications
          </p>
          <p className="text-[11px] font-medium text-slate-600 sm:text-xs">
            Get instant WhatsApp-style alerts for fee proofs, payment receipts, and coaching notices.
          </p>
        </div>
      </div>

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => void handleEnable()}
          disabled={subscribing}
          className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-sky-700 disabled:opacity-60"
        >
          {subscribing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <BellRing className="h-3.5 w-3.5" />
          )}
          {subscribing ? "Enabling..." : "Enable Alerts"}
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss notification prompt"
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
