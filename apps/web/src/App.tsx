import { useCallback, useEffect, useRef, useState } from "react";

import { ErrorBanner } from "./components/ErrorBanner";
import { LoadingScreen } from "./components/LoadingScreen";
import { OwnerPaywallScreen } from "./components/OwnerPaywallScreen";
import { PortalMaintenanceScreen } from "./components/PortalMaintenanceScreen";
import { SuperAdminGateCard } from "./components/SuperAdminGateCard";
import {
  ApiRequestError,
  apiStaffPinLogin,
  apiStudentPinLogin,
  createInstitute,
  fetchMe,
  SUBSCRIPTION_EXPIRED_EVENT,
} from "./lib/api";
import { getPublicEnv } from "./lib/env";
import { getPublicInviteContext } from "./lib/operationsClient";
import {
  fetchInstituteSubscription,
  fetchSuperAdminAuthStatus,
  getOwnerFallbackMode,
  getStoredSuperAdminToken,
  setOwnerFallbackMode,
  setStoredSuperAdminToken,
} from "./lib/subscriptionClient";
import { getSupabaseClient } from "./lib/supabase";
import { AuthPage, normalizeIndianPhone } from "./pages/AuthPage";
import { InstituteSetupPage } from "./pages/InstituteSetupPage";
import { PublicFeePayPage } from "./pages/PublicFeePayPage";
import { SuperAdminDashboard } from "./pages/SuperAdminDashboard";
import { OwnerDashboard } from "./pages/dashboards/OwnerDashboard";
import { StudentDashboard } from "./pages/dashboards/StudentDashboard";
import { TeacherDashboard } from "./pages/dashboards/TeacherDashboard";
import type {
  InstituteMembership,
  LoginPortalTab,
  MeResponse,
  StaffRole,
  SubscriptionStatusResponse,
} from "./types/api";

const PORTAL_TAB_STORAGE_KEY = "coachingdesk_portal_tab";
const SELECTED_INSTITUTE_STORAGE_KEY = "coachingdesk_selected_institute";
const STUDENT_SESSION_STORAGE_KEY = "coachingdesk_student_session";
const STAFF_PIN_TOKEN_STORAGE_KEY = "coachingdesk_staff_pin_token";
const ACTIVE_ROLE_STORAGE_KEY = "coachingdesk_active_role";

export const ME_RETRY_DELAYS_MS = [10_000, 15_000, 20_000];

export function selectPreferredInstitute(
  memberships: InstituteMembership[],
  currentId: string | null,
): InstituteMembership | null {
  if (memberships.length === 0) {
    return null;
  }
  const hasRealData = (m: InstituteMembership) =>
    (m.batch_count ?? 0) > 0 || (m.student_count ?? 0) > 0;
  const dataScore = (m: InstituteMembership) =>
    (m.student_count ?? 0) + (m.batch_count ?? 0);

  let bestDataInstitute: InstituteMembership | null = null;
  for (const membership of memberships) {
    if (hasRealData(membership)) {
      if (!bestDataInstitute || dataScore(membership) > dataScore(bestDataInstitute)) {
        bestDataInstitute = membership;
      }
    }
  }

  const matched = currentId
    ? memberships.find((m) => m.institute_id === currentId)
    : undefined;

  if (matched && (hasRealData(matched) || !bestDataInstitute)) {
    return matched;
  }

  return bestDataInstitute ?? memberships[0];
}

type AuthChannel = "supabase" | "staff_pin" | "student" | null;
type AppRole = "owner" | "teacher" | "student";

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

function resolveMembershipAppRole(role: StaffRole): Exclude<AppRole, "student"> {
  return role === "owner" || role === "admin" ? "owner" : "teacher";
}

function clearAllStorageKeys(): void {
  try {
    window.localStorage.clear();
  } catch {
    // Ignore storage errors.
  }
  try {
    window.sessionStorage.clear();
  } catch {
    // Ignore storage errors.
  }
}

function writeStoredActiveRole(role: AppRole | null): void {
  try {
    if (role) {
      window.localStorage.setItem(ACTIVE_ROLE_STORAGE_KEY, role);
    } else {
      window.localStorage.removeItem(ACTIVE_ROLE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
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
    const pathMatch = window.location.pathname.match(/^\/pay\/([^/]+)\/?$/);
    if (pathMatch && pathMatch[1]) {
      return decodeURIComponent(pathMatch[1]).trim() || null;
    }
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
  const [isSuperAdminRoute, setIsSuperAdminRoute] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.location.pathname.replace(/\/+$/, "") === "/super-admin";
  });
  const [superAdminPhoneRequired, setSuperAdminPhoneRequired] = useState<boolean | null>(null);
  const [superAdminVerified, setSuperAdminVerified] = useState<boolean>(() =>
    Boolean(getStoredSuperAdminToken()),
  );
  const [superAdminOwnerFallback, setSuperAdminOwnerFallback] = useState<boolean>(() =>
    getOwnerFallbackMode(),
  );
  const [subscriptionStatus, setSubscriptionStatus] = useState<SubscriptionStatusResponse | null>(
    null,
  );
  const [subscriptionLockTriggered, setSubscriptionLockTriggered] = useState<boolean>(false);
  const [subscriptionCheckedInstituteId, setSubscriptionCheckedInstituteId] = useState<
    string | null
  >(null);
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
  const [meLoadingMessage, setMeLoadingMessage] = useState<string>(
    "Loading your coaching workspace...",
  );
  const [meError, setMeError] = useState<string | null>(null);
  const [selectedInstituteId, setSelectedInstituteId] = useState<string | null>(() =>
    readStoredInstituteId(),
  );
  const [studentPreviewRequested, setStudentPreviewRequested] = useState<boolean>(false);
  const [ownerViewAsTeacher, setOwnerViewAsTeacher] = useState<boolean>(false);
  const [autoLoginInProgress, setAutoLoginInProgress] = useState<boolean>(false);
  const [autoLoginError, setAutoLoginError] = useState<string | null>(null);

  const authChannelRef = useRef<AuthChannel>(
    initialQuery
      ? "student"
      : initialStaffPinQuery
        ? "staff_pin"
        : !initialTeacherInvite && readStoredStudentSession()
          ? "student"
          : !initialTeacherInvite && readStoredStaffPinToken()
            ? "staff_pin"
            : null,
  );
  const loadRequestSeqRef = useRef<number>(0);
  const explicitSignOutRef = useRef<boolean>(false);
  const signOutPromiseRef = useRef<Promise<void> | null>(null);

  const clearCachedUserState = useCallback(() => {
    loadRequestSeqRef.current += 1;
    setStudentSession(null);
    setSelectedInstituteId(null);
    setMeData(null);
    setMeError(null);
    setMeLoading(false);
    setAccessToken(null);
    setStudentPreviewRequested(false);
    setOwnerViewAsTeacher(false);
    setSubscriptionStatus(null);
    setSubscriptionLockTriggered(false);
    setSubscriptionCheckedInstituteId(null);
    setAutoLoginError(null);
    setStoredSuperAdminToken(null);
    setOwnerFallbackMode(false);
    setSuperAdminPhoneRequired(null);
    setSuperAdminVerified(false);
    setSuperAdminOwnerFallback(false);
  }, []);

  const clearSupabaseSessionSafely = useCallback(async () => {
    if (!supabase) {
      return;
    }
    if (signOutPromiseRef.current) {
      await signOutPromiseRef.current;
      return;
    }
    const task = (async () => {
      try {
        await supabase.auth.signOut({ scope: "local" });
      } catch {
        try {
          await supabase.auth.signOut();
        } catch {
          // Ignore signOut errors when offline or mocked.
        }
      }
    })();
    signOutPromiseRef.current = task;
    try {
      await task;
    } finally {
      if (signOutPromiseRef.current === task) {
        signOutPromiseRef.current = null;
      }
    }
  }, [supabase]);

  const loadMe = useCallback(
    async (token: string, expectedChannel?: AuthChannel) => {
      const requestSeq = ++loadRequestSeqRef.current;
      setMeLoading(true);
      setMeLoadingMessage("Loading your coaching workspace...");
      setMeError(null);

      let activeToken = token;
      let refreshedOnce = false;
      let attempt = 0;

      try {
        while (true) {
          try {
            const data = await fetchMe(activeToken);
            if (loadRequestSeqRef.current !== requestSeq) {
              return;
            }
            if (expectedChannel && authChannelRef.current !== expectedChannel) {
              return;
            }
            if (authChannelRef.current === "student") {
              return;
            }
            const memberships = Array.isArray(data?.memberships) ? data.memberships : [];
            setMeData({ ...data, memberships });
            setOwnerViewAsTeacher(false);
            setSelectedInstituteId((current) => {
              const chosen = selectPreferredInstitute(memberships, current);
              const chosenId = chosen?.institute_id ?? null;
              writeStoredInstituteId(chosenId);
              writeStoredActiveRole(chosen ? resolveMembershipAppRole(chosen.role) : null);
              return chosenId;
            });
            return;
          } catch (err) {
            if (loadRequestSeqRef.current !== requestSeq) {
              return;
            }
            if (expectedChannel && authChannelRef.current !== expectedChannel) {
              return;
            }

            const status = err instanceof ApiRequestError ? err.status : 0;
            const isTransient = status === 0 || status >= 500;

            if (
              status === 401 &&
              !refreshedOnce &&
              authChannelRef.current === "supabase" &&
              supabase &&
              typeof supabase.auth.refreshSession === "function"
            ) {
              refreshedOnce = true;
              try {
                const { data: refreshed } = await supabase.auth.refreshSession();
                const nextToken = refreshed?.session?.access_token;
                if (nextToken && loadRequestSeqRef.current === requestSeq) {
                  activeToken = nextToken;
                  setAccessToken(nextToken);
                  continue;
                }
              } catch {
                // Fall through to error display below.
              }
            }

            if (isTransient && attempt < ME_RETRY_DELAYS_MS.length) {
              const delayMs = ME_RETRY_DELAYS_MS[attempt];
              attempt += 1;
              setMeLoadingMessage("Server wake up ho raha hai, please wait...");
              await new Promise((resolve) => setTimeout(resolve, delayMs));
              if (loadRequestSeqRef.current !== requestSeq) {
                return;
              }
              continue;
            }

            const message =
              err instanceof Error
                ? err.message
                : "Unable to load your profile. Please try again.";
            setMeError(message);
            return;
          }
        }
      } finally {
        if (loadRequestSeqRef.current === requestSeq) {
          setMeLoading(false);
        }
      }
    },
    [supabase],
  );

  useEffect(() => {
    const storedStaffPinToken =
      initialQuery || initialTeacherInvite || initialStaffPinQuery
        ? null
        : readStoredStaffPinToken();
    if (storedStaffPinToken) {
      authChannelRef.current = "staff_pin";
      setAccessToken(storedStaffPinToken);
      setAuthReady(true);
      void loadMe(storedStaffPinToken, "staff_pin");
    }

    if (!supabase) {
      return;
    }

    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) {
        return;
      }
      if (
        explicitSignOutRef.current ||
        initialQuery ||
        initialStaffPinQuery ||
        authChannelRef.current === "student" ||
        authChannelRef.current === "staff_pin" ||
        readStoredStudentSession() ||
        readStoredStaffPinToken()
      ) {
        setAuthReady(true);
        return;
      }
      const token = data.session?.access_token ?? null;
      if (token) {
        authChannelRef.current = "supabase";
        writeStoredStaffPinToken(null);
        writeStoredStudentSession(null);
        setStudentSession(null);
        setOwnerViewAsTeacher(false);
        setAccessToken(token);
        setAuthReady(true);
        void loadMe(token, "supabase");
        return;
      }
      setAccessToken(null);
      setAuthReady(true);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (
        initialQuery ||
        initialStaffPinQuery ||
        authChannelRef.current === "student" ||
        authChannelRef.current === "staff_pin" ||
        readStoredStudentSession() ||
        readStoredStaffPinToken()
      ) {
        return;
      }
      if (explicitSignOutRef.current && event !== "SIGNED_IN") {
        return;
      }
      if (event === "TOKEN_REFRESHED" && authChannelRef.current !== "supabase") {
        return;
      }
      const token = session?.access_token ?? null;
      if (token && event !== "SIGNED_OUT") {
        explicitSignOutRef.current = false;
        authChannelRef.current = "supabase";
        writeStoredStaffPinToken(null);
        writeStoredStudentSession(null);
        setStudentSession(null);
        setOwnerViewAsTeacher(false);
        setAccessToken(token);
        setAuthReady(true);
        void loadMe(token, "supabase");
      } else {
        authChannelRef.current = null;
        setAccessToken(null);
        setAuthReady(true);
        setMeData(null);
        setMeError(null);
        setStudentPreviewRequested(false);
        setOwnerViewAsTeacher(false);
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
      explicitSignOutRef.current = false;
      authChannelRef.current = "staff_pin";
      await clearSupabaseSessionSafely();
      clearAllStorageKeys();
      clearCachedUserState();
      writeStoredPortalTab("staff");
      setPortalTab("staff");
      writeStoredActiveRole("teacher");
      writeStoredStaffPinToken(res.access_token);
      setAccessToken(res.access_token);
      await loadMe(res.access_token, "staff_pin");
    },
    [clearCachedUserState, clearSupabaseSessionSafely, loadMe],
  );

  const handleStudentPinLogin = useCallback(
    async (phone: string, pin: string) => {
      const normalizedPhone = normalizeIndianPhone(phone) ?? phone.trim();
      const cleanedPin = pin.replace(/\D/g, "").slice(0, 4);
      const res = await apiStudentPinLogin(normalizedPhone, cleanedPin);
      const nextSession: StoredStudentSession = {
        accessToken: res.access_token,
        phoneE164: res.student.phone_e164,
        studentName: res.student.full_name,
      };
      explicitSignOutRef.current = false;
      authChannelRef.current = "student";
      await clearSupabaseSessionSafely();
      clearAllStorageKeys();
      clearCachedUserState();
      writeStoredPortalTab("student");
      setPortalTab("student");
      writeStoredActiveRole("student");
      writeStoredStudentSession(nextSession);
      setStudentSession(nextSession);
    },
    [clearCachedUserState, clearSupabaseSessionSafely],
  );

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
    const nextMembership = meData?.memberships.find((m) => m.institute_id === instituteId);
    if (nextMembership) {
      writeStoredActiveRole(resolveMembershipAppRole(nextMembership.role));
    }
  }

  async function handleSubmitStaffAuth(params: {
    mode: "signin" | "signup";
    email: string;
    password: string;
  }) {
    if (!supabase) {
      throw new Error("Authentication service is not configured. Please check your setup.");
    }
    explicitSignOutRef.current = true;
    authChannelRef.current = null;
    await clearSupabaseSessionSafely();
    clearAllStorageKeys();
    clearCachedUserState();
    explicitSignOutRef.current = false;
    authChannelRef.current = "supabase";
    handlePortalTabChange("staff");

    try {
      if (params.mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: params.email,
          password: params.password,
        });
        if (error) {
          if (/already registered|already exists|user already/i.test(error.message)) {
            throw new Error("Account already exists — please Sign In");
          }
          throw new Error(error.message);
        }
        if (
          data.user &&
          Array.isArray(data.user.identities) &&
          data.user.identities.length === 0
        ) {
          throw new Error("Account already exists — please Sign In");
        }
        if (!data.session) {
          authChannelRef.current = null;
          return { needsEmailConfirmation: true };
        }
        return;
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email: params.email,
        password: params.password,
      });
      if (error) {
        throw new Error(error.message);
      }
      if (data.session?.access_token) {
        setAccessToken(data.session.access_token);
        setAuthReady(true);
        void loadMe(data.session.access_token, "supabase");
      }
    } catch (err) {
      authChannelRef.current = null;
      throw err;
    }
  }

  async function handleSignOut() {
    explicitSignOutRef.current = true;
    authChannelRef.current = null;
    clearUrlQueryParams();
    clearAllStorageKeys();
    clearCachedUserState();
    setPortalTab("staff");
    await clearSupabaseSessionSafely();
    clearAllStorageKeys();
  }

  async function handleCreateInstitute(payload: {
    name: string;
    slug: string;
    confirm_new_institute?: boolean;
  }) {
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

  const activeInstituteIdForSub =
    meData?.memberships.find((m) => m.institute_id === selectedInstituteId)?.institute_id ??
    meData?.memberships[0]?.institute_id ??
    null;

  const refreshSubscription = useCallback(async () => {
    if (!accessToken || !activeInstituteIdForSub) {
      setSubscriptionStatus(null);
      setSubscriptionCheckedInstituteId(null);
      return;
    }
    try {
      const sub = await fetchInstituteSubscription(accessToken, activeInstituteIdForSub);
      setSubscriptionStatus(sub);
      if (!sub.is_blocked) {
        setSubscriptionLockTriggered(false);
      }
    } catch {
      // Keep workspace usable if subscription endpoint is unreachable in legacy/mock setups
    } finally {
      setSubscriptionCheckedInstituteId(activeInstituteIdForSub);
    }
  }, [accessToken, activeInstituteIdForSub]);

  useEffect(() => {
    void refreshSubscription();
  }, [refreshSubscription]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleExpiredEvent = () => {
      setSubscriptionLockTriggered(true);
      void refreshSubscription();
    };
    window.addEventListener(SUBSCRIPTION_EXPIRED_EVENT, handleExpiredEvent);
    return () => {
      window.removeEventListener(SUBSCRIPTION_EXPIRED_EVENT, handleExpiredEvent);
    };
  }, [refreshSubscription]);

  useEffect(() => {
    if (!accessToken || !meData?.is_super_admin || superAdminOwnerFallback) {
      return;
    }
    if (getStoredSuperAdminToken()) {
      setSuperAdminVerified(true);
      setSuperAdminPhoneRequired(true);
      return;
    }
    let cancelled = false;
    void fetchSuperAdminAuthStatus(accessToken)
      .then((res) => {
        if (cancelled) return;
        setSuperAdminPhoneRequired(res.phone_verification_required);
        if (!res.phone_verification_required) {
          setSuperAdminVerified(true);
        }
      })
      .catch(() => {
        if (cancelled) return;
        // Fail closed: require phone verification if auth-status check fails
        setSuperAdminPhoneRequired(true);
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, meData?.is_super_admin, superAdminOwnerFallback]);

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
    if (subscriptionLockTriggered) {
      return <PortalMaintenanceScreen onSignOut={() => void handleSignOut()} />;
    }
    return (
      <StudentDashboard
        key={`student:${studentSession.phoneE164}`}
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
    if (subscriptionLockTriggered) {
      return <PortalMaintenanceScreen onSignOut={() => void handleSignOut()} />;
    }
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
    return <LoadingScreen message={meLoadingMessage} />;
  }

  if (meError && !meData) {
    if (subscriptionLockTriggered) {
      return <PortalMaintenanceScreen onSignOut={() => void handleSignOut()} />;
    }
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

  if (isSuperAdminRoute && meData.is_super_admin && !superAdminOwnerFallback) {
    if (superAdminVerified) {
      return (
        <SuperAdminDashboard
          userEmail={meData.user.email ?? null}
          accessToken={accessToken}
          isSuperAdmin={meData.is_super_admin}
          onExitSuperAdmin={() => {
            setOwnerFallbackMode(true);
            setSuperAdminOwnerFallback(true);
            setIsSuperAdminRoute(false);
            if (typeof window !== "undefined") {
              window.history.replaceState({}, "", "/");
            }
          }}
          onLockSuperAdmin={() => {
            setStoredSuperAdminToken(null);
            setOwnerFallbackMode(false);
            setSuperAdminVerified(false);
            setSuperAdminPhoneRequired(true);
            setSuperAdminOwnerFallback(false);
            setIsSuperAdminRoute(false);
            if (typeof window !== "undefined") {
              window.history.replaceState({}, "", "/");
            }
          }}
          onSignOut={() => void handleSignOut()}
        />
      );
    }

    if (superAdminPhoneRequired === null) {
      return <LoadingScreen message="Checking Super Admin verification..." />;
    }

    return (
      <SuperAdminGateCard
        accessToken={accessToken}
        userEmail={meData.user.email ?? null}
        onVerified={() => {
          setOwnerFallbackMode(false);
          setSuperAdminVerified(true);
          setSuperAdminOwnerFallback(false);
          setIsSuperAdminRoute(true);
          if (typeof window !== "undefined") {
            window.history.replaceState({}, "", "/super-admin");
          }
        }}
        onFallbackToOwner={() => {
          setStoredSuperAdminToken(null);
          setOwnerFallbackMode(true);
          setSuperAdminVerified(false);
          setSuperAdminOwnerFallback(true);
          setIsSuperAdminRoute(false);
          if (typeof window !== "undefined") {
            window.history.replaceState({}, "", "/");
          }
        }}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  if (isSuperAdminRoute) {
    return (
      <SuperAdminDashboard
        userEmail={meData.user.email ?? null}
        accessToken={accessToken}
        isSuperAdmin={meData.is_super_admin}
        onExitSuperAdmin={() => {
          setOwnerFallbackMode(true);
          setSuperAdminOwnerFallback(true);
          setIsSuperAdminRoute(false);
          if (typeof window !== "undefined") {
            window.history.replaceState({}, "", "/");
          }
        }}
        onLockSuperAdmin={() => {
          setStoredSuperAdminToken(null);
          setOwnerFallbackMode(false);
          setSuperAdminVerified(false);
          setSuperAdminPhoneRequired(true);
          setSuperAdminOwnerFallback(false);
        }}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  if (meData.memberships.length === 0) {
    if (studentPreviewRequested) {
      return (
        <StudentDashboard
          key={`preview:${meData.user.id}`}
          userEmail={meData.user.email}
          accessToken={accessToken}
          onBackToSetup={() => setStudentPreviewRequested(false)}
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
  const resolvedRole = resolveMembershipAppRole(activeMembership.role);

  if (subscriptionCheckedInstituteId !== activeMembership.institute_id) {
    return <LoadingScreen message="Checking institute status..." />;
  }

  const isSubscriptionBlockedForActiveInstitute =
    (subscriptionStatus &&
      subscriptionStatus.institute_id === activeMembership.institute_id &&
      subscriptionStatus.is_blocked) ||
    subscriptionLockTriggered;

  if (isSubscriptionBlockedForActiveInstitute) {
    if (resolvedRole === "owner" && subscriptionStatus) {
      return (
        <OwnerPaywallScreen
          instituteId={activeMembership.institute_id}
          instituteName={activeMembership.institute_name}
          ownerEmail={meData.user.email}
          accessToken={accessToken}
          subscription={subscriptionStatus}
          onUnlocked={(updated) => {
            setSubscriptionStatus(updated);
            setSubscriptionLockTriggered(updated.is_blocked);
          }}
          onRefreshStatus={refreshSubscription}
          onSignOut={() => void handleSignOut()}
        />
      );
    }
    if (resolvedRole !== "owner") {
      return <PortalMaintenanceScreen onSignOut={() => void handleSignOut()} />;
    }
  }

  if (resolvedRole === "owner") {
    if (ownerViewAsTeacher) {
      return (
        <TeacherDashboard
          key={`owner-teacher:${meData.user.id}:${activeMembership.institute_id}`}
          currentUserId={meData.user.id}
          userEmail={meData.user.email}
          accessToken={accessToken}
          memberships={meData.memberships}
          activeMembership={activeMembership}
          onSelectInstitute={handleSelectInstitute}
          onSwitchToOwnerView={() => {
            setOwnerViewAsTeacher(false);
            writeStoredActiveRole("owner");
          }}
          onSignOut={() => void handleSignOut()}
        />
      );
    }

    return (
      <OwnerDashboard
        key={`owner:${meData.user.id}:${activeMembership.institute_id}`}
        userEmail={meData.user.email}
        accessToken={accessToken}
        memberships={meData.memberships}
        activeMembership={activeMembership}
        onSelectInstitute={handleSelectInstitute}
        onSwitchToTeacherView={() => {
          setOwnerViewAsTeacher(true);
          writeStoredActiveRole("teacher");
        }}
        trialDaysRemaining={
          subscriptionStatus &&
          subscriptionStatus.institute_id === activeMembership.institute_id &&
          subscriptionStatus.status === "trialing"
            ? subscriptionStatus.days_remaining
            : null
        }
        subscriptionStatus={
          subscriptionStatus && subscriptionStatus.institute_id === activeMembership.institute_id
            ? subscriptionStatus
            : null
        }
        onSubscriptionUpdated={(updated) => {
          setSubscriptionStatus(updated);
          setSubscriptionLockTriggered(updated.is_blocked);
        }}
        onRefreshSubscription={refreshSubscription}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  return (
    <TeacherDashboard
      key={`teacher:${meData.user.id}:${activeMembership.institute_id}`}
      currentUserId={meData.user.id}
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
