"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  Flame,
  RefreshCw,
  ShieldAlert,
  Waves,
  Wind,
} from "lucide-react";
import { api } from "@/lib/api";
import type { HazardGuidance, HazardKey, HazardsOverview } from "@/lib/types";
import { useSimulation } from "@/context/SimulationContext";
import { Badge, toneFromBand } from "@/components/Badge";
import { HazardMap } from "@/components/HazardMap";

const HAZARD_META: Record<
  HazardKey,
  { label: string; icon: React.ComponentType<{ className?: string }>; accent: string; focus: string }
> = {
  flood: {
    label: "Urban Flood",
    icon: Waves,
    accent: "#15965B",
    focus: "Rainfall + drainage + terrain exposure across the 5 pilot zones.",
  },
  heatwave: {
    label: "Heatwave",
    icon: Flame,
    accent: "#D97706",
    focus: "Heat index from live temperature and humidity, peak over the next 48 hours.",
  },
  earthquake: {
    label: "Earthquake",
    icon: Activity,
    accent: "#C93B32",
    focus: "USGS M2.5+ events in the last 7 days, distance-attenuated shaking per zone.",
  },
};

const LANGUAGES = [
  { id: "en", label: "English" },
  { id: "hi", label: "हिन्दी" },
  { id: "te", label: "తెలుగు" },
];

export default function HazardsPage() {
  const { rainfallMm, useSimulation: isSim, refreshTick } = useSimulation();
  const [data, setData] = useState<HazardsOverview | null>(null);
  const [active, setActive] = useState<HazardKey>("flood");
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [guidance, setGuidance] = useState<HazardGuidance | null>(null);
  const [language, setLanguage] = useState("en");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getHazards(rainfallMm, isSim, demo);
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load all-hazard assessment.");
    } finally {
      setLoading(false);
    }
  }, [rainfallMm, isSim, demo]);

  useEffect(() => {
    void load();
  }, [load, refreshTick]);

  useEffect(() => {
    let cancelled = false;
    api
      .getHazardGuidance(active, language)
      .then((g) => {
        if (!cancelled) setGuidance(g);
      })
      .catch(() => {
        if (!cancelled) setGuidance(null);
      });
    return () => {
      cancelled = true;
    };
  }, [active, language]);

  const activeSummary = data?.hazards[active];
  const points = useMemo(
    () =>
      (data?.zones || []).map((z) => ({
        id: z.zone_id,
        name: z.zone_name,
        latitude: z.latitude,
        longitude: z.longitude,
        score: z.hazards[active].score,
        level: z.hazards[active].level,
        detail: z.hazards[active].detail,
      })),
    [data, active]
  );

  if (error) {
    return (
      <div className="p-4 rounded-[4px] bg-[#D9635C]/15 border border-[#D9635C]/40 text-[#9E2F2A] dark:text-[#EFC3BE] text-[13px]">
        Failed to load All-Hazard Command ({error}). Ensure FastAPI is running.
      </div>
    );
  }

  if (!data) {
    return <div className="p-8 text-center text-[13px] text-[var(--text-secondary)]">Loading All-Hazard Command…</div>;
  }

  const counts = data.summary.counts;
  const quake = data.hazards.earthquake;
  const heat = data.hazards.heatwave;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.09em] text-[var(--accent)]">
            All-Hazard Command
          </div>
          <h1 className="text-[19px] font-bold text-[var(--text-primary)] mt-0.5">
            Flood · Heatwave · Earthquake
          </h1>
          <p className="text-[12px] text-[var(--text-secondary)] max-w-3xl">
            One decision surface for every hazard in the problem statement: live rainfall forecasts,
            live heat stress, and regional seismic activity merged into a per-zone exposure index —
            with the dominant hazard named for each zone.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setDemo((prev) => !prev)}
            className={`px-2.5 py-1.5 rounded-[4px] text-[11px] font-bold border transition-colors cursor-pointer ${
              demo
                ? "bg-[#D9635C]/15 text-[#9E2F2A] dark:text-[#E58A84] border-[#D9635C]/40"
                : "bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-hairline)] hover:border-[var(--accent)]"
            }`}
            title="Synthetic heat/seismic scenario for offline demonstrations. Never mixed into the live path."
          >
            {demo ? "Scenario Data: ON" : "Demo Scenario"}
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--accent)] text-[11px] font-semibold text-[var(--text-primary)] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      {demo && (
        <div className="p-2.5 rounded-[4px] bg-[#C08A2E]/10 border border-[#C08A2E]/40 text-[11.5px] text-[#92400E] dark:text-[#D8BB6A]">
          Scenario mode: heat and seismic values are synthetic and labelled as such. Flood values still come from
          the real forecast path. Switch off before quoting numbers to the jury.
        </div>
      )}

      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)]">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
            Dominant Hazard
          </div>
          <div className="text-[16px] font-bold text-[var(--text-primary)] mt-1">
            {data.summary.dominant_hazard_label}
          </div>
          <div className="text-[10.5px] text-[var(--text-muted)] mt-0.5">Most zones rank this highest</div>
        </div>
        <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)]">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
            High + Critical Zones
          </div>
          <div className="text-[16px] font-bold text-[#9E2F2A] dark:text-[#E58A84] mt-1">{counts.High + counts.Critical}</div>
          <div className="text-[10.5px] text-[var(--text-muted)] mt-0.5">
            {counts.Critical} critical · {counts.High} high
          </div>
        </div>
        <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)]">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
            Seismic Events (500 km / 7d)
          </div>
          <div className="text-[16px] font-bold text-[var(--text-primary)] mt-1">
            {quake.available ? quake.event_count ?? 0 : "—"}
          </div>
          <div className="text-[10.5px] text-[var(--text-muted)] mt-0.5">
            {quake.available
              ? quake.max_magnitude
                ? `Max M${quake.max_magnitude.toFixed(1)} · nearest ${quake.nearest_event_km} km`
                : "No M2.5+ event in range"
              : quake.reason || "Live feed unavailable"}
          </div>
        </div>
        <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)]">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
            Peak Heat Index (48h)
          </div>
          <div className="text-[16px] font-bold text-[var(--text-primary)] mt-1">
            {heat.available && heat.peak_heat_index_c != null ? `${heat.peak_heat_index_c} °C` : "—"}
          </div>
          <div className="text-[10.5px] text-[var(--text-muted)] mt-0.5">
            {data.demo_scenario
              ? "Scenario value — not live"
              : heat.available
              ? heat.peak_level || heat.source_label || "Live weather feed"
              : heat.reason || "Live feed unavailable"}
          </div>
        </div>
      </div>

      {/* Hazard tabs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {(Object.keys(HAZARD_META) as HazardKey[]).map((key) => {
          const meta = HAZARD_META[key];
          const Icon = meta.icon;
          const summary = data.hazards[key];
          const isActive = active === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setActive(key)}
              className={`text-left p-3 rounded-[4px] border transition-colors cursor-pointer ${
                isActive
                  ? "bg-[var(--bg-elevated)] border-[var(--accent)]"
                  : "bg-[var(--bg-panel)] border-[var(--border-hairline)] hover:border-[var(--border-active)]"
              }`}
              style={{ borderLeft: `3px solid ${meta.accent}` }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--text-primary)]">
                  <Icon className="w-4 h-4" />
                  {meta.label}
                </span>
                {summary.available ? (
                  <Badge tone={toneFromBand(summary.peak_level)}>{summary.peak_level || "Low"}</Badge>
                ) : (
                  <Badge tone="neutral">Unavailable</Badge>
                )}
              </div>
              <div className="text-[10.5px] text-[var(--text-muted)] mt-1">{meta.focus}</div>
              <div className="text-[10.5px] text-[var(--text-secondary)] mt-1.5">
                {summary.available ? (
                  <>
                    Peak exposure <b className="text-[var(--text-primary)]">{summary.peak_score?.toFixed(1)}/100</b>
                    {data.demo_scenario && key !== "flood" ? " · scenario data" : ""}
                    {summary.fetched_at ? ` · ${summary.fetched_at.slice(11, 16)} UTC` : ""}
                  </>
                ) : (
                  summary.reason || "No live data"
                )}
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Map */}
        <div className="xl:col-span-6 space-y-2">
          <div className="flex items-baseline justify-between border-b border-[var(--border-hairline)] pb-1.5">
            <h2 className="text-[14px] font-bold text-[var(--text-primary)]">
              {HAZARD_META[active].label} Exposure Map
            </h2>
            <span className="text-[11px] text-[var(--text-muted)]">
              {activeSummary?.source_label || "Live feed"} · {points.length} zones
            </span>
          </div>
          <HazardMap points={points} height={430} label={`${HAZARD_META[active].label} exposure`} />
          {activeSummary?.note && (
            <p className="text-[10.5px] text-[var(--text-muted)] leading-snug">{activeSummary.note}</p>
          )}
        </div>

        {/* Zone matrix + hazard specifics */}
        <div className="xl:col-span-6 space-y-3">
          <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] overflow-x-auto">
            <div className="flex items-baseline justify-between mb-2">
              <h2 className="text-[13px] font-bold text-[var(--text-primary)]">Per-Zone Hazard Matrix</h2>
              <span className="text-[10.5px] text-[var(--text-muted)]">Highest overall first</span>
            </div>
            <table className="w-full text-[11.5px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[10px] uppercase tracking-wider text-[var(--text-muted)] text-left">
                  <th className="py-1.5 pr-2">Zone</th>
                  <th className="py-1.5 pr-2">Flood</th>
                  <th className="py-1.5 pr-2">Heat</th>
                  <th className="py-1.5 pr-2">Quake</th>
                  <th className="py-1.5">Dominant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {data.zones.map((z) => (
                  <tr key={z.zone_id}>
                    <td className="py-1.5 pr-2 font-semibold text-[var(--text-primary)]">{z.zone_name}</td>
                    {(["flood", "heatwave", "earthquake"] as HazardKey[]).map((k) => (
                      <td key={k} className="py-1.5 pr-2">
                        {z.hazards[k].available ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className="w-1.5 h-1.5 rounded-full"
                              style={{
                                backgroundColor:
                                  z.hazards[k].level === "Critical"
                                    ? "#C93B32"
                                    : z.hazards[k].level === "High"
                                    ? "#D97706"
                                    : z.hazards[k].level === "Moderate"
                                    ? "#F5C928"
                                    : "#15965B",
                              }}
                            />
                            <span className="text-[var(--text-primary)]">{z.hazards[k].score.toFixed(0)}</span>
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    ))}
                    <td className="py-1.5">
                      <Badge tone={toneFromBand(z.overall.level)}>{z.overall.hazard_label}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-[10px] text-[var(--text-muted)] mt-2">
              Scores are relative exposure indices (0–100) per hazard, not physical forecasts. The dominant hazard
              is simply the highest-scoring hazard for that zone.
            </p>
          </div>

          {/* Hazard-specific detail */}
          {active === "earthquake" && (
            <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-[12.5px] font-bold text-[var(--text-primary)]">Recent Regional Seismicity</h3>
                <span className="text-[10.5px] text-[var(--text-muted)]">USGS · 500 km radius</span>
              </div>
              {quake.available ? (
                quake.events && quake.events.length > 0 ? (
                  <div className="space-y-1">
                    {quake.events.map((e) => (
                      <div key={e.event_id} className="flex items-center gap-2 text-[11.5px]">
                        <Badge tone={e.magnitude >= 5 ? "high" : "moderate"}>M{e.magnitude.toFixed(1)}</Badge>
                        <span className="text-[var(--text-primary)] truncate">{e.place || "Unknown location"}</span>
                        <span className="ml-auto text-[var(--text-muted)] shrink-0">{e.distance_km} km</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11.5px] text-[var(--text-secondary)]">
                    No M2.5+ earthquake within 500 km of Hyderabad in the last 7 days. Zone exposure stays at the
                    Low baseline.
                  </p>
                )
              ) : (
                <p className="text-[11.5px] text-[var(--text-secondary)]">{quake.reason}</p>
              )}
              {quake.aftershock && (
                <div className="p-2 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] text-[var(--text-secondary)]">
                  <b className="text-[var(--text-primary)]">Aftershock signal:</b>{" "}
                  {(quake.aftershock.likelihood * 100).toFixed(0)}% heuristic likelihood. {quake.aftershock.basis}
                </div>
              )}
            </div>
          )}

          {active === "heatwave" && (
            <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-[12.5px] font-bold text-[var(--text-primary)]">Heat Stress Detail</h3>
                <span className="text-[10.5px] text-[var(--text-muted)]">Rothfusz heat index</span>
              </div>
              <table className="w-full text-[11.5px]">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-[10px] uppercase tracking-wider text-[var(--text-muted)] text-left">
                    <th className="py-1.5 pr-2">Zone</th>
                    <th className="py-1.5 pr-2">Temp</th>
                    <th className="py-1.5 pr-2">Humidity</th>
                    <th className="py-1.5 pr-2">Heat index</th>
                    <th className="py-1.5 pr-2">Peak (48h)</th>
                    <th className="py-1.5">Level</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {data.zones.map((z) => {
                    const row = z.hazards.heatwave;
                    const m = row.metrics;
                    const num = (v: number | null | undefined, suffix = "") =>
                      v != null ? `${v.toFixed(1)}${suffix}` : "—";
                    return (
                      <tr key={z.zone_id}>
                        <td className="py-1.5 pr-2 font-semibold text-[var(--text-primary)]">{z.zone_name}</td>
                        <td className="py-1.5 pr-2 text-[var(--text-secondary)]">{num(m?.temperature_c, " °C")}</td>
                        <td className="py-1.5 pr-2 text-[var(--text-secondary)]">{num(m?.relative_humidity, "%")}</td>
                        <td className="py-1.5 pr-2 text-[var(--text-secondary)]">{num(m?.heat_index_c, " °C")}</td>
                        <td className="py-1.5 pr-2 text-[var(--text-primary)] font-semibold">
                          {num(m?.peak_heat_index_c, " °C")}
                        </td>
                        <td className="py-1.5">
                          <Badge tone={toneFromBand(row.level)}>{row.level}</Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="text-[10px] text-[var(--text-muted)]">
                {data.demo_scenario
                  ? "Scenario mode: these heat readings are synthetic and must not be quoted as live weather."
                  : "Temperature, humidity and heat index are live Open-Meteo or MET Norway readings for each zone; the level is derived from the 48h peak."}
              </p>
            </div>
          )}

          {active === "flood" && (
            <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-1.5 text-[11.5px] text-[var(--text-secondary)]">
              <div className="flex items-center justify-between">
                <h3 className="text-[12.5px] font-bold text-[var(--text-primary)]">Flood Signal</h3>
                <Badge tone={data.flood_context.forecast_available ? "accent" : "moderate"}>
                  {data.flood_context.forecast_available ? "Live forecast" : "Forecast unavailable"}
                </Badge>
              </div>
              <p>
                Source: <b className="text-[var(--text-primary)]">{data.flood_context.source_label || "—"}</b>
                {data.flood_context.coverage_start && data.flood_context.coverage_end ? (
                  <>
                    {" "}· window {data.flood_context.coverage_start.slice(5, 16).replace("T", " ")} to{" "}
                    {data.flood_context.coverage_end.slice(5, 16).replace("T", " ")} local
                  </>
                ) : null}
              </p>
              {data.flood_context.forecast_error && (
                <p className="text-[#9E2F2A] dark:text-[#E58A84]">{data.flood_context.forecast_error}</p>
              )}
              <Link href="/risk" className="inline-flex items-center gap-1 pt-1 text-[11.5px] font-bold text-[var(--accent)]">
                Open full flood intelligence <ArrowRight className="w-3 h-3" />
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Guidance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.09em] text-[var(--accent)]">
                Citizen & Field Guidance
              </div>
              <h2 className="text-[14px] font-bold text-[var(--text-primary)]">
                {guidance?.headline || HAZARD_META[active].label}
              </h2>
            </div>
            <div className="flex gap-1">
              {LANGUAGES.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setLanguage(l.id)}
                  className={`px-2 py-0.5 rounded-[4px] text-[11px] font-semibold border cursor-pointer ${
                    language === l.id
                      ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                      : "bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-hairline)]"
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-2.5 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#0E683E] dark:text-[#5FD397] mb-1">Do</div>
              <ul className="space-y-1 text-[11.5px] text-[var(--text-secondary)]">
                {(guidance?.do || []).map((item, i) => (
                  <li key={i}>&bull; {item}</li>
                ))}
              </ul>
            </div>
            <div className="p-2.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#9E2F2A] dark:text-[#E58A84] mb-1">Avoid</div>
              <ul className="space-y-1 text-[11.5px] text-[var(--text-secondary)]">
                {(guidance?.avoid || []).map((item, i) => (
                  <li key={i}>&bull; {item}</li>
                ))}
              </ul>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 text-[11px]">
            <a href="tel:108" className="px-2.5 py-1 rounded-[4px] bg-[#D9635C]/15 border border-[#D9635C]/40 text-[#9E2F2A] dark:text-[#E58A84] font-bold">
              Ambulance 108
            </a>
            <a href="tel:100" className="px-2.5 py-1 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-primary)] font-semibold">
              Police 100
            </a>
            <a href="tel:101" className="px-2.5 py-1 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-primary)] font-semibold">
              Fire 101
            </a>
          </div>
        </div>

        <div className="lg:col-span-4 p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.09em] text-[#8A4A12] dark:text-[#D08A4A]">
            <ShieldAlert className="w-3.5 h-3.5" />
            Officer Actions
          </div>
          <ul className="space-y-1.5 text-[11.5px] text-[var(--text-secondary)]">
            {(guidance?.officer_actions || []).map((item, i) => (
              <li key={i} className="flex gap-1.5">
                <span className="text-[var(--accent)] font-bold">{i + 1}.</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5">
            <Link
              href="/preparedness"
              className="flex items-center justify-between px-2.5 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--accent)] text-[11.5px] font-semibold text-[var(--text-primary)]"
            >
              Preparedness checklists <ArrowRight className="w-3 h-3" />
            </Link>
            <Link
              href="/comms"
              className="flex items-center justify-between px-2.5 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--accent)] text-[11.5px] font-semibold text-[var(--text-primary)]"
            >
              No-tower field comms <ArrowRight className="w-3 h-3" />
            </Link>
            <Link
              href="/control-room"
              className="flex items-center justify-between px-2.5 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--accent)] text-[11.5px] font-semibold text-[var(--text-primary)]"
            >
              Response control room <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
        </div>
      </div>

      {/* Provenance */}
      <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[10.5px] text-[var(--text-muted)] leading-relaxed flex flex-wrap gap-x-4 gap-y-1">
        <span className="inline-flex items-center gap-1">
          <Waves className="w-3 h-3" /> Flood: Open-Meteo / MET Norway forecast + explainable heuristic
        </span>
        <span className="inline-flex items-center gap-1">
          <Flame className="w-3 h-3" /> Heat: Open-Meteo / MET Norway temperature/humidity → heat index
        </span>
        <span className="inline-flex items-center gap-1">
          <Activity className="w-3 h-3" /> Earthquake: USGS M2.5+ feed (7 days)
        </span>
        <span className="inline-flex items-center gap-1">
          <Wind className="w-3 h-3" /> Generated {data.generated_at.slice(0, 19).replace("T", " ")} UTC
        </span>
        {data.demo_scenario && <span className="font-semibold">Scenario mode — heat and seismic values synthetic</span>}
      </div>
    </div>
  );
}
