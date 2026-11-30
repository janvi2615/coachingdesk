import { useCallback, useEffect, useState } from "react";

import { ErrorBanner } from "./components/ErrorBanner";
import { LoadingScreen } from "./components/LoadingScreen";
import { apiStaffPinLogin, apiStudentPinLogin, createInstitute, fetchMe } from "./lib/api";
import { getPublicEnv } from "./lib/env";
import { getPublicInviteContext } from "./lib/operationsClient";
import { getSupabaseClient } from "./lib/supabase";
import { AuthPage, normalizeIndianPhone } from "./pages/AuthPage";
import { InstituteSetupPage } from "./pages/InstituteSetupPage";
import { PublicFeePayPage } from "./pages/PublicFeePayPage";
import { OwnerDashboard } from "./pages/dashboards/OwnerDashboard";
import { StudentDashboard } from "./pages/dashboards/StudentDashboard";
import { TeacherDashboard } from "./pages/dashboards/TeacherDashboard";
import type { LoginPortalTab, MeResponse } from "./types/api";

const PORTAL_TAB_STORAGE_KEY = "coachingdesk_portal_tab";
const SELECTED_INSTITUTE_STORAGE_KEY = "coachingdesk_selected_institute";
const STUDENT_SESSION_STORAGE_KEY = "coachingdesk_student_session";
const STAFF_PIN_TOKEN_STORAGE_KEY = "coachingdesk_staff_pin_token";

interface StoredStudentSession {
  accessToken: string;
  phoneE164: string;
  studentName: string;
}

interface QueryAutoLoginParams {
  phone: string;
  pin: string;
}

interface TeacherInviteQueryParams {
  inviteEmail: string;
  instituteId: string;
}

function readStoredPortalTab(): LoginPortalTab {
  try {
    const saved = window.localStorage.getItem(PORTAL_TAB_STORAGE_KEY);
    return saved === "student" ? "student" : "staff";
  } catch {
    return "staff";
  }
}

function writeStoredPortalTab(tab: LoginPortalTab): void {
  try {
    window.localStorage.setItem(PORTAL_TAB_STORAGE_KEY, tab);
  } catch {
    // Ignore storage errors.
  }
}

function readStoredInstituteId(): string | null {
  try {
    return window.localStorage.getItem(SELECTED_INSTITUTE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredInstituteId(id: string | null): void {
  try {
    if (id) {
      window.localStorage.setItem(SELECTED_INSTITUTE_STORAGE_KEY, id);
    } else {
      window.localStorage.removeItem(SELECTED_INSTITUTE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

function readStoredStudentSession(): StoredStudentSession | null {
  try {
    const raw = window.localStorage.getItem(STUDENT_SESSION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<StoredStudentSession>;
    if (
      typeof parsed.accessToken === "string" &&
      parsed.accessToken &&
      typeof parsed.phoneE164 === "string"
    ) {
      return {
        accessToken: parsed.accessToken,
        phoneE164: parsed.phoneE164,
        studentName: typeof parsed.studentName === "string" ? parsed.studentName : "",
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredStudentSession(session: StoredStudentSession | null): void {
  try {
    if (session) {
      window.localStorage.setItem(STUDENT_SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      window.localStorage.removeItem(STUDENT_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

function readStoredStaffPinToken(): string | null {
  try {
    const token = window.localStorage.getItem(STAFF_PIN_TOKEN_STORAGE_KEY);
    return token && token.trim() ? token : null;
  } catch {
    return null;
  }
}

function writeStoredStaffPinToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(STAFF_PIN_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(STAFF_PIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

function isSignupPathname(): boolean {
  try {
    return window.location.pathname.replace(/\/+$/, "").toLowerCase() === "/signup";
  } catch {
    return false;
  }
}

function readPayFeeQueryParam(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const feeId = (params.get("pay_fee") ?? "").trim();
    return feeId || null;
  } catch {
    return null;
  }
}

function readStudentQueryParams(): QueryAutoLoginParams | null {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("role") !== "student") {
      return null;
    }
    const phone = (params.get("phone") ?? "").trim();
    const pin = (params.get("pin") ?? "").trim();
    if (!phone && !pin) {
      return null;
    }
    return { phone, pin };
  } catch {
    return null;
  }
}

function readStaffQueryParams(): QueryAutoLoginParams | null {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("role") !== "staff") {
      return null;
    }
    const phone = (params.get("phone") ?? "").trim();
    const pin = (params.get("pin") ?? "").trim();
    if (!phone && !pin) {
      return null;
    }
    return { phone, pin };
  } catch {
    return null;
  }
}

function readTeacherInviteQueryParams(): TeacherInviteQueryParams | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const inviteEmail = (params.get("inviteEmail") ?? "").trim().toLowerCase();
    const instituteId = (params.get("instituteId") ?? "").trim();
    if (!inviteEmail && !instituteId && !isSignupPathname()) {
      return null;
    }
    return { inviteEmail, instituteId };
  } catch {
    return null;
  }
}

function clearUrlQueryParams(): void {
  try {
    const isSignup = isSignupPathname();
    if (window.location.search || isSignup) {
      window.history.replaceState({}, "", "/");
    }
  } catch {
    // Ignore history errors.
  }
}

export function App() {
  const env = getPublicEnv();
  const supabase = getSupabaseClient();

  const [publicPayFeeId, setPublicPayFeeId] = useState<string | null>(() => readPayFeeQueryParam());
  const [initialQuery] = useState<QueryAutoLoginParams | null>(() => readStudentQueryParams());
  const [initialStaffPinQuery] = useState<QueryAutoLoginParams | null>(() =>
    readStaffQueryParams(),
  );
  const [initialTeacherInvite] = useState<TeacherInviteQueryParams | null>(() =>
    readTeacherInviteQueryParams(),
  );
  const [inviteInstituteName, setInviteInstituteName] = useState<string>("");
  const [portalTab, setPortalTab] = useState<LoginPortalTab>(() =>
    initialQuery
      ? "student"
      : initialTeacherInvite || initialStaffPinQuery
        ? "staff"
        : readStoredPortalTab(),
  );
  const [studentSession, setStudentSession] = useState<StoredStudentSession | null>(() =>
    initialQuery || initialTeacherInvite || initialStaffPinQuery
      ? null
      : readStoredStudentSession(),
  );
  const [authReady, setAuthReady] = useState<boolean>(
    () =>
      supabase === null ||
      Boolean(initialQuery) ||
      Boolean(initialStaffPinQuery) ||
      Boolean(initialTeacherInvite) ||
      Boolean(readStoredStudentSession()) ||
      Boolean(readStoredStaffPinToken()),
  );
  const [accessToken, setAccessToken] = useState<string | null>(() =>
    initialQuery || initialTeacherInvite ? null : readStoredStaffPinToken(),
  );
  const [meData, setMeData] = useState<MeResponse | null>(null);
  const [meLoading, setMeLoading] = useState<boolean>(false);
  const [meError, setMeError] = useState<string | null>(null);
  const [selectedInstituteId, setSelectedInstituteId] = useState<string | null>(() =>
    readStoredInstituteId(),
  );
  const [studentPreviewRequested, setStudentPreviewRequested] = useState<boolean>(false);
  const [ownerViewAsTeacher, setOwnerViewAsTeacher] = useState<boolean>(false);
  const [autoLoginInProgress, setAutoLoginInProgress] = useState<boolean>(false);
  const [autoLoginError, setAutoLoginError] = useState<string | null>(null);

  const loadMe = useCallback(async (token: string) => {
    setMeLoading(true);
    setMeError(null);
    try {
      const data = await fetchMe(token);
      const memberships = Array.isArray(data?.memberships) ? data.memberships : [];
      setMeData({ ...data, memberships });
      setSelectedInstituteId((current) => {
        if (current && memberships.some((m) => m.institute_id === current)) {
          return current;
        }
        const firstId = memberships[0]?.institute_id ?? null;
        writeStoredInstituteId(firstId);
        return firstId;
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Aapki profile load karne mein error aaya.";
      setMeError(message);
    } finally {
      setMeLoading(false);
    }
  }, []);

  useEffect(() => {
    const storedStaffPinToken =
      initialQuery || initialTeacherInvite || initialStaffPinQuery
        ? null
        : readStoredStaffPinToken();
    if (storedStaffPinToken) {
      setAccessToken(storedStaffPinToken);
      setAuthReady(true);
      void loadMe(storedStaffPinToken);
    }

    if (!supabase) {
      return;
    }

    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) {
        return;
      }
      if (initialQuery || initialStaffPinQuery) {
        setAuthReady(true);
        return;
      }
      const token = data.session?.access_token ?? null;
      if (token) {
        writeStoredStaffPinToken(null);
        writeStoredStudentSession(null);
        setStudentSession(null);
        setAccessToken(token);
        setAuthReady(true);
        void loadMe(token);
        return;
      }
      const fallbackStaffToken = readStoredStaffPinToken();
      if (!fallbackStaffToken) {
        setAccessToken(null);
      }
      setAuthReady(true);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      const token = session?.access_token ?? null;
      if (token) {
        writeStoredStaffPinToken(null);
        writeStoredStudentSession(null);
        setStudentSession(null);
        setAccessToken(token);
        setAuthReady(true);
        void loadMe(token);
      } else if (!readStoredStaffPinToken()) {
        setAccessToken(null);
        setAuthReady(true);
        setMeData(null);
        setMeError(null);
        setStudentPreviewRequested(false);
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [supabase, loadMe, initialQuery, initialStaffPinQuery, initialTeacherInvite]);

  const handleStaffPinLogin = useCallback(
    async (phone: string, pin: string) => {
      const normalizedPhone = normalizeIndianPhone(phone) ?? phone.trim();
      const cleanedPin = pin.replace(/\D/g, "").slice(0, 4);
      const res = await apiStaffPinLogin(normalizedPhone, cleanedPin);
      writeStoredPortalTab("staff");
      setPortalTab("staff");
      writeStoredStudentSession(null);
      setStudentSession(null);
      writeStoredStaffPinToken(res.access_token);
      setAccessToken(res.access_token);
      await loadMe(res.access_token);
    },
    [loadMe],
  );

  const handleStudentPinLogin = useCallback(async (phone: string, pin: string) => {
    const normalizedPhone = normalizeIndianPhone(phone) ?? phone.trim();
    const cleanedPin = pin.replace(/\D/g, "").slice(0, 4);
    const res = await apiStudentPinLogin(normalizedPhone, cleanedPin);
    const nextSession: StoredStudentSession = {
      accessToken: res.access_token,
      phoneE164: res.student.phone_e164,
      studentName: res.student.full_name,
    };
    writeStoredPortalTab("student");
    setPortalTab("student");
    writeStoredStaffPinToken(null);
    writeStoredStudentSession(nextSession);
    setStudentSession(nextSession);
    setAccessToken(null);
    setMeData(null);
  }, []);

  useEffect(() => {
    if (!initialStaffPinQuery) {
      return;
    }
    writeStoredPortalTab("staff");
    setPortalTab("staff");
    clearUrlQueryParams();

    const normalized = normalizeIndianPhone(initialStaffPinQuery.phone);
    const cleanedPin = initialStaffPinQuery.pin.replace(/\D/g, "");
    if (!normalized || !/^\d{4}$/.test(cleanedPin)) {
      return;
    }

    let active = true;
    setAutoLoginInProgress(true);
    setAutoLoginError(null);
    void handleStaffPinLogin(normalized, cleanedPin)
      .catch((err) => {
        if (!active) {
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : "1-Click teacher login failed. Please verify your mobile number and 4-digit PIN.";
        setAutoLoginError(message);
      })
      .finally(() => {
        if (active) {
          setAutoLoginInProgress(false);
        }
      });

    return () => {
      active = false;
    };
  }, [initialStaffPinQuery, handleStaffPinLogin]);

  useEffect(() => {
    if (!initialQuery) {
      return;
    }
    writeStoredPortalTab("student");
    setPortalTab("student");
    clearUrlQueryParams();

    const normalized = normalizeIndianPhone(initialQuery.phone);
    const cleanedPin = initialQuery.pin.replace(/\D/g, "");
    if (!normalized || !/^\d{4}$/.test(cleanedPin)) {
      return;
    }

    let active = true;
    setAutoLoginInProgress(true);
    setAutoLoginError(null);
    void handleStudentPinLogin(normalized, cleanedPin)
      .catch((err) => {
        if (!active) {
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : "1-Click student login failed. Please verify your registered mobile number and 4-digit PIN.";
        setAutoLoginError(message);
      })
      .finally(() => {
        if (active) {
          setAutoLoginInProgress(false);
        }
      });

    return () => {
      active = false;
    };
  }, [initialQuery, handleStudentPinLogin]);

  useEffect(() => {
    if (!initialTeacherInvite || !initialTeacherInvite.instituteId) {
      return;
    }
    let active = true;
    void getPublicInviteContext(
      initialTeacherInvite.instituteId,
      initialTeacherInvite.inviteEmail,
    )
      .then((res) => {
        if (active && res.institute_name) {
          setInviteInstituteName(res.institute_name);
        }
      })
      .catch(() => {
        // Ignore non-critical invite context lookup errors on offline/demo hosts.
      });
    return () => {
      active = false;
    };
  }, [initialTeacherInvite]);

  function handlePortalTabChange(nextTab: LoginPortalTab) {
    setPortalTab(nextTab);
    writeStoredPortalTab(nextTab);
  }

  function handleSelectInstitute(instituteId: string) {
    setSelectedInstituteId(instituteId);
    setOwnerViewAsTeacher(false);
    writeStoredInstituteId(instituteId);
  }

  async function handleSubmitStaffAuth(params: {
    mode: "signin" | "signup";
    email: string;
    password: string;
  }) {
    if (!supabase) {
      throw new Error("Supabase configuration missing hai.");
    }
    handlePortalTabChange("staff");

    if (params.mode === "signup") {
      const { data, error } = await supabase.auth.signUp({
        email: params.email,
        password: params.password,
      });
      if (error) {
        throw new Error(error.message);
      }
      if (!data.session) {
        return { needsEmailConfirmation: true };
      }
      return;
    }

    const { error } = await supabase.auth.signInWithPassword({
      email: params.email,
      password: params.password,
    });
    if (error) {
      throw new Error(error.message);
    }
  }

  async function handleSignOut() {
    clearUrlQueryParams();
    writeStoredStudentSession(null);
    writeStoredStaffPinToken(null);
    writeStoredInstituteId(null);
    setStudentSession(null);
    setSelectedInstituteId(null);
    setMeData(null);
    setMeError(null);
    setAccessToken(null);
    setStudentPreviewRequested(false);
    setOwnerViewAsTeacher(false);
    setAutoLoginError(null);
    if (supabase) {
      await supabase.auth.signOut();
    }
  }

  async function handleCreateInstitute(payload: { name: string; slug: string }) {
    if (!accessToken) {
      throw new Error("Your session has expired. Please sign in again.");
    }
    const created = await createInstitute(accessToken, payload);
    setMeData((prev) => {
      if (!prev) {
        return prev;
      }
      return {
        ...prev,
        memberships: [...prev.memberships, created.institute],
      };
    });
    handleSelectInstitute(created.institute.institute_id);
  }

  if (publicPayFeeId) {
    return (
      <PublicFeePayPage
        feeId={publicPayFeeId}
        onGoToPortal={() => {
          clearUrlQueryParams();
          setPublicPayFeeId(null);
        }}
      />
    );
  }

  if (!authReady) {
    return <LoadingScreen message="Checking login session..." />;
  }

  if (studentSession) {
    return (
      <StudentDashboard
        userEmail={studentSession.phoneE164}
        accessToken={studentSession.accessToken}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  const teacherInviteBanner = initialTeacherInvite
    ? initialTeacherInvite.inviteEmail || initialTeacherInvite.instituteId
      ? `You've been invited to join ${inviteInstituteName || "your Coaching Institute"}. Set your password below to activate your Teacher account.`
      : "Please sign up below to activate your account or start a new Coaching Workspace."
    : null;

  if (!accessToken) {
    return (
      <AuthPage
        portalTab={portalTab}
        onChangePortalTab={handlePortalTabChange}
        isSupabaseConfigured={env.isSupabaseConfigured}
        onSubmitStaffAuth={handleSubmitStaffAuth}
        onSubmitStaffPinLogin={handleStaffPinLogin}
        onSubmitStudentPinLogin={handleStudentPinLogin}
        initialStudentPhone={initialQuery?.phone ?? ""}
        initialStudentPin={initialQuery?.pin ?? ""}
        initialStaffPhone={initialStaffPinQuery?.phone ?? ""}
        initialStaffPin={initialStaffPinQuery?.pin ?? ""}
        initialStaffMode={initialTeacherInvite ? "signup" : "signin"}
        initialStaffEmail={initialTeacherInvite?.inviteEmail ?? ""}
        inviteBannerText={teacherInviteBanner}
        autoLoginInProgress={autoLoginInProgress}
        autoLoginError={autoLoginError}
      />
    );
  }

  if (meLoading && !meData) {
    return <LoadingScreen message="Loading your coaching workspace..." />;
  }

  if (meError && !meData) {
    return (
      <ErrorBanner
        title="Failed to Load Profile"
        message={meError}
        onRetry={() => void loadMe(accessToken)}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  if (!meData) {
    return <LoadingScreen />;
  }

  if (meData.memberships.length === 0) {
    if (portalTab === "student" || studentPreviewRequested) {
      return (
        <StudentDashboard
          userEmail={meData.user.email}
          accessToken={accessToken}
          onBackToSetup={
            studentPreviewRequested ? () => setStudentPreviewRequested(false) : undefined
          }
          onSignOut={() => void handleSignOut()}
        />
      );
    }

    return (
      <InstituteSetupPage
        userEmail={meData.user.email}
        onCreateInstitute={handleCreateInstitute}
        onRefreshMemberships={() => loadMe(accessToken)}
        onPreviewStudentPortal={() => setStudentPreviewRequested(true)}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  const activeMembership =
    meData.memberships.find((m) => m.institute_id === selectedInstituteId) ??
    meData.memberships[0];

  if (activeMembership.role === "owner" || activeMembership.role === "admin") {
    if (ownerViewAsTeacher) {
      return (
        <TeacherDashboard
          userEmail={meData.user.email}
          accessToken={accessToken}
          memberships={meData.memberships}
          activeMembership={activeMembership}
          onSelectInstitute={handleSelectInstitute}
          onSwitchToOwnerView={() => setOwnerViewAsTeacher(false)}
          onSignOut={() => void handleSignOut()}
        />
      );
    }

    return (
      <OwnerDashboard
        userEmail={meData.user.email}
        accessToken={accessToken}
        memberships={meData.memberships}
        activeMembership={activeMembership}
        onSelectInstitute={handleSelectInstitute}
        onSwitchToTeacherView={() => setOwnerViewAsTeacher(true)}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  return (
    <TeacherDashboard
      userEmail={meData.user.email}
      accessToken={accessToken}
      memberships={meData.memberships}
      activeMembership={activeMembership}
      onSelectInstitute={handleSelectInstitute}
      onSignOut={() => void handleSignOut()}
    />
  );
}

export default App;
