"use client";

import { useEffect } from "react";
import { flushOfflineQueue } from "@/lib/offlineQueue";

/**
 * Mounted once at the app root. Transmits any on-device queued reports as soon as
 * connectivity returns — regardless of which page the user is currently on — and
 * once on load. Renders nothing.
 */
export default function OfflineQueueFlusher() {
  useEffect(() => {
    void flushOfflineQueue();
    const onOnline = () => void flushOfflineQueue();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  return null;
}
