import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, LogOut, RotateCcw } from "lucide-react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: "",
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "Something went wrong while rendering CoachingDesk.",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("CoachingDesk UI ErrorBoundary caught:", error, info);
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, message: "" });
    window.location.reload();
  };

  private handleResetAndSignOut = (): void => {
    try {
      window.localStorage.clear();
    } catch {
      // Ignore storage errors
    }
    try {
      window.sessionStorage.clear();
    } catch {
      // Ignore storage errors
    }
    window.location.replace("/");
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 text-[#0F172A]">
          <div className="w-full max-w-md rounded-3xl border border-rose-200 bg-white p-7 text-center shadow-sm">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-100 text-rose-700">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h1 className="mt-4 font-['Plus_Jakarta_Sans',sans-serif] text-lg font-extrabold text-slate-900">
              Unable to Load CoachingDesk
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              {this.state.message}
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-sky-700"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry
              </button>
              <button
                type="button"
                onClick={this.handleResetAndSignOut}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out &amp; Reset
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
