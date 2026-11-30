import { render, screen, waitFor } from "@testing-library/react";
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

    expect(await screen.findByText("Namaste, Aarav Sharma")).toBeInTheDocument();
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

    expect(await screen.findByText("Namaste, Diya Verma")).toBeInTheDocument();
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
    expect(screen.getByRole("link", { name: /Pay via UPI App/i })).toHaveAttribute(
      "href",
      expect.stringContaining("upi://pay?pa=apex%40upi"),
    );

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

    expect(await screen.findByText("UTR: 432198765432")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View Screenshot/i })).toHaveAttribute(
      "href",
      "https://demo.supabase.co/proof.png",
    );
    expect(screen.getByRole("button", { name: /Approve & Mark Paid/i })).toBeInTheDocument();

    const reminderLink = screen.getByRole("link", { name: /Send Fee Reminder/i });
    const decodedReminder = decodeURIComponent(reminderLink.getAttribute("href") ?? "");
    expect(decodedReminder).toContain("https://coachingdesk.in/?pay_fee=fee-pend-2");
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
                    teacher_user_id: null,
                    teacher_name: "",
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
      await screen.findByText(/Student Mobile aur Parent WhatsApp Mobile ek hi number hai/i),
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
    const studentSelect = screen.getByLabelText("Student Chunein");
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
                  teacher_user_id: null,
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
    expect(await screen.findByText(/1 students ki pending fee generate ho gayi/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Download Receipt \(PDF\)/i }));
    expect(openSpy).toHaveBeenCalled();

    // Switch to Teacher View and test Attendance Absent WhatsApp Alert
    await user.click(screen.getByRole("button", { name: /Switch to Teacher View/i }));
    await user.click(await screen.findByRole("button", { name: /^absent$/i }));

    expect(await screen.findByText(/Notify All Absent Parents/i)).toBeInTheDocument();
    const waLinks = await screen.findAllByRole("link", { name: /Send Absent WhatsApp Alert|WhatsApp/i });
    const absentHref = waLinks[0]?.getAttribute("href") ?? "";
    expect(absentHref).toContain("wa.me/919876543211");
    expect(decodeURIComponent(absentHref)).toContain("Aapke ward Aarav Sharma aaj");
    expect(decodeURIComponent(absentHref)).toContain("absent rahe hain");
    openSpy.mockRestore();
  }, 15000);
});
