"use client";

import { useEffect } from "react";
import { flushOfflineQueue } from "@/lib/offlineQueue";
import { flushTeamOfflineQueue } from "@/lib/teamOfflineQueue";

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
    void flushTeamOfflineQueue();
    const onOnline = () => {
      void flushOfflineQueue();
      void flushTeamOfflineQueue();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  return null;
}
