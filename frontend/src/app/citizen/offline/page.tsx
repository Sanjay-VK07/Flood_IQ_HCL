"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, CheckCircle2, Copy, Phone, RadioTower, Send } from "lucide-react";
import { api } from "@/lib/api";
import {
  enqueueRelayPacket,
  flushRelayPacketQueue,
  readLastRelaySyncResult,
  type RelaySyncResult,
} from "@/lib/offlineRelayQueue";
import type { HazardKey, RelayConfig, ZoneRaw } from "@/lib/types";
import { HyQLogo } from "@/components/HyQBrand";
import { ThemeToggle } from "@/components/ThemeToggle";

const HAZARDS: { id: HazardKey; label: string }[] = [
  { id: "flood", label: "Flood" },
  { id: "heatwave", label: "Heatwave" },
  { id: "earthquake", label: "Earthquake" },
];

type RelayZone = Pick<ZoneRaw, "zone_id" | "zone_name">;

const OFFLINE_ZONES: RelayZone[] = [
  { zone_id: "begumpet", zone_name: "Begumpet" },
  { zone_id: "khairatabad", zone_name: "Khairatabad" },
  { zone_id: "ameerpet", zone_name: "Ameerpet" },
  { zone_id: "kukatpally", zone_name: "Kukatpally" },
  { zone_id: "musi_riverfront", zone_name: "Musi Riverfront" },
];

function localPacketId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `PKT-${crypto.randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase()}`;
  }
  return `PKT-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
}

function buildPacketLocally(input: {
  hazard: HazardKey;
  zoneId: string;
  category: string;
  message: string;
  people: number;
  urgency: string;
  language: string;
  latitude: number | null;
  longitude: number | null;
}): string {
  const safeMessage = input.message.trim().replace(/[|\r\n]+/g, " ").slice(0, 220);
  const safeCategory = input.category.trim().replace(/[|\r\n]+/g, " ").slice(0, 32) || "Other";
  const peopleCount = Math.max(0, Math.min(1000, Math.trunc(input.people || 0)));
  return [
    "FIQ2",
    input.hazard,
    input.zoneId,
    safeCategory,
    input.latitude != null && input.longitude != null
      ? `${input.latitude.toFixed(5)},${input.longitude.toFixed(5)}`
      : "",
    `P:${peopleCount}`,
    `U:${input.urgency || ""}`,
    input.language.slice(0, 2),
    "H:0",
    localPacketId(),
    safeMessage,
  ].join("|");
}

function packetId(value: string): string {
  return value.split("|")[9]?.replace(/^PKT:/i, "") || "";
}

function syncMessage(result: RelaySyncResult): string {
  return result.incident_id
    ? `Report received by the municipal control room (${result.incident_id}).`
    : "Report sent to the municipal control room. Open the citizen portal to track its status.";
}

export default function CitizenOfflinePage() {
  const [zones, setZones] = useState<RelayZone[]>(OFFLINE_ZONES);
  const [relayConfig, setRelayConfig] = useState<RelayConfig | null>(null);
  const [zoneId, setZoneId] = useState(OFFLINE_ZONES[0].zone_id);
  const [hazard, setHazard] = useState<HazardKey>("flood");
  const [message, setMessage] = useState("");
  const [people, setPeople] = useState(1);
  const [urgency, setUrgency] = useState("High");
  const [language, setLanguage] = useState("en");
  const [coordinates, setCoordinates] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locationStatus, setLocationStatus] = useState<string | null>(null);
  const [packet, setPacket] = useState("");
  const [status, setStatus] = useState<{
    type: "ok" | "err";
    msg: string;
    incidentId?: string;
    tracking?: string | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [online, setOnline] = useState(true);

  useEffect(() => {
    setOnline(navigator.onLine);
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    const savedPacket = window.localStorage.getItem("floodiq_citizen_offline_packet_v1");
    if (savedPacket) setPacket(savedPacket);
    const savedSync = readLastRelaySyncResult();
    if (savedPacket && savedSync?.packet_id === packetId(savedPacket)) {
      setStatus({
        type: "ok",
        msg: syncMessage(savedSync),
        incidentId: savedSync.incident_id || undefined,
        tracking: savedSync.tracking_code,
      });
    }

    const onRelaySync = (event: Event) => {
      const activePacket = window.localStorage.getItem("floodiq_citizen_offline_packet_v1") || "";
      const detail = (event as CustomEvent<{ synced?: RelaySyncResult[] }>).detail;
      const result = detail?.synced?.find((item) => item.packet_id === packetId(activePacket));
      if (!result) return;
      setStatus({
        type: "ok",
        msg: syncMessage(result),
        incidentId: result.incident_id || undefined,
        tracking: result.tracking_code,
      });
    };
    window.addEventListener("floodiq:relay-queue-flushed", onRelaySync);

    api
      .getZones()
      .then((z) => setZones(z))
      .catch(() => {});
    api.getRelayConfig().then(setRelayConfig).catch(() => {});
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("floodiq:relay-queue-flushed", onRelaySync);
    };
  }, []);

  const build = async () => {
    if (message.trim().length < 3 || !zoneId) {
      setStatus({ type: "err", msg: "Pick a zone and describe the emergency first." });
      return;
    }
    const nextPacket = buildPacketLocally({
      hazard,
      zoneId,
      category:
        hazard === "earthquake"
          ? "Infrastructure Damage"
          : hazard === "heatwave"
          ? "Medical Emergency"
          : "Water Rescue",
      message,
      people,
      urgency,
      language,
      latitude: coordinates?.latitude ?? null,
      longitude: coordinates?.longitude ?? null,
    });
    setPacket(nextPacket);
    window.localStorage.setItem("floodiq_citizen_offline_packet_v1", nextPacket);
    enqueueRelayPacket(nextPacket);
    setStatus({
      type: "ok",
      msg: navigator.onLine
        ? "Report saved; sending it to the municipal control room…"
        : "Report saved on this phone. It will send automatically when internet returns.",
    });
    if (navigator.onLine) {
      await flushRelayPacketQueue();
      const synced = readLastRelaySyncResult();
      if (synced?.packet_id === packetId(nextPacket)) {
        setStatus({
          type: "ok",
          msg: syncMessage(synced),
          incidentId: synced.incident_id || undefined,
          tracking: synced.tracking_code,
        });
      }
    }
  };

  const captureLocation = () => {
    if (!navigator.geolocation) {
      setLocationStatus("This device does not provide GPS location. The report will use the selected area.");
      return;
    }
    setLocationStatus("Getting your location…");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const latitude = Number(position.coords.latitude.toFixed(6));
        const longitude = Number(position.coords.longitude.toFixed(6));
        setCoordinates({ latitude, longitude });
        setLocationStatus(`Exact pin ready: ${latitude.toFixed(5)}, ${longitude.toFixed(5)}.`);
      },
      () => setLocationStatus("Could not get GPS. The report will use the selected area instead."),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
  };

  const send = async () => {
    if (!packet) return;
    enqueueRelayPacket(packet);
    if (!navigator.onLine) {
      setStatus({ type: "ok", msg: "Saved on this phone. It will send automatically when internet returns." });
      return;
    }
    setBusy(true);
    try {
      await flushRelayPacketQueue();
      const synced = readLastRelaySyncResult();
      if (synced?.packet_id === packetId(packet)) {
        setStatus({
          type: "ok",
          msg: syncMessage(synced),
          incidentId: synced.incident_id || undefined,
          tracking: synced.tracking_code,
        });
      } else {
        setStatus({ type: "err", msg: "No confirmation yet. The report remains saved here and will retry." });
      }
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
      setStatus({ type: "err", msg: "Copy is blocked here — write the report code down manually." });
    }
  };

  const smsHref = relayConfig?.sms_inbound_ready && relayConfig.sms_gateway_number
    ? `sms:${relayConfig.sms_gateway_number.replace(/[^+0-9]/g, "")}?body=${encodeURIComponent(`${relayConfig.sms_keyword} ${packet}`)}`
    : "#";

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
                Prepare report without internet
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
            <RadioTower className="w-4 h-4 text-[var(--accent)]" /> Prepare a low-network report
          </p>
          <p>
            Create a report on this device, even without internet. It sends to the control room automatically when internet returns. {relayConfig?.sms_inbound_ready
              ? `Send it by SMS with keyword ${relayConfig.sms_keyword} to ${relayConfig.sms_gateway_number}.`
              : "Live SMS receiving is not connected, so sending this code by SMS will not reach the control room yet."}
            {" "}When internet is available, use the regular report form. If there is immediate danger, call an emergency number below.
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
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={captureLocation}
              className="px-3 py-2 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--accent)] text-[12px] font-semibold cursor-pointer"
            >
              Use my GPS location
            </button>
            <span className="text-[11px] text-[var(--text-muted)]">
              {locationStatus || "Optional: add an exact map pin; otherwise officers see the selected area."}
            </span>
          </div>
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
              Send / queue report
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
                Your report code ({packet.length} characters)
            </div>
            <div className="p-2.5 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-hairline)] font-mono text-[11px] break-all">
              {packet}
            </div>
            <div className="flex flex-wrap gap-2">
              <a
                href={smsHref}
                aria-disabled={!relayConfig?.sms_inbound_ready}
                onClick={(event) => { if (!relayConfig?.sms_inbound_ready) event.preventDefault(); }}
                title={!relayConfig?.sms_inbound_ready ? "SMS receiving is not configured" : undefined}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[8px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[12px] font-bold ${!relayConfig?.sms_inbound_ready ? "opacity-50 cursor-not-allowed" : ""}`}
              >
                <Send className="w-3.5 h-3.5" /> {relayConfig?.sms_inbound_ready ? "Open SMS app" : "SMS not connected"}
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
                disabled={busy || !online}
                className="px-3.5 py-2 rounded-[8px] bg-[#123D2B] text-white border border-[#F5C928]/60 hover:bg-[#19513A] text-[12px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                Retry sending now
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Sending online needs an internet connection. SMS delivery needs a configured inbound number and may use your phone plan’s SMS allowance.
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
