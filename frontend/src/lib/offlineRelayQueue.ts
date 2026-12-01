import { api } from "./api";

const QUEUE_KEY = "floodiq_offline_relay_packet_queue_v1";
const LAST_RESULT_KEY = "floodiq_offline_relay_last_result_v1";

export interface QueuedRelayPacket {
  packet: string;
  queued_at: string;
}

export interface RelaySyncResult {
  packet_id: string;
  incident_id: string | null;
  tracking_code: string | null;
  synced_at: string;
}

let flushing = false;

export function readQueuedRelayPackets(): QueuedRelayPacket[] {
  if (typeof window === "undefined") return [];
  try {
    const value = JSON.parse(window.localStorage.getItem(QUEUE_KEY) || "[]");
    return Array.isArray(value) ? (value as QueuedRelayPacket[]) : [];
  } catch {
    return [];
  }
}

function writeQueuedRelayPackets(items: QueuedRelayPacket[]): void {
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {
    // If storage is full, the current page still holds the packet in memory.
  }
}

export function enqueueRelayPacket(packet: string): void {
  if (typeof window === "undefined" || !packet.trim()) return;
  const items = readQueuedRelayPackets();
  if (items.some((item) => item.packet === packet)) return;
  items.push({ packet, queued_at: new Date().toISOString() });
  writeQueuedRelayPackets(items.slice(-25));
}

export function removeQueuedRelayPacket(packet: string): void {
  if (typeof window === "undefined") return;
  writeQueuedRelayPackets(readQueuedRelayPackets().filter((item) => item.packet !== packet));
}

export function readLastRelaySyncResult(): RelaySyncResult | null {
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(LAST_RESULT_KEY);
    return value ? (JSON.parse(value) as RelaySyncResult) : null;
  } catch {
    return null;
  }
}

export async function flushRelayPacketQueue(): Promise<number> {
  if (typeof window === "undefined" || !navigator.onLine || flushing) return 0;
  const pending = readQueuedRelayPackets();
  if (!pending.length) return 0;

  flushing = true;
  let sent = 0;
  const synced: RelaySyncResult[] = [];
  try {
    for (const item of pending) {
      try {
        const result = await api.ingestRelayPacket(item.packet, "gateway");
        const packetId = result.packet.packet_id || item.packet.split("|")[9]?.replace(/^PKT:/i, "") || "";
        const syncResult: RelaySyncResult = {
          packet_id: packetId,
          incident_id: result.incident?.incident_id || result.packet.incident_id || null,
          tracking_code: result.incident?.tracking_code || null,
          synced_at: new Date().toISOString(),
        };
        removeQueuedRelayPacket(item.packet);
        window.localStorage.setItem(LAST_RESULT_KEY, JSON.stringify(syncResult));
        synced.push(syncResult);
        sent += 1;
      } catch {
        // Leave this and subsequent packets queued for the next reconnect/retry.
        break;
      }
    }
  } finally {
    flushing = false;
  }

  if (sent > 0) {
    window.dispatchEvent(new CustomEvent("floodiq:relay-queue-flushed", { detail: { sent, synced } }));
  }
  return sent;
}
