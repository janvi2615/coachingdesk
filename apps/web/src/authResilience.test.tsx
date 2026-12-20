import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App, ME_RETRY_DELAYS_MS, selectPreferredInstitute } from "./App";
import { TopBar } from "./components/TopBar";
import { AuthPage } from "./pages/AuthPage";
import type { InstituteMembership } from "./types/api";

const mockGetSession = vi.fn();
const mockOnAuthStateChange = vi.fn();
const mockSignInWithPassword = vi.fn();
const mockSignUp = vi.fn();
const mockSignOut = vi.fn();
const mockRefreshSession = vi.fn();

vi.mock("./lib/env", () => ({
  getPublicEnv: () => ({
    supabaseUrl: "https://demo.supabase.co",
    supabaseAnonKey: "demo-anon-key",
    apiBaseUrl: "http://127.0.0.1:8000",
    publicAppUrl: "https://coachingdesk.in",
    isSupabaseConfigured: true,
  }),
}));

const mockSupabaseClient = {
  auth: {
    getSession: mockGetSession,
    onAuthStateChange: mockOnAuthStateChange,
    signInWithPassword: mockSignInWithPassword,
    signUp: mockSignUp,
    signOut: mockSignOut,
    refreshSession: mockRefreshSession,
  },
};

vi.mock("./lib/supabase", () => ({
  getSupabaseClient: () => mockSupabaseClient,
}));

describe("Auth Resilience, Duplicate Prevention & Institute Auto-Selection", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState({}, "", "/");
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockOnAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
    mockSignOut.mockResolvedValue({ error: null });
    mockRefreshSession.mockResolvedValue({ data: { session: null } });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("auto-selects the institute with real data when stored ID points to an empty duplicate", () => {
    const emptyInst: InstituteMembership = {
      institute_id: "inst-empty",
      institute_name: "New Empty Coaching",
      institute_slug: "new-empty",
      role: "owner",
      batch_count: 0,
      student_count: 0,
    };
    const realInst: InstituteMembership = {
      institute_id: "inst-real",
      institute_name: "Apex Classes",
      institute_slug: "apex-classes",
      role: "owner",
      batch_count: 3,
      student_count: 12,
    };

    expect(selectPreferredInstitute([emptyInst, realInst], "inst-empty")?.institute_id).toBe(
      "inst-real",
    );
    expect(selectPreferredInstitute([emptyInst, realInst], null)?.institute_id).toBe("inst-real");
    expect(selectPreferredInstitute([emptyInst, realInst], "inst-real")?.institute_id).toBe(
      "inst-real",
    );
  });

  it("defaults AuthPage to Sign In and switches back to Sign In if Sign Up finds an existing account", async () => {
    const user = userEvent.setup();
    const onSubmitStaffAuth = vi
      .fn()
      .mockRejectedValueOnce(new Error("Account already exists — please Sign In"));

    render(
      <AuthPage
        portalTab="staff"
        onChangePortalTab={vi.fn()}
        isSupabaseConfigured={true}
        onSubmitStaffAuth={onSubmitStaffAuth}
        onSubmitStudentPinLogin={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Institute / Teacher Sign In" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create New Account" }));
    expect(
      screen.getByRole("button", { name: "Create Institute / Teacher Account" }),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("Email Address"), "owner@apex.in");
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.click(
      screen.getByRole("button", { name: "Create Institute / Teacher Account" }),
    );

    expect(
      await screen.findByText("Account already exists — please Sign In"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Institute / Teacher Sign In" }),
    ).toBeInTheDocument();
  });

  it("shows batch and student counts in TopBar institute switcher when multiple institutes exist", () => {
    const memberships: InstituteMembership[] = [
      {
        institute_id: "inst-1",
        institute_name: "Apex Classes",
        institute_slug: "apex",
        role: "owner",
        batch_count: 3,
        student_count: 12,
      },
      {
        institute_id: "inst-2",
        institute_name: "Blank Coaching",
        institute_slug: "blank",
        role: "owner",
        batch_count: 0,
        student_count: 0,
      },
    ];

    render(
      <TopBar
        userEmail="owner@apex.in"
        memberships={memberships}
        selectedInstituteId="inst-1"
        onSelectInstitute={vi.fn()}
        onSignOut={vi.fn()}
      />,
    );

    const select = screen.getByLabelText("Active Coaching");
    expect(select).toHaveTextContent("Apex Classes (12 students · 3 batches)");
    expect(select).toHaveTextContent("Blank Coaching (0 students · 0 batches)");
  });

  it("shows wake-up message on Render cold start and shows Retry card instead of Create Institute if retries fail", async () => {
    vi.useFakeTimers();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "token-123" } },
    });

    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      screen.getByText("Server wake up ho raha hai, please wait..."),
    ).toBeInTheDocument();

    for (const delay of ME_RETRY_DELAYS_MS) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(delay);
      });
    }

    expect(screen.getByText("Failed to Load Profile")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Create Your Coaching Institute" }),
    ).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1 + ME_RETRY_DELAYS_MS.length);
  });

  it("does not block normal Coaching Owner workspace with SuperAdminGateCard when visiting /", async () => {
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "owner-token" } },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/v1/me")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              user: { id: "u-1", email: "owner@apex.in" },
              is_super_admin: true,
              memberships: [
                {
                  institute_id: "inst-real",
                  institute_name: "Apex Classes",
                  institute_slug: "apex-classes",
                  role: "owner",
                  batch_count: 2,
                  student_count: 10,
                },
              ],
            }),
        };
      }
      if (url.includes("/subscription")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              institute_id: "inst-real",
              plan_code: "trial_60d",
              status: "trialing",
              trial_started_at: "2026-01-01T00:00:00Z",
              trial_ends_at: "2026-03-01T00:00:00Z",
              current_period_ends_at: null,
              manual_lock: false,
              days_remaining: 45,
              is_blocked: false,
              monthly_price_inr: 499,
              yearly_price_inr: 4999,
              platform_upi_id: "",
              razorpay_key_id: "",
              payments: [],
            }),
        };
      }
      return {
        ok: true,
        text: async () => JSON.stringify({ batches: [], students: [], staff: [], notices: [] }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    expect(await screen.findByLabelText("Active Coaching")).toBeInTheDocument();
    expect(screen.queryByText(/Super Admin/i)).not.toBeInTheDocument();
  });
});
