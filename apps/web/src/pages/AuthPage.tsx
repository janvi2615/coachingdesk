import { useEffect, useState, type FormEvent } from "react";
import {
  BookOpenCheck,
  Briefcase,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import type { LoginPortalTab } from "../types/api";

interface AuthPageProps {
  portalTab: LoginPortalTab;
  onChangePortalTab: (tab: LoginPortalTab) => void;
  isSupabaseConfigured: boolean;
  onSubmitStaffAuth: (params: {
    mode: "signin" | "signup";
    email: string;
    password: string;
  }) => Promise<{ needsEmailConfirmation?: boolean } | void>;
  onSubmitStaffPinLogin?: (phoneE164: string, pin: string) => Promise<void>;
  onSubmitStudentPinLogin: (phoneE164: string, pin: string) => Promise<void>;
  initialStudentPhone?: string;
  initialStudentPin?: string;
  initialStaffPhone?: string;
  initialStaffPin?: string;
  initialStaffMode?: "signin" | "signup";
  initialStaffEmail?: string;
  inviteBannerText?: string | null;
  autoLoginInProgress?: boolean;
  autoLoginError?: string | null;
}

const PORTAL_COPY: Record<
  LoginPortalTab,
  {
    label: string;
    headline: string;
    description: string;
  }
> = {
  staff: {
    label: "Institute / Teacher",
    headline: "Manage your coaching institute effortlessly",
    description:
      "Institute owners, administrators, and teachers can sign in with email & password or direct Teacher Mobile PIN.",
  },
  student: {
    label: "Student / Parent",
    headline: "Access your classes, attendance & fee receipts",
    description:
      "Students and parents can sign in directly using their registered 10-digit mobile number and 4-digit PIN.",
  },
};

export function normalizeIndianPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) {
    return `+91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith("91")) {
    return `+${digits}`;
  }
  return null;
}

function extractTenDigitPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits.slice(2);
  }
  return digits.slice(0, 10);
}

export function AuthPage({
  portalTab,
  onChangePortalTab,
  isSupabaseConfigured,
  onSubmitStaffAuth,
  onSubmitStaffPinLogin,
  onSubmitStudentPinLogin,
  initialStudentPhone = "",
  initialStudentPin = "",
  initialStaffPhone = "",
  initialStaffPin = "",
  initialStaffMode = "signin",
  initialStaffEmail = "",
  inviteBannerText = null,
  autoLoginInProgress = false,
  autoLoginError = null,
}: AuthPageProps) {
  // Staff (Email + Password OR Mobile + 4-digit PIN) state
  const [staffLoginMethod, setStaffLoginMethod] = useState<"email" | "pin">(() =>
    initialStaffMode === "signup"
      ? "email"
      : initialStaffPhone || initialStaffPin
        ? "pin"
        : "email",
  );
  const [authMode, setAuthMode] = useState<"signin" | "signup">(initialStaffMode);
  const [email, setEmail] = useState(initialStaffEmail);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [staffMobileInput, setStaffMobileInput] = useState(() =>
    extractTenDigitPhone(initialStaffPhone),
  );
  const [staffPinInput, setStaffPinInput] = useState(() =>
    initialStaffPin.replace(/\D/g, "").slice(0, 4),
  );
  const [showStaffPin, setShowStaffPin] = useState(false);

  // Student / Parent (Mobile + 4-digit PIN) state
  const [mobileInput, setMobileInput] = useState(() =>
    extractTenDigitPhone(initialStudentPhone),
  );
  const [pinInput, setPinInput] = useState(() =>
    initialStudentPin.replace(/\D/g, "").slice(0, 4),
  );
  const [showPin, setShowPin] = useState(false);

  // Shared UI state
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(autoLoginError);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (initialStudentPhone) {
      setMobileInput(extractTenDigitPhone(initialStudentPhone));
    }
    if (initialStudentPin) {
      setPinInput(initialStudentPin.replace(/\D/g, "").slice(0, 4));
    }
  }, [initialStudentPhone, initialStudentPin]);

  useEffect(() => {
    setAuthMode(initialStaffMode);
    if (initialStaffEmail) {
      setEmail(initialStaffEmail);
    }
    if (initialStaffMode === "signup") {
      setStaffLoginMethod("email");
    }
  }, [initialStaffEmail, initialStaffMode]);

  useEffect(() => {
    if (initialStaffPhone) {
      setStaffMobileInput(extractTenDigitPhone(initialStaffPhone));
      setStaffLoginMethod("pin");
    }
    if (initialStaffPin) {
      setStaffPinInput(initialStaffPin.replace(/\D/g, "").slice(0, 4));
      setStaffLoginMethod("pin");
    }
  }, [initialStaffPhone, initialStaffPin]);

  useEffect(() => {
    if (autoLoginError) {
      setErrorMessage(autoLoginError);
    }
  }, [autoLoginError]);

  const activeCopy = PORTAL_COPY[portalTab];

  function handleTabSwitch(nextTab: LoginPortalTab) {
    onChangePortalTab(nextTab);
    setErrorMessage(null);
    setSuccessMessage(null);
  }

  async function handleStaffSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setErrorMessage("Please enter a valid email address.");
      return;
    }
    if (password.length < 6) {
      setErrorMessage("Password must be at least 6 characters long.");
      return;
    }
    if (!isSupabaseConfigured) {
      setErrorMessage(
        "Staff authentication is not configured yet. Please verify Supabase environment settings.",
      );
      return;
    }

    setSubmitting(true);
    try {
      const result = await onSubmitStaffAuth({
        mode: authMode,
        email: trimmedEmail,
        password,
      });
      if (result?.needsEmailConfirmation) {
        setSuccessMessage(
          "Account created successfully! Please check your inbox for the confirmation link, then sign in.",
        );
        setAuthMode("signin");
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unable to sign in. Please check your credentials and try again.";
      if (authMode === "signup" && /already exists|already registered/i.test(message)) {
        setAuthMode("signin");
        setStaffLoginMethod("email");
        setErrorMessage("Account already exists — please Sign In");
      } else {
        setErrorMessage(message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStaffPinSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!onSubmitStaffPinLogin) {
      setErrorMessage("Teacher PIN login is currently unavailable.");
      return;
    }

    const normalized = normalizeIndianPhone(staffMobileInput);
    if (!normalized) {
      setErrorMessage("Please enter your registered 10-digit mobile number.");
      return;
    }

    const cleanedPin = staffPinInput.replace(/\D/g, "");
    if (!/^\d{4}$/.test(cleanedPin)) {
      setErrorMessage("Please enter your 4-digit Teacher PIN.");
      return;
    }

    setSubmitting(true);
    try {
      await onSubmitStaffPinLogin(normalized, cleanedPin);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Invalid mobile number or 4-digit Teacher PIN. Please check and try again.";
      setErrorMessage(message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStudentPinSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const normalized = normalizeIndianPhone(mobileInput);
    if (!normalized) {
      setErrorMessage("Please enter your registered 10-digit mobile number.");
      return;
    }

    const cleanedPin = pinInput.replace(/\D/g, "");
    if (!/^\d{4}$/.test(cleanedPin)) {
      setErrorMessage("Please enter your 4-digit Student Login PIN (e.g., 4829).");
      return;
    }

    setSubmitting(true);
    try {
      await onSubmitStudentPinLogin(normalized, cleanedPin);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Invalid mobile number or 4-digit PIN. Please verify your credentials.";
      setErrorMessage(message);
    } finally {
      setSubmitting(false);
    }
  }

  const isBusy = submitting || autoLoginInProgress;

  return (
    <div className="min-h-screen max-w-full overflow-x-hidden bg-[#F8FAFC] px-4 py-8 sm:flex sm:items-center sm:justify-center sm:px-6">
      <div className="mx-auto w-full max-w-md">
        {/* Brand Header */}
        <div className="mb-6 flex flex-col items-center justify-center text-center">
          <div className="mb-3 flex h-13 w-13 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-200">
            <GraduationCap className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#0F172A] sm:text-3xl">
            CoachingDesk
          </h1>
          <p className="mt-1 text-sm font-medium text-[#334155]">
            India&apos;s Modern Coaching Management Platform
          </p>
        </div>

        {/* Subtle Trust Highlight Strip */}
        <div className="mb-5 flex items-center justify-center rounded-xl border border-slate-200/80 bg-white/90 px-3 py-2 text-center shadow-xs">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Sparkles className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
            <span>10-Sec Attendance • Instant PDF Receipts • AI Test Generator</span>
          </p>
        </div>

        {/* Main Card */}
        <div className="rounded-3xl border border-slate-200/90 bg-white p-4 shadow-xl shadow-slate-200/60 sm:p-8">
          {/* Obvious Role Switcher */}
          <div
            role="tablist"
            aria-label="Portal Type"
            className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-100 p-1.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={portalTab === "staff"}
              onClick={() => handleTabSwitch("staff")}
              className={`flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-[11px] font-bold transition sm:gap-2 sm:px-3 sm:text-sm ${
                portalTab === "staff"
                  ? "bg-white text-indigo-700 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Briefcase className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
              <span className="whitespace-nowrap">Institute / Teacher</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={portalTab === "student"}
              onClick={() => handleTabSwitch("student")}
              className={`flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-[11px] font-bold transition sm:gap-2 sm:px-3 sm:text-sm ${
                portalTab === "student"
                  ? "bg-white text-emerald-700 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <BookOpenCheck className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
              <span className="whitespace-nowrap">Student / Parent</span>
            </button>
          </div>

          <div className="mt-6">
            <h2 className="text-xl font-extrabold text-[#0F172A]">{activeCopy.headline}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#334155]">{activeCopy.description}</p>
          </div>

          {autoLoginInProgress && (
            <div className="mt-4 flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-900 sm:text-sm">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-600" />
              <span>Signing in to Student Portal via secure 1-click link...</span>
            </div>
          )}

          {portalTab === "staff" && inviteBannerText && (
            <div
              role="status"
              className="mt-4 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs font-semibold leading-relaxed text-indigo-900 sm:text-sm"
            >
              {inviteBannerText}
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800 sm:text-sm"
            >
              {errorMessage}
            </div>
          )}

          {successMessage && (
            <div className="mt-4 flex gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800 sm:text-sm">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>{successMessage}</span>
            </div>
          )}

          {portalTab === "staff" ? (
            <>
              {authMode === "signin" && onSubmitStaffPinLogin && (
                <div className="mt-5 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setStaffLoginMethod("email");
                      setErrorMessage(null);
                    }}
                    className={`min-h-[40px] rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                      staffLoginMethod === "email"
                        ? "bg-white text-indigo-700 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Email &amp; Password
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStaffLoginMethod("pin");
                      setErrorMessage(null);
                    }}
                    className={`min-h-[40px] rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                      staffLoginMethod === "pin"
                        ? "bg-white text-indigo-700 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Mobile &amp; 4-Digit PIN
                  </button>
                </div>
              )}

              {staffLoginMethod === "pin" && authMode === "signin" && onSubmitStaffPinLogin ? (
                <form onSubmit={handleStaffPinSubmit} className="mt-5 space-y-4" noValidate>
                  <div>
                    <label
                      htmlFor="staff-mobile"
                      className="block text-sm font-bold text-[#334155]"
                    >
                      Teacher Registered Mobile Number
                    </label>
                    <div className="mt-1.5 flex overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 focus-within:border-indigo-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-indigo-100">
                      <span className="inline-flex min-h-[46px] items-center gap-1 border-r border-slate-200 bg-slate-100 px-3 text-sm font-bold text-slate-700">
                        <Phone className="h-3.5 w-3.5 text-indigo-600" />
                        +91
                      </span>
                      <input
                        id="staff-mobile"
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel-national"
                        maxLength={10}
                        value={staffMobileInput}
                        onChange={(event) =>
                          setStaffMobileInput(event.target.value.replace(/\D/g, ""))
                        }
                        placeholder="10-digit mobile number"
                        className="min-h-[46px] w-full bg-transparent px-3.5 py-2.5 text-[15px] font-medium text-[#0F172A] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="staff-pin" className="block text-sm font-bold text-[#334155]">
                      4-Digit Teacher PIN
                    </label>
                    <div className="relative mt-1.5">
                      <KeyRound className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-indigo-600" />
                      <input
                        id="staff-pin"
                        type={showStaffPin ? "text" : "password"}
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={4}
                        value={staffPinInput}
                        onChange={(event) =>
                          setStaffPinInput(event.target.value.replace(/\D/g, "").slice(0, 4))
                        }
                        placeholder="4-digit PIN"
                        className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pr-11 pl-10 text-[15px] font-bold tracking-[0.25em] text-[#0F172A] focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                      <button
                        type="button"
                        onClick={() => setShowStaffPin((prev) => !prev)}
                        aria-label={showStaffPin ? "Hide Teacher PIN" : "Show Teacher PIN"}
                        className="absolute inset-y-0 right-1 flex min-w-[42px] items-center justify-center text-slate-500 hover:text-slate-700"
                      >
                        {showStaffPin ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-500">
                      Enter the 4-digit PIN sent by your coaching institute on WhatsApp to sign in directly.
                    </p>
                  </div>

                  <button
                    type="submit"
                    disabled={isBusy}
                    className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-indigo-400"
                  >
                    {isBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>Teacher PIN Login</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleStaffSubmit} className="mt-5 space-y-4" noValidate>
                  <div>
                    <label htmlFor="auth-email" className="block text-sm font-bold text-[#334155]">
                      Email Address
                    </label>
                    <div className="relative mt-1.5">
                      <Mail className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-slate-400" />
                      <input
                        id="auth-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        placeholder="name@coaching.in"
                        className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pr-3.5 pl-10 text-[15px] font-medium text-[#0F172A] transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="auth-password"
                      className="block text-sm font-bold text-[#334155]"
                    >
                      Password
                    </label>
                    <div className="relative mt-1.5">
                      <Lock className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-slate-400" />
                      <input
                        id="auth-password"
                        type={showPassword ? "text" : "password"}
                        autoComplete={authMode === "signin" ? "current-password" : "new-password"}
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        placeholder="Minimum 6 characters"
                        className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pr-11 pl-10 text-[15px] font-medium text-[#0F172A] transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        className="absolute inset-y-0 right-1 flex min-w-[42px] items-center justify-center text-slate-500 hover:text-slate-700"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isBusy}
                    className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-indigo-400"
                  >
                    {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>
                      {authMode === "signin"
                        ? "Institute / Teacher Sign In"
                        : "Create Institute / Teacher Account"}
                    </span>
                  </button>
                </form>
              )}

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 text-xs sm:text-sm">
                <span className="text-[#334155]">
                  {authMode === "signin" ? "New to CoachingDesk?" : "Already have an account?"}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode((prev) => (prev === "signin" ? "signup" : "signin"));
                    setStaffLoginMethod("email");
                    setErrorMessage(null);
                    setSuccessMessage(null);
                  }}
                  className="min-h-[38px] font-bold text-indigo-600 hover:text-indigo-800 transition"
                >
                  {authMode === "signin" ? "Create New Account" : "Sign In to Existing Account"}
                </button>
              </div>
            </>
          ) : (
            <form onSubmit={handleStudentPinSubmit} className="mt-5 space-y-4" noValidate>
              <div>
                <label
                  htmlFor="student-mobile"
                  className="block text-sm font-bold text-[#334155]"
                >
                  Registered Mobile Number
                </label>
                <div className="mt-1.5 flex overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 focus-within:border-emerald-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-emerald-100">
                  <span className="inline-flex min-h-[46px] items-center gap-1 border-r border-slate-200 bg-slate-100 px-3 text-sm font-bold text-slate-700">
                    <Phone className="h-3.5 w-3.5 text-emerald-600" />
                    +91
                  </span>
                  <input
                    id="student-mobile"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    maxLength={10}
                    value={mobileInput}
                    onChange={(event) => setMobileInput(event.target.value.replace(/\D/g, ""))}
                    placeholder="10-digit mobile number"
                    className="min-h-[46px] w-full bg-transparent px-3.5 py-2.5 text-[15px] font-medium text-[#0F172A] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="student-pin" className="block text-sm font-bold text-[#334155]">
                  4-Digit Login PIN
                </label>
                <div className="relative mt-1.5">
                  <KeyRound className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-emerald-600" />
                  <input
                    id="student-pin"
                    type={showPin ? "text" : "password"}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={4}
                    value={pinInput}
                    onChange={(event) =>
                      setPinInput(event.target.value.replace(/\D/g, "").slice(0, 4))
                    }
                    placeholder="4-digit PIN (e.g. 4829)"
                    className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pr-11 pl-10 text-[15px] font-bold tracking-[0.25em] text-[#0F172A] focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin((prev) => !prev)}
                    aria-label={showPin ? "Hide PIN" : "Show PIN"}
                    className="absolute inset-y-0 right-1 flex min-w-[42px] items-center justify-center text-slate-500 hover:text-slate-700"
                  >
                    {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-slate-500">
                  Enter the 4-digit PIN received from your coaching institute via WhatsApp.
                </p>
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-400"
              >
                {isBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Student Portal Login</span>
              </button>
            </form>
          )}
        </div>

        {/* Security / Privacy Trust Badge */}
        <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-xs font-medium text-slate-500">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>Every institute&apos;s data is strictly isolated, encrypted &amp; private.</span>
        </p>
      </div>
    </div>
  );
}
