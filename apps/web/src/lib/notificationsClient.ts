import { getPublicEnv } from "./env";

export interface NotificationFeedItem {
  id: string;
  title: string;
  body: string;
  url: string;
  type: string;
  created_at: string | null;
  is_unread: boolean;
}

export interface NotificationFeedResponse {
  items: NotificationFeedItem[];
  unread_count: number;
}

function buildHeaders(accessToken?: string | null, instituteId?: string | null): Record<string, string> {
  const headers: Record<string, string> = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  if (instituteId) {
    headers["X-Institute-Id"] = instituteId;
  } else if (typeof window !== "undefined") {
    try {
      const superAdminToken = window.sessionStorage.getItem("coachingdesk_super_admin_token");
      if (superAdminToken) {
        headers["X-Super-Admin-Token"] = superAdminToken;
      }
    } catch {
      // Ignore sessionStorage errors
    }
  }
  return headers;
}

export async function fetchVapidPublicKey(): Promise<string> {
  const { apiBaseUrl } = getPublicEnv();
  const res = await fetch(`${apiBaseUrl}/v1/notifications/vapid-public-key`);
  if (!res.ok) {
    throw new Error("Could not fetch VAPID public key.");
  }
  const data = (await res.json()) as { public_key?: string };
  return (data.public_key ?? "").trim();
}

export async function subscribePushOnServer(params: {
  accessToken: string;
  instituteId?: string | null;
  subscription: PushSubscriptionJSON;
}): Promise<void> {
  const { apiBaseUrl } = getPublicEnv();
  const endpoint = params.subscription.endpoint;
  const p256dh = params.subscription.keys?.p256dh;
  const auth = params.subscription.keys?.auth;
  if (!endpoint || !p256dh || !auth) {
    throw new Error("Incomplete browser push subscription keys.");
  }

  const headers: Record<string, string> = {
    ...buildHeaders(params.accessToken, params.instituteId),
    "Content-Type": "application/json",
  };
  const res = await fetch(`${apiBaseUrl}/v1/notifications/subscribe`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      endpoint,
      keys: { p256dh, auth },
      ...(params.instituteId ? { institute_id: params.instituteId } : {}),
    }),
  });
  if (!res.ok) {
    throw new Error("Failed to register push subscription on server.");
  }
}

export async function fetchNotificationFeed(params: {
  accessToken: string;
  instituteId?: string | null;
}): Promise<NotificationFeedResponse> {
  const { apiBaseUrl } = getPublicEnv();
  const res = await fetch(`${apiBaseUrl}/v1/notifications/feed`, {
    headers: buildHeaders(params.accessToken, params.instituteId),
  });
  if (!res.ok) {
    throw new Error("Could not load notifications.");
  }
  return (await res.json()) as NotificationFeedResponse;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function syncExistingPushSubscription(params: {
  accessToken: string;
  instituteId?: string | null;
}): Promise<boolean> {
  if (!isPushSupported() || Notification.permission !== "granted") {
    return false;
  }
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    const publicKey = await fetchVapidPublicKey();
    if (!publicKey) {
      return false;
    }
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }
  await subscribePushOnServer({
    accessToken: params.accessToken,
    instituteId: params.instituteId,
    subscription: subscription.toJSON(),
  });
  return true;
}

export async function enableBrowserPushNotifications(params: {
  accessToken: string;
  instituteId?: string | null;
}): Promise<"granted" | "denied" | "default" | "unsupported" | "missing_vapid"> {
  if (!isPushSupported()) {
    return "unsupported";
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return permission;
  }
  const publicKey = await fetchVapidPublicKey();
  if (!publicKey) {
    return "missing_vapid";
  }
  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    }));
  await subscribePushOnServer({
    accessToken: params.accessToken,
    instituteId: params.instituteId,
    subscription: subscription.toJSON(),
  });
  return "granted";
}
