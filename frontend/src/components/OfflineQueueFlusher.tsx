"use client";

import { useEffect } from "react";
import { flushOfflineQueue, queueCount } from "@/lib/offlineQueue";
import { flushRelayPacketQueue, readQueuedRelayPackets } from "@/lib/offlineRelayQueue";
import { flushTeamOfflineQueue, getTeamOfflineQueue } from "@/lib/teamOfflineQueue";

/**
 * Mounted once at the app root. Transmits any on-device queued reports and
 * field responder mission updates as soon as connectivity returns — regardless of
 * which page the user is currently on — and once on load. Renders nothing.
 */
export default function OfflineQueueFlusher() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    void flushOfflineQueue();
    void flushRelayPacketQueue();
    void flushTeamOfflineQueue();
    const onOnline = () => {
      void flushOfflineQueue();
      void flushRelayPacketQueue();
      void flushTeamOfflineQueue();
    };
    const retryPending = () => {
      if (queueCount() > 0) void flushOfflineQueue();
      if (readQueuedRelayPackets().length > 0) void flushRelayPacketQueue();
      if (getTeamOfflineQueue().length > 0) void flushTeamOfflineQueue();
    };
    const retryTimer = window.setInterval(retryPending, 20000);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.clearInterval(retryTimer);
    };
  }, []);

  return null;
}
