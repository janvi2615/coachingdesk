/**
 * Subscription, 60-day trial, Razorpay/UPI checkout, and Super-Admin API client.
 */
import { getPublicEnv } from "./env";
import type {
  ApiErrorPayload,
  InstituteActionResponse,
  SubscriptionCheckoutResponse,
  SubscriptionPlanCode,
  SubscriptionStatusResponse,
  SuperAdminOverviewResponse,
} from "../types/api";

function getApiBaseUrl(): string {
  return getPublicEnv().apiBaseUrl;
}

function authHeaders(accessToken: string, instituteId?: string): HeadersInit {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };
  if (instituteId) {
    headers["X-Institute-Id"] = instituteId;
  }
  return headers;
}

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const payload = (await response.json()) as ApiErrorPayload & { detail?: string };
      message = payload.error?.message || payload.detail || message;
    } catch {
      // Ignore parse error
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

export async function fetchInstituteSubscription(
  accessToken: string,
  instituteId: string,
): Promise<SubscriptionStatusResponse> {
  const response = await fetch(`${getApiBaseUrl()}/v1/subscription`, {
    method: "GET",
    headers: authHeaders(accessToken, instituteId),
  });
  return parseJsonOrThrow<SubscriptionStatusResponse>(response);
}

export async function createSubscriptionCheckout(
  accessToken: string,
  instituteId: string,
  payload: { plan_code: SubscriptionPlanCode; provider: "razorpay" | "upi" },
): Promise<SubscriptionCheckoutResponse> {
  const response = await fetch(`${getApiBaseUrl()}/v1/subscription/checkout`, {
    method: "POST",
    headers: authHeaders(accessToken, instituteId),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<SubscriptionCheckoutResponse>(response);
}

export async function verifySubscriptionPayment(
  accessToken: string,
  instituteId: string,
  payload: {
    plan_code: SubscriptionPlanCode;
    provider: "razorpay";
    order_id: string;
    payment_id: string;
    razorpay_signature: string;
  },
): Promise<SubscriptionStatusResponse> {
  const response = await fetch(`${getApiBaseUrl()}/v1/subscription/verify-payment`, {
    method: "POST",
    headers: authHeaders(accessToken, instituteId),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<SubscriptionStatusResponse>(response);
}

export async function submitUpiPaymentProof(
  accessToken: string,
  instituteId: string,
  payload: {
    plan_code: SubscriptionPlanCode;
    order_id: string;
    utr_number: string;
    payment_proof_url?: string;
    note?: string;
  },
): Promise<SubscriptionStatusResponse> {
  const response = await fetch(`${getApiBaseUrl()}/v1/subscription/upi-proof`, {
    method: "POST",
    headers: authHeaders(accessToken, instituteId),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<SubscriptionStatusResponse>(response);
}

export async function fetchSuperAdminOverview(
  accessToken: string,
): Promise<SuperAdminOverviewResponse> {
  const response = await fetch(`${getApiBaseUrl()}/v1/super-admin/overview`, {
    method: "GET",
    headers: authHeaders(accessToken),
  });
  return parseJsonOrThrow<SuperAdminOverviewResponse>(response);
}

export async function superAdminExtendTrial(
  accessToken: string,
  instituteId: string,
  days = 30,
): Promise<InstituteActionResponse> {
  const response = await fetch(
    `${getApiBaseUrl()}/v1/super-admin/institutes/${encodeURIComponent(instituteId)}/extend-trial`,
    {
      method: "POST",
      headers: authHeaders(accessToken),
      body: JSON.stringify({ days }),
    },
  );
  return parseJsonOrThrow<InstituteActionResponse>(response);
}

export async function superAdminLockInstitute(
  accessToken: string,
  instituteId: string,
): Promise<InstituteActionResponse> {
  const response = await fetch(
    `${getApiBaseUrl()}/v1/super-admin/institutes/${encodeURIComponent(instituteId)}/lock`,
    {
      method: "POST",
      headers: authHeaders(accessToken),
    },
  );
  return parseJsonOrThrow<InstituteActionResponse>(response);
}

export async function superAdminUnlockInstitute(
  accessToken: string,
  instituteId: string,
): Promise<InstituteActionResponse> {
  const response = await fetch(
    `${getApiBaseUrl()}/v1/super-admin/institutes/${encodeURIComponent(instituteId)}/unlock`,
    {
      method: "POST",
      headers: authHeaders(accessToken),
    },
  );
  return parseJsonOrThrow<InstituteActionResponse>(response);
}

export async function superAdminApproveUpi(
  accessToken: string,
  instituteId: string,
  payload?: { payment_record_id?: string; days?: number },
): Promise<InstituteActionResponse> {
  const response = await fetch(
    `${getApiBaseUrl()}/v1/super-admin/institutes/${encodeURIComponent(instituteId)}/approve-upi`,
    {
      method: "POST",
      headers: authHeaders(accessToken),
      body: JSON.stringify(payload ?? {}),
    },
  );
  return parseJsonOrThrow<InstituteActionResponse>(response);
}
