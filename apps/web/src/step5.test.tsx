import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { InstallAppButton } from "./components/InstallAppButton";
import { OwnerPaywallScreen } from "./components/OwnerPaywallScreen";
import { PortalMaintenanceScreen } from "./components/PortalMaintenanceScreen";
import { computeBatchRankForStudent } from "./lib/printProgressCard";
import { enqueueOfflineAction, flushOfflineQueue, readOfflineQueue } from "./lib/offlineSync";
import { SuperAdminDashboard } from "./pages/SuperAdminDashboard";
import { StudentDashboard } from "./pages/dashboards/StudentDashboard";
import type { SubscriptionStatusResponse, TestItem } from "./types/api";

describe("Step 5: Progress Card Rank, Paywall, Super-Admin, Offline Sync & PWA", () => {
  it("computes batch rank and overall percentage accurately", () => {
    const tests: TestItem[] = [
      {
        id: "t1",
        batch_id: "b1",
        title: "Physics Unit Test 1",
        subject: "Physics",
        test_date: "2026-11-10",
        max_marks: 100,
        marks: [
          { student_id: "s1", student_name: "Aarav", roll_number: "01", marks_obtained: 82, remarks: "Good" },
          { student_id: "s2", student_name: "Diya", roll_number: "02", marks_obtained: 95, remarks: "Topper" },
          { student_id: "s3", student_name: "Kabir", roll_number: "03", marks_obtained: 70, remarks: "" },
        ],
      },
      {
        id: "t2",
        batch_id: "b1",
        title: "Physics Unit Test 2",
        subject: "Physics",
        test_date: "2026-11-24",
        max_marks: 50,
        marks: [
          { student_id: "s1", student_name: "Aarav", roll_number: "01", marks_obtained: 43, remarks: "" },
          { student_id: "s2", student_name: "Diya", roll_number: "02", marks_obtained: 45, remarks: "" },
          { student_id: "s3", student_name: "Kabir", roll_number: "03", marks_obtained: 30, remarks: "" },
        ],
      },
    ];

    const res = computeBatchRankForStudent({ studentId: "s1", tests });
    expect(res.batchRank).toBe(2);
    expect(res.totalStudentsInBatch).toBe(3);
    expect(res.overallMarksPercentage).toBe(83);
    expect(res.studentTests).toHaveLength(2);
  });

  it("hides Razorpay button when razorpay_key_id is empty and shows UPI checkout", async () => {
    const expiredSub: SubscriptionStatusResponse = {
      institute_id: "inst-1",
      plan_code: "trial_60d",
      status: "expired",
      trial_started_at: "2026-09-01T00:00:00Z",
      trial_ends_at: "2026-10-31T00:00:00Z",
      current_period_ends_at: null,
      manual_lock: false,
      days_remaining: 0,
      is_blocked: true,
      monthly_price_inr: 500,
      yearly_price_inr: 4999,
      platform_upi_id: "merchant@okaxis",
      razorpay_key_id: "",
      payments: [],
    };

    render(
      <OwnerPaywallScreen
        instituteId="inst-1"
        instituteName="Apex Science Academy"
        accessToken="tok"
        subscription={expiredSub}
        onUnlocked={vi.fn()}
        onRefreshStatus={vi.fn()}
        onSignOut={vi.fn()}
      />,
    );

    expect(
      screen.getByText("Your 2-Month Free Trial Has Ended — Subscribe to Continue"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pay via Razorpay/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pay via UPI/i })).toBeInTheDocument();
  });

  it("shows Razorpay button when razorpay_key_id is configured and shows pending_verification banner", () => {
    const configuredSub: SubscriptionStatusResponse = {
      institute_id: "inst-1",
      plan_code: "trial_60d",
      status: "expired",
      trial_started_at: "2026-09-01T00:00:00Z",
      trial_ends_at: "2026-10-31T00:00:00Z",
      current_period_ends_at: null,
      manual_lock: false,
      days_remaining: 0,
      is_blocked: true,
      monthly_price_inr: 500,
      yearly_price_inr: 4999,
      platform_upi_id: "merchant@okaxis",
      razorpay_key_id: "rzp_live_123",
      payments: [],
    };

    const { rerender } = render(
      <OwnerPaywallScreen
        instituteId="inst-1"
        instituteName="Apex Science Academy"
        accessToken="tok"
        subscription={configuredSub}
        onUnlocked={vi.fn()}
        onRefreshStatus={vi.fn()}
        onSignOut={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: /Pay via Razorpay/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pay via UPI/i })).toBeInTheDocument();

    rerender(
      <OwnerPaywallScreen
        instituteId="inst-1"
        instituteName="Apex Science Academy"
        accessToken="tok"
        subscription={{
          ...configuredSub,
          status: "pending_verification",
          payments: [
            {
              id: "p1",
              provider: "upi",
              order_id: "upi_cd_1",
              payment_id: "432198765432",
              amount_inr: 499,
              currency: "INR",
              status: "pending_verification",
              plan_code: "pro_monthly",
              created_at: "2026-12-01T00:00:00Z",
            },
          ],
        }}
        onUnlocked={vi.fn()}
        onRefreshStatus={vi.fn()}
        onSignOut={vi.fn()}
      />,
    );

    expect(screen.getByText("Payment Under Verification")).toBeInTheDocument();
    expect(screen.getByText("432198765432")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Refresh Status/i })).toBeInTheDocument();
  });

  it("shows configuration alert when platform_upi_id is empty and supports QR + Submit Payment for Verification flow", async () => {
    const emptyUpiSub: SubscriptionStatusResponse = {
      institute_id: "inst-1",
      plan_code: "trial_60d",
      status: "expired",
      trial_started_at: "2026-09-01T00:00:00Z",
      trial_ends_at: "2026-10-31T00:00:00Z",
      current_period_ends_at: null,
      manual_lock: false,
      days_remaining: 0,
      is_blocked: true,
      monthly_price_inr: 500,
      yearly_price_inr: 4999,
      platform_upi_id: "",
      razorpay_key_id: "",
      payments: [],
    };

    const { rerender } = render(
      <OwnerPaywallScreen
        instituteId="inst-1"
        instituteName="Apex Science Academy"
        accessToken="tok"
        subscription={emptyUpiSub}
        onUnlocked={vi.fn()}
        onRefreshStatus={vi.fn()}
        onSignOut={vi.fn()}
      />,
    );

    expect(screen.getByText("UPI Payment Configuration Missing")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pay via UPI/i })).toBeDisabled();

    const configuredSub: SubscriptionStatusResponse = {
      ...emptyUpiSub,
      platform_upi_id: "merchant@okaxis",
    };
    const onUnlocked = vi.fn();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          order_id: "upi_cd_test123",
          amount_inr: 500,
          currency: "INR",
          plan_code: "pro_monthly",
          provider: "upi",
          razorpay_key_id: "",
          upi_id: "merchant@okaxis",
          upi_link: "upi://pay?pa=merchant@okaxis&pn=CoachingDesk&am=500.00&cu=INR",
          institute_id: "inst-1",
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ...configuredSub,
          status: "pending_verification",
          is_blocked: true,
          payments: [
            {
              id: "p-1",
              provider: "upi",
              order_id: "upi_cd_test123",
              payment_id: "432198765432",
              amount_inr: 500,
              currency: "INR",
              status: "pending_verification",
              plan_code: "pro_monthly",
              created_at: "2026-12-01T00:00:00Z",
            },
          ],
        }),
      } as Response);

    rerender(
      <OwnerPaywallScreen
        instituteId="inst-1"
        instituteName="Apex Science Academy"
        accessToken="tok"
        subscription={configuredSub}
        onUnlocked={onUnlocked}
        onRefreshStatus={vi.fn()}
        onSignOut={vi.fn()}
      />,
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Pay via UPI/i }));

    await waitFor(() => {
      expect(screen.getByText("merchant@okaxis")).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: /Open UPI App/i })).toHaveAttribute(
      "href",
      "upi://pay?pa=merchant@okaxis&pn=CoachingDesk&am=500.00&cu=INR",
    );
    expect(document.querySelector("canvas")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Download QR/i })).toBeInTheDocument();

    const copyBtn = screen.getByRole("button", { name: /Copy UPI ID/i });
    expect(copyBtn).toBeInTheDocument();
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });
    await user.click(copyBtn);
    expect(writeTextMock).toHaveBeenCalledWith("merchant@okaxis");
    expect(screen.getByText("Copied!")).toBeInTheDocument();

    expect(screen.getByText(/Scan QR or Copy UPI ID/i)).toBeInTheDocument();
    expect(screen.getByText(/Copy the 12-digit UTR \/ Ref ID from payment history/i)).toBeInTheDocument();
    expect(screen.getByText(/Paste the 12-digit UTR below and click/i)).toBeInTheDocument();

    const submitBtn = screen.getByRole("button", { name: /Submit Payment for Verification/i });
    expect(submitBtn).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText(/432198765432/i), "432198765432");
    await user.click(submitBtn);

    await waitFor(() => {
      expect(onUnlocked).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "pending_verification",
          is_blocked: true,
        }),
      );
    });

    fetchMock.mockRestore();
  });

  it("renders subscription expired lock screen for Teachers and Students without owner payment UI", () => {
    render(<PortalMaintenanceScreen onSignOut={vi.fn()} />);

    expect(screen.getByText("Coaching Subscription Expired")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Coaching Subscription Expired — Please contact your coaching administrator to renew access.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Logout/i })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/razorpay|upi|qr|confirm & unlock|500|4999/i);
  });

  it("blocks StudentDashboard and shows lock screen when API returns INSTITUTE_SUBSCRIPTION_EXPIRED", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 403,
      text: async () =>
        JSON.stringify({
          error: {
            code: "INSTITUTE_SUBSCRIPTION_EXPIRED",
            message: "Coaching Subscription Expired",
          },
        }),
    } as Response);

    const onSignOut = vi.fn();
    render(
      <StudentDashboard
        userEmail="+919876543210"
        accessToken="stu-tok"
        onSignOut={onSignOut}
      />,
    );

    expect(await screen.findByText("Coaching Subscription Expired")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Coaching Subscription Expired — Please contact your coaching administrator to renew access.",
      ),
    ).toBeInTheDocument();
    const logoutBtn = screen.getByRole("button", { name: /Logout/i });
    expect(logoutBtn).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/razorpay|upi|qr|confirm & unlock/i);

    await userEvent.setup().click(logoutBtn);
    expect(onSignOut).toHaveBeenCalledTimes(1);
    fetchMock.mockRestore();
  });

  it("renders Super-Admin Dashboard with institutes, payment logs, and 1-click controls", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        summary: {
          total_institutes: 1,
          trialing_count: 1,
          active_paid_count: 0,
          expired_or_locked_count: 0,
          total_revenue_inr: 499,
        },
        institutes: [
          {
            institute_id: "inst-1",
            institute_name: "Apex Academy",
            institute_slug: "apex-academy",
            owner_email: "owner@apex.in",
            owner_name: "Rajesh Sharma",
            student_count: 42,
            batch_count: 3,
            plan_code: "trial_60d",
            status: "trialing",
            trial_started_at: "2026-11-01T00:00:00Z",
            trial_ends_at: "2026-12-31T00:00:00Z",
            current_period_ends_at: null,
            manual_lock: false,
            days_remaining: 30,
            is_blocked: false,
            created_at: "2026-11-01T00:00:00Z",
          },
        ],
        payment_logs: [
          {
            id: "pay-1",
            institute_id: "inst-1",
            institute_name: "Apex Academy",
            provider: "razorpay",
            order_id: "order_123",
            payment_id: "pay_123",
            amount_inr: 499,
            currency: "INR",
            status: "paid",
            plan_code: "pro_monthly",
            created_at: "2026-11-15T00:00:00Z",
          },
        ],
      }),
    } as Response);

    render(
      <SuperAdminDashboard
        userEmail="founder@coachingdesk.in"
        accessToken="tok"
        onExitSuperAdmin={vi.fn()}
        onSignOut={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText("Apex Academy").length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getByRole("button", { name: /Extend \+30d/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Lock$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Lock \/ Switch/i })).toBeInTheDocument();
    expect(screen.getByText("pay_123")).toBeInTheDocument();

    fetchMock.mockRestore();
  });

  it("queues attendance offline and flushes when back online", async () => {
    window.localStorage.clear();
    enqueueOfflineAction({
      kind: "attendance",
      instituteId: "inst-1",
      batchId: "batch-1",
      payload: {
        attendance_date: "2026-12-01",
        entries: [{ student_id: "stu-1", status: "present" }],
      },
    });
    expect(readOfflineQueue()).toHaveLength(1);

    const payload = { batch_id: "batch-1", attendance_date: "2026-12-01", entries: [] };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      text: async () => JSON.stringify(payload),
      json: async () => payload,
    } as Response);

    const result = await flushOfflineQueue({
      accessToken: "tok",
      instituteId: "inst-1",
      teacherMode: true,
    });
    expect(result).toEqual({ synced: 1, remaining: 0 });
    expect(readOfflineQueue()).toHaveLength(0);
    fetchMock.mockRestore();
  });

  it("renders Install CoachingDesk App button and opens install instructions", async () => {
    const user = userEvent.setup();
    render(<InstallAppButton />);
    const btn = screen.getByRole("button", { name: /Install CoachingDesk App/i });
    expect(btn).toBeInTheDocument();
    await user.click(btn);
    expect(screen.getByRole("dialog", { name: /Install CoachingDesk App/i })).toBeInTheDocument();
  });
});
