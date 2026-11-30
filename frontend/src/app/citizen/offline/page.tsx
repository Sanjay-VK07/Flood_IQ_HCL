"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, CheckCircle2, Copy, Phone, RadioTower, Send } from "lucide-react";
import { api } from "@/lib/api";
import type { HazardKey, ZoneRaw } from "@/lib/types";
import { HyQLogo } from "@/components/HyQBrand";
import { ThemeToggle } from "@/components/ThemeToggle";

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
  const [status, setStatus] = useState<{
    type: "ok" | "err";
    msg: string;
    incidentId?: string;
    tracking?: string | null;
  } | null>(null);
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
        category:
          hazard === "earthquake"
            ? "Infrastructure Damage"
            : hazard === "heatwave"
            ? "Medical Emergency"
            : "Water Rescue",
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
        msg: res.packet.duplicate
          ? "This message was already received."
          : "Message received by the control room.",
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
      <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--bg-topbar)]/95 backdrop-blur px-4 py-2.5">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <HyQLogo variant="light" className="w-10 h-7 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-[0.09em] text-[var(--accent)]">
                HyQ Hyderabad · Low Network Mode
              </div>
              <h1 className="text-[16px] sm:text-[17px] font-bold text-[var(--text-primary)] truncate">
                Report without data or towers
              </h1>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle compact />
            <Link
              href="/citizen"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--accent)] text-[11.5px] font-semibold text-[var(--text-primary)]"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>Citizen Portal</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto p-4 sm:p-5 space-y-4">
        <div
          style={{ boxShadow: "var(--card-shadow)" }}
          className="p-4 rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-4 border-l-[var(--accent)] text-[12px] text-[var(--text-secondary)] space-y-1.5"
        >
          <p className="font-bold text-[13px] text-[var(--text-primary)] inline-flex items-center gap-1.5">
            <RadioTower className="w-4 h-4 text-[var(--accent)]" /> Works with SMS only
          </p>
          <p>
            Fill this in, press <b>Create SMS message</b>, then send it with your phone&apos;s normal SMS app. The
            gateway forwards it to the same HyQ control room used by app reports. If even SMS is down, write the code
            on paper and hand it to any relief camp radio operator.
          </p>
        </div>

        <div
          style={{ boxShadow: "var(--card-shadow)" }}
          className="p-4 sm:p-5 rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <select
              value={hazard}
              onChange={(e) => setHazard(e.target.value as HazardKey)}
              className="px-3 py-2 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12.5px] text-[var(--text-primary)]"
              aria-label="Hazard type"
            >
              {HAZARDS.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.label}
                </option>
              ))}
            </select>
            <select
              value={zoneId}
              onChange={(e) => setZoneId(e.target.value)}
              className="px-3 py-2 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12.5px] text-[var(--text-primary)]"
              aria-label="Area"
            >
              {zones.map((z) => (
                <option key={z.zone_id} value={z.zone_id}>
                  {z.zone_name}
                </option>
              ))}
            </select>
            <select
              value={urgency}
              onChange={(e) => setUrgency(e.target.value)}
              className="px-3 py-2 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12.5px] text-[var(--text-primary)]"
              aria-label="Urgency"
            >
              {["Critical", "High", "Medium", "Low"].map((u) => (
                <option key={u} value={u}>
                  {u} urgency
                </option>
              ))}
            </select>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="px-3 py-2 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12.5px] text-[var(--text-primary)]"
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
            className="w-full px-3 py-2 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12.5px] text-[var(--text-primary)]"
            aria-label="People affected"
          />
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={3}
            maxLength={220}
            placeholder="Example: Water entered our house, 4 people on the roof, one elderly woman cannot walk"
            className="w-full px-3 py-2 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12.5px] text-[var(--text-primary)]"
          />
          <button
            type="button"
            onClick={() => void build()}
            disabled={busy}
            className="px-4 py-2.5 rounded-[8px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[12.5px] font-bold disabled:opacity-50 cursor-pointer"
          >
            Create SMS message
          </button>
        </div>

        {status && (
          <div
            className={`p-3 rounded-[10px] border text-[12px] flex items-start gap-2 ${
              status.type === "ok"
                ? "bg-[#E8F5EE] border-[#A5D9BE] text-[#0E683E] dark:bg-[#15965B]/18 dark:border-[#15965B]/45 dark:text-[#5FD397]"
                : "bg-[#FEF2F2] border-[#E7A9A4] text-[#991B1B] dark:bg-[#C93B32]/18 dark:border-[#C93B32]/45 dark:text-[#F29B95]"
            }`}
          >
            {status.type === "ok" ? (
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            )}
            <div>
              <div className="font-semibold">{status.msg}</div>
              {status.incidentId && (
                <div className="text-[11px] mt-1">
                  Case <b className="font-mono">{status.incidentId}</b>
                  {status.tracking ? (
                    <>
                      {" "}
                      · keep your tracking code <b className="font-mono">{status.tracking}</b>
                    </>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        )}

        {packet && (
          <div
            style={{ boxShadow: "var(--card-shadow)" }}
            className="p-4 rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2.5"
          >
            <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Your SMS message ({packet.length} characters)
            </div>
            <div className="p-2.5 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-hairline)] font-mono text-[11px] break-all">
              {packet}
            </div>
            <div className="flex flex-wrap gap-2">
              <a
                href={`sms:?body=${encodeURIComponent(packet)}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[8px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[12px] font-bold"
              >
                <Send className="w-3.5 h-3.5" /> Open SMS app
              </a>
              <button
                type="button"
                onClick={() => void copy()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--accent)] text-[12px] font-semibold cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" /> {copied ? "Copied" : "Copy code"}
              </button>
              <button
                type="button"
                onClick={() => void send()}
                disabled={busy}
                className="px-3.5 py-2 rounded-[8px] bg-[#123D2B] text-white border border-[#F5C928]/60 hover:bg-[#19513A] text-[12px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                Send through gateway now
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              &ldquo;Send through gateway now&rdquo; uses whatever data connection you currently have. If it fails,
              the SMS copy still works.
            </p>
          </div>
        )}

        <div className="p-3.5 rounded-[10px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-secondary)] flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
            <Phone className="w-3.5 h-3.5 text-[var(--accent)]" />
            Emergency numbers work without any app:
          </span>
          <a className="font-bold text-[#C93B32] dark:text-[#F29B95]" href="tel:108">
            108 Ambulance
          </a>
          <a className="font-bold text-[var(--text-primary)]" href="tel:100">
            100 Police
          </a>
          <a className="font-bold text-[var(--text-primary)]" href="tel:101">
            101 Fire
          </a>
        </div>
      </main>
    </div>
  );
}
