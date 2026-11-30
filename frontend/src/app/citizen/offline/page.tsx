"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Copy, RadioTower, Send } from "lucide-react";
import { api } from "@/lib/api";
import type { HazardKey, ZoneRaw } from "@/lib/types";

const HAZARDS: { id: HazardKey; label: string }[] = [
  { id: "flood", label: "Flood" },
  { id: "heatwave", label: "Heatwave" },
  { id: "earthquake", label: "Earthquake" },
];

export default function CitizenOfflinePage() {
  const [zones, setZones] = useState<ZoneRaw[]>([]);
  const [zoneId, setZoneId] = useState("");
  const [hazard, setHazard] = useState<HazardKey>("flood");
  const [message, setMessage] = useState("");
  const [people, setPeople] = useState(1);
  const [urgency, setUrgency] = useState("High");
  const [language, setLanguage] = useState("en");
  const [packet, setPacket] = useState("");
  const [status, setStatus] = useState<{ type: "ok" | "err"; msg: string; incidentId?: string; tracking?: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api
      .getZones()
      .then((z) => {
        setZones(z);
        setZoneId(z[0]?.zone_id || "");
      })
      .catch(() => {});
  }, []);

  const build = async () => {
    if (message.trim().length < 3 || !zoneId) {
      setStatus({ type: "err", msg: "Pick a zone and describe the emergency first." });
      return;
    }
    setBusy(true);
    try {
      const res = await api.buildRelayPacket({
        hazard,
        zone_id: zoneId,
        category: hazard === "earthquake" ? "Infrastructure Damage" : hazard === "heatwave" ? "Medical Emergency" : "Water Rescue",
        message: message.trim(),
        people,
        urgency,
        language,
        hops: 0,
      });
      setPacket(res.packet);
      setStatus(null);
    } catch (err) {
      setStatus({ type: "err", msg: err instanceof Error ? err.message : "Could not build the message." });
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    if (!packet) return;
    setBusy(true);
    try {
      const res = await api.ingestRelayPacket(packet, "sms");
      setStatus({
        type: "ok",
        msg: res.packet.duplicate ? "This message was already received." : "Message received by the control room.",
        incidentId: res.incident?.incident_id || res.packet.incident_id || undefined,
        tracking: res.incident?.tracking_code ?? null,
      });
    } catch (err) {
      setStatus({
        type: "err",
        msg:
          err instanceof Error
            ? err.message
            : "Could not reach the gateway. Keep this screen open and try again when there is a signal.",
      });
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(packet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setStatus({ type: "err", msg: "Copy is blocked here — write the code down or use the SMS button." });
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="border-b border-[var(--border-hairline)] bg-[var(--bg-rail)] px-4 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.09em] text-[var(--accent)]">
              FloodIQ · Low Network Mode
            </div>
            <h1 className="text-[17px] font-bold">Report without data or towers</h1>
          </div>
          <Link href="/citizen" className="text-[11.5px] font-semibold text-[var(--accent)]">
            Back to Citizen Portal
          </Link>
        </div>
      </header>

      <main className="max-w-3xl mx-auto p-4 space-y-3">
        <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[11.5px] text-[var(--text-secondary)] space-y-1">
          <p className="font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
            <RadioTower className="w-3.5 h-3.5 text-[var(--accent)]" /> Works with SMS only
          </p>
          <p>
            Fill this in, press <b>Create SMS message</b>, then send it with your phone&apos;s normal SMS app. The
            gateway forwards it to the same control room used by app reports. If even SMS is down, write the code
            on paper and hand it to any relief camp radio operator.
          </p>
        </div>

        <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <select
              value={hazard}
              onChange={(e) => setHazard(e.target.value as HazardKey)}
              className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px]"
              aria-label="Hazard type"
            >
              {HAZARDS.map((h) => (
                <option key={h.id} value={h.id}>{h.label}</option>
              ))}
            </select>
            <select
              value={zoneId}
              onChange={(e) => setZoneId(e.target.value)}
              className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px]"
              aria-label="Area"
            >
              {zones.map((z) => (
                <option key={z.zone_id} value={z.zone_id}>{z.zone_name}</option>
              ))}
            </select>
            <select
              value={urgency}
              onChange={(e) => setUrgency(e.target.value)}
              className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px]"
              aria-label="Urgency"
            >
              {["Critical", "High", "Medium", "Low"].map((u) => (
                <option key={u} value={u}>{u} urgency</option>
              ))}
            </select>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px]"
              aria-label="Language"
            >
              <option value="en">English</option>
              <option value="hi">हिन्दी</option>
              <option value="te">తెలుగు</option>
            </select>
          </div>
          <input
            type="number"
            min={0}
            max={1000}
            value={people}
            onChange={(e) => setPeople(Number(e.target.value))}
            className="w-full px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px]"
            aria-label="People affected"
          />
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={3}
            maxLength={220}
            placeholder="Example: Water entered our house, 4 people on the roof, one elderly woman cannot walk"
            className="w-full px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px]"
          />
          <button
            type="button"
            onClick={() => void build()}
            disabled={busy}
            className="px-3 py-2 rounded-[4px] bg-[var(--accent)] text-[var(--accent-fg)] text-[12px] font-bold disabled:opacity-50"
          >
            Create SMS message
          </button>
        </div>

        {status && (
          <div
            className={`p-2.5 rounded-[4px] border text-[12px] flex items-start gap-2 ${
              status.type === "ok"
                ? "bg-[#5B84A8]/15 border-[#5B84A8]/40 text-[#2C4E6B] dark:text-[#9CC0E0]"
                : "bg-[#D9635C]/15 border-[#D9635C]/40 text-[#991B1B] dark:text-[#E5A099]"
            }`}
          >
            {status.type === "ok" ? <CheckCircle2 className="w-4 h-4 mt-0.5" /> : <AlertTriangle className="w-4 h-4 mt-0.5" />}
            <div>
              <div>{status.msg}</div>
              {status.incidentId && (
                <div className="text-[11px] mt-1">
                  Case <b className="font-mono">{status.incidentId}</b>
                  {status.tracking ? (
                    <> · keep your tracking code <b className="font-mono">{status.tracking}</b></>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        )}

        {packet && (
          <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Your SMS message ({packet.length} characters)
            </div>
            <div className="p-2 rounded-[4px] bg-[var(--bg-input)] border border-[var(--border-hairline)] font-mono text-[10.5px] break-all">
              {packet}
            </div>
            <div className="flex flex-wrap gap-2">
              <a
                href={`sms:?body=${encodeURIComponent(packet)}`}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[4px] bg-[var(--accent)] text-[var(--accent-fg)] text-[11.5px] font-bold"
              >
                <Send className="w-3 h-3" /> Open SMS app
              </a>
              <button
                type="button"
                onClick={() => void copy()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11.5px] font-semibold"
              >
                <Copy className="w-3 h-3" /> {copied ? "Copied" : "Copy code"}
              </button>
              <button
                type="button"
                onClick={() => void send()}
                disabled={busy}
                className="px-3 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--accent)] text-[11.5px] font-semibold disabled:opacity-50"
              >
                Send through gateway now
              </button>
            </div>
            <p className="text-[10.5px] text-[var(--text-muted)]">
              &ldquo;Send through gateway now&rdquo; uses whatever data connection you currently have. If it fails,
              the SMS copy still works.
            </p>
          </div>
        )}

        <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[11px] text-[var(--text-secondary)]">
          Emergency numbers work without any app: <a className="font-bold text-[#9E2F2A] dark:text-[#E58A84]" href="tel:108">108</a>{" "}
          ambulance · <a className="font-bold" href="tel:100">100</a> police ·{" "}
          <a className="font-bold" href="tel:101">101</a> fire.
        </div>
      </main>
    </div>
  );
}
