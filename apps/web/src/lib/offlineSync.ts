/**
 * Offline-first queue & sync for attendance and test marks.
 * Queues failed/offline mutations in localStorage and flushes when back online.
 */
import { createBatchTest, saveBatchAttendance, type OperationsSession } from "./operationsClient";
import type { AttendanceStatus, CreateTestPayload } from "../types/api";

const OFFLINE_QUEUE_KEY = "coachingdesk_offline_sync_queue_v1";

export type OfflineQueueItem =
  | {
      id: string;
      kind: "attendance";
      instituteId: string;
      batchId: string;
      payload: {
        attendance_date: string;
        entries: Array<{ student_id: string; status: AttendanceStatus }>;
      };
      queuedAt: string;
    }
  | {
      id: string;
      kind: "test_marks";
      instituteId: string;
      batchId: string;
      payload: CreateTestPayload;
      queuedAt: string;
    };

export function readOfflineQueue(): OfflineQueueItem[] {
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueueItem[]) : [];
  } catch {
    return [];
  }
}

function writeOfflineQueue(items: OfflineQueueItem[]): void {
  try {
    if (items.length === 0) {
      window.localStorage.removeItem(OFFLINE_QUEUE_KEY);
    } else {
      window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function enqueueOfflineAction(
  item: Omit<OfflineQueueItem, "id" | "queuedAt">,
): OfflineQueueItem {
  const fullItem: OfflineQueueItem = {
    ...item,
    id: `${item.kind}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    queuedAt: new Date().toISOString(),
  } as OfflineQueueItem;
  const current = readOfflineQueue();
  writeOfflineQueue([...current, fullItem]);
  return fullItem;
}

export function isLikelyOfflineError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  if (err instanceof TypeError) {
    return true;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : "";
  return msg.includes("failed to fetch") || msg.includes("network") || msg.includes("offline");
}

export async function flushOfflineQueue(
  session: OperationsSession,
): Promise<{ synced: number; remaining: number }> {
  const items = readOfflineQueue();
  if (items.length === 0) {
    return { synced: 0, remaining: 0 };
  }

  let synced = 0;
  const remaining: OfflineQueueItem[] = [];

  for (const item of items) {
    if (item.instituteId !== session.instituteId) {
      remaining.push(item);
      continue;
    }
    try {
      if (item.kind === "attendance") {
        await saveBatchAttendance(session, item.batchId, item.payload);
      } else if (item.kind === "test_marks") {
        await createBatchTest(session, item.batchId, item.payload);
      }
      synced += 1;
    } catch (err) {
      if (isLikelyOfflineError(err)) {
        remaining.push(item);
      } else {
        // Drop non-recoverable 4xx payloads so they don't block the queue forever
        remaining.push(item);
      }
    }
  }

  writeOfflineQueue(remaining);
  return { synced, remaining: remaining.length };
}
