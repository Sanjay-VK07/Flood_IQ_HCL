"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ClipboardCopy,
  Mic,
  RadioTower,
  Satellite,
  Send,
  Smartphone,
  Waves,
} from "lucide-react";
import { api } from "@/lib/api";
import type {
  HazardKey,
  RelayConfig,
  RelayPacket,
  VoiceIntakeReport,
  ZoneRaw,
} from "@/lib/types";
import { Badge, toneFromBand } from "@/components/Badge";
import { formatReportLanguageLabel } from "@/lib/citizenI18n";

const HAZARDS: { id: HazardKey; label: string }[] = [
  { id: "flood", label: "Urban Flood" },
  { id: "heatwave", label: "Heatwave" },
  { id: "earthquake", label: "Earthquake" },
];

const CATEGORIES = [
  "Water Rescue",
  "Medical Emergency",
  "Road Blockage",
  "Infrastructure Damage",
  "Flooded Building",
  "Other",
];

const TRANSPORT_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  sms: Smartphone,
  mesh: RadioTower,
  lora: RadioTower,
  satellite: Satellite,
  gateway: Waves,
  radio: RadioTower,
  manual: ClipboardCopy,
};

export default function FieldCommsPage() {
  const [config, setConfig] = useState<RelayConfig | null>(null);
  const [packets, setPackets] = useState<RelayPacket[]>([]);
  const [voice, setVoice] = useState<VoiceIntakeReport[]>([]);
  const [zones, setZones] = useState<ZoneRaw[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [hazard, setHazard] = useState<HazardKey>("flood");
  const [zoneId, setZoneId] = useState("");
  const [category, setCategory] = useState("Water Rescue");
  const [urgency, setUrgency] = useState("High");
  const [people, setPeople] = useState(3);
  const [language, setLanguage] = useState("en");
  const [message, setMessage] = useState("Water rising, family trapped on the first floor near the main road");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [hops, setHops] = useState(0);
  const [transport, setTransport] = useState("mesh");

  const [packet, setPacket] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [receipt, setReceipt] = useState<{ incidentId: string; tracking?: string | null; duplicate?: boolean; warnings: string[] } | null>(null);

  const load = useCallback(async () => {
    try {
      const [cfg, pkts, vc, zs] = await Promise.all([
        api.getRelayConfig(),
        api.listRelayPackets(30),
        api.getVoiceIntake(25).catch(() => ({ count: 0, reports: [] })),
        api.getZones(),
      ]);
      setConfig(cfg);
      setPackets(pkts.packets);
      setVoice(vc.reports);
      setZones(zs);
      setZoneId((prev) => prev || zs[0]?.zone_id || "");
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load field comms data.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const build = async () => {
    if (!zoneId || message.trim().length < 3) return;
    setBusy(true);
    setError(null);
    setReceipt(null);
    try {
      const res = await api.buildRelayPacket({
        hazard,
        zone_id: zoneId,
        category,
        message: message.trim(),
        people,
        urgency,
        language,
        latitude: latitude ? Number(latitude) : null,
        longitude: longitude ? Number(longitude) : null,
        hops,
      });
      setPacket(res.packet);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not build packet.");
    } finally {
      setBusy(false);
    }
  };

  const deliver = async () => {
    if (!packet) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.ingestRelayPacket(packet, transport);
      setReceipt({
        incidentId: res.incident?.incident_id || res.packet.incident_id || "",
        tracking: res.incident?.tracking_code ?? null,
        duplicate: res.packet.duplicate,
        warnings: res.warnings || [],
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gateway delivery failed.");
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
      setError("Clipboard is blocked in this browser — select and copy the packet text manually.");
    }
  };

  const smsHref = config?.sms_inbound_ready && config.sms_gateway_number
    ? `sms:${config.sms_gateway_number.replace(/[^+0-9]/g, "")}?body=${encodeURIComponent(`${config.sms_keyword} ${packet}`)}`
    : "#";

  return (
    <div className="space-y-4">
      <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.09em] text-[var(--accent)]">
            Field Communications · No-Tower Path
          </div>
          <h1 className="text-[19px] font-bold text-[var(--text-primary)] mt-0.5">
            Offline Reports & Voice Intake
          </h1>
          <p className="text-[12px] text-[var(--text-secondary)] max-w-3xl">
            When towers are down, a citizen still has to reach an officer. FloodIQ accepts a compact
            store-and-forward packet over SMS, a LoRa mesh bridge, or a satellite radio room, and turns a
            voice note into a text transcript the officer can read and dispatch on.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/citizen/offline"
            className="px-2.5 py-1.5 rounded-[4px] bg-[var(--accent)] text-[var(--accent-fg)] text-[11px] font-bold"
          >
            Open citizen no-network page
          </Link>
          <Link
            href="/hazards"
            className="px-2.5 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] font-semibold text-[var(--text-primary)]"
          >
            All hazards
          </Link>
        </div>
      </div>

      {error && (
        <div className="p-2.5 rounded-[4px] bg-[#D9635C]/15 border border-[#D9635C]/40 text-[12px] text-[#9E2F2A] dark:text-[#EFC3BE]">
          {error}
        </div>
      )}

      {/* Transport channels */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {(config?.transports || []).map((t) => {
          const Icon = TRANSPORT_ICON[t.id] || Smartphone;
          return (
            <div key={t.id} className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-1">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[var(--text-primary)]">
                  <Icon className="w-3.5 h-3.5 text-[var(--accent)]" />
                  {t.label}
                </span>
                <Badge tone={t.live ? "low" : "neutral"}>{t.live ? "Live" : "Gateway needed"}</Badge>
              </div>
              <p className="text-[10.5px] text-[var(--text-secondary)] leading-snug">{t.detail}</p>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Composer */}
        <div className="xl:col-span-6 p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-bold text-[var(--text-primary)]">Compose a Relay Packet</h2>
            <span className="text-[10.5px] text-[var(--text-muted)]">FIQ2 format · &le;480 chars</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <select
              value={hazard}
              onChange={(e) => setHazard(e.target.value as HazardKey)}
              className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11.5px] text-[var(--text-primary)]"
              aria-label="Hazard"
            >
              {HAZARDS.map((h) => (
                <option key={h.id} value={h.id}>{h.label}</option>
              ))}
            </select>
            <select
              value={zoneId}
              onChange={(e) => setZoneId(e.target.value)}
              className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11.5px] text-[var(--text-primary)]"
              aria-label="Zone"
            >
              {zones.map((z) => (
                <option key={z.zone_id} value={z.zone_id}>{z.zone_name}</option>
              ))}
            </select>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11.5px] text-[var(--text-primary)]"
              aria-label="Category"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select
              value={urgency}
              onChange={(e) => setUrgency(e.target.value)}
              className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11.5px] text-[var(--text-primary)]"
              aria-label="Urgency"
            >
              {["Critical", "High", "Medium", "Low"].map((u) => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11.5px] text-[var(--text-primary)]"
              aria-label="Language"
            >
              <option value="en">English</option>
              <option value="hi">Hindi</option>
              <option value="te">Telugu</option>
            </select>
            <input
              type="number"
              min={0}
              max={1000}
              value={people}
              onChange={(e) => setPeople(Number(e.target.value))}
              className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11.5px] text-[var(--text-primary)]"
              aria-label="People affected"
              placeholder="People"
            />
          </div>

          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={2}
            maxLength={220}
            className="w-full px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)]"
            placeholder="Short, typeable field message"
          />

          <div className="grid grid-cols-3 gap-2">
            <input
              value={latitude}
              onChange={(e) => setLatitude(e.target.value)}
              placeholder="Latitude (optional)"
              className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11.5px] text-[var(--text-primary)]"
            />
            <input
              value={longitude}
              onChange={(e) => setLongitude(e.target.value)}
              placeholder="Longitude (optional)"
              className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11.5px] text-[var(--text-primary)]"
            />
            <input
              type="number"
              min={0}
              max={20}
              value={hops}
              onChange={(e) => setHops(Number(e.target.value))}
              className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11.5px] text-[var(--text-primary)]"
              aria-label="Mesh hops"
              placeholder="Hops"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void build()}
              disabled={busy || !zoneId}
              className="px-3 py-1.5 rounded-[4px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11.5px] font-bold disabled:opacity-50 cursor-pointer"
            >
              Build packet
            </button>
            {packet && (
              <span className="text-[10.5px] text-[var(--text-muted)]">{packet.length} characters</span>
            )}
          </div>

          {packet && (
            <div className="space-y-2">
              <div className="p-2 rounded-[4px] bg-[var(--bg-input)] border border-[var(--border-hairline)] font-mono text-[10.5px] text-[var(--text-primary)] break-all">
                {packet}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={() => void copy()}
                  className="px-2 py-1 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] font-semibold text-[var(--text-primary)] cursor-pointer"
                >
                  {copied ? "Copied" : "Copy"}
                </button>
                <a
                  href={smsHref}
                  aria-disabled={!config?.sms_inbound_ready}
                  onClick={(event) => { if (!config?.sms_inbound_ready) event.preventDefault(); }}
                  title={!config?.sms_inbound_ready ? "MSG91 inbound SMS is not configured" : undefined}
                  className={`px-2 py-1 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] font-semibold text-[var(--text-primary)] text-center ${!config?.sms_inbound_ready ? "opacity-50 cursor-not-allowed" : ""}`}
                >
                  {config?.sms_inbound_ready ? "Send SMS" : "SMS not configured"}
                </a>
                <select
                  value={transport}
                  onChange={(e) => setTransport(e.target.value)}
                  className="px-1.5 py-1 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] text-[var(--text-primary)]"
                  aria-label="Delivery transport"
                >
                  <option value="mesh">via mesh</option>
                  <option value="sms">via SMS</option>
                  <option value="satellite">via satellite</option>
                  <option value="gateway">via gateway</option>
                </select>
                <button
                  type="button"
                  onClick={() => void deliver()}
                  disabled={busy}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11px] font-bold disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-3 h-3" /> Deliver
                </button>
              </div>
              <p className="text-[10px] text-[var(--text-muted)]">
                &ldquo;Deliver&rdquo; posts the packet to <span className="font-mono">/api/relay/ingest</span> exactly as a
                bridge would. A real SMS/LoRa gateway only has to call the same endpoint.
              </p>
            </div>
          )}

          {receipt && (
            <div className="p-3 rounded-[10px] bg-[#E8F5EE] dark:bg-[#15965B]/15 border border-[#A5D9BE] dark:border-[#15965B]/45 text-[11.5px] space-y-1">
              <div className="font-bold text-[#0E683E] dark:text-[#5FD397]">
                {receipt.duplicate ? "Duplicate packet ignored" : "Forwarded to the control room"}
              </div>
              {receipt.incidentId && (
                <Link
                  href={`/control-room?incident=${encodeURIComponent(receipt.incidentId)}`}
                  className="inline-flex items-center gap-1 text-[var(--text-primary)] font-semibold"
                >
                  {receipt.incidentId} <ArrowRight className="w-3 h-3" />
                </Link>
              )}
              {receipt.tracking && (
                <div className="text-[10.5px] text-[var(--text-secondary)]">
                  Citizen tracking code: <span className="font-mono">{receipt.tracking}</span>
                </div>
              )}
              {receipt.warnings.length > 0 && (
                <ul className="text-[10.5px] text-[var(--text-secondary)] space-y-0.5">
                  {receipt.warnings.map((w, i) => (
                    <li key={i}>&bull; {w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Inbox */}
        <div className="xl:col-span-6 p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-bold text-[var(--text-primary)]">Relay Inbox</h2>
            <span className="text-[10.5px] text-[var(--text-muted)]">{packets.length} packets</span>
          </div>
          <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
            {packets.length === 0 && (
              <p className="text-[11.5px] text-[var(--text-secondary)]">
                No relay packets yet. Build one above and press Deliver to simulate the gateway.
              </p>
            )}
            {packets.map((p) => {
              const Icon = TRANSPORT_ICON[p.transport] || Smartphone;
              return (
                <div
                  key={p.packet_id}
                  className="p-2 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-1"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Icon className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span className="text-[10.5px] font-bold uppercase text-[var(--text-muted)]">{p.transport}</span>
                    <Badge tone={p.hazard === "earthquake" ? "critical" : p.hazard === "heatwave" ? "high" : "blue"}>
                      {p.hazard}
                    </Badge>
                    {p.urgency && <Badge tone={toneFromBand(p.urgency)}>{p.urgency}</Badge>}
                    <span className="ml-auto text-[10px] text-[var(--text-muted)]">
                      {p.received_at.slice(11, 16)} UTC · {p.hops} hop{p.hops === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="text-[11.5px] text-[var(--text-primary)]">{p.message}</div>
                  <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-[var(--text-muted)]">
                    <span>{p.zone_id || "zone unresolved"}</span>
                    <span>· {p.people_affected} people</span>
                    {p.incident_id && (
                      <Link
                        href={`/control-room?incident=${encodeURIComponent(p.incident_id)}`}
                        className="ml-auto inline-flex items-center gap-1 font-semibold text-[var(--accent)]"
                      >
                        {p.incident_id} <ArrowRight className="w-3 h-3" />
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Voice intake */}
      <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[13px] font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5">
              <Mic className="w-4 h-4 text-[var(--accent)]" />
              Voice → Transcript → Officer
            </h2>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Citizens record in EN/HI/TE. The server transcribes with Whisper (Groq), stores the audio for
              RBAC playback, and the transcript lands here for a text-first decision.
            </p>
          </div>
          <Badge tone={voice.length > 0 ? "accent" : "neutral"}>{voice.length} voice reports</Badge>
        </div>
        {voice.length === 0 ? (
          <p className="text-[11.5px] text-[var(--text-secondary)]">
            No voice reports yet. Record one from the Citizen Portal (Report → voice note) and it will appear here
            with its transcript.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11.5px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[10px] uppercase tracking-wider text-[var(--text-muted)] text-left">
                  <th className="py-1.5 pr-2">Case</th>
                  <th className="py-1.5 pr-2">Zone</th>
                  <th className="py-1.5 pr-2">Transcript</th>
                  <th className="py-1.5 pr-2">Lang</th>
                  <th className="py-1.5 pr-2">Status</th>
                  <th className="py-1.5">Priority</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {voice.map((r) => (
                  <tr key={r.incident_id}>
                    <td className="py-1.5 pr-2">
                      <Link
                        href={`/control-room?incident=${encodeURIComponent(r.incident_id)}`}
                        className="font-mono text-[10.5px] font-semibold text-[var(--accent)]"
                      >
                        {r.incident_id}
                      </Link>
                    </td>
                    <td className="py-1.5 pr-2 text-[var(--text-secondary)]">{r.zone_name}</td>
                    <td className="py-1.5 pr-2 text-[var(--text-primary)] max-w-[420px]">
                      {r.voice_transcript ? (
                        <span>&ldquo;{r.voice_transcript}&rdquo;</span>
                      ) : (
                        <span className="text-[var(--text-muted)] italic">
                          {r.voice_transcript_status === "unavailable"
                            ? "Transcription unavailable (offline / no Groq key) — audio still preserved"
                            : r.voice_transcript_status === "failed"
                            ? "Transcription failed — audio preserved for manual review"
                            : "No transcript stored"}
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 pr-2 text-[10.5px] text-[var(--text-secondary)]">
                      {formatReportLanguageLabel(r.report_language || "en")}
                    </td>
                    <td className="py-1.5 pr-2">
                      <Badge tone="neutral">{r.status}</Badge>
                    </td>
                    <td className="py-1.5">
                      <Badge tone={toneFromBand(r.priority_score != null ? (r.priority_score >= 75 ? "Critical" : r.priority_score >= 50 ? "High" : r.priority_score >= 30 ? "Moderate" : "Low") : "Low")}>
                        {Math.round(r.priority_score ?? 0)}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-[10px] text-[var(--text-muted)]">
          Transcription requires a Groq key and network. Without it the audio is still stored, the report is still
          triaged by the deterministic fallback, and this table says honestly why no transcript exists.
        </p>
      </div>

      {config && (
        <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[10.5px] text-[var(--text-muted)] leading-relaxed">
          <b className="text-[var(--text-secondary)]">Gateway configuration:</b>{" "}
          {config.sms_inbound_ready
            ? `MSG91 inbound SMS ${config.sms_gateway_number} · keyword ${config.sms_keyword}`
            : "MSG91 inbound SMS not configured · add a receiving number, keyword, and webhook token in the backend environment"}
          {" · mesh "}{config.mesh_channel}. Packet format <span className="font-mono">{config.packet_format}</span>. {config.note}
        </div>
      )}
    </div>
  );
}
