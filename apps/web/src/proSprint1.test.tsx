import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AbsentParentNotifyStrip } from "./components/AbsentParentNotifyStrip";
import { FeeReceiptModal } from "./components/FeeReceiptModal";
import { PrintableExamPaperSheet } from "./components/PrintableExamPaperSheet";
import {
  buildAbsentParentAlertMessage,
  buildWhatsAppUrl,
  sanitizeWhatsAppPhone,
} from "./lib/whatsapp";
import type { GeneratedPaperItem, StudentFeeItem } from "./types/api";

describe("Pro Sprint 1 features", () => {
  it("sanitizes 10-digit Indian phone numbers and builds wa.me URLs", () => {
    expect(sanitizeWhatsAppPhone("98765-43210")).toBe("919876543210");
    expect(sanitizeWhatsAppPhone("+91 98765 43210")).toBe("919876543210");
    expect(sanitizeWhatsAppPhone("123")).toBe("");

    const url = buildWhatsAppUrl("98765 43210", "Hello Parent");
    expect(url).toBe("https://wa.me/919876543210?text=Hello%20Parent");
  });

  it("renders Branded Fee Receipt Modal with VERIFIED PAYMENT badge and action buttons", () => {
    const sampleFee: StudentFeeItem = {
      id: "fee-1",
      institute_id: "inst-1",
      student_id: "stu-1",
      student_name: "Aarav Sharma",
      roll_number: "101",
      phone_e164: "+919876543210",
      parent_name: "Rajesh Sharma",
      parent_phone_e164: "+919876543211",
      fee_label: "April 2026 Tuition Fee",
      billing_month: "2026-04",
      amount: 2500,
      paid_amount: 2000,
      discount_amount: 200,
      remaining_due: 300,
      due_date: "2026-04-10",
      status: "partial",
      paid_at: "2026-04-05T10:00:00Z",
      payment_mode: "upi",
      receipt_number: "RCP-2026-0042",
      utr_number: "UTR123456",
      payment_proof_url: "",
      proof_submitted_at: null,
      batch_names: ["Class 10 Maths"],
      notes: "",
      created_at: "2026-04-01T10:00:00Z",
    };

    render(
      <FeeReceiptModal
        fee={sampleFee}
        instituteName="Apex Coaching"
        onClose={() => {}}
      />,
    );

    expect(screen.getByText("VERIFIED PAYMENT")).toBeInTheDocument();
    expect(screen.getByText(/RCP-2026-0042/)).toBeInTheDocument();
    expect(screen.getByText("Aarav Sharma")).toBeInTheDocument();
    expect(screen.getByText("Class 10 Maths")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Print \/ Save PDF/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Share on WhatsApp/i })).toHaveAttribute(
      "href",
      expect.stringContaining("https://wa.me/919876543211"),
    );
  });

  it("renders Absent Students — Notify Parents strip with 1-tap WhatsApp Parent link", () => {
    const msg = buildAbsentParentAlertMessage({
      studentName: "Riya Verma",
      date: "2026-12-02",
      batchName: "Physics Batch A",
      instituteName: "Apex Coaching",
    });
    expect(msg).toBe(
      "Namaste, Riya Verma is marked ABSENT today (2026-12-02) in Physics Batch A at Apex Coaching. Please inform if on leave.",
    );

    render(
      <AbsentParentNotifyStrip
        absentStudents={[
          { studentId: "s1", studentName: "Riya Verma", phone: "9876500001" },
          { studentId: "s2", studentName: "Kabir Das", phone: "" },
        ]}
        date="2026-12-02"
        batchName="Physics Batch A"
        instituteName="Apex Coaching"
      />,
    );

    expect(screen.getByText(/Absent Students — Notify Parents \(2\)/i)).toBeInTheDocument();
    const waLink = screen.getByRole("link", { name: /WhatsApp Parent/i });
    expect(waLink).toHaveAttribute("href", expect.stringContaining("https://wa.me/919876500001"));
    expect(decodeURIComponent(waLink.getAttribute("href") ?? "")).toContain(msg);
    expect(screen.getByText("No phone saved")).toBeInTheDocument();
  });

  it("renders Student Paper without answer key and Teacher Copy with Answer Key on page break", () => {
    const paper: GeneratedPaperItem = {
      title: "Electrostatics Unit Test",
      class_level: "Class 12",
      subject: "Physics",
      topic: "Gauss Law",
      question_type: "mcq",
      difficulty: "medium",
      total_marks: 4,
      generator_source: "gemini",
      questions: [
        {
          id: "q1",
          question_type: "mcq",
          marks: 4,
          prompt: "What is the SI unit of electric flux?",
          options: ["N m^2 / C", "N / C", "J / C", "V / m"],
          correct_option_index: 0,
          answer_key: "(A) N m^2 / C",
          explanation: "Flux equals E times A, so N/C times m^2.",
        },
      ],
    };

    const { rerender } = render(
      <PrintableExamPaperSheet
        paper={paper}
        instituteName="Apex Coaching"
        version="student"
      />,
    );

    expect(screen.getByText("Electrostatics Unit Test")).toBeInTheDocument();
    expect(screen.getByText("What is the SI unit of electric flux?")).toBeInTheDocument();
    expect(screen.queryByText(/Answer Key & Step-by-Step Solutions/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Flux equals E times A/i)).not.toBeInTheDocument();

    rerender(
      <PrintableExamPaperSheet
        paper={paper}
        instituteName="Apex Coaching"
        version="teacher"
      />,
    );

    expect(screen.getByText(/Answer Key & Step-by-Step Solutions/i)).toBeInTheDocument();
    expect(screen.getByText(/Flux equals E times A/i)).toBeInTheDocument();
  });
});
