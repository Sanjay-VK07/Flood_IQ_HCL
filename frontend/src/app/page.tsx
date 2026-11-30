"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, AlertTriangle, Shield, Clock, Activity, Siren, ShieldCheck, Layers } from "lucide-react";
import { api } from "@/lib/api";
import type { DashboardResponse } from "@/lib/types";
import { useSimulation } from "@/context/SimulationContext";
import { useAutoPoll } from "@/hooks/useAutoPoll";
import { Badge, bandFromScore, toneFromBand } from "@/components/Badge";
import { HyderabadMap } from "@/components/HyderabadMap";

export default function CommandCenterPage() {
  const { rainfallMm, useSimulation: isSim, refreshTick } = useSimulation();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    try {
      const res = await api.getDashboard(rainfallMm, isSim);
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Command Center.");
    }
  }, [rainfallMm, isSim]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard, refreshTick]);

  useAutoPoll(loadDashboard, true, 4000);

  if (error) {
    return (
      <div className="p-4 rounded-[4px] bg-[#D9635C]/15 border border-[#D9635C]/40 text-[#9E2F2A] dark:text-[#EFC3BE] text-[13px]">
        Failed to load Command Center from FastAPI backend ({error}). Ensure Uvicorn is running on port 8000.
      </div>
    );
  }

  if (!data) {
    return (
      <div className="p-8 text-center text-[13px] text-[var(--text-secondary)]">
        Loading HyQ Hyderabad Command Center...
      </div>
    );
  }

  const zoneNameById = new Map(data.zones.map((z) => [z.zone_id, z.zone_name]));
  const teamNameById = new Map(data.teams.map((t) => [t.team_id, t.team_name]));

  const elevatedZones = data.zones.filter((z) => z.risk_level === "High" || z.risk_level === "Critical");
  const openIncidents = data.incidents.filter((i) => i.status !== "Resolved");
  const criticalIncidents = openIncidents.filter((i) => i.priority_score >= 75);
  const avgPriority =
    openIncidents.length > 0
      ? Math.round(openIncidents.reduce((s, i) => s + i.priority_score, 0) / openIncidents.length)
      : 0;
  const availTeams = data.teams.filter((t) => t.status === "Available");
  const assignedTeams = data.teams.filter((t) => t.status === "Assigned");

  return (
    <div className="space-y-4">
      {/* Live Forecast Unavailable Banner (never silently falls back to scenario/cached) */}
      {!isSim && data.weather.forecast_available === false && (
        <div className="p-3 rounded-[4px] bg-[#D9635C]/15 border border-[#D9635C]/40 text-[#9E2F2A] dark:text-[#EFC3BE] text-[12.5px] space-y-1">
          <div className="font-bold">
            Live forecast unavailable — {data.weather.forecast_error || "Provider unreachable."}
          </div>
          {data.weather.last_successful_update_at && (
            <div className="text-[11px]">
              Last successful fetch by HyQ: {data.weather.last_successful_update_at.slice(0, 19).replace("T", " ")} UTC
            </div>
          )}
        </div>
      )}

      {/* 4-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div style={{ boxShadow: "var(--card-shadow)" }} className="p-4 rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#D97706]" />
              Elevated-Risk Zones
            </span>
            <Badge tone={elevatedZones.length > 0 ? "high" : "low"}>
              {elevatedZones.length > 0 ? "High / Critical" : "Nominal"}
            </Badge>
          </div>
          <div className="mt-2 text-[24px] font-bold text-[var(--text-primary)] leading-tight">
            {elevatedZones.length}
            <span className="text-[13px] font-medium text-[var(--text-muted)]"> / {data.zones.length} pilot zones</span>
          </div>
          <div className="mt-1.5 text-[11px] text-[var(--text-muted)] truncate">
            {elevatedZones.length > 0
              ? elevatedZones.map((z) => z.zone_name).join(", ")
              : "All pilot sectors within nominal thresholds"}
          </div>
        </div>

        <div style={{ boxShadow: "var(--card-shadow)" }} className="p-4 rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-[var(--accent)]" />
              Active Incidents
            </span>
            <Badge tone="accent">{data.incidents.length - openIncidents.length} Resolved</Badge>
          </div>
          <div className="mt-2 text-[24px] font-bold text-[var(--text-primary)] leading-tight">
            {openIncidents.length}
          </div>
          <div className="mt-1.5 text-[11px] text-[var(--text-secondary)]">
            {openIncidents.length > 0 ? `Avg priority ${avgPriority}/100` : "Queue clear"}
          </div>
        </div>

        <div
          style={{ boxShadow: "var(--card-shadow)" }}
          className={`p-4 rounded-[12px] border ${
            criticalIncidents.length > 0
              ? "bg-[#FEF2F2] dark:bg-[#C93B32]/15 border-[#E7A9A4] dark:border-[#C93B32]/45"
              : "bg-[var(--bg-panel)] border-[var(--border-hairline)]"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
              <Siren className="w-3.5 h-3.5 text-[var(--critical)]" />
              Critical Incidents
            </span>
            <Badge tone={criticalIncidents.length > 0 ? "critical" : "low"}>
              {criticalIncidents.length > 0 ? "Action Urgent" : "Clear"}
            </Badge>
          </div>
          <div className="mt-2 text-[24px] font-bold text-[var(--text-primary)] leading-tight">
            {criticalIncidents.length}
          </div>
          <div className="mt-1.5 text-[11px] text-[var(--text-secondary)] truncate">
            {criticalIncidents.length > 0
              ? `Priority sector: ${zoneNameById.get(criticalIncidents[0].zone_id) || criticalIncidents[0].zone_id}`
              : "No immediate life-safety alerts"}
          </div>
        </div>

        <div style={{ boxShadow: "var(--card-shadow)" }} className="p-4 rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent)]" />
              Available Response Teams
            </span>
            <Badge tone={availTeams.length > 0 ? "low" : "critical"}>
              {availTeams.length} Standby
            </Badge>
          </div>
          <div className="mt-2 text-[24px] font-bold text-[var(--text-primary)] leading-tight">
            {availTeams.length}
            <span className="text-[13px] font-medium text-[var(--text-muted)]"> / {data.teams.length}</span>
          </div>
          <div className="mt-1.5 text-[11px] text-[var(--text-muted)]">
            {assignedTeams.length} deployed (illustrative demo data)
          </div>
        </div>
      </div>

      {/* Main 2-Column Operational Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Hyderabad Map */}
        <div className="xl:col-span-7 space-y-2">
          <div className="flex items-baseline justify-between border-b border-[var(--border-hairline)] pb-1.5">
            <h2 className="text-[14px] font-bold text-[var(--text-primary)]">Hyderabad Urban Catchment</h2>
            <span className="text-[11px] text-[var(--text-muted)]">
              {data.zones.length} Assessment Zones &middot;{" "}
              {isSim
                ? `Demo / What-if (${rainfallMm} mm)`
                : data.weather.forecast_available
                ? `${data.weather.source_label} · Fetched ${data.weather.fetched_at?.slice(0, 16).replace("T", " ")} UTC`
                : "Live forecast unavailable"}
            </span>
          </div>
          <HyderabadMap zones={data.zones} incidents={data.incidents} hotspots={data.hotspots || []} teams={data.teams} height={430} />
        </div>

        {/* Right: Priority Incident Queue */}
        <div className="xl:col-span-5 space-y-2">
          <div className="flex items-baseline justify-between border-b border-[var(--border-hairline)] pb-1.5">
            <h2 className="text-[14px] font-bold text-[var(--text-primary)]">Priority Incident Queue</h2>
            <span className="text-[11px] text-[var(--accent)] font-semibold">
              {openIncidents.length} Active &middot; Vulnerability First
            </span>
          </div>

          {openIncidents.length === 0 ? (
            <div className="p-4 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[12.5px] text-[var(--text-secondary)]">
              No open incidents in queue. All reported incidents are resolved.
            </div>
          ) : (
            <div className="space-y-2.5">
              {openIncidents.slice(0, 4).map((inc) => {
                const band = bandFromScore(inc.priority_score);
                const tone = toneFromBand(band);
                const borderLeft =
                  band === "Critical"
                    ? "border-l-[#C93B32]"
                    : band === "High"
                    ? "border-l-[#D97706]"
                    : band === "Moderate"
                    ? "border-l-[#F5C928]"
                    : "border-l-[#15965B]";
                const zoneLabel = zoneNameById.get(inc.zone_id) || inc.zone_id;
                const unitLabel = inc.assigned_team_id
                  ? teamNameById.get(inc.assigned_team_id) || inc.assigned_team_id
                  : "Unassigned";

                return (
                  <div
                    key={inc.incident_id}
                    style={{ boxShadow: "var(--card-shadow)" }}
                    className={`p-3.5 rounded-[10px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-[4px] ${borderLeft} space-y-2`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-bold text-[var(--text-muted)] tracking-wider">
                          #{inc.incident_id}
                        </span>
                        <Badge tone={tone}>{band}</Badge>
                        {inc.reporter_type === "seeded" && (
                          <Badge tone="moderate">Demo Data</Badge>
                        )}
                      </div>
                      <span className="text-[14px] font-bold text-[var(--text-primary)]">
                        {Math.round(inc.priority_score)}
                        <span className="text-[11px] font-normal text-[var(--text-muted)]">/100</span>
                      </span>
                    </div>

                    <div>
                      <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                        {inc.ai_category || inc.reported_category}
                      </div>
                      <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                        {zoneLabel} &mdash; {inc.location_text || "Location specified in report"}
                      </div>
                    </div>

                    {(Boolean(inc.vulnerable_flag) || Boolean(inc.stranded)) && (
                      <div className="flex items-center gap-1.5 px-2 py-1 rounded-[3px] bg-[#D9635C]/10 border border-[#D9635C]/30 text-[11px] text-[#9E2F2A] dark:text-[#EFC3BE]">
                        <AlertTriangle className="w-3.5 h-3.5 text-[#9E2F2A] dark:text-[#E58A84] shrink-0" />
                        <span>
                          {[
                            inc.stranded ? `${inc.people_affected} Stranded` : null,
                            inc.vulnerable_flag ? `Vulnerable: ${inc.vulnerable_group}` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-[var(--text-muted)]">
                      <span>
                        Status: <b className="text-[var(--text-secondary)]">{inc.status}</b> &middot; Unit:{" "}
                        <b className="text-[var(--text-secondary)]">{unitLabel}</b>
                      </span>
                      <Link
                        href={`/control-room?incident=${encodeURIComponent(inc.incident_id)}`}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] text-[11px] font-bold transition-colors ${
                          band === "Critical"
                            ? "bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                            : "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-active)] hover:border-[var(--accent)]"
                        }`}
                      >
                        Review & Dispatch
                        <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Operational Strip: Recent Activity + Response Teams */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 space-y-2">
          <div className="flex items-baseline justify-between border-b border-[var(--border-hairline)] pb-1.5">
            <h2 className="text-[13px] font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[var(--accent)]" /> Recent Incident Activity
            </h2>
            <span className="text-[11px] text-[var(--text-muted)]">Chronological SQLite audit log</span>
          </div>
          <div className="space-y-1.5">
            {data.recent_activity.slice(0, 4).map((ev) => (
              <div
                key={ev.update_id}
                style={{ boxShadow: "var(--card-shadow)" }}
                className="px-3.5 py-2.5 rounded-[10px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-[3px] border-l-[#15965B] text-[12px]"
              >
                <div className="text-[10.5px] font-semibold text-[var(--text-muted)]">
                  {ev.updated_at.slice(0, 19).replace("T", " ")} UTC &middot; {ev.incident_id}
                </div>
                <div className="text-[var(--text-primary)] font-medium mt-0.5">
                  <span className="text-[var(--accent)] font-bold">{ev.new_status}</span> &mdash; {ev.note}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border-hairline)] pb-1.5">
            <h2 className="text-[13px] font-bold text-[var(--text-primary)] flex items-center gap-1.5 whitespace-nowrap">
              <Shield className="w-3.5 h-3.5 text-[var(--accent)]" /> Response Team Availability
            </h2>
            <span className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">
              {data.teams.length} registered teams
            </span>
          </div>
          <div className="space-y-1.5">
            {data.teams.map((t) => (
              <div
                key={t.team_id}
                style={{ boxShadow: "var(--card-shadow)" }}
                className="px-3.5 py-2.5 rounded-[10px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] flex items-center justify-between gap-2"
              >
                <div>
                  <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">{t.team_name}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {t.specialty} &middot; Base: {zoneNameById.get(t.base_zone) || t.base_zone}
                  </div>
                </div>
                <Badge tone={t.status === "Available" ? "low" : "critical"}>{t.status}</Badge>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
