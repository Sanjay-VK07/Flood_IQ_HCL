/**
 * FloodIQ — Offline Report Queue (store-and-forward)
 *
 * When a citizen submits a report with no connectivity, the report is saved on
 * the device (localStorage) and auto-transmitted when the connection returns.
 * Each report carries a stable client_report_id so the backend can dedupe
 * re-sends (idempotent). This is the lightweight, service-worker-free version of
 * a PWA offline queue — it survives page reloads but not browser-data clears.
 */

export interface QueuedReport {
  client_report_id: string;
  zone_id: string;
  description: string;
  location_text: string;
  reported_category: string;
  reported_urgency?: string | null;
  request_type?: "emergency" | "civic";
  people_affected: number;
  photo_data_url?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  report_language?: string;
  queued_at: string;
}

const QUEUE_KEY = "floodiq_offline_report_queue";

export function readQueue(): QueuedReport[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as QueuedReport[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(items: QueuedReport[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {
    // storage full / unavailable — non-fatal
  }
}

export function enqueueReport(report: QueuedReport): void {
  const items = readQueue();
  if (items.some((r) => r.client_report_id === report.client_report_id)) return;
  items.push(report);
  writeQueue(items);
}

export function removeQueuedReport(clientReportId: string): void {
  writeQueue(readQueue().filter((r) => r.client_report_id !== clientReportId));
}

export function queueCount(): number {
  return readQueue().length;
}

/** Generate a stable per-report id (falls back if crypto.randomUUID is unavailable). */
export function newClientReportId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
      return `crp_${crypto.randomUUID()}`;
    }
  } catch {
    // ignore
  }
  return `crp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Drain the on-device queue by sending each report to the backend. Idempotent on
 * the server (client_report_id), so a re-send never duplicates. Stops at the first
 * failure (likely still offline). On any successful send, dispatches a
 * `floodiq:queue-flushed` window event so mounted views can refresh. Returns the
 * number successfully transmitted.
 */
export async function flushOfflineQueue(): Promise<number> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return 0;
  // Imported lazily to avoid any module-load ordering surprises.
  const { api } = await import("./api");
  const pending = readQueue();
  let sent = 0;
  for (const item of pending) {
    try {
      await api.createIncident({
        client_report_id: item.client_report_id,
        zone_id: item.zone_id,
        description: item.description,
        location_text: item.location_text,
        reported_category: item.reported_category,
        request_type: item.request_type,
        reported_urgency: item.reported_urgency,
        people_affected: item.people_affected,
        photo_data_url: item.photo_data_url,
        latitude: item.latitude,
        longitude: item.longitude,
        report_language: item.report_language,
      });
      removeQueuedReport(item.client_report_id);
      sent += 1;
    } catch {
      break;
    }
  }
  if (sent > 0 && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("floodiq:queue-flushed", { detail: { sent } }));
  }
  return sent;
}

