import { api, ApiHttpError, getStoredToken } from "./api";
import type { Incident, IncidentUpdate, MissionActionType } from "./types";

const QUEUE_KEY = "hyq_team_mission_queue_v1";
const SYNC_ERRORS_KEY = "hyq_team_sync_errors_v1";

export interface QueuedTeamAction {
  client_update_id: string;
  incident_id: string;
  action: MissionActionType;
  note?: string;
  confirm_resolution?: boolean;
  queued_at: string;
}

export interface TeamSyncRejection {
  client_update_id: string;
  incident_id: string;
  action: MissionActionType;
  error: string;
  rejected_at: string;
}

export function generateClientUpdateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `upd_${crypto.randomUUID()}`;
  }
  return `upd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getTeamOfflineQueue(): QueuedTeamAction[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedTeamAction[]) : [];
  } catch {
    return [];
  }
}

function saveTeamOfflineQueue(items: QueuedTeamAction[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export function getTeamSyncRejections(): TeamSyncRejection[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SYNC_ERRORS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TeamSyncRejection[]) : [];
  } catch {
    return [];
  }
}

export function clearTeamSyncRejections(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(SYNC_ERRORS_KEY);
  } catch {
    // ignore
  }
}

function appendSyncRejection(rej: TeamSyncRejection): void {
  const existing = getTeamSyncRejections();
  const next = [rej, ...existing].slice(0, 10);
  try {
    window.localStorage.setItem(SYNC_ERRORS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

export function enqueueTeamAction(item: Omit<QueuedTeamAction, "queued_at">): {
  added: boolean;
  item: QueuedTeamAction;
} {
  const queue = getTeamOfflineQueue();
  const normNote = (item.note || "").trim();
  const duplicate = queue.find(
    (q) =>
      q.client_update_id === item.client_update_id ||
      (q.incident_id === item.incident_id &&
        q.action === item.action &&
        (q.note || "").trim() === normNote)
  );
  if (duplicate) {
    return { added: false, item: duplicate };
  }
  const entry: QueuedTeamAction = {
    ...item,
    note: item.note?.trim() || undefined,
    queued_at: new Date().toISOString(),
  };
  queue.push(entry);
  saveTeamOfflineQueue(queue);
  return { added: true, item: entry };
}

function isOfflineOrTransientError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return true;
  }
  if (err instanceof ApiHttpError) {
    // Never queue or treat 4xx backend rejections as offline/saved.
    return err.status >= 500;
  }
  // Network/TypeError from fetch() when unreachable
  return true;
}

export type SubmitMissionOutcome =
  | {
      status: "synced";
      result: { incident: Incident; timeline: IncidentUpdate[] };
      client_update_id: string;
    }
  | {
      status: "queued";
      queuedItem: QueuedTeamAction;
      duplicate: boolean;
    };

/**
 * Submit a Field Responder mission action.
 * - Online & accepted: returns server incident + timeline.
 * - Backend 4xx rejection: throws ApiHttpError directly (never shows as saved or queues).
 * - Network / 5xx / offline: persists cleanly in ordered offline queue with idempotency key.
 */
export async function submitMissionWithOfflineQueue(
  incidentId: string,
  payload: {
    action: MissionActionType;
    note?: string;
    confirm_resolution?: boolean;
    client_update_id?: string;
  }
): Promise<SubmitMissionOutcome> {
  const clientUpdateId = payload.client_update_id || generateClientUpdateId();
  const requestPayload = { ...payload, client_update_id: clientUpdateId };

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    const { added, item } = enqueueTeamAction({
      client_update_id: clientUpdateId,
      incident_id: incidentId,
      action: payload.action,
      note: payload.note,
      confirm_resolution: payload.confirm_resolution,
    });
    return { status: "queued", queuedItem: item, duplicate: !added };
  }

  try {
    const result = await api.missionAction(incidentId, requestPayload);
    return { status: "synced", result, client_update_id: clientUpdateId };
  } catch (err) {
    if (!isOfflineOrTransientError(err)) {
      throw err;
    }
    const { added, item } = enqueueTeamAction({
      client_update_id: clientUpdateId,
      incident_id: incidentId,
      action: payload.action,
      note: payload.note,
      confirm_resolution: payload.confirm_resolution,
    });
    return { status: "queued", queuedItem: item, duplicate: !added };
  }
}

let flushPromise: Promise<{ synced: number; rejected: number; remaining: number }> | null = null;

export async function flushTeamOfflineQueue(): Promise<{
  synced: number;
  rejected: number;
  remaining: number;
}> {
  if (typeof window === "undefined") return { synced: 0, rejected: 0, remaining: 0 };
  if (flushPromise) return flushPromise;

  flushPromise = (async () => {
    const queue = getTeamOfflineQueue();
    if (queue.length === 0) return { synced: 0, rejected: 0, remaining: 0 };
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return { synced: 0, rejected: 0, remaining: queue.length };
    }
    if (!getStoredToken()) {
      return { synced: 0, rejected: 0, remaining: queue.length };
    }

    const remaining: QueuedTeamAction[] = [];
    const blockedIncidents = new Set<string>();
    let synced = 0;
    let rejected = 0;

    for (const item of queue) {
      // Preserve sequential transition ordering per incident if an earlier item stayed pending.
      if (blockedIncidents.has(item.incident_id)) {
        remaining.push(item);
        continue;
      }

      try {
        await api.missionAction(item.incident_id, {
          action: item.action,
          note: item.note,
          confirm_resolution: item.confirm_resolution,
          client_update_id: item.client_update_id,
        });
        synced += 1;
      } catch (err) {
        if (err instanceof ApiHttpError && err.status >= 400 && err.status < 500) {
          // Auth expired: keep queued until user logs back in
          if (err.status === 401) {
            remaining.push(item);
            blockedIncidents.add(item.incident_id);
          } else {
            // Backend explicitly rejected invalid transition / duplicate / resolved mission
            rejected += 1;
            appendSyncRejection({
              client_update_id: item.client_update_id,
              incident_id: item.incident_id,
              action: item.action,
              error: err.message,
              rejected_at: new Date().toISOString(),
            });
          }
        } else {
          remaining.push(item);
          blockedIncidents.add(item.incident_id);
        }
      }
    }

    saveTeamOfflineQueue(remaining);

    if (synced > 0 || rejected > 0) {
      window.dispatchEvent(
        new CustomEvent("hyq:team-queue-flushed", {
          detail: { synced, rejected, remaining: remaining.length },
        })
      );
    }

    return { synced, rejected, remaining: remaining.length };
  })().finally(() => {
    flushPromise = null;
  });

  return flushPromise;
}
