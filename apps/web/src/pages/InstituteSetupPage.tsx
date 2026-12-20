import { useState, type FormEvent } from "react";
import { ArrowRight, Building2, Eye, Loader2, RefreshCw, Sparkles } from "lucide-react";

import { ApiRequestError } from "../lib/api";
import { TopBar } from "../components/TopBar";

interface InstituteSetupPageProps {
  userEmail: string | null;
  onCreateInstitute: (payload: {
    name: string;
    slug: string;
    confirm_new_institute?: boolean;
  }) => Promise<void>;
  onRefreshMemberships: () => Promise<void>;
  onPreviewStudentPortal: () => void;
  onSignOut: () => void;
}

function toSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export function InstituteSetupPage({
  userEmail,
  onCreateInstitute,
  onRefreshMemberships,
  onPreviewStudentPortal,
  onSignOut,
}: InstituteSetupPageProps) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmDuplicatePrompt, setConfirmDuplicatePrompt] = useState(false);

  function handleNameChange(nextName: string) {
    setName(nextName);
    if (!slugEdited) {
      setSlug(toSlug(nextName));
    }
  }

  async function submitInstitute(confirmDuplicate: boolean) {
    setErrorMessage(null);

    const cleanedName = name.trim();
    const cleanedSlug = (slug.trim() || toSlug(cleanedName)).toLowerCase();

    if (cleanedName.length < 2) {
      setErrorMessage("Please enter an institute name with at least 2 characters.");
      return;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanedSlug) || cleanedSlug.length < 2) {
      setErrorMessage("Web slug must contain only lowercase letters, numbers, and hyphens.");
      return;
    }

    setSubmitting(true);
    try {
      await onCreateInstitute({
        name: cleanedName,
        slug: cleanedSlug,
        ...(confirmDuplicate ? { confirm_new_institute: true } : {}),
      });
      setConfirmDuplicatePrompt(false);
    } catch (err) {
      if (
        err instanceof ApiRequestError &&
        err.status === 409 &&
        /already belong to an existing/i.test(err.message)
      ) {
        setConfirmDuplicatePrompt(true);
      }
      const message =
        err instanceof Error
          ? err.message
          : "Unable to create institute workspace. Please try again.";
      setErrorMessage(message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitInstitute(false);
  }

  async function handleRefresh() {
    setRefreshing(true);
    setErrorMessage(null);
    try {
      await onRefreshMemberships();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="min-h-screen max-w-full overflow-x-hidden bg-[#F8FAFC]">
      <TopBar
        userEmail={userEmail}
        memberships={[]}
        selectedInstituteId={null}
        onSelectInstitute={() => undefined}
        onSignOut={onSignOut}
        portalLabel="Setup"
      />

      <main className="mx-auto max-w-xl px-4 py-8 sm:px-6 sm:py-12">
        <div className="rounded-3xl border border-slate-200/90 bg-white p-6 shadow-xl shadow-slate-200/50 sm:p-8">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            <Sparkles className="h-3.5 w-3.5" />
            Step 1: Institute Setup
          </div>

          <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-[#0F172A] sm:text-3xl">
            Create Your Coaching Institute
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#334155]">
            You are not associated with any coaching institute yet. If you are an institute owner, enter your coaching details below to set up your workspace.
          </p>

          {errorMessage && (
            <div
              role="alert"
              className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 sm:text-sm"
            >
              <p>{errorMessage}</p>
              {confirmDuplicatePrompt && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void submitInstitute(true)}
                    className="inline-flex min-h-[38px] items-center justify-center rounded-xl bg-rose-700 px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-rose-800 disabled:opacity-60"
                  >
                    Yes, Create Another Institute
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleRefresh()}
                    className="inline-flex min-h-[38px] items-center justify-center rounded-xl border border-rose-300 bg-white px-3.5 py-1.5 text-xs font-bold text-rose-800 transition hover:bg-rose-100"
                  >
                    Load Existing Institute
                  </button>
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            <div>
              <label
                htmlFor="institute-name"
                className="block text-sm font-bold text-[#334155]"
              >
                Coaching Institute Name
              </label>
              <div className="relative mt-1.5">
                <Building2 className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-slate-400" />
                <input
                  id="institute-name"
                  type="text"
                  value={name}
                  onChange={(event) => handleNameChange(event.target.value)}
                  placeholder="e.g. Apex Coaching Classes"
                  className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pr-3.5 pl-10 text-[15px] font-medium text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="institute-slug"
                className="block text-sm font-bold text-[#334155]"
              >
                Unique Web ID (Slug)
              </label>
              <input
                id="institute-slug"
                type="text"
                value={slug}
                onChange={(event) => {
                  setSlugEdited(true);
                  setSlug(event.target.value.toLowerCase());
                }}
                placeholder="apex-coaching-classes"
                className="mt-1.5 min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[15px] font-medium text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
              <p className="mt-1.5 text-xs text-slate-500">
                Identifier URL: <span className="font-medium text-slate-700">/{slug || "your-slug"}</span>
              </p>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowRight className="h-4 w-4" />
              )}
              <span>Create Coaching Workspace</span>
            </button>
          </form>

          <div className="mt-6 flex flex-col gap-2.5 border-t border-slate-100 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 sm:w-auto"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              <span>Check Staff Invites</span>
            </button>

            <button
              type="button"
              onClick={onPreviewStudentPortal}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100 sm:w-auto"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Preview Student Portal</span>
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
