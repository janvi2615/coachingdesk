import { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function isRunningStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
    nav.standalone === true
  );
}

function isIosBrowser(): boolean {
  if (typeof window === "undefined") return false;
  const ua = window.navigator.userAgent.toLowerCase();
  return /iphone|ipad|ipod/.test(ua);
}

export function InstallAppButton() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [standalone, setStandalone] = useState(() => isRunningStandalone());
  const [showIosGuide, setShowIosGuide] = useState(false);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setStandalone(true);
      setDeferredPrompt(null);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  if (standalone) {
    return null;
  }

  const ios = isIosBrowser();

  async function handleClick() {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setDeferredPrompt(null);
      }
      return;
    }
    setShowIosGuide(true);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-bold text-sky-800 transition hover:bg-sky-100"
        title="Install CoachingDesk App on your home screen"
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden sm:inline">Install CoachingDesk App</span>
        <span className="sm:hidden">Install App</span>
      </button>

      {showIosGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Install CoachingDesk App"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-base font-extrabold text-slate-900">
                Install CoachingDesk App
              </h2>
              <button
                type="button"
                aria-label="Close install instructions"
                onClick={() => setShowIosGuide(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {ios ? (
              <ol className="mt-3 space-y-2 text-xs leading-relaxed text-slate-600">
                <li>
                  1. Tap the{" "}
                  <span className="inline-flex items-center gap-1 font-bold text-slate-900">
                    <Share className="h-3.5 w-3.5 text-sky-600" /> Share
                  </span>{" "}
                  button in Safari&apos;s toolbar.
                </li>
                <li>
                  2. Scroll down and tap{" "}
                  <strong className="text-slate-900">Add to Home Screen</strong>.
                </li>
                <li>
                  3. Tap <strong className="text-slate-900">Add</strong> to launch CoachingDesk
                  like a native app.
                </li>
              </ol>
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-slate-600">
                Open your browser menu (⋮) and choose{" "}
                <strong className="text-slate-900">Install App</strong> or{" "}
                <strong className="text-slate-900">Add to Home screen</strong> to use CoachingDesk
                offline in standalone mode.
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}
