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

const SUPER_ADMIN_TOKEN_STORAGE_KEY = "coachingdesk_super_admin_token";
const OWNER_FALLBACK_MODE_KEY = "ownerFallbackMode";

export function getOwnerFallbackMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(OWNER_FALLBACK_MODE_KEY) === "true";
  } catch {
    return false;
  }
}

export function setOwnerFallbackMode(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (enabled) {
      window.sessionStorage.setItem(OWNER_FALLBACK_MODE_KEY, "true");
    } else {
      window.sessionStorage.removeItem(OWNER_FALLBACK_MODE_KEY);
    }
  } catch {
    // Ignore sessionStorage errors
  }
}

export function getStoredSuperAdminToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(SUPER_ADMIN_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredSuperAdminToken(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token) {
      window.sessionStorage.setItem(SUPER_ADMIN_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(SUPER_ADMIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore sessionStorage errors
  }
}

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

function superAdminHeaders(accessToken: string): HeadersInit {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };
  const superAdminToken = getStoredSuperAdminToken();
  if (superAdminToken) {
    headers["X-Super-Admin-Token"] = superAdminToken;
  }
  return headers;
}

export class ApiHttpError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiHttpError";
    this.status = status;
  }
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
    throw new ApiHttpError(message, response.status);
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

export interface SuperAdminAuthStatusResponse {
  phone_verification_required: boolean;
}

export interface VerifySuperAdminPhoneResponse {
  verified: boolean;
  super_admin_token?: string | null;
  fallback_to_owner?: boolean;
}

export async function fetchSuperAdminAuthStatus(
  accessToken: string,
): Promise<SuperAdminAuthStatusResponse> {
  const response = await fetch(`${getApiBaseUrl()}/v1/super-admin/auth-status`, {
    method: "GET",
    headers: authHeaders(accessToken),
  });
  return parseJsonOrThrow<SuperAdminAuthStatusResponse>(response);
}

export async function verifySuperAdminPhone(
  accessToken: string,
  phone: string,
): Promise<VerifySuperAdminPhoneResponse> {
  const response = await fetch(`${getApiBaseUrl()}/v1/super-admin/verify-phone`, {
    method: "POST",
    headers: authHeaders(accessToken),
    body: JSON.stringify({ phone }),
  });
  return parseJsonOrThrow<VerifySuperAdminPhoneResponse>(response);
}

export async function fetchSuperAdminOverview(
  accessToken: string,
): Promise<SuperAdminOverviewResponse> {
  const response = await fetch(`${getApiBaseUrl()}/v1/super-admin/overview`, {
    method: "GET",
    headers: superAdminHeaders(accessToken),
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
      headers: superAdminHeaders(accessToken),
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
      headers: superAdminHeaders(accessToken),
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
      headers: superAdminHeaders(accessToken),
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
      headers: superAdminHeaders(accessToken),
      body: JSON.stringify(payload ?? {}),
    },
  );
  return parseJsonOrThrow<InstituteActionResponse>(response);
}
