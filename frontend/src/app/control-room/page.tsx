"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, AlertTriangle, ChevronDown, ChevronUp, History } from "lucide-react";
import { api } from "@/lib/api";
import type { Advisory, AllocationPlan, CredibilityCues, HighRiskNoReportAlert, Incident, IncidentUpdate, OverdueCheckinAlert, PriorityBreakdown, ResponseTeam, TeamRecommendation, ZoneRaw } from "@/lib/types";
import { useSimulation } from "@/context/SimulationContext";
import { useAutoPoll } from "@/hooks/useAutoPoll";
import { Badge, bandFromScore, toneFromBand } from "@/components/Badge";
import { VoiceAudioPlayer } from "@/components/VoiceAudioPlayer";
import { formatReportLanguageLabel } from "@/lib/citizenI18n";

function ControlRoomInner() {
  const searchParams = useSearchParams();
  const initialId = searchParams.get("incident");
  const { refreshTick, triggerRefresh } = useSimulation();

  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [zones, setZones] = useState<ZoneRaw[]>([]);
  const [teams, setTeams] = useState<ResponseTeam[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialId);
  const [detail, setDetail] = useState<{ incident: Incident; priority_breakdown: PriorityBreakdown; credibility_cues?: CredibilityCues } | null>(null);
  const [detailTimeline, setDetailTimeline] = useState<IncidentUpdate[]>([]);
  const [rec, setRec] = useState<TeamRecommendation | null>(null);
  const [chosenTeamId, setChosenTeamId] = useState<string>("");
  const [opNote, setOpNote] = useState<string>("");
  const [resNote, setResNote] = useState<string>("");
  const [showCompare, setShowCompare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [allocation, setAllocation] = useState<AllocationPlan | null>(null);
  const [planBusyId, setPlanBusyId] = useState<string | null>(null);
  const [advisories, setAdvisories] = useState<Advisory[]>([]);
  const [silentAlerts, setSilentAlerts] = useState<HighRiskNoReportAlert[]>([]);
  const [checkinAlerts, setCheckinAlerts] = useState<OverdueCheckinAlert[]>([]);
  const [checkinAckBusyId, setCheckinAckBusyId] = useState<string | null>(null);
  const [advTitle, setAdvTitle] = useState("");
  const [advMessage, setAdvMessage] = useState("");
  const [advZone, setAdvZone] = useState("all");
  const [advSeverity, setAdvSeverity] = useState("Warning");
  const [advBusy, setAdvBusy] = useState(false);
  const [queueType, setQueueType] = useState<"all" | "emergency" | "civic">("all");

  const loadList = useCallback(async () => {
    try {
      const [incs, zList, tList, alloc, dash, chkAlerts] = await Promise.all([
        api.listIncidents(),
        api.getZones(),
        api.getTeams(),
        api.getAllocation().catch(() => null),
        api.getDashboard(0, false).catch(() => null),
        api.listCheckinAlerts().catch(() => null),
      ]);
      setIncidents(incs);
      setZones(zList);
      setTeams(tList);
      setAllocation(alloc);
      setSilentAlerts(dash?.high_risk_no_reports || []);
      setCheckinAlerts(chkAlerts?.alerts || []);
      api.listAdvisories().then(setAdvisories).catch(() => {});
      setSelectedId((prev) => {
        if (prev && incs.some((i) => i.incident_id === prev)) return prev;
        if (initialId && incs.some((i) => i.incident_id === initialId)) return initialId;
        return incs[0]?.incident_id ?? null;
      });
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "Failed to load Control Room data." });
    }
  }, [initialId]);

  const approveFromPlan = useCallback(async (incidentId: string, teamId: string) => {
    setPlanBusyId(incidentId);
    setFeedback(null);
    try {
      await api.approveDispatch(incidentId, teamId, "Approved from recommended dispatch plan.");
      setFeedback({ type: "ok", msg: `Dispatched team to ${incidentId}.` });
      await loadList();
      triggerRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "Dispatch failed." });
    } finally {
      setPlanBusyId(null);
    }
  }, [loadList, triggerRefresh]);

  const publishAdvisory = useCallback(async () => {
    if (advTitle.trim().length < 3 || advMessage.trim().length < 3) {
      setFeedback({ type: "err", msg: "Advisory needs a title and message (min 3 chars)." });
      return;
    }
    setAdvBusy(true);
    setFeedback(null);
    try {
      await api.createAdvisory({ title: advTitle.trim(), message: advMessage.trim(), zone_id: advZone, severity: advSeverity });
      setAdvTitle("");
      setAdvMessage("");
      setFeedback({ type: "ok", msg: "Public advisory published to citizens." });
      const list = await api.listAdvisories();
      setAdvisories(list);
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "Failed to publish advisory." });
    } finally {
      setAdvBusy(false);
    }
  }, [advTitle, advMessage, advZone, advSeverity]);

  const retireAdvisory = useCallback(async (advisoryId: string) => {
    try {
      await api.deactivateAdvisory(advisoryId);
      setAdvisories((prev) => prev.filter((a) => a.advisory_id !== advisoryId));
    } catch {
      // non-fatal
    }
  }, []);

  const clearCheckinAlert = useCallback(async (incidentId: string) => {
    setCheckinAckBusyId(incidentId);
    setFeedback(null);
    try {
      await api.acknowledgeCheckinAlert(incidentId, "Acknowledged by duty officer in Control Room.");
      setCheckinAlerts((prev) => prev.filter((a) => a.incident_id !== incidentId));
      setFeedback({ type: "ok", msg: `Cleared overdue check-in alert for #${incidentId}.` });
      triggerRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "Failed to clear check-in alert." });
    } finally {
      setCheckinAckBusyId(null);
    }
  }, [triggerRefresh]);

  useEffect(() => {
    loadList();
  }, [loadList, refreshTick]);

  const loadSelectedDetail = useCallback(async () => {
    if (!selectedId) return;
    try {
      const [det, recRes, tlRes] = await Promise.all([
        api.getIncident(selectedId),
        api.getRecommendations(selectedId),
        api.getTimeline(selectedId).catch(() => []),
      ]);
      setDetail({
        incident: det.incident,
        priority_breakdown: det.priority_breakdown,
        credibility_cues: det.credibility_cues,
      });
      setDetailTimeline(tlRes);
      setRec(recRes);
      setChosenTeamId((prev) => {
        if (prev && recRes.alternatives?.some((a) => a.team.team_id === prev)) return prev;
        return recRes.recommended_team ? recRes.recommended_team.team_id : "";
      });
    } catch {
      setDetail(null);
      setDetailTimeline([]);
    }
  }, [selectedId]);

  useEffect(() => {
    void loadSelectedDetail();
  }, [loadSelectedDetail, refreshTick]);

  useAutoPoll(
    useCallback(async () => {
      await loadList();
      if (selectedId) await loadSelectedDetail();
    }, [loadList, loadSelectedDetail, selectedId]),
    true,
    4000
  );

  const zoneNameById = new Map(zones.map((z) => [z.zone_id, z.zone_name]));
  const teamNameById = new Map(teams.map((t) => [t.team_id, t.team_name]));

  const runAction = async (fn: () => Promise<void>, okMessage: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await fn();
      setFeedback({ type: "ok", msg: okMessage });
      triggerRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "Operation failed" });
    } finally {
      setBusy(false);
    }
  };

  const critCount = incidents.filter((i) => i.priority_score >= 75 && i.status !== "Resolved").length;
  const availableTeams = teams.filter((t) => t.status === "Available");
  const emergencyCount = incidents.filter((i) => (i.request_type || "emergency") === "emergency").length;
  const civicCount = incidents.filter((i) => i.request_type === "civic").length;
  const visibleIncidents =
    queueType === "all"
      ? incidents
      : incidents.filter((i) => (i.request_type || "emergency") === queueType);

  return (
    <div className="space-y-4">
      <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.09em] text-[var(--accent)]">
            Incident Triage & Tactical Dispatch
          </div>
          <h1 className="text-[19px] font-bold text-[var(--text-primary)] mt-0.5">Response Control Room</h1>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Human-in-the-loop dispatch workspace. Operators hold sole authority over unit assignment.
          </p>
        </div>
        <Badge tone={critCount > 0 ? "critical" : "low"}>{critCount} Critical</Badge>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-[10px] border text-[12px] flex items-center gap-2 ${
            feedback.type === "ok"
              ? "bg-[#E8F5EE] border-[#A5D9BE] text-[#0E683E] dark:bg-[#15965B]/18 dark:border-[#15965B]/45 dark:text-[#5FD397]"
              : "bg-[#FEF2F2] border-[#E7A9A4] text-[#991B1B] dark:bg-[#C93B32]/18 dark:border-[#C93B32]/45 dark:text-[#F29B95]"
          }`}
        >
          {feedback.type === "ok" ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
          <span>{feedback.msg}</span>
        </div>
      )}

      {allocation && allocation.open_incident_count > 0 && (
        <div style={{ boxShadow: "var(--card-shadow)" }} className="p-4 rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-[4px] border-l-[#15965B] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.09em] text-[var(--accent)]">
                Recommended Dispatch Plan
              </div>
              <p className="text-[11.5px] text-[var(--text-secondary)]">
                Optimized across {allocation.open_incident_count} open incident(s) and {allocation.available_team_count} available team(s) by priority, specialty &amp; proximity. You approve each dispatch.
              </p>
            </div>
            <Badge tone={allocation.unassigned.length > 0 ? "high" : "low"}>
              {allocation.assigned_count} matched · {allocation.unassigned.length} unassigned
            </Badge>
          </div>
          <div className="space-y-1.5">
            {allocation.plan.map((p, idx) => (
              <div key={p.incident_id} className="flex flex-wrap items-center gap-2 p-2 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px]">
                <span className="w-5 text-center font-bold text-[var(--text-muted)]">{idx + 1}</span>
                <Badge tone={toneFromBand(p.priority_band)}>{Math.round(p.priority_score)}</Badge>
                <span className="font-mono text-[11px] text-[var(--text-primary)]">{p.incident_id}</span>
                <span className="text-[var(--text-secondary)]">{p.ai_category}</span>
                <span className="text-[var(--text-muted)]">→</span>
                <span className="font-semibold text-[var(--text-primary)]">{p.recommended_team.team_name}</span>
                <span className="text-[var(--text-muted)] hidden sm:inline">({p.reason})</span>
                <button
                  type="button"
                  onClick={() => void approveFromPlan(p.incident_id, p.recommended_team.team_id)}
                  disabled={planBusyId === p.incident_id}
                  className="ml-auto px-2.5 py-1 rounded-[4px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] font-bold text-[11px] disabled:opacity-50 cursor-pointer"
                >
                  {planBusyId === p.incident_id ? "Dispatching…" : "Approve & Dispatch"}
                </button>
              </div>
            ))}
            {allocation.unassigned.map((u) => (
              <div key={u.incident_id} className="flex flex-wrap items-center gap-2 p-2 rounded-[4px] bg-[#D9635C]/10 border border-[#D9635C]/30 text-[12px]">
                <span className="font-mono text-[11px] text-[var(--text-primary)]">{u.incident_id}</span>
                <span className="text-[var(--text-secondary)]">{u.ai_category}</span>
                <span className="ml-auto text-[#9E2F2A] dark:text-[#EFC3BE] font-semibold text-[11px]">{u.reason}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {checkinAlerts.length > 0 && (
        <div className="p-3.5 rounded-[4px] bg-[#FEF2F2] dark:bg-[#D9635C]/10 border border-[#DCA8A3] dark:border-[#D9635C]/40 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.08em] text-[#991B1B] dark:text-[#E58A84]">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Responder Safety Check-In Overdue</span>
            </div>
            <Badge tone="critical">Officer Acknowledgement Required</Badge>
          </div>
          <div className="space-y-2">
            {checkinAlerts.map((ca) => (
              <div
                key={ca.incident_id}
                className="p-2.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-[12px]"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[var(--text-primary)]">{ca.team_name}</span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">#{ca.incident_id}</span>
                    <Badge tone="critical">{ca.minutes_overdue} min overdue</Badge>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {ca.zone_name} · Interval: {ca.interval_minutes} min
                    </span>
                  </div>
                  <div className="text-[11.5px] text-[var(--text-secondary)]">
                    {ca.message} Manual check-in only — no automatic rescue dispatch or continuous GPS tracking.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={checkinAckBusyId === ca.incident_id}
                  onClick={() => void clearCheckinAlert(ca.incident_id)}
                  className="px-2.5 py-1.5 rounded-[4px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11px] font-bold disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {checkinAckBusyId === ca.incident_id ? "Clearing…" : "Acknowledge / Clear Alert"}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {silentAlerts.length > 0 && (
        <div className="p-3.5 rounded-[4px] bg-[#FFFBEB] dark:bg-[#C08A2E]/10 border border-[#D8BB6A] dark:border-[#C08A2E]/40 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.08em] text-[#92400E] dark:text-[#C08A2E]">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>High-Risk Silent-Zone Alert (0 Citizen Reports)</span>
            </div>
            <Badge tone="high">Officer Review Required</Badge>
          </div>
          <div className="space-y-2">
            {silentAlerts.map((sa) => (
              <div
                key={sa.zone_id}
                className="p-2.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-[12px]"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[var(--text-primary)]">{sa.zone_name}</span>
                    <Badge tone={toneFromBand(sa.risk_level)}>{sa.risk_level} ({sa.risk_score}/100)</Badge>
                    {sa.rainfall_mm != null && (
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        24h Forecast: <b>{sa.rainfall_mm} mm</b>
                      </span>
                    )}
                    <span className="text-[11px] font-semibold text-[#92400E] dark:text-[#C08A2E]">
                      · 0 active citizen reports
                    </span>
                  </div>
                  {sa.reasons && sa.reasons.length > 0 && (
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Drivers: {sa.reasons.slice(0, 2).join(" · ")}
                    </div>
                  )}
                  <div className="text-[11.5px] text-[var(--text-secondary)]">{sa.suggested_action}</div>
                </div>
                <Link
                  href={`/preparedness?zone=${encodeURIComponent(sa.zone_id)}`}
                  className="px-2.5 py-1.5 rounded-[4px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11px] font-bold shrink-0"
                >
                  Review Preparedness →
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2.5">
        <div className="text-[10px] font-bold uppercase tracking-[0.09em] text-[var(--accent)]">
          Public Advisory Broadcast
        </div>
        <p className="text-[11px] text-[var(--text-secondary)]">
          Issue an official advisory shown to citizens on their dashboard. (In production this also drives a CAP/cell-broadcast channel — see DEPLOYMENT.md.)
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <select
            value={advSeverity}
            onChange={(e) => setAdvSeverity(e.target.value)}
            className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)]"
            aria-label="Advisory severity"
          >
            <option value="Emergency">Emergency</option>
            <option value="Warning">Warning</option>
            <option value="Advisory">Advisory</option>
          </select>
          <select
            value={advZone}
            onChange={(e) => setAdvZone(e.target.value)}
            className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] sm:col-span-1"
            aria-label="Advisory zone"
          >
            <option value="all">All zones</option>
            {zones.map((z) => (
              <option key={z.zone_id} value={z.zone_id}>{z.zone_name}</option>
            ))}
          </select>
          <input
            value={advTitle}
            onChange={(e) => setAdvTitle(e.target.value)}
            placeholder="Advisory title (e.g. Evacuate low-lying lanes)"
            className="px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] sm:col-span-2"
          />
        </div>
        <textarea
          value={advMessage}
          onChange={(e) => setAdvMessage(e.target.value)}
          placeholder="Message to citizens — safe actions, routes, hazards to avoid…"
          rows={2}
          className="w-full px-2 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)]"
        />
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => void publishAdvisory()}
            disabled={advBusy}
            className="px-3 py-1.5 rounded-[4px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] font-bold text-[12px] disabled:opacity-50 cursor-pointer"
          >
            {advBusy ? "Publishing…" : "Publish Advisory"}
          </button>
          <span className="text-[11px] text-[var(--text-muted)]">{advisories.length} active</span>
        </div>
        {advisories.length > 0 && (
          <div className="space-y-1 pt-1 border-t border-[var(--border-hairline)]">
            {advisories.map((a) => (
              <div key={a.advisory_id} className="flex items-center gap-2 text-[11.5px]">
                <Badge tone={a.severity === "Emergency" ? "critical" : a.severity === "Warning" ? "high" : "accent"}>{a.severity}</Badge>
                <span className="text-[var(--text-primary)] font-semibold truncate">{a.title}</span>
                <span className="text-[var(--text-muted)] shrink-0">{a.zone_id === "all" ? "All" : a.zone_id}</span>
                <button
                  type="button"
                  onClick={() => void retireAdvisory(a.advisory_id)}
                  className="ml-auto text-[11px] text-[var(--text-muted)] hover:text-[#9E2F2A] dark:text-[#E58A84] cursor-pointer shrink-0"
                >
                  Retire
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {incidents.length === 0 ? (
        <div className="p-6 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[13px] text-[var(--text-secondary)]">
          No incidents currently in the system.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Left: Incident Queue */}
          <div className="xl:col-span-3 space-y-2">
            <div className="flex items-baseline justify-between border-b border-[var(--border-hairline)] pb-1.5">
              <h2 className="text-[13px] font-bold text-[var(--text-primary)]">Incident Queues</h2>
              <span className="text-[11px] text-[var(--text-muted)]">{visibleIncidents.length} shown</span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {([
                { id: "all", label: "All", count: incidents.length },
                { id: "emergency", label: "Emergency", count: emergencyCount },
                { id: "civic", label: "Civic", count: civicCount },
              ] as const).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setQueueType(tab.id)}
                  className={`px-1.5 py-1 rounded-[4px] border text-[10.5px] font-semibold cursor-pointer ${
                    queueType === tab.id
                      ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                      : "bg-[var(--bg-panel)] text-[var(--text-secondary)] border-[var(--border-hairline)]"
                  }`}
                >
                  {tab.label} {tab.count}
                </button>
              ))}
            </div>
            <div className="space-y-2">
              {visibleIncidents.map((item) => {
                const band = bandFromScore(item.priority_score);
                const isSel = item.incident_id === selectedId;
                const borderLeft =
                  band === "Critical"
                    ? "border-l-[#C93B32]"
                    : band === "High"
                    ? "border-l-[#D97706]"
                    : band === "Moderate"
                    ? "border-l-[#F5C928]"
                    : "border-l-[#15965B]";
                return (
                  <button
                    key={item.incident_id}
                    type="button"
                    onClick={() => {
                      setSelectedId(item.incident_id);
                      setFeedback(null);
                    }}
                    className={`w-full text-left p-2.5 rounded-[4px] border border-l-[3px] ${borderLeft} transition-colors ${
                      isSel
                        ? "bg-[var(--bg-elevated)] border-[var(--accent)]"
                        : "bg-[var(--bg-panel)] border-[var(--border-hairline)] hover:border-[var(--border-active)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-bold text-[var(--text-muted)]">#{item.incident_id}</span>
                      <div className="flex items-center gap-1">
                        {Boolean(
                          item.immediate_hazard ||
                            item.stranded ||
                            item.unable_to_evacuate ||
                            item.vulnerable_flag ||
                            item.ai_urgency === "Critical" ||
                            item.reported_urgency === "Critical"
                        ) && <Badge tone="critical">Life Safety</Badge>}
                        <Badge tone={toneFromBand(band)}>{Math.round(item.priority_score)}/100</Badge>
                      </div>
                    </div>
                    <div className="text-[12.5px] font-semibold text-[var(--text-primary)] mt-1">
                      {item.ai_category || item.reported_category}
                    </div>
                    <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--text-secondary)] mt-1">
                      <span className="truncate">{zoneNameById.get(item.zone_id) || item.zone_id}</span>
                      <span className="inline-flex items-center gap-1 shrink-0">
                        {item.request_type === "civic" && <Badge tone="blue">Civic</Badge>}
                        <span className="font-semibold">{item.status}</span>
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Center: Incident Details & Priority Breakdown */}
          <div className="xl:col-span-5 space-y-3">
            {detail && (
              <>
                <div className="flex items-baseline justify-between border-b border-[var(--border-hairline)] pb-1.5">
                  <h2 className="text-[13px] font-bold text-[var(--text-primary)]">
                    Priority Case #{detail.incident.incident_id}
                  </h2>
                  <span className="inline-flex items-center gap-1">
                    {detail.incident.request_type === "civic" && <Badge tone="blue">Civic restoration</Badge>}
                    <Badge tone="accent">{detail.incident.status}</Badge>
                  </span>
                </div>

                <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[15px] font-bold text-[var(--text-primary)]">
                        {detail.incident.ai_category || detail.incident.reported_category}
                      </div>
                      <div className="text-[12px] text-[var(--text-secondary)]">
                        {zoneNameById.get(detail.incident.zone_id) || detail.incident.zone_id} &mdash;{" "}
                        {detail.incident.location_text || "N/A"}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[22px] font-bold text-[var(--text-primary)] leading-none">
                        {Math.round(detail.incident.priority_score)}
                        <span className="text-[12px] font-normal text-[var(--text-muted)]">/100</span>
                      </div>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] leading-relaxed space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <span className="uppercase font-bold text-[var(--text-muted)]">Citizen Report</span>
                      <span className="px-1.5 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[var(--accent)] font-semibold">
                        Language: {formatReportLanguageLabel(detail.incident.report_language)}
                      </span>
                    </div>
                    {detail.incident.description ? (
                      <div>&ldquo;{detail.incident.description}&rdquo;</div>
                    ) : (
                      <div className="italic text-[var(--text-muted)]">
                        Voice-only report (no typed description)
                      </div>
                    )}
                  </div>

                  {detail.incident.voice_audio_path && (
                    <VoiceAudioPlayer
                      incidentId={detail.incident.incident_id}
                      durationSec={detail.incident.voice_duration_sec}
                      transcript={detail.incident.voice_transcript}
                      transcriptStatus={detail.incident.voice_transcript_status}
                      transcriptConfidence={detail.incident.voice_transcript_confidence}
                    />
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px] text-[var(--text-secondary)]">
                    <div>
                      Affected: <b className="text-[var(--text-primary)]">{detail.incident.people_affected}</b>
                    </div>
                    {detail.incident.reported_urgency && (
                      <div>
                        Citizen-reported:{" "}
                        <b
                          className="text-[var(--text-primary)]"
                          title="Urgency the reporter selected. Informs review; does not set the priority score."
                        >
                          {detail.incident.reported_urgency}
                        </b>
                      </div>
                    )}
                    <div>
                      Vulnerable:{" "}
                      <b className="text-[var(--text-primary)]">
                        {detail.incident.vulnerable_flag ? detail.incident.vulnerable_group : "None"}
                      </b>
                    </div>
                    <div>
                      Stranded: <b className="text-[var(--text-primary)]">{detail.incident.stranded ? "Yes" : "No"}</b>
                    </div>
                    <div>
                      Hazard: <b className="text-[var(--text-primary)]">{detail.incident.immediate_hazard ? "Yes" : "No"}</b>
                    </div>
                    <div>
                      Triage:{" "}
                      <Badge tone={detail.incident.triage_mode === "groq" ? "low" : "blue"}>
                        {detail.incident.triage_mode === "groq" ? "Automated" : "Rule-Based Fallback"}
                      </Badge>
                    </div>
                  </div>

                  <div className="text-[11.5px] text-[var(--text-secondary)] pt-2 border-t border-[var(--border-hairline)] space-y-0.5">
                    <div>
                      <b className="text-[var(--accent)] uppercase text-[10.5px]">INCIDENT SUMMARY:</b>{" "}
                      {detail.incident.ai_rationale}
                    </div>
                    <div className="text-[10.5px] text-[var(--text-muted)]">
                      Automated triage suggestion — officer review required.
                    </div>
                  </div>
                </div>

                {detail.credibility_cues && (
                  <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[12px] font-bold text-[var(--text-primary)]">
                        Verification Cues (Advisory)
                      </div>
                      <Badge tone={detail.credibility_cues.immediate_life_safety ? "critical" : "moderate"}>
                        {detail.credibility_cues.review_label}
                      </Badge>
                    </div>

                    {detail.credibility_cues.immediate_life_safety && (
                      <div className="p-2 rounded-[4px] bg-[#FEF2F2] dark:bg-[#D9635C]/15 border border-[#DCA8A3] dark:border-[#D9635C]/40 text-[11.5px] text-[#991B1B] dark:text-[#EFC3BE] font-semibold">
                        Immediate danger to a person reported — escalated for immediate officer review regardless of forecast or duplicate signals.
                      </div>
                    )}

                    <ul className="space-y-1 text-[11.5px] text-[var(--text-secondary)] list-disc pl-4">
                      {detail.credibility_cues.signals.map((sig, i) => (
                        <li key={i}>{sig}</li>
                      ))}
                    </ul>

                    <div className="text-[10.5px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-hairline)]">
                      {detail.credibility_cues.authority_note}
                    </div>
                  </div>
                )}

                <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2">
                  <div className="text-[12px] font-bold text-[var(--text-primary)]">
                    Priority Score Breakdown (Vulnerability-First)
                  </div>
                  <table className="w-full text-[11.5px]">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)] text-left">
                        <th className="py-1.5 font-semibold">Factor</th>
                        <th className="py-1.5 font-semibold text-right">Raw</th>
                        <th className="py-1.5 font-semibold text-right">Contribution</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)] text-[var(--text-primary)]">
                      {[
                        ["Severity (S, 30%)", detail.priority_breakdown.factors.severity],
                        ["Stranded / Trapped (T, 25%)", detail.priority_breakdown.factors.stranded],
                        ["Vulnerability (V, 25%)", detail.priority_breakdown.factors.vulnerability],
                        ["People Count (N, 10%)", detail.priority_breakdown.factors.people_affected],
                        ["Immediate Hazard (H, 10%)", detail.priority_breakdown.factors.hazard],
                      ].map(([label, f]) => {
                        const factor = f as { score: number; contribution: number };
                        return (
                          <tr key={label as string}>
                            <td className="py-1.5">{label as string}</td>
                            <td className="py-1.5 text-right">{factor.score}</td>
                            <td className="py-1.5 text-right font-bold text-[var(--accent)]">{factor.contribution}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {/* Right: Team Recommendation & Human Approval */}
          <div className="xl:col-span-4 space-y-3">
            <div className="flex items-baseline justify-between border-b border-[var(--border-hairline)] pb-1.5">
              <h2 className="text-[13px] font-bold text-[var(--text-primary)]">Tactical Dispatch & Authorization</h2>
              <span className="text-[11px] text-[var(--text-muted)]">Operator sign-off required</span>
            </div>

            <div className="p-2.5 rounded-[4px] bg-[#FEF2F2] dark:bg-[#D9635C]/10 border border-[#DCA8A3] dark:border-[#D9635C]/35 text-[11px] text-[#991B1B] dark:text-[#EFC3BE]">
              <b>MANUAL OPERATOR DISPATCH MANDATORY</b> &mdash; Autonomous deployment is disabled. Team locations are illustrative demo data.
            </div>

            {rec?.recommended_team ? (
              <div style={{ boxShadow: "var(--card-shadow)" }} className="p-3.5 rounded-[10px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-[4px] border-l-[#15965B] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--accent)]">
                    AI Recommended Unit
                  </span>
                  <Badge tone="accent">{rec.match_score?.toFixed(1)}/100 Match</Badge>
                </div>
                <div className="text-[14px] font-bold text-[var(--text-primary)]">{rec.recommended_team.team_name}</div>
                <div className="text-[11.5px] text-[var(--text-secondary)]">
                  {rec.recommended_team.specialty} &middot; Base:{" "}
                  {zoneNameById.get(rec.recommended_team.base_zone) || rec.recommended_team.base_zone} &middot;{" "}
                  {rec.distance_desc}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">{rec.match_reason}</div>

                {rec.alternatives.length > 0 && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => setShowCompare((s) => !s)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent)] hover:underline"
                    >
                      {showCompare ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      Compare All Available Units ({rec.alternatives.length + 1})
                    </button>
                    {showCompare && (
                      <div className="mt-2 space-y-1 text-[11px]">
                        {[
                          {
                            id: rec.recommended_team.team_id,
                            name: rec.recommended_team.team_name,
                            dist: rec.distance_desc || "",
                            score: rec.match_score || 0,
                          },
                          ...rec.alternatives.map((a) => ({
                            id: a.team.team_id,
                            name: a.team.team_name,
                            dist: a.distance_desc,
                            score: a.match_score,
                          })),
                        ].map((u) => (
                          <div
                            key={u.id}
                            className="flex justify-between px-2 py-1 rounded-[3px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]"
                          >
                            <span className="text-[var(--text-primary)]">{u.name}</span>
                            <span className="text-[var(--text-secondary)]">
                              {u.dist} &middot; <b className="text-[var(--accent)]">{u.score.toFixed(1)}</b>
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-3 rounded-[4px] bg-[#D08A4A]/15 border border-[#D08A4A]/40 text-[12px] text-[#8A4A12] dark:text-[#D08A4A]">
                {rec?.match_reason || "No available units."}
              </div>
            )}

            {detail && (
              <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-3">
                {/* Operational Workflow Stepper */}
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                    Operational Workflow Stepper
                  </div>
                  <div className="grid grid-cols-7 gap-1 text-center">
                    {["Triaged", "In Review", "Team Assigned", "Acknowledged", "En Route", "In Progress", "Resolved"].map((step, idx) => {
                      const order = ["New", "Triaged", "In Review", "Team Assigned", "Acknowledged", "En Route", "In Progress", "Resolved"];
                      const curIdx = order.indexOf(detail.incident.status);
                      const stepIdx = idx + 1;
                      const done = curIdx > stepIdx;
                      const current = curIdx === stepIdx;
                      const shortLabel =
                        step === "Team Assigned"
                          ? "Assigned"
                          : step === "Acknowledged"
                          ? "Ack"
                          : step === "In Progress"
                          ? "On Scene"
                          : step;
                      return (
                        <div key={step} className="flex flex-col items-center gap-1">
                          <div
                            className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold border ${
                              current
                                ? "bg-[#F5C928] border-[#123D2B] text-[#111A17]"
                                : done
                                ? "bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-fg)]"
                                : "bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-muted)]"
                            }`}
                          >
                            {done ? "✓" : stepIdx}
                          </div>
                          <span
                            className={`text-[9px] leading-tight ${
                              current ? "text-[var(--text-primary)] font-bold" : done ? "text-[var(--accent)]" : "text-[var(--text-muted)]"
                            }`}
                          >
                            {shortLabel}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
                {(detail.incident.status === "Triaged" || detail.incident.status === "In Review") && (
                  <>
                    {detail.incident.status === "Triaged" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            () =>
                              api
                                .updateStatus(
                                  detail.incident.incident_id,
                                  "In Review",
                                  "Operator took ownership for dispatch review."
                                )
                                .then(() => undefined),
                            "Incident marked In Review."
                          )
                        }
                        className="w-full py-1.5 rounded-[6px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-card-hover)] border border-[var(--border-active)] text-[12px] font-semibold text-[var(--text-primary)] transition-colors cursor-pointer"
                      >
                        Mark &lsquo;In Review&rsquo; (Operator Acknowledged)
                      </button>
                    )}

                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                        Select Response Unit to Dispatch
                      </label>
                      <select
                        value={chosenTeamId}
                        onChange={(e) => setChosenTeamId(e.target.value)}
                        disabled={availableTeams.length === 0}
                        className="w-full px-2.5 py-2 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                      >
                        {availableTeams.length === 0 ? (
                          <option value="">No teams available</option>
                        ) : (
                          availableTeams.map((t) => (
                            <option key={t.team_id} value={t.team_id}>
                              {t.team_name} ({t.specialty}) — {zoneNameById.get(t.base_zone) || t.base_zone}
                            </option>
                          ))
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                        Duty Chief Dispatch Directive
                      </label>
                      <input
                        type="text"
                        value={opNote}
                        onChange={(e) => setOpNote(e.target.value)}
                        placeholder="e.g. Deploy with inflatable boat and medical kit"
                        className="w-full px-2.5 py-2 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                      />
                    </div>

                    <button
                      type="button"
                      disabled={busy || !chosenTeamId}
                      onClick={() =>
                        runAction(
                          () =>
                            api
                              .approveDispatch(detail.incident.incident_id, chosenTeamId, opNote || undefined)
                              .then(() => {
                                setOpNote("");
                              }),
                          "Operator approved dispatch. Team assigned."
                        )
                      }
                      className="w-full py-2.5 rounded-[4px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] font-bold text-[12.5px] uppercase tracking-wider transition-colors disabled:opacity-50"
                    >
                      Authorize & Dispatch Team
                    </button>
                  </>
                )}

                {(detail.incident.status === "Team Assigned" ||
                  detail.incident.status === "Acknowledged" ||
                  detail.incident.status === "En Route") && (
                  <div className="space-y-2.5">
                    <div className="p-2.5 rounded-[6px] bg-[var(--accent)]/10 border border-[var(--accent)]/35 text-[12px] text-[var(--text-primary)] space-y-1">
                      <div>
                        Assigned Unit:{" "}
                        <b>
                          {teamNameById.get(detail.incident.assigned_team_id || "") ||
                            detail.incident.assigned_team_id}
                        </b>{" "}
                        &middot; Stage: <b>{detail.incident.status}</b>
                      </div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)] flex flex-wrap gap-x-3 gap-y-0.5">
                        {detail.incident.acknowledged_at && (
                          <span>Ack: {detail.incident.acknowledged_at.slice(11, 16)} UTC</span>
                        )}
                        {detail.incident.en_route_at && (
                          <span>En Route: {detail.incident.en_route_at.slice(11, 16)} UTC</span>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            () =>
                              api
                                .updateStatus(
                                  detail.incident.incident_id,
                                  "In Progress",
                                  "Team on-site and rescue operation underway."
                                )
                                .then(() => undefined),
                            "Incident marked In Progress."
                          )
                        }
                        className="py-2 rounded-[4px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] font-bold text-[12px] cursor-pointer"
                      >
                        Mark &lsquo;In Progress&rsquo;
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            () =>
                              api
                                .updateStatus(
                                  detail.incident.incident_id,
                                  "In Review",
                                  "Assignment revoked by operator for reassignment."
                                )
                                .then(() => undefined),
                            "Assignment revoked; unit returned to Available."
                          )
                        }
                        className="py-2 rounded-[6px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-card-hover)] border border-[var(--border-active)] text-[12px] font-semibold text-[var(--text-primary)] cursor-pointer"
                      >
                        Revoke / Re-assign
                      </button>
                    </div>
                  </div>
                )}

                {detail.incident.status === "In Progress" && (
                  <div className="space-y-2.5">
                    <div className="p-2.5 rounded-[6px] bg-[#FEF9E2] dark:bg-[#F5C928]/15 border border-[#EED46D] dark:border-[#F5C928]/40 text-[12px] text-[#7A5B00] dark:text-[#F5D65C] space-y-0.5">
                      <div>
                        Unit{" "}
                        <b>
                          {teamNameById.get(detail.incident.assigned_team_id || "") ||
                            detail.incident.assigned_team_id}
                        </b>{" "}
                        is On Scene (In Progress).
                      </div>
                      {detail.incident.on_scene_at && (
                        <div className="text-[11px] font-mono">
                          Arrived On Scene: {detail.incident.on_scene_at.slice(11, 16)} UTC
                        </div>
                      )}
                    </div>
                    <input
                      type="text"
                      value={resNote}
                      onChange={(e) => setResNote(e.target.value)}
                      placeholder="Resolution note (e.g. All 3 residents evacuated)"
                      className="w-full px-2.5 py-2 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        runAction(
                          () =>
                            api
                              .updateStatus(
                                detail.incident.incident_id,
                                "Resolved",
                                resNote || "Incident successfully resolved."
                              )
                              .then(() => setResNote("")),
                          "Incident marked Resolved; unit released."
                        )
                      }
                      className="w-full py-2.5 rounded-[8px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] font-bold text-[12.5px] uppercase tracking-wider cursor-pointer"
                    >
                      Mark Incident Resolved
                    </button>
                  </div>
                )}

                {detail.incident.status === "Resolved" && (
                  <div className="p-2.5 rounded-[6px] bg-[#E8F5EE] dark:bg-[#15965B]/15 border border-[#A5D9BE] dark:border-[#15965B]/40 text-[12px] text-[#0E683E] dark:text-[#5FD397] space-y-1">
                    <div>
                      Incident is Resolved. Assigned response unit has been released back to Available duty.
                    </div>
                    {detail.incident.resolution_note && (
                      <div className="text-[11.5px]">
                        <b>Resolution Note:</b> {detail.incident.resolution_note}
                      </div>
                    )}
                  </div>
                )}

                {detailTimeline.length > 0 && (
                  <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5">
                    <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Live Field Updates &amp; Mission Feed ({detailTimeline.length})
                    </div>
                    <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                      {detailTimeline
                        .slice()
                        .reverse()
                        .slice(0, 6)
                        .map((u) => {
                          const isField = u.update_type === "field_note";
                          return (
                            <div
                              key={u.update_id}
                              className={`p-2 rounded-[6px] border text-[11.5px] ${
                                isField
                                  ? "bg-[#E8F1E7]/70 dark:bg-[#15965B]/12 border-[#B6D2B2] dark:border-[#15965B]/35"
                                  : "bg-[var(--bg-elevated)] border-[var(--border-hairline)]"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[var(--text-muted)]">
                                <span className="font-bold text-[var(--accent)]">
                                  {isField
                                    ? "FIELD UPDATE"
                                    : u.new_status === "In Progress"
                                    ? "ON SCENE"
                                    : u.new_status}
                                </span>
                                <span>{u.updated_at.slice(11, 19)} UTC</span>
                              </div>
                              <div className="text-[var(--text-primary)] mt-0.5">{u.note}</div>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                )}

                <Link
                  href={`/history?incident=${encodeURIComponent(detail.incident.incident_id)}`}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--accent)] text-[11.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                >
                  <History className="w-3.5 h-3.5" />
                  View Audit Timeline in Incident History
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function ControlRoomPage() {
  return (
    <Suspense fallback={<div className="p-6 text-[13px] text-[var(--text-secondary)]">Loading Response Control Room...</div>}>
      <ControlRoomInner />
    </Suspense>
  );
}
