import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { buildStudentInviteMessage, buildStudentLoginUrl } from "./lib/whatsapp";

const mockGetSession = vi.fn();
const mockOnAuthStateChange = vi.fn();
const mockSignInWithPassword = vi.fn();
const mockSignUp = vi.fn();
const mockSignOut = vi.fn();

const mockState = {
  supabaseConfigured: true,
  publicAppUrl: "https://coachingdesk.in",
};

vi.mock("./lib/env", () => ({
  getPublicEnv: () => ({
    supabaseUrl: mockState.supabaseConfigured ? "https://demo.supabase.co" : "",
    supabaseAnonKey: mockState.supabaseConfigured ? "demo-anon-key" : "",
    apiBaseUrl: "http://127.0.0.1:8000",
    publicAppUrl: mockState.publicAppUrl,
    isSupabaseConfigured: mockState.supabaseConfigured,
  }),
}));

const mockSupabaseClient = {
  auth: {
    getSession: mockGetSession,
    onAuthStateChange: mockOnAuthStateChange,
    signInWithPassword: mockSignInWithPassword,
    signUp: mockSignUp,
    signOut: mockSignOut,
  },
};

vi.mock("./lib/supabase", () => ({
  getSupabaseClient: () => (mockState.supabaseConfigured ? mockSupabaseClient : null),
}));

describe("CoachingDesk Web UI", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState({}, "", "/");
    mockState.supabaseConfigured = true;
    mockState.publicAppUrl = "https://coachingdesk.in";
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockOnAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
    mockSignOut.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("removes demo mode completely and supports Mobile + 4-digit PIN login on Student/Parent tab", async () => {
    const user = userEvent.setup();

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            access_token: "student-jwt-123",
            token_type: "bearer",
            student: {
              id: "stu-1",
              full_name: "Aarav Sharma",
              phone_e164: "+919876543210",
            },
          }),
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            student_name: "Aarav Sharma",
            phone_e164: "+919876543210",
            attendance_summary: {
              total_classes: 10,
              present_count: 9,
              late_count: 0,
              absent_count: 1,
              percentage: 90,
            },
            batches: [],
            marks: [],
            materials: [],
            fees: [],
            practice_papers: [],
          }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    expect(await screen.findByLabelText("Email Address")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();

    // Demo Mode must be completely removed
    expect(screen.queryByText(/LOCAL DEMO MODE/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Demo: Coaching Owner/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Demo: Teacher/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Demo: Student \/ Parent/i })).not.toBeInTheDocument();

    // Switch to Student / Parent tab -> Mobile + 4-digit PIN inputs appear (no OTP)
    await user.click(screen.getByRole("tab", { name: "Student / Parent" }));
    expect(screen.queryByLabelText("Email Address")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /OTP/i })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Registered Mobile Number"), "9876543210");
    await user.type(screen.getByLabelText("4-Digit Login PIN"), "4829");
    await user.click(screen.getByRole("button", { name: "Student Portal Login" }));

    expect(await screen.findByText("Welcome, Aarav Sharma")).toBeInTheDocument();
    expect(screen.getByText("90%")).toBeInTheDocument();

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "http://127.0.0.1:8000/v1/auth/student-login",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ phone: "+919876543210", pin: "4829" }),
      }),
    );
  });

  it("supports 1-click auto-login via URL query params ?role=student&phone=...&pin=...", async () => {
    window.history.replaceState({}, "", "/?role=student&phone=9876543210&pin=4829");

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            access_token: "student-jwt-auto",
            token_type: "bearer",
            student: {
              id: "stu-1",
              full_name: "Diya Verma",
              phone_e164: "+919876543210",
            },
          }),
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            student_name: "Diya Verma",
            phone_e164: "+919876543210",
            attendance_summary: {
              total_classes: 8,
              present_count: 8,
              late_count: 0,
              absent_count: 0,
              percentage: 100,
            },
            batches: [],
            marks: [],
            materials: [],
            fees: [],
            practice_papers: [],
          }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    expect(await screen.findByText("Welcome, Diya Verma")).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("shows Institute Setup when staff has no memberships and creates institute into Owner Dashboard", async () => {
    const user = userEvent.setup();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "test-token-123" } },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            user: { id: "user-1", email: "founder@apex.in" },
            memberships: [],
          }),
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            institute: {
              institute_id: "inst-1",
              institute_name: "Apex Classes",
              institute_slug: "apex-classes",
              role: "owner",
            },
          }),
      })
      .mockResolvedValue({
        ok: true,
        text: async () => JSON.stringify({ batches: [], students: [], staff: [], fees: [] }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Create Your Coaching Institute" }),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("Coaching Institute Name"), "Apex Classes");
    await user.click(screen.getByRole("button", { name: "Create Coaching Workspace" }));

    expect(await screen.findByText("Owner Control Center")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Apex Classes" })).toBeInTheDocument();

    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://127.0.0.1:8000/v1/institutes",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("routes faculty role to Teacher Dashboard and allows switching institutes", async () => {
    const user = userEvent.setup();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "test-token-456" } },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url.endsWith("/v1/me")) {
          return Promise.resolve({
            ok: true,
            text: async () =>
              JSON.stringify({
                user: { id: "user-2", email: "mentor@sankalp.in" },
                memberships: [
                  {
                    institute_id: "inst-faculty",
                    institute_name: "Sankalp Academy",
                    institute_slug: "sankalp-academy",
                    role: "faculty",
                  },
                  {
                    institute_id: "inst-owner",
                    institute_name: "Mentor Hub",
                    institute_slug: "mentor-hub",
                    role: "owner",
                  },
                ],
              }),
          });
        }
        return Promise.resolve({
          ok: true,
          text: async () => JSON.stringify({ batches: [], students: [], staff: [], fees: [] }),
        });
      }),
    );

    render(<App />);

    expect(await screen.findByText("Teacher Workspace")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sankalp Academy" })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Active Coaching"), "inst-owner");

    await waitFor(() => {
      expect(screen.getByText("Owner Control Center")).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Mentor Hub" })).toBeInTheDocument();
    });
  });

  it("displays 4-digit PIN on Owner student card and builds clickable https:// WhatsApp invite link", async () => {
    const user = userEvent.setup();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "owner-token" } },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url.endsWith("/v1/me")) {
          return Promise.resolve({
            ok: true,
            text: async () =>
              JSON.stringify({
                user: { id: "u-owner", email: "owner@apex.in" },
                memberships: [
                  {
                    institute_id: "inst-1",
                    institute_name: "Apex Coaching",
                    institute_slug: "apex-coaching",
                    role: "owner",
                  },
                ],
              }),
          });
        }
        if (url.endsWith("/v1/students")) {
          return Promise.resolve({
            ok: true,
            text: async () =>
              JSON.stringify({
                students: [
                  {
                    id: "stu-1",
                    institute_id: "inst-1",
                    full_name: "Meera Joshi",
                    phone_e164: "+919811122233",
                    parent_name: "Suresh Joshi",
                    parent_phone_e164: "+919811122233",
                    roll_number: "A-102",
                    login_pin: "7391",
                    batch_ids: [],
                  },
                ],
              }),
          });
        }
        return Promise.resolve({
          ok: true,
          text: async () => JSON.stringify({ batches: [], staff: [], fees: [] }),
        });
      }),
    );

    render(<App />);

    const studentsTab = await screen.findByRole("tab", { name: /Students \(1\)/i });
    await user.click(studentsTab);
    await user.click(await screen.findByRole("button", { name: /Unassigned Students/i }));

    expect(await screen.findByText("Meera Joshi")).toBeInTheDocument();
    expect(screen.getByText("PIN: 7391")).toBeInTheDocument();

    const waLink = screen.getByRole("link", { name: /Share Login on WhatsApp/i });
    const decodedHref = decodeURIComponent(waLink.getAttribute("href") ?? "");
    expect(decodedHref).toContain("https://coachingdesk.in/?role=student&phone=9811122233&pin=7391");
    expect(decodedHref).toContain("+919811122233");
    expect(decodedHref).toContain("7391");

    const loginUrl = buildStudentLoginUrl({
      appUrl: "http://coachingdesk.in",
      phoneE164: "+919811122233",
      loginPin: "7391",
    });
    expect(loginUrl).toBe("https://coachingdesk.in/?role=student&phone=9811122233&pin=7391");

    const msg = buildStudentInviteMessage({
      studentName: "Meera Joshi",
      phoneE164: "+919811122233",
      loginPin: "7391",
      instituteName: "Apex Coaching",
      appUrl: "https://coachingdesk.in",
    });
    expect(msg).toContain("https://coachingdesk.in/?role=student&phone=9811122233&pin=7391");
    expect(msg).toContain("7391");
  });

  it("renders Dynamic UPI QR Code & UTR proof submission on shared payment link page", async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, "", "/?pay_fee=fee-123");

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            student_name: "Aarav Sharma",
            fee: {
              id: "fee-123",
              institute_id: "inst-1",
              institute_name: "Apex Coaching",
              upi_id: "apex@upi",
              upi_payee_name: "Apex Coaching",
              upi_qr_image_url: "",
              fee_label: "November Tuition Fee",
              billing_month: "2026-11",
              amount: 2500,
              due_date: "2026-11-10",
              status: "pending",
              paid_at: null,
              payment_mode: "",
              receipt_number: "",
              utr_number: "",
              payment_proof_url: "",
              proof_submitted_at: null,
              notes: "",
            },
          }),
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            fee: {
              id: "fee-123",
              institute_id: "inst-1",
              institute_name: "Apex Coaching",
              upi_id: "apex@upi",
              upi_payee_name: "Apex Coaching",
              upi_qr_image_url: "",
              fee_label: "November Tuition Fee",
              billing_month: "2026-11",
              amount: 2500,
              due_date: "2026-11-10",
              status: "verification_pending",
              paid_at: null,
              payment_mode: "upi",
              receipt_number: "",
              utr_number: "432198765432",
              payment_proof_url: "",
              proof_submitted_at: "2026-11-29T10:00:00Z",
              notes: "",
            },
          }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    expect(await screen.findByText("November Tuition Fee")).toBeInTheDocument();
    expect(screen.getByLabelText("Dynamic UPI QR Code for ₹2500")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copy UPI ID/i })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Pay via UPI App/i })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/12-Digit UTR/i), "432198765432");
    await user.click(screen.getByRole("button", { name: /Submit Payment Proof/i }));

    expect(await screen.findAllByText(/VERIFICATION PENDING/i)).not.toHaveLength(0);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://127.0.0.1:8000/v1/public/fees/fee-123/proof",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ utr_number: "432198765432", payment_proof_url: "" }),
      }),
    );
  });

  it("shows Verification Pending UTR, 1-click Approve & Mark Paid, and https:// WhatsApp fee link on Owner Dashboard", async () => {
    const user = userEvent.setup();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "owner-token" } },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (url.endsWith("/v1/me")) {
          return Promise.resolve({
            ok: true,
            text: async () =>
              JSON.stringify({
                user: { id: "u-owner", email: "owner@apex.in" },
                memberships: [
                  {
                    institute_id: "inst-1",
                    institute_name: "Apex Coaching",
                    institute_slug: "apex-coaching",
                    role: "owner",
                  },
                ],
              }),
          });
        }
        if (url.endsWith("/v1/fees") && (!init?.method || init.method === "GET")) {
          return Promise.resolve({
            ok: true,
            text: async () =>
              JSON.stringify({
                settings: {
                  institute_id: "inst-1",
                  upi_id: "apex@upi",
                  upi_payee_name: "Apex Coaching",
                  default_monthly_fee: 2500,
                  upi_qr_image_url: "",
                },
                summary: {
                  total_collected: 0,
                  total_pending: 5000,
                  paid_count: 0,
                  pending_count: 1,
                  verification_pending_count: 1,
                },
                fees: [
                  {
                    id: "fee-vp-1",
                    institute_id: "inst-1",
                    student_id: "stu-1",
                    student_name: "Aarav Sharma",
                    roll_number: "A-101",
                    phone_e164: "+919876543210",
                    parent_name: "Rajesh Sharma",
                    parent_phone_e164: "+919876500101",
                    fee_label: "Nov Fee",
                    billing_month: "2026-11",
                    amount: 2500,
                    due_date: "2026-11-10",
                    status: "verification_pending",
                    paid_at: null,
                    payment_mode: "upi",
                    receipt_number: "",
                    utr_number: "432198765432",
                    payment_proof_url: "https://demo.supabase.co/proof.png",
                    proof_submitted_at: "2026-11-29T10:00:00Z",
                    notes: "",
                    created_at: "2026-11-01T10:00:00Z",
                  },
                  {
                    id: "fee-pend-2",
                    institute_id: "inst-1",
                    student_id: "stu-2",
                    student_name: "Diya Verma",
                    roll_number: "A-102",
                    phone_e164: "+919876543211",
                    parent_name: "Neha Verma",
                    parent_phone_e164: "+919876500102",
                    fee_label: "Nov Fee",
                    billing_month: "2026-11",
                    amount: 2500,
                    due_date: "2026-11-10",
                    status: "pending",
                    paid_at: null,
                    payment_mode: "",
                    receipt_number: "",
                    utr_number: "",
                    payment_proof_url: "",
                    proof_submitted_at: null,
                    notes: "",
                    created_at: "2026-11-01T10:00:00Z",
                  },
                ],
              }),
          });
        }
        if (url.endsWith("/v1/fees/fee-vp-1/status")) {
          return Promise.resolve({
            ok: true,
            text: async () => JSON.stringify({ fee: { id: "fee-vp-1", status: "paid" } }),
          });
        }
        return Promise.resolve({
          ok: true,
          text: async () => JSON.stringify({ batches: [], students: [], staff: [] }),
        });
      }),
    );

    render(<App />);

    await user.click(await screen.findByRole("tab", { name: /Fees & UPI/i }));
    await user.click(await screen.findByRole("button", { name: /Unassigned \/ Other Fees/i }));

    expect(await screen.findByText("UTR: 432198765432")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View Screenshot/i })).toHaveAttribute(
      "href",
      "https://demo.supabase.co/proof.png",
    );
    expect(screen.getByRole("button", { name: /Approve & Mark Paid/i })).toBeInTheDocument();

    const reminderLink = screen.getByRole("link", { name: /Send Fee Reminder/i });
    const decodedReminder = decodeURIComponent(reminderLink.getAttribute("href") ?? "");
    expect(decodedReminder).toContain("https://coachingdesk.in/pay/fee-pend-2");
    expect(decodedReminder).not.toContain("upi://");
  });

  it("pre-fills teacher email and shows invite banner on direct /signup invite link", async () => {
    window.history.replaceState(
      {},
      "",
      "/signup?inviteEmail=rohan@apex.in&instituteId=11111111-1111-1111-1111-111111111111",
    );

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            institute_id: "11111111-1111-1111-1111-111111111111",
            institute_name: "Apex Classes",
            invited_email: "rohan@apex.in",
            full_name: "Rohan Verma",
            role: "faculty",
            status: "pending",
          }),
      }),
    );

    render(<App />);

    expect(
      await screen.findByText(
        "You've been invited to join Apex Classes. Set your password below to activate your Teacher account.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Email Address")).toHaveValue("rohan@apex.in");
    expect(
      screen.getByRole("button", { name: "Create Institute / Teacher Account" }),
    ).toBeInTheDocument();
  });

  it("supports Owner Switch to Teacher View, PDF upload picker, Batch Detail click, CRUD, and phone warning", async () => {
    const user = userEvent.setup();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "owner-token-p3" } },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url.endsWith("/v1/me")) {
          return Promise.resolve({
            ok: true,
            text: async () =>
              JSON.stringify({
                user: { id: "owner-1", email: "rahul.sharma@apex.in" },
                memberships: [
                  {
                    institute_id: "inst-1",
                    institute_name: "Apex Classes",
                    institute_slug: "apex-classes",
                    role: "owner",
                  },
                ],
              }),
          });
        }
        if (url.endsWith("/v1/batches")) {
          return Promise.resolve({
            ok: true,
            text: async () =>
              JSON.stringify({
                batches: [
                  {
                    id: "batch-1",
                    institute_id: "inst-1",
                    name: "Class 12 Physics",
                    subject: "Physics",
                    schedule_text: "4 PM - 5 PM",
                    teacher_user_id: "owner-1",
                    teacher_name: "Rahul Sharma",
                    student_count: 1,
                    monthly_fee: 1500,
                  },
                ],
              }),
          });
        }
        if (url.endsWith("/v1/students")) {
          return Promise.resolve({
            ok: true,
            text: async () =>
              JSON.stringify({
                students: [
                  {
                    id: "stu-1",
                    institute_id: "inst-1",
                    full_name: "Aarav Sharma",
                    phone_e164: "+919988776655",
                    parent_name: "Rajesh Sharma",
                    parent_phone_e164: "+919988776600",
                    roll_number: "A-101",
                    login_pin: "4829",
                    batch_ids: ["batch-1"],
                  },
                ],
              }),
          });
        }
        if (url.endsWith("/v1/staff")) {
          return Promise.resolve({
            ok: true,
            text: async () =>
              JSON.stringify({
                staff: [
                  {
                    id: "staff-owner",
                    user_id: "owner-1",
                    full_name: "Rahul Sharma",
                    email: "rahul.sharma@apex.in",
                    phone_e164: "",
                    role: "owner",
                    status: "active",
                    assigned_batch_ids: [],
                  },
                ],
              }),
          });
        }
        if (url.endsWith("/v1/batches/batch-1") && !url.includes("attendance")) {
          return Promise.resolve({
            ok: true,
            text: async () =>
              JSON.stringify({
                batch: {
                  id: "batch-1",
                  institute_id: "inst-1",
                  name: "Class 12 Physics",
                  subject: "Physics",
                  schedule_text: "4 PM - 5 PM",
                  teacher_user_id: null,
                  teacher_name: "",
                  student_count: 1,
                  monthly_fee: 1500,
                },
              }),
          });
        }
        if (url.includes("/attendance")) {
          return Promise.resolve({
            ok: true,
            text: async () =>
              JSON.stringify({
                batch_id: "batch-1",
                attendance_date: "2026-11-29",
                entries: [
                  {
                    student_id: "stu-1",
                    full_name: "Aarav Sharma",
                    roll_number: "A-101",
                    phone_e164: "+919988776655",
                    parent_name: "Rajesh Sharma",
                    parent_phone_e164: "+919988776600",
                    status: "present",
                  },
                ],
              }),
          });
        }
        if (url.endsWith("/tests")) {
          return Promise.resolve({
            ok: true,
            text: async () => JSON.stringify({ tests: [] }),
          });
        }
        if (url.endsWith("/materials") || url.endsWith("/ai-papers")) {
          return Promise.resolve({
            ok: true,
            text: async () => JSON.stringify({ materials: [], papers: [] }),
          });
        }
        if (url.endsWith("/v1/fees")) {
          return Promise.resolve({
            ok: true,
            text: async () =>
              JSON.stringify({
                settings: {
                  institute_id: "inst-1",
                  upi_id: "",
                  upi_payee_name: "Apex Classes",
                  default_monthly_fee: 0,
                  upi_qr_image_url: "",
                },
                summary: {
                  total_collected: 0,
                  total_pending: 0,
                  paid_count: 0,
                  pending_count: 0,
                  verification_pending_count: 0,
                },
                fees: [],
              }),
          });
        }
        return Promise.resolve({ ok: true, text: async () => "{}" });
      }),
    );

    render(<App />);

    // Owner header & clickable batch card
    expect(await screen.findByText("Class 12 Physics")).toBeInTheDocument();
    await user.click(screen.getByText("Class 12 Physics"));

    const detailDialog = await screen.findByRole("dialog", { name: "Class 12 Physics details" });
    expect(detailDialog).toBeInTheDocument();
    expect(screen.getByText(/PIN: 4829/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close batch details" }));

    // New Batch Monthly Fee empty with placeholder="e.g. 1500"
    await user.click(screen.getByRole("button", { name: /New Batch/i }));
    const monthlyFeeInput = screen.getByLabelText("Monthly Fee (₹)");
    expect(monthlyFeeInput).toHaveValue(null);
    expect(monthlyFeeInput).toHaveAttribute("placeholder", "e.g. 1500");
    await user.click(screen.getByRole("button", { name: "Close modal" }));

    // Add Student matching phone warning
    await user.click(screen.getByRole("button", { name: /Add Student/i }));
    await user.type(screen.getByLabelText("Student Mobile (Login Number)"), "9988776655");
    await user.type(screen.getByLabelText("Parent WhatsApp Mobile"), "9988776655");
    expect(
      await screen.findByText(
        /Student mobile and Parent WhatsApp mobile are the same — alerts will be sent to this number/i,
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close modal" }));

    // Invite Teacher shows Assign Batch(es)
    await user.click(screen.getByRole("button", { name: /Invite Teacher/i }));
    expect(screen.getByText("Assign Batch(es) (Optional)")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close modal" }));

    // Delete Batch confirmation modal
    await user.click(screen.getByRole("button", { name: "Delete batch Class 12 Physics" }));
    expect(await screen.findByRole("dialog", { name: "Confirm delete" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    // Switch to Teacher View & Notes PDF picker, then back to Owner View
    await user.click(screen.getByRole("button", { name: /Switch to Teacher View/i }));
    expect(await screen.findByText("Teacher Workspace")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Notes/i }));
    expect(await screen.findByText(/Upload PDF \/ Image \(Max 10MB\)/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Back to Owner View/i }));
    expect(await screen.findByText("Owner Control Center")).toBeInTheDocument();
  });

  it("lists all institute students in Add Student Fee selector, persists Bulk Batch Fee, keeps QR image, and resets ledger search", async () => {
    const user = userEvent.setup();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "owner-fees-token" } },
    });

    const persistedFees: Record<string, unknown>[] = [];
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/v1/me")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              user: { id: "owner-1", email: "rahul@apex.in" },
              memberships: [
                {
                  institute_id: "inst-1",
                  institute_name: "Apex Classes",
                  institute_slug: "apex-classes",
                  role: "owner",
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/batches")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              batches: [
                {
                  id: "batch-12",
                  institute_id: "inst-1",
                  name: "Class 12",
                  subject: "Physics",
                  schedule_text: "4 PM",
                  teacher_user_id: null,
                  teacher_name: "",
                  student_count: 2,
                  monthly_fee: 1800,
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/students")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              students: [
                {
                  id: "stu-1",
                  institute_id: "inst-1",
                  full_name: "Aarav Sharma",
                  phone_e164: "+919988776655",
                  parent_name: "Rajesh Sharma",
                  parent_phone_e164: "+919988776600",
                  roll_number: "R-101",
                  login_pin: "1234",
                  batch_ids: ["batch-12"],
                },
                {
                  id: "stu-2",
                  institute_id: "inst-1",
                  full_name: "Diya Verma",
                  phone_e164: "+919988776644",
                  parent_name: "Neha Verma",
                  parent_phone_e164: "+919988776633",
                  roll_number: "R-102",
                  login_pin: "5678",
                  batch_ids: ["batch-12"],
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/fees") && (!init?.method || init.method === "GET")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              settings: {
                institute_id: "inst-1",
                upi_id: "apex@upi",
                upi_payee_name: "Apex Classes",
                default_monthly_fee: 1500,
                upi_qr_image_url: "https://demo.supabase.co/saved-qr.png",
              },
              summary: {
                total_collected: 0,
                total_pending: persistedFees.length * 1800,
                paid_count: 0,
                pending_count: persistedFees.length,
                verification_pending_count: 0,
              },
              fees: persistedFees,
            }),
        };
      }
      if (url.endsWith("/v1/fees/bulk") && init?.method === "POST") {
        persistedFees.push(
          {
            id: "fee-b1",
            institute_id: "inst-1",
            student_id: "stu-1",
            student_name: "Aarav Sharma",
            roll_number: "R-101",
            phone_e164: "+919988776655",
            parent_name: "Rajesh Sharma",
            parent_phone_e164: "+919988776600",
            fee_label: "December Tuition Fee",
            billing_month: "2026-12",
            amount: 1800,
            due_date: "2026-12-10",
            status: "pending",
            paid_at: null,
            payment_mode: "",
            receipt_number: "",
            utr_number: "",
            payment_proof_url: "",
            proof_submitted_at: null,
            batch_names: ["Class 12"],
            notes: "",
            created_at: "2026-11-29T10:00:00Z",
          },
          {
            id: "fee-b2",
            institute_id: "inst-1",
            student_id: "stu-2",
            student_name: "Diya Verma",
            roll_number: "R-102",
            phone_e164: "+919988776644",
            parent_name: "Neha Verma",
            parent_phone_e164: "+919988776633",
            fee_label: "December Tuition Fee",
            billing_month: "2026-12",
            amount: 1800,
            due_date: "2026-12-10",
            status: "pending",
            paid_at: null,
            payment_mode: "",
            receipt_number: "",
            utr_number: "",
            payment_proof_url: "",
            proof_submitted_at: null,
            batch_names: ["Class 12"],
            notes: "",
            created_at: "2026-11-29T10:00:00Z",
          },
        );
        return {
          ok: true,
          text: async () => JSON.stringify({ created_count: 2, fees: persistedFees }),
        };
      }
      if (url.endsWith("/v1/fees/fee-b1") && init?.method === "DELETE") {
        persistedFees.shift();
        return { ok: true, text: async () => "" };
      }
      return {
        ok: true,
        text: async () => JSON.stringify({ staff: [] }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    await user.click(await screen.findByRole("tab", { name: /Fees & UPI/i }));

    // Custom QR image loaded from Supabase persists immediately on load
    const qrImg = await screen.findByAltText("Custom Coaching UPI QR");
    expect(qrImg).toHaveAttribute("src", "https://demo.supabase.co/saved-qr.png");

    // + Add Student Fee shows ALL students formatted with Batch & Roll No and search filter
    await user.click(screen.getByRole("button", { name: /Add Student Fee/i }));
    const studentSelect = screen.getByLabelText("Select Student");
    expect(studentSelect).toHaveTextContent("Aarav Sharma (Class 12 - R-101)");
    expect(studentSelect).toHaveTextContent("Diya Verma (Class 12 - R-102)");

    await user.type(screen.getByPlaceholderText("Type name or roll no..."), "Diya");
    expect(studentSelect).not.toHaveTextContent("Aarav Sharma");
    expect(studentSelect).toHaveTextContent("Diya Verma (Class 12 - R-102)");

    // + Bulk Batch Fee auto-suggests batch monthly_fee (1800) and shows clear confirmation
    await user.click(screen.getByRole("button", { name: /Bulk Batch Fee/i }));
    expect(screen.getByLabelText("Amount (₹)")).toHaveValue(1800);
    await user.type(screen.getByLabelText("Fee Description"), "December Tuition Fee");
    await user.click(screen.getByRole("button", { name: /Generate Entire Batch Fee|Poore Batch ki Fee Banayein/i }));

    expect(
      await screen.findByText("Generated fees for 2 students in Class 12"),
    ).toBeInTheDocument();

    // Open Class 12 Batch Folder Card -> Back to All Batches
    await user.click(await screen.findByRole("button", { name: /Class 12.*₹1,800\/mo/i }));
    expect(await screen.findByRole("button", { name: /Back to All Batches/i })).toBeInTheDocument();

    // Ledger search & × reset button
    const searchInput = screen.getByPlaceholderText("Search student name, roll no, or fee...");
    await user.type(searchInput, "Diya");
    expect(screen.queryByText("Aarav Sharma")).not.toBeInTheDocument();
    expect(screen.getByText("Diya Verma")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reset fee search" }));
    expect(await screen.findByText("Aarav Sharma")).toBeInTheDocument();

    // Delete fee button opens confirmation & calls DELETE /v1/fees/fee-b1
    await user.click(screen.getByRole("button", { name: "Delete fee for Aarav Sharma" }));
    await user.click(screen.getByRole("button", { name: "Confirm Delete" }));
    await waitFor(() => {
      expect(screen.queryByText("Aarav Sharma")).not.toBeInTheDocument();
    });
  });

  it("supports bare /signup route, Teacher invite with temp password & window.location.origin, and Teacher Mobile+PIN direct login", async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, "", "/signup");

    const { unmount } = render(<App />);
    expect(
      await screen.findByRole("button", { name: "Create Institute / Teacher Account" }),
    ).toBeInTheDocument();
    unmount();

    // Direct Teacher Mobile + 4-Digit PIN login on Owner / Teacher tab
    window.history.replaceState({}, "", "/");
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/v1/auth/staff-pin-login") && init?.method === "POST") {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              access_token: "staff-pin-jwt-999",
              token_type: "bearer",
              staff: {
                user_id: "teacher-1",
                full_name: "Rohan Verma",
                email: "rohan@apex.in",
                phone_e164: "+919988776611",
              },
            }),
        };
      }
      if (url.endsWith("/v1/me")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              user: { id: "teacher-1", email: "rohan@apex.in" },
              memberships: [
                {
                  institute_id: "inst-1",
                  institute_name: "Apex Classes",
                  institute_slug: "apex-classes",
                  role: "faculty",
                },
              ],
            }),
        };
      }
      return {
        ok: true,
        text: async () => JSON.stringify({ batches: [] }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Mobile & 4-Digit PIN" }));
    await user.type(screen.getByLabelText("Teacher Registered Mobile Number"), "9988776611");
    await user.type(screen.getByLabelText("4-Digit Teacher PIN"), "4829");
    await user.click(screen.getByRole("button", { name: "Teacher PIN Login" }));

    expect(await screen.findByText("Teacher Workspace")).toBeInTheDocument();
  });

  it("displays Student Profile card with revealable PIN, course, parent & fees summary", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/v1/auth/student-login") && init?.method === "POST") {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              access_token: "stu-jwt-abc",
              token_type: "bearer",
              student: {
                id: "stu-1",
                institute_id: "inst-1",
                full_name: "Ananya Joshi",
                phone_e164: "+919876543210",
              },
            }),
        };
      }
      if (url.endsWith("/v1/student/overview")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              student_id: "stu-1",
              institute_id: "inst-1",
              institute_name: "Apex Classes",
              student_name: "Ananya Joshi",
              phone_e164: "+919876543210",
              roll_number: "R-204",
              course: "Class 12 PCM",
              parent_name: "Prakash Joshi",
              parent_phone_e164: "+919876500001",
              login_pin: "7391",
              attendance_summary: {
                total_classes: 20,
                present_count: 18,
                late_count: 0,
                absent_count: 2,
                percentage: 90,
              },
              batches: [
                {
                  id: "b-1",
                  institute_name: "Apex Classes",
                  name: "Physics Morning",
                  subject: "Physics",
                  schedule_text: "7 AM",
                  teacher_name: "Rohan Sir",
                },
              ],
              marks: [],
              materials: [],
              fees: [
                {
                  id: "fee-paid",
                  institute_id: "inst-1",
                  institute_name: "Apex Classes",
                  upi_id: "apex@upi",
                  upi_payee_name: "Apex Classes",
                  upi_qr_image_url: "",
                  fee_label: "Oct Fee",
                  billing_month: "2026-10",
                  amount: 1500,
                  due_date: "2026-10-10",
                  status: "paid",
                  paid_at: "2026-10-08T10:00:00Z",
                  payment_mode: "upi",
                  receipt_number: "RCPT-1",
                  utr_number: "",
                  payment_proof_url: "",
                  proof_submitted_at: null,
                  notes: "",
                },
                {
                  id: "fee-due",
                  institute_id: "inst-1",
                  institute_name: "Apex Classes",
                  upi_id: "apex@upi",
                  upi_payee_name: "Apex Classes",
                  upi_qr_image_url: "",
                  fee_label: "Nov Fee",
                  billing_month: "2026-11",
                  amount: 2000,
                  due_date: "2026-11-10",
                  status: "pending",
                  paid_at: null,
                  payment_mode: "",
                  receipt_number: "",
                  utr_number: "",
                  payment_proof_url: "",
                  proof_submitted_at: null,
                  notes: "",
                },
              ],
              practice_papers: [],
            }),
        };
      }
      return { ok: true, text: async () => "{}" };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    await user.click(await screen.findByRole("tab", { name: "Student / Parent" }));
    await user.type(screen.getByLabelText("Registered Mobile Number"), "9876543210");
    await user.type(screen.getByLabelText("4-Digit Login PIN"), "7391");
    await user.click(screen.getByRole("button", { name: "Student Portal Login" }));

    const profileCard = await screen.findByLabelText("My Student Profile");
    expect(profileCard).toBeInTheDocument();
    expect(profileCard).toHaveTextContent("Ananya Joshi");
    expect(profileCard).toHaveTextContent("Active");
    expect(profileCard).toHaveTextContent("Roll: R-204");
    expect(profileCard).toHaveTextContent("Class 12 PCM");
    expect(profileCard).toHaveTextContent("Prakash Joshi");
    expect(profileCard).toHaveTextContent("PIN: ••••");

    await user.click(screen.getByRole("button", { name: "Show PIN" }));
    expect(profileCard).toHaveTextContent("PIN: 7391");

    // Compact 3-column metrics strip and dedicated Overview view (not stacked)
    const quickMetrics = screen.getByLabelText("Student Quick Metrics");
    expect(quickMetrics).toHaveTextContent("90%");
    expect(screen.getByText("Today's Class Schedule")).toBeInTheDocument();
    expect(screen.getByText("Next Pending Fee")).toBeInTheDocument();
    expect(screen.queryByText("My Fees & Fee Receipts")).not.toBeInTheDocument();
    expect(screen.queryByText("Marks Progress")).not.toBeInTheDocument();
    expect(screen.queryByText("Notes, Sample Papers & Homework")).not.toBeInTheDocument();

    // Switching views via Pay Now / tabs isolates each view cleanly
    await user.click(screen.getByRole("button", { name: /Pay Now \(UPI QR\)/i }));
    expect(await screen.findByText("My Fees & Fee Receipts")).toBeInTheDocument();
    expect(screen.queryByText("Today's Class Schedule")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Marks" }));
    expect(await screen.findByText("Marks Progress")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Notes & AI" }));
    expect(await screen.findByText("Notes, Sample Papers & Homework")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Home" }));
    expect(await screen.findByText("Today's Class Schedule")).toBeInTheDocument();
  });

  it("opens Owner Student Details modal and lets Teacher edit AI questions & export dual PDFs", async () => {
    const user = userEvent.setup();
    mockGetSession.mockResolvedValue({
      data: {
        session: {
          access_token: "owner-token",
          user: { id: "u-owner", email: "owner@apex.in" },
        },
      },
      error: null,
    });

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/v1/me")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              user: { id: "u-owner", email: "owner@apex.in" },
              memberships: [
                {
                  institute_id: "inst-1",
                  institute_name: "Apex Classes",
                  institute_slug: "apex",
                  role: "owner",
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/batches")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              batches: [
                {
                  id: "b-1",
                  institute_id: "inst-1",
                  name: "Class 12 Physics",
                  subject: "Physics",
                  schedule_text: "8 AM",
                  teacher_user_id: "u-owner",
                  teacher_name: "Rohan Sir",
                  student_count: 1,
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/students")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              students: [
                {
                  id: "stu-1",
                  institute_id: "inst-1",
                  full_name: "Kabir Verma",
                  phone_e164: "+919911223344",
                  parent_name: "Rajiv Verma",
                  parent_phone_e164: "+919911223355",
                  roll_number: "P-11",
                  course: "JEE Main",
                  login_pin: "6284",
                  batch_ids: ["b-1"],
                  attendance_percentage: 88,
                  attendance_present: 22,
                  attendance_total: 25,
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/staff")) {
        return { ok: true, text: async () => JSON.stringify({ staff: [] }) };
      }
      if (url.endsWith("/v1/fees/settings")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              settings: {
                institute_id: "inst-1",
                upi_id: "",
                upi_payee_name: "",
                default_monthly_fee: 1500,
                upi_qr_image_url: "",
              },
            }),
        };
      }
      if (url.endsWith("/v1/fees")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              summary: {
                total_collected: 1500,
                total_pending: 2000,
                paid_count: 1,
                pending_count: 1,
                verification_pending_count: 0,
              },
              fees: [
                {
                  id: "f-1",
                  institute_id: "inst-1",
                  student_id: "stu-1",
                  student_name: "Kabir Verma",
                  roll_number: "P-11",
                  phone_e164: "+919911223344",
                  parent_name: "Rajiv Verma",
                  parent_phone_e164: "+919911223355",
                  fee_label: "Nov Tuition",
                  billing_month: "2026-11",
                  amount: 2000,
                  due_date: "2026-11-15",
                  status: "pending",
                  paid_at: null,
                  payment_mode: "",
                  receipt_number: "",
                  utr_number: "",
                  payment_proof_url: "",
                  proof_submitted_at: null,
                  notes: "",
                  created_at: "2026-11-01T10:00:00Z",
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/ai-papers/generate") && init?.method === "POST") {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              paper: {
                title: "Class 12 Physics: Electrostatics",
                class_level: "Class 12",
                subject: "Physics",
                topic: "Electrostatics",
                question_type: "mcq",
                difficulty: "medium",
                total_marks: 1,
                generator_source: "gemini",
                questions: [
                  {
                    id: "q1",
                    question_type: "mcq",
                    prompt: "What is the SI unit of electric flux?",
                    marks: 1,
                    options: ["N·m²/C", "N/C", "J/C", "C/m²"],
                    correct_option_index: 0,
                    answer_key: "(A) N·m²/C",
                    explanation: "Electric flux Φ = E·A has units (N/C)·m² = N·m²/C.",
                  },
                ],
              },
            }),
        };
      }
      return {
        ok: true,
        text: async () => JSON.stringify({ entries: [], tests: [], materials: [], papers: [] }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    await user.click(await screen.findByRole("tab", { name: /^Students/ }));
    await user.click(await screen.findByRole("button", { name: /Class 12 Physics/i }));
    await user.click(await screen.findByRole("button", { name: "Details" }));

    const stuDialog = await screen.findByRole("dialog", {
      name: "Student details for Kabir Verma",
    });
    expect(stuDialog).toHaveTextContent("JEE Main");
    expect(stuDialog).toHaveTextContent("88%");
    expect(stuDialog).toHaveTextContent("22 / 25 classes attended");
    expect(stuDialog).toHaveTextContent("4-Digit PIN: 6284");
    await user.click(screen.getByRole("button", { name: "Close student details" }));

    // Switch to Teacher Workspace and verify AI inline edit + dual PDF buttons
    await user.click(screen.getByRole("button", { name: /Switch to Teacher View/i }));
    await user.click(await screen.findByRole("tab", { name: /AI Paper/i }));
    await user.type(screen.getByLabelText("Topic / Chapter"), "Electrostatics");
    await user.click(screen.getByRole("button", { name: /Generate Question Paper/i }));

    expect(await screen.findByRole("button", { name: "Question Paper PDF" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Answer Key PDF" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Edit" }));
    const promptTextarea = screen.getByDisplayValue("What is the SI unit of electric flux?");
    await user.clear(promptTextarea);
    await user.type(promptTextarea, "State the SI unit of electric flux through a closed surface.");
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(
      screen.getByText(/State the SI unit of electric flux through a closed surface\./),
    ).toBeInTheDocument();
  }, 15000);

  it("resolves LAN API URL dynamically from window.location.hostname for mobile Wi-Fi access", async () => {
    const { resolveApiBaseUrl } = await vi.importActual<typeof import("./lib/env")>("./lib/env");
    expect(resolveApiBaseUrl("http://127.0.0.1:8000", "192.168.1.25")).toBe(
      "http://192.168.1.25:8000",
    );
    expect(resolveApiBaseUrl("http://localhost:8000/", "192.168.0.105")).toBe(
      "http://192.168.0.105:8000",
    );
    expect(resolveApiBaseUrl("http://127.0.0.1:8000", "localhost")).toBe(
      "http://127.0.0.1:8000",
    );
    expect(resolveApiBaseUrl("https://api.coachingdesk.in", "coachingdesk.in")).toBe(
      "https://api.coachingdesk.in",
    );
  });

  it("supports Batch 1: Auto-Monthly Fees, Paid PDF Receipts, and Hinglish Absent WhatsApp Alerts", async () => {
    const user = userEvent.setup();
    mockGetSession.mockResolvedValue({
      data: {
        session: {
          access_token: "owner-token",
          user: { id: "owner-1", email: "owner@apex.in" },
        },
      },
      error: null,
    });

    const openSpy = vi.spyOn(window, "open").mockImplementation(
      () =>
        ({
          document: {
            open: vi.fn(),
            write: vi.fn(),
            close: vi.fn(),
          },
        }) as unknown as Window,
    );

    let generatedTriggered = false;
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/v1/me")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              user: { id: "owner-1", email: "owner@apex.in" },
              memberships: [
                {
                  institute_id: "inst-1",
                  institute_name: "Apex Coaching",
                  institute_slug: "apex-coaching",
                  role: "owner",
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/batches")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              batches: [
                {
                  id: "b1",
                  institute_id: "inst-1",
                  name: "Class 12 Physics",
                  subject: "Physics",
                  academic_level: "Class 12",
                  schedule_text: "Mon-Sat 4 PM",
                  monthly_fee: 2200,
                  is_active: true,
                  enrolled_count: 1,
                  teacher_user_id: "owner-1",
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/students")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              students: [
                {
                  id: "stu-1",
                  institute_id: "inst-1",
                  full_name: "Aarav Sharma",
                  phone_e164: "+919876543210",
                  parent_name: "Rajesh Sharma",
                  parent_phone_e164: "+919876543211",
                  course: "Class 12",
                  roll_number: "CD-101",
                  login_pin: "4422",
                  is_active: true,
                  batch_ids: ["b1"],
                  batch_names: ["Class 12 Physics"],
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/fees") && (!init?.method || init.method === "GET")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              settings: {
                institute_id: "inst-1",
                upi_id: "apex@upi",
                upi_payee_name: "Apex Coaching",
                default_monthly_fee: 2000,
                upi_qr_image_url: "",
                auto_generate_monthly_fees: true,
                fee_due_day: 10,
                institute_address: "2nd Floor, Station Road, Jaipur",
              },
              summary: {
                total_collected: 2200,
                total_pending: generatedTriggered ? 2200 : 0,
                paid_count: 1,
                pending_count: generatedTriggered ? 1 : 0,
                verification_pending_count: 0,
              },
              fees: [
                {
                  id: "fee-paid-1",
                  institute_id: "inst-1",
                  student_id: "stu-1",
                  student_name: "Aarav Sharma",
                  roll_number: "CD-101",
                  batch_names: ["Class 12 Physics"],
                  parent_name: "Rajesh Sharma",
                  parent_phone_e164: "+919876543211",
                  fee_label: "October 2026 - Monthly Tuition Fee",
                  billing_month: "2026-10",
                  amount: 2200,
                  due_date: "2026-10-10",
                  status: "paid",
                  paid_at: "2026-10-08T09:00:00Z",
                  payment_mode: "upi",
                  receipt_number: "RCP-2026-100101",
                  utr_number: "412345678901",
                  payment_proof_url: "",
                  proof_submitted_at: null,
                  notes: "",
                  created_at: "2026-10-01T10:00:00Z",
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/fees/generate-monthly") && init?.method === "POST") {
        generatedTriggered = true;
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              billing_month: "2026-11",
              fee_label: "November 2026 - Monthly Tuition Fee",
              due_date: "2026-11-10",
              created_count: 1,
              skipped_existing_count: 0,
              skipped_no_fee_count: 0,
            }),
        };
      }
      if (url.includes("/v1/batches/b1/attendance")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              entries: [
                {
                  student_id: "stu-1",
                  full_name: "Aarav Sharma",
                  phone_e164: "+919876543210",
                  parent_phone_e164: "+919876543211",
                  status: "present",
                  note: "",
                },
              ],
            }),
        };
      }
      return {
        ok: true,
        text: async () => JSON.stringify({ staff: [], entries: [], tests: [], materials: [], papers: [] }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    await user.click(await screen.findByRole("tab", { name: /^Fees & UPI/i }));

    expect(
      await screen.findByRole("checkbox", { name: /Auto-Generate Monthly Fees/i }),
    ).toBeChecked();

    await user.click(screen.getByRole("button", { name: /Generate Current Month Fees Now/i }));
    expect(await screen.findByText(/Generated pending fees for 1 student/i)).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: /Class 12 Physics/i }));
    await user.click(await screen.findByRole("button", { name: /Download Receipt \(PDF\)/i }));
    expect(openSpy).toHaveBeenCalled();

    // Switch to Teacher View and test Attendance Absent WhatsApp Alert
    await user.click(screen.getByRole("button", { name: /Switch to Teacher View/i }));
    await user.click(await screen.findByRole("button", { name: /^absent$/i }));

    expect(await screen.findByText(/Notify All Absent Parents/i)).toBeInTheDocument();
    const waLinks = await screen.findAllByRole("link", { name: /Send Absent WhatsApp Alert|WhatsApp/i });
    const absentHref = waLinks[0]?.getAttribute("href") ?? "";
    expect(absentHref).toContain("wa.me/919876543211");
    expect(decodeURIComponent(absentHref)).toContain("Aarav Sharma was marked absent");
    openSpy.mockRestore();
  }, 15000);

  it("clears all storage and prevents stale Supabase Owner session from hijacking Teacher or Student login", async () => {
    const user = userEvent.setup();
    type AuthCb = (event: string, session: { access_token: string } | null) => void;
    const authCallbacks: AuthCb[] = [];
    mockOnAuthStateChange.mockImplementation((cb: AuthCb) => {
      authCallbacks.push(cb);
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "stale-owner-supabase-jwt" } },
    });

    window.localStorage.setItem("sb-demo-auth-token", '{"access_token":"stale-owner"}');
    window.localStorage.setItem("coachingdesk.custom.cache", "stale");
    window.sessionStorage.setItem("coachingdesk.temp.cache", "stale");

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const authHeader = new Headers(init?.headers).get("Authorization") ?? "";
      if (url.endsWith("/v1/me")) {
        if (authHeader.includes("staff-pin-jwt-1")) {
          return {
            ok: true,
            text: async () =>
              JSON.stringify({
                user: { id: "teacher-1", email: "priya@apex.in" },
                memberships: [
                  {
                    institute_id: "inst-1",
                    institute_name: "Apex Coaching",
                    institute_slug: "apex-coaching",
                    role: "faculty",
                  },
                ],
              }),
          };
        }
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              user: { id: "owner-1", email: "owner@apex.in" },
              memberships: [
                {
                  institute_id: "inst-1",
                  institute_name: "Apex Coaching",
                  institute_slug: "apex-coaching",
                  role: "owner",
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/auth/staff-pin-login")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              access_token: "staff-pin-jwt-1",
              token_type: "bearer",
              staff: {
                user_id: "teacher-1",
                full_name: "Priya Teacher",
                email: "priya@apex.in",
                phone_e164: "+919876500001",
              },
              memberships: [
                {
                  institute_id: "inst-1",
                  institute_name: "Apex Coaching",
                  institute_slug: "apex-coaching",
                  role: "faculty",
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/batches")) {
        return { ok: true, text: async () => JSON.stringify({ batches: [] }) };
      }
      return {
        ok: true,
        text: async () => JSON.stringify({ students: [], staff: [], fees: [], entries: [], tests: [], materials: [], notices: [] }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    expect(await screen.findByText("Owner Control Center")).toBeInTheDocument();

    // Sign out must clear all localStorage + sessionStorage keys and call Supabase signOut
    await user.click(screen.getByRole("button", { name: /Sign Out/i }));
    expect(await screen.findByRole("button", { name: "Institute / Teacher Sign In" })).toBeInTheDocument();
    expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" });
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    // Log in with Teacher PIN -> active Teacher view must NOT revert if a stale Supabase SIGNED_IN event fires
    await user.click(screen.getByRole("button", { name: "Mobile & 4-Digit PIN" }));
    await user.type(screen.getByLabelText("Teacher Registered Mobile Number"), "9876500001");
    await user.type(screen.getByLabelText("4-Digit Teacher PIN"), "4829");
    await user.click(screen.getByRole("button", { name: "Teacher PIN Login" }));

    expect(
      await screen.findByText("No batches assigned yet. Please assign a batch from the Owner Dashboard."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Owner Control Center")).not.toBeInTheDocument();

    // Simulate delayed Supabase Owner session event arriving in the background
    for (const cb of authCallbacks) {
      cb("SIGNED_IN", { access_token: "stale-owner-supabase-jwt" });
    }
    await waitFor(() => {
      expect(screen.queryByText("Owner Control Center")).not.toBeInTheDocument();
      expect(screen.getByText("Teacher Workspace")).toBeInTheDocument();
    });
  });

  it("strictly filters batches to assigned_teacher_id in Teacher mode and shows empty guidance when none assigned", async () => {
    const user = userEvent.setup();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "owner-token" } },
    });

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      const isTeacherMode = headers.get("X-Teacher-Mode") === "true";

      if (url.endsWith("/v1/me")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              user: { id: "owner-1", email: "owner@apex.in" },
              memberships: [
                {
                  institute_id: "inst-1",
                  institute_name: "Apex Coaching",
                  institute_slug: "apex-coaching",
                  role: "owner",
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/batches")) {
        // Simulate server still returning all batches; frontend + X-Teacher-Mode both enforce isolation
        expect(headers.get("X-Teacher-Mode")).toBe(isTeacherMode ? "true" : null);
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              batches: [
                {
                  id: "b-other",
                  institute_id: "inst-1",
                  name: "Other Teacher Batch",
                  subject: "Chemistry",
                  schedule_text: "10 AM",
                  teacher_user_id: "other-teacher-99",
                  teacher_name: "Other Sir",
                  student_count: 5,
                },
                {
                  id: "b-unassigned",
                  institute_id: "inst-1",
                  name: "Unassigned Batch",
                  subject: "Biology",
                  schedule_text: "11 AM",
                  teacher_user_id: null,
                  teacher_name: "",
                  student_count: 3,
                },
              ],
            }),
        };
      }
      return {
        ok: true,
        text: async () =>
          JSON.stringify({
            students: [],
            staff: [],
            fees: [],
            notices: [],
            entries: [],
            tests: [],
            materials: [],
          }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    expect(await screen.findByText("Other Teacher Batch")).toBeInTheDocument();
    expect(screen.getByText("Unassigned Batch")).toBeInTheDocument();

    // Owner swaps to Teacher View -> neither Other Teacher Batch nor Unassigned Batch can appear
    await user.click(screen.getByRole("button", { name: /Switch to Teacher View/i }));
    expect(
      await screen.findByText("No batches assigned yet. Please assign a batch from the Owner Dashboard."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Other Teacher Batch")).not.toBeInTheDocument();
    expect(screen.queryByText("Unassigned Batch")).not.toBeInTheDocument();

    // Return to Owner Dashboard from empty state button
    await user.click(screen.getByRole("button", { name: "Back to Owner Dashboard" }));
    expect(await screen.findByText("Owner Control Center")).toBeInTheDocument();
  });

  it("cleans up Teacher & Owner summary cards per tab and organizes Students tab into Class Folders with Global Search", async () => {
    const user = userEvent.setup();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "owner-token" } },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/v1/me")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              user: { id: "u-owner", email: "owner@example.com" },
              memberships: [
                {
                  institute_id: "inst-1",
                  institute_name: "Apex Coaching",
                  institute_slug: "apex-coaching",
                  role: "owner",
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/batches")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              batches: [
                {
                  id: "b-1",
                  institute_id: "inst-1",
                  name: "Class 10 Maths",
                  subject: "Maths",
                  schedule_text: "9 AM",
                  teacher_user_id: "u-owner",
                  teacher_name: "Owner Sir",
                  student_count: 1,
                  monthly_fee: 1500,
                },
                {
                  id: "b-2",
                  institute_id: "inst-1",
                  name: "Class 12 Physics",
                  subject: "Physics",
                  schedule_text: "5 PM",
                  teacher_user_id: "u-owner",
                  teacher_name: "Owner Sir",
                  student_count: 1,
                  monthly_fee: 2000,
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/students")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              students: [
                {
                  id: "s-1",
                  institute_id: "inst-1",
                  full_name: "Riya Patel",
                  phone_e164: "+919800011111",
                  parent_name: "Suresh Patel",
                  parent_phone_e164: "+919800011112",
                  roll_number: "M-01",
                  course: "Class 10",
                  login_pin: "1234",
                  batch_ids: ["b-1"],
                },
                {
                  id: "s-2",
                  institute_id: "inst-1",
                  full_name: "Kabir Singh",
                  phone_e164: "+919800022222",
                  parent_name: "Vikram Singh",
                  parent_phone_e164: "+919800022223",
                  roll_number: "P-02",
                  course: "Class 12",
                  login_pin: "5678",
                  batch_ids: ["b-2"],
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/staff")) {
        return { ok: true, text: async () => JSON.stringify({ staff: [] }) };
      }
      if (url.endsWith("/v1/fees")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              fees: [],
              summary: {
                total_collected: 0,
                total_pending: 0,
                paid_count: 0,
                pending_count: 0,
                verification_pending_count: 0,
              },
            }),
        };
      }
      if (url.endsWith("/v1/fees/settings")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              settings: { institute_id: "inst-1", upi_id: "", payee_name: "", qr_image_url: "" },
            }),
        };
      }
      return {
        ok: true,
        text: async () =>
          JSON.stringify({
            notices: [],
            entries: [],
            tests: [],
            materials: [],
            papers: [],
          }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    // 1. Owner Dashboard: 4 summary cards visible on Batches (Overview) tab
    expect(await screen.findByText("Setup Status")).toBeInTheDocument();
    expect(screen.getByText("Active Batches")).toBeInTheDocument();
    expect(screen.getByText("Total Students")).toBeInTheDocument();
    expect(screen.getByText("Teachers & Staff")).toBeInTheDocument();

    // Hidden on Students, Fees & UPI, Staff, Tests & Marks, Notices tabs
    await user.click(screen.getByRole("tab", { name: /^Students/i }));
    expect(screen.queryByText("Setup Status")).not.toBeInTheDocument();

    // 2. Students Tab Class Folder View + Global Search
    const searchInput = screen.getByPlaceholderText(
      "Search any student by name, roll no, or phone...",
    );
    expect(searchInput).toBeInTheDocument();

    // Class folder cards shown, flat student list hidden initially
    expect(screen.getAllByText("1 Student")).toHaveLength(2);
    expect(screen.getByText("₹1500/mo")).toBeInTheDocument();
    expect(screen.getByText("₹2000/mo")).toBeInTheDocument();
    expect(screen.queryByText("Riya Patel")).not.toBeInTheDocument();
    expect(screen.queryByText("Kabir Singh")).not.toBeInTheDocument();

    // Click Class 10 Maths folder -> shows only Riya Patel + Back to All Classes button
    await user.click(screen.getByRole("button", { name: /Class 10 Maths/i }));
    expect(screen.getByText("Riya Patel")).toBeInTheDocument();
    expect(screen.queryByText("Kabir Singh")).not.toBeInTheDocument();

    // Back to All Classes returns to folder cards
    await user.click(screen.getByRole("button", { name: /Back to All Classes/i }));
    expect(screen.queryByText("Riya Patel")).not.toBeInTheDocument();

    // Global Search finds Kabir Singh across all classes
    await user.type(searchInput, "P-02");
    expect(screen.getByText("Kabir Singh")).toBeInTheDocument();
    expect(screen.queryByText("Riya Patel")).not.toBeInTheDocument();

    // Verify summary cards hidden on Fees, Staff, Tests, Notices
    for (const tabPattern of [/Fees & UPI/i, /^Staff/i, /Tests & Marks/i, /^Notices/i]) {
      await user.click(screen.getByRole("tab", { name: tabPattern }));
      expect(screen.queryByText("Setup Status")).not.toBeInTheDocument();
    }

    // 3. Switch to Teacher View -> summary cards visible on Attendance, hidden on Marks/Notes/AI Paper/Notices
    await user.click(screen.getByRole("button", { name: /Switch to Teacher View/i }));
    expect(await screen.findByText("Today's Attendance")).toBeInTheDocument();
    expect(screen.getByText("Total Enrollments")).toBeInTheDocument();

    for (const teacherTab of [/^Marks/i, /^Notes/i, /^AI Paper/i, /^Notices/i]) {
      await user.click(screen.getByRole("tab", { name: teacherTab }));
      expect(screen.queryByText("Today's Attendance")).not.toBeInTheDocument();
      expect(screen.queryByText("Total Enrollments")).not.toBeInTheDocument();
      // Batch switcher pills stay visible
      expect(screen.getByText("Class 10 Maths")).toBeInTheDocument();
    }
  });

  it("renders direct /pay/:invoiceId exact-amount UPI payment link page", async () => {
    window.history.replaceState({}, "", "/pay/inv-999");

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/v1/public/fees/inv-999")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              student_name: "Ananya Verma",
              fee: {
                id: "inv-999",
                institute_id: "inst-1",
                institute_name: "Apex Coaching",
                upi_id: "apex@upi",
                upi_payee_name: "Apex Coaching",
                upi_qr_image_url: "",
                fee_label: "December 2026 - Monthly Tuition Fee",
                billing_month: "2026-12",
                amount: 2200,
                due_date: "2026-12-10",
                status: "pending",
                paid_at: null,
                payment_mode: "",
                receipt_number: "",
                utr_number: "",
                payment_proof_url: "",
                proof_submitted_at: null,
                notes: "",
              },
            }),
        };
      }
      return { ok: true, text: async () => JSON.stringify({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    expect(await screen.findByText("Ananya Verma")).toBeInTheDocument();
    expect(screen.getByText(/December 2026 - Monthly Tuition Fee/i)).toBeInTheDocument();
    window.history.replaceState({}, "", "/");
  });

  it("supports Step 4: Batch Fee Folders, Expandable Pending Breakdown, UPI/Cash Mode Buttons, Batch Promotion, and Academic History", async () => {
    const user = userEvent.setup();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "owner-token" } },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/v1/me")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              user: { id: "u-owner", email: "owner@example.com" },
              memberships: [
                {
                  institute_id: "inst-1",
                  institute_name: "Apex Coaching",
                  institute_slug: "apex-coaching",
                  role: "owner",
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/batches")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              batches: [
                {
                  id: "b-8",
                  institute_id: "inst-1",
                  name: "Class 8",
                  subject: "Maths",
                  schedule_text: "4:00 PM",
                  teacher_user_id: null,
                  teacher_name: "Meera Nair",
                  student_count: 1,
                  monthly_fee: 2000,
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/students")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              students: [
                {
                  id: "s-1",
                  institute_id: "inst-1",
                  full_name: "Rohan Das",
                  phone_e164: "+919876543210",
                  parent_name: "Amit Das",
                  parent_phone_e164: "+919876543211",
                  roll_number: "8-01",
                  course: "Class 8",
                  monthly_fee: 2000,
                  login_pin: "4321",
                  batch_ids: ["b-8"],
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/fees")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              settings: {
                institute_id: "inst-1",
                upi_id: "apex@upi",
                upi_payee_name: "Apex Coaching",
                default_monthly_fee: 2000,
                upi_qr_image_url: "",
                auto_generate_monthly_fees: true,
                fee_due_day: 10,
                institute_address: "Jaipur",
              },
              summary: {
                total_collected: 3000,
                upi_collected: 2000,
                cash_collected: 1000,
                bank_collected: 0,
                total_pending: 2000,
                paid_count: 2,
                pending_count: 1,
                verification_pending_count: 0,
              },
              fees: [
                {
                  id: "f-paid-upi",
                  institute_id: "inst-1",
                  student_id: "s-1",
                  student_name: "Rohan Das",
                  roll_number: "8-01",
                  phone_e164: "+919876543210",
                  parent_name: "Amit Das",
                  parent_phone_e164: "+919876543211",
                  fee_label: "Nov Fee",
                  billing_month: "2026-11",
                  amount: 2000,
                  due_date: "2026-11-10",
                  status: "paid",
                  paid_at: "2026-11-05T10:00:00Z",
                  payment_mode: "upi",
                  receipt_number: "RCP-2026-1001",
                  utr_number: "",
                  payment_proof_url: "",
                  proof_submitted_at: null,
                  batch_names: ["Class 8"],
                  notes: "",
                  created_at: "2026-11-01T10:00:00Z",
                },
                {
                  id: "f-paid-cash",
                  institute_id: "inst-1",
                  student_id: "s-1",
                  student_name: "Rohan Das",
                  roll_number: "8-01",
                  phone_e164: "+919876543210",
                  parent_name: "Amit Das",
                  parent_phone_e164: "+919876543211",
                  fee_label: "Oct Fee",
                  billing_month: "2026-10",
                  amount: 1000,
                  due_date: "2026-10-10",
                  status: "paid",
                  paid_at: "2026-10-05T10:00:00Z",
                  payment_mode: "cash",
                  receipt_number: "RCP-2026-1000",
                  utr_number: "",
                  payment_proof_url: "",
                  proof_submitted_at: null,
                  batch_names: ["Class 8"],
                  notes: "",
                  created_at: "2026-10-01T10:00:00Z",
                },
                {
                  id: "f-pend",
                  institute_id: "inst-1",
                  student_id: "s-1",
                  student_name: "Rohan Das",
                  roll_number: "8-01",
                  phone_e164: "+919876543210",
                  parent_name: "Amit Das",
                  parent_phone_e164: "+919876543211",
                  fee_label: "Dec Fee",
                  billing_month: "2026-12",
                  amount: 2000,
                  due_date: "2026-12-10",
                  status: "pending",
                  paid_at: null,
                  payment_mode: "",
                  receipt_number: "",
                  utr_number: "",
                  payment_proof_url: "",
                  proof_submitted_at: null,
                  batch_names: ["Class 8"],
                  notes: "",
                  is_previous_session_due: true,
                  session_label: "2025-26",
                  created_at: "2026-12-01T10:00:00Z",
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/academic-history")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              history: [
                {
                  id: "hist-1",
                  institute_id: "inst-1",
                  batch_id: "b-8",
                  session_label: "2025-26",
                  old_batch_name: "Class 7",
                  new_batch_name: "Class 8",
                  archived_at: "2026-04-01T10:00:00Z",
                  summary: {
                    promoted_student_count: 1,
                    carried_dues_count: 1,
                    carried_dues_total: 2000,
                    attendance: [
                      {
                        student_id: "s-1",
                        student_name: "Rohan Das",
                        roll_number: "8-01",
                        present: 18,
                        absent: 2,
                        late: 0,
                        total: 20,
                        percentage: 90,
                      },
                    ],
                    tests: [],
                    fee_receipts: [],
                    notices: [],
                  },
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/batches/b-8/promote") && init?.method === "POST") {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              batch: {
                id: "b-8",
                institute_id: "inst-1",
                name: "Class 9",
                subject: "Maths",
                schedule_text: "4:00 PM",
                teacher_user_id: null,
                teacher_name: "Meera Nair",
                student_count: 1,
                monthly_fee: 2500,
              },
              promoted_student_count: 1,
              archived_session_id: "hist-2",
              session_label: "2025-26",
              carried_dues_count: 1,
              carried_dues_total: 2000,
            }),
        };
      }
      if (url.endsWith("/v1/staff")) {
        return { ok: true, text: async () => JSON.stringify({ staff: [] }) };
      }
      if (url.endsWith("/v1/notices")) {
        return { ok: true, text: async () => JSON.stringify({ notices: [] }) };
      }
      return { ok: true, text: async () => JSON.stringify({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    expect(await screen.findByText("Class 8")).toBeInTheDocument();

    // 1. Open Promote Batch modal
    await user.click(screen.getByRole("button", { name: /^Promote Batch$/i }));
    expect(await screen.findByRole("dialog", { name: /Promote or Bulk Update Batch/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Confirm 1-Click Promotion/i }));
    expect(await screen.findByText(/Promoted 1 student\(s\) to Class 9!/i)).toBeInTheDocument();

    // 2. Fees & UPI tab: Due Date label, UPI vs Cash split, Expandable Pending, Batch Folder View, 3 mode buttons, Previous Session Dues
    await user.click(screen.getByRole("tab", { name: /Fees & UPI/i }));
    expect(await screen.findByText(/Monthly Fee Due Date \(e\.g\., 10th of every month\)/i)).toBeInTheDocument();
    expect(screen.getByText(/UPI: ₹2,000/i)).toBeInTheDocument();
    expect(screen.getByText(/Cash: ₹1,000/i)).toBeInTheDocument();

    // Expand Total Pending card
    await user.click(screen.getByRole("button", { name: /Total Pending/i }));
    expect(await screen.findByText(/Batch-Wise Pending Breakdown/i)).toBeInTheDocument();
    expect(screen.getByText(/Student-Wise Pending Breakdown/i)).toBeInTheDocument();

    // Click Class 8 Batch Folder Card
    await user.click(await screen.findByRole("button", { name: /Class 8.*₹2,000\/mo/i }));
    expect(await screen.findByRole("button", { name: /Back to All Batches/i })).toBeInTheDocument();
    expect(screen.getByText(/Previous Session Dues \(2025-26\)/i)).toBeInTheDocument();

    // 3 mode buttons on pending fee row
    const modeGroup = screen.getByRole("group", { name: /Payment mode for Rohan Das/i });
    expect(within(modeGroup).getByRole("button", { name: "UPI" })).toBeInTheDocument();
    expect(within(modeGroup).getByRole("button", { name: "Cash" })).toBeInTheDocument();
    expect(within(modeGroup).getByRole("button", { name: "Bank" })).toBeInTheDocument();

    // 3. Academic History tab
    await user.click(screen.getByRole("tab", { name: /Academic History/i }));
    expect(await screen.findByText(/Academic History \(Read-Only Archive\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Class 7 → Class 8/i)).toBeInTheDocument();
  });

  it("supports Step 3: Teacher Exam Mode & Scheduled Time-Lock publish, Release Answer Key, and Student locked/exam views", async () => {
    const user = userEvent.setup();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "teacher-token" } },
    });

    const publishedPapers: Array<Record<string, unknown>> = [
      {
        id: "paper-existing",
        batch_id: "batch-1",
        title: "Optics Exam",
        class_level: "Class 12",
        subject: "Physics",
        topic: "Ray Optics",
        question_type: "mcq",
        difficulty: "medium",
        total_marks: 4,
        generator_source: "smart_template",
        paper_mode: "exam",
        answer_key_released: false,
        scheduled_start_at: "2026-12-01T08:45:00.000Z",
        scheduled_end_at: null,
        created_at: "2026-12-01T07:00:00.000Z",
        questions: [
          {
            id: "q1",
            question_type: "mcq",
            prompt: "Speed of light in vacuum?",
            marks: 4,
            options: ["3e8 m/s", "3e6 m/s"],
            correct_option_index: 0,
            answer_key: "(A) 3e8 m/s",
            explanation: "c = 3 x 10^8 m/s",
          },
        ],
      },
    ];

    let capturedPublishBody: { paper_mode?: string; scheduled_start_at?: string | null } = {};
    let publishCalled = false;
    let capturedReleaseBody: { released?: boolean } | null = null;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.endsWith("/v1/me")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              user: { id: "teacher-1", email: null, phone: "+919876543210", name: "Meera Nair" },
              memberships: [
                {
                  institute_id: "inst-1",
                  institute_name: "Apex Coaching",
                  institute_slug: "apex-coaching",
                  role: "faculty",
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/subscription/status")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              institute_id: "inst-1",
              plan_code: "pro",
              status: "active",
              is_blocked: false,
            }),
        };
      }
      if (url.endsWith("/v1/batches")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              batches: [
                {
                  id: "batch-1",
                  institute_id: "inst-1",
                  name: "Class 12 Physics",
                  subject: "Physics",
                  schedule_text: "4:00 PM",
                  teacher_user_id: "teacher-1",
                  teacher_name: "Meera Nair",
                  student_count: 1,
                },
              ],
            }),
        };
      }
      if (url.endsWith("/v1/batches/batch-1/students")) {
        return { ok: true, text: async () => JSON.stringify({ students: [] }) };
      }
      if (url.includes("/v1/batches/batch-1/attendance")) {
        return { ok: true, text: async () => JSON.stringify({ entries: [] }) };
      }
      if (url.endsWith("/v1/batches/batch-1/tests")) {
        return { ok: true, text: async () => JSON.stringify({ tests: [] }) };
      }
      if (url.endsWith("/v1/batches/batch-1/materials")) {
        return { ok: true, text: async () => JSON.stringify({ materials: [] }) };
      }
      if (url.endsWith("/v1/notices")) {
        return { ok: true, text: async () => JSON.stringify({ notices: [] }) };
      }
      if (url.endsWith("/v1/batches/batch-1/ai-papers") && method === "GET") {
        return { ok: true, text: async () => JSON.stringify({ papers: publishedPapers }) };
      }
      if (url.endsWith("/v1/ai-papers/generate") && method === "POST") {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              paper: {
                title: "Gauss Law Exam",
                class_level: "Class 12",
                subject: "Physics",
                topic: "Gauss Law",
                question_type: "mcq",
                difficulty: "medium",
                total_marks: 4,
                generator_source: "smart_template",
                questions: [
                  {
                    id: "q-gen-1",
                    question_type: "mcq",
                    prompt: "SI unit of electric flux?",
                    marks: 4,
                    options: ["N m^2/C", "N/C"],
                    correct_option_index: 0,
                    answer_key: "(A) N m^2/C",
                    explanation: "Flux = E * A",
                  },
                ],
              },
            }),
        };
      }
      if (url.endsWith("/v1/batches/batch-1/ai-papers") && method === "POST") {
        capturedPublishBody = JSON.parse(String(init?.body ?? "{}"));
        publishCalled = true;
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              paper: {
                id: "paper-new",
                batch_id: "batch-1",
                ...capturedPublishBody,
                answer_key_released: false,
                total_marks: 4,
                created_at: "2026-12-01T08:00:00.000Z",
              },
            }),
        };
      }
      if (url.endsWith("/v1/ai-papers/paper-existing/answer-key") && method === "PATCH") {
        capturedReleaseBody = JSON.parse(String(init?.body ?? "{}"));
        publishedPapers[0].answer_key_released = Boolean(capturedReleaseBody?.released);
        return {
          ok: true,
          text: async () => JSON.stringify({ paper: publishedPapers[0] }),
        };
      }
      return { ok: true, text: async () => JSON.stringify({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = render(<App />);
    expect((await screen.findAllByText("Class 12 Physics")).length).toBeGreaterThan(0);

    // Open AI Paper tab
    await user.click(screen.getByRole("tab", { name: /AI Paper/i }));
    expect(await screen.findByText("Optics Exam")).toBeInTheDocument();
    expect(screen.getByText(/Exam Mode • Key Hidden/i)).toBeInTheDocument();

    // Release Answer Key on existing exam-mode paper
    await user.click(screen.getByRole("button", { name: /^Release Answer Key$/i }));
    await waitFor(() => expect(capturedReleaseBody).toEqual({ released: true }));
    expect(await screen.findByText(/Exam Mode • Key Released/i)).toBeInTheDocument();

    // Generate a draft paper and publish in Exam Mode + Scheduled Start Date & Time
    await user.type(screen.getByLabelText("Topic / Chapter"), "Gauss Law");
    await user.click(screen.getByRole("button", { name: /Generate Question Paper/i }));
    expect(await screen.findByDisplayValue("Gauss Law Exam")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Exam Mode \(Answer Key Hidden\)/i }));
    await user.click(screen.getByRole("button", { name: /Scheduled Start Date & Time/i }));
    const startInput = screen.getByLabelText(/Start Date & Time \*/i);
    await user.type(startInput, "2026-12-01T14:15");

    await user.click(screen.getByRole("button", { name: /Publish to Students/i }));
    await waitFor(() => expect(publishCalled).toBe(true));
    expect(capturedPublishBody.paper_mode).toBe("exam");
    expect(typeof capturedPublishBody.scheduled_start_at).toBe("string");
    unmount();

    // Now render Student Portal via direct student PIN login
    mockGetSession.mockResolvedValue({ data: { session: null } });
    window.history.replaceState({}, "", "/?role=student&phone=9876543211&pin=1234");

    const studentFetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/v1/auth/student-login")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              access_token: "student-token",
              token_type: "bearer",
              student: {
                id: "student-1",
                institute_id: "inst-1",
                full_name: "Aarav Sharma",
                phone_e164: "+919876543211",
              },
            }),
        };
      }
      if (url.endsWith("/v1/student/overview")) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              student_id: "student-1",
              institute_id: "inst-1",
              institute_name: "Apex Coaching",
              student_name: "Aarav Sharma",
              phone_e164: "+919876543211",
              roll_number: "101",
              course: "Class 12",
              parent_name: "Raj Sharma",
              parent_phone_e164: "+919876543212",
              login_pin: "1234",
              attendance_summary: {
                total_classes: 10,
                present_count: 9,
                late_count: 0,
                absent_count: 1,
                percentage: 90,
              },
              batches: [],
              marks: [],
              materials: [],
              fees: [],
              notices: [],
              academic_history: [],
              practice_papers: [
                {
                  id: "paper-locked",
                  batch_id: "batch-1",
                  batch_name: "Class 12 Physics",
                  title: "Scheduled Mock Test",
                  class_level: "Class 12",
                  subject: "Physics",
                  topic: "Magnetism",
                  question_type: "mcq",
                  difficulty: "medium",
                  total_marks: 10,
                  questions: [],
                  question_count: 5,
                  generator_source: "smart_template",
                  paper_mode: "exam",
                  answer_key_released: false,
                  answer_key_visible: false,
                  scheduled_start_at: "2026-12-01T14:15:00.000Z",
                  scheduled_end_at: null,
                  is_locked: true,
                  lock_reason: "not_started",
                  server_now: "2026-12-01T12:00:00.000Z",
                  created_at: "2026-12-01T08:00:00.000Z",
                },
                {
                  id: "paper-exam-live",
                  batch_id: "batch-1",
                  batch_name: "Class 12 Physics",
                  title: "Live Exam Paper",
                  class_level: "Class 12",
                  subject: "Physics",
                  topic: "Optics",
                  question_type: "mcq",
                  difficulty: "medium",
                  total_marks: 4,
                  questions: [
                    {
                      id: "q1",
                      question_type: "mcq",
                      prompt: "Speed of light in vacuum?",
                      marks: 4,
                      options: ["3e8 m/s", "3e6 m/s"],
                      correct_option_index: null,
                      answer_key: "",
                      explanation: "",
                    },
                  ],
                  question_count: 1,
                  generator_source: "smart_template",
                  paper_mode: "exam",
                  answer_key_released: false,
                  answer_key_visible: false,
                  scheduled_start_at: null,
                  scheduled_end_at: null,
                  is_locked: false,
                  lock_reason: null,
                  server_now: "2026-12-01T12:00:00.000Z",
                  created_at: "2026-12-01T08:00:00.000Z",
                },
              ],
            }),
        };
      }
      return { ok: true, text: async () => JSON.stringify({}) };
    });
    vi.stubGlobal("fetch", studentFetchMock);

    render(<App />);
    await user.click(await screen.findByRole("tab", { name: /Notes & AI/i }));
    expect(await screen.findByText(/Scheduled Test — Unlocks on/i)).toBeInTheDocument();
    expect(screen.getByText("Live Exam Paper")).toBeInTheDocument();

    // Open Live Exam Paper and verify answer key controls are hidden
    await user.click(screen.getByRole("button", { name: /Solve \/ Read Paper/i }));
    expect(
      await screen.findByText(/Exam Mode: Answer key is hidden until your teacher releases it\./i),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Show Answer Key/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Check My MCQ Score/i })).not.toBeInTheDocument();
    window.history.replaceState({}, "", "/");
  });
});
