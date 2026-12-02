import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCircle2, FileText, IndianRupee, Loader2, RefreshCw } from "lucide-react";

import {
  fetchNotificationFeed,
  type NotificationFeedItem,
} from "../lib/notificationsClient";

interface NotificationBellProps {
  accessToken?: string | null;
  instituteId?: string | null;
  onNavigateUrl?: (url: string) => void;
}

const POLL_INTERVAL_MS = 20_000;

function formatRelativeTime(isoString: string | null): string {
  if (!isoString) return "";
  const ts = new Date(isoString).getTime();
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function NotificationBell({
  accessToken,
  instituteId,
  onNavigateUrl,
}: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationFeedItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const loadFeed = useCallback(
    async (silent = false) => {
      if (!accessToken) {
        setItems([]);
        setUnreadCount(0);
        return;
      }
      if (!silent) {
        setLoading(true);
      }
      try {
        const res = await fetchNotificationFeed({ accessToken, instituteId });
        setItems(res.items ?? []);
        setUnreadCount(res.unread_count ?? 0);
      } catch {
        // Keep existing items if polling fails transiently
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [accessToken, instituteId],
  );

  useEffect(() => {
    void loadFeed(true);
    if (!accessToken) return undefined;
    const timer = window.setInterval(() => {
      void loadFeed(true);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [accessToken, loadFeed]);

  useEffect(() => {
    if (!onNavigateUrl || typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return undefined;
    }
    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; url?: string } | null;
      if (data?.type === "COACHINGDESK_NOTIFICATION_CLICK" && data.url) {
        onNavigateUrl(data.url);
        void loadFeed(true);
      }
    };
    navigator.serviceWorker.addEventListener("message", handleSwMessage);
    return () => navigator.serviceWorker.removeEventListener("message", handleSwMessage);
  }, [loadFeed, onNavigateUrl]);

  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  if (!accessToken) {
    return null;
  }

  function renderIcon(type: string) {
    if (type === "fee_proof" || type === "payroll" || type === "subscription_utr") {
      return <IndianRupee className="h-4 w-4 text-amber-600" />;
    }
    if (type === "fee_paid" || type === "subscription_approved") {
      return <CheckCircle2 className="h-4 w-4 text-emerald-600" />;
    }
    return <FileText className="h-4 w-4 text-indigo-600" />;
  }

  return (
    <div ref={containerRef} className="relative overflow-visible">
      <button
        type="button"
        aria-label="Notifications"
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) {
            void loadFeed(false);
          }
        }}
        className="relative inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-50 sm:min-h-[44px] sm:min-w-[44px]"
      >
        <Bell className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-extrabold text-white shadow-sm">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed left-3 right-3 top-16 z-50 max-h-[75vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl sm:absolute sm:left-0 sm:right-auto sm:top-full sm:mt-2 sm:w-80">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Notifications</h3>
              <p className="text-[11px] font-medium text-slate-500">
                {unreadCount > 0
                  ? `${unreadCount} active alert${unreadCount === 1 ? "" : "s"}`
                  : "All caught up"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadFeed(false)}
              disabled={loading}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
              aria-label="Refresh notifications"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
            </button>
          </div>

          <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
            {items.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <Bell className="mx-auto mb-2 h-6 w-6 text-slate-300" />
                <p className="text-xs font-semibold text-slate-500">No notifications yet</p>
              </div>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onNavigateUrl?.(item.url);
                  }}
                  className={`flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-slate-50 ${
                    item.is_unread ? "bg-indigo-50/40" : "bg-white"
                  }`}
                >
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-100">
                    {renderIcon(item.type)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="break-words text-xs font-bold text-slate-900">{item.title}</p>
                      {item.created_at && (
                        <span className="shrink-0 text-[10px] font-medium text-slate-400">
                          {formatRelativeTime(item.created_at)}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 break-words text-xs text-slate-600">{item.body}</p>
                  </div>
                  {item.is_unread && (
                    <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-indigo-600" />
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
