"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer, CartesianGrid } from "recharts";
import { api, getApiBase } from "@/lib/api";
import type {
  DatasetStatusResponse,
  ForecastResponse,
  HistoricalWeatherResponse,
  PreparednessChecklist,
  RiskResponse,
} from "@/lib/types";
import { useSimulation } from "@/context/SimulationContext";
import { useTheme } from "@/context/ThemeContext";
import { Badge, toneFromBand } from "@/components/Badge";
import { HyderabadMap } from "@/components/HyderabadMap";

export default function FloodRiskPage() {
  const { rainfallMm, useSimulation: isSim, refreshTick } = useSimulation();
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const [data, setData] = useState<RiskResponse | null>(null);
  const [dsStatus, setDsStatus] = useState<DatasetStatusResponse | null>(null);
  const [histWeather, setHistWeather] = useState<HistoricalWeatherResponse | null>(null);
  const [forecast, setForecast] = useState<ForecastResponse | null>(null);
  const [checklists, setChecklists] = useState<PreparednessChecklist[]>([]);
  const [forecastLoading, setForecastLoading] = useState<boolean>(false);
  const [forecastError, setForecastError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadChecklists = useCallback(async () => {
    try {
      const list = await api.getPreparednessChecklists();
      setChecklists(list);
    } catch {
      // ignore for unauthenticated viewers
    }
  }, []);

  const loadForecast = useCallback(async () => {
    setForecastLoading(true);
    setForecastError(null);
    try {
      const res = await api.getForecast();
      setForecast(res);
      void loadChecklists();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Live forecast request failed.";
      setForecastError(msg);
      setForecast((prev) => ({
        available: false,
        reason: msg,
        last_successful_update_at: prev?.last_successful_update_at ?? null,
        zones: [],
      }));
    } finally {
      setForecastLoading(false);
    }
  }, [loadChecklists]);

  useEffect(() => {
    void loadForecast();
  }, [loadForecast, refreshTick]);

  useEffect(() => {
    let cancelled = false;
    api
      .simulateRisk(rainfallMm, isSim)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setError(null);
          void loadChecklists();
          const topZoneId = res.zones[0]?.zone_id;
          if (topZoneId) {
            api.getHistoricalWeather(topZoneId, 30).then((hw) => {
              if (!cancelled) setHistWeather(hw);
            }).catch(() => {});
          }
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });

    api.getDatasetStatus().then((ds) => {
      if (!cancelled) setDsStatus(ds);
    }).catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [rainfallMm, isSim, refreshTick, loadChecklists]);

  if (error) {
    return (
      <div className="p-4 rounded-[4px] bg-[#D9635C]/15 border border-[#D9635C]/40 text-[#9E2F2A] dark:text-[#EFC3BE] text-[13px]">
        Failed to load Flood Risk Intelligence ({error}). Ensure FastAPI is running.
      </div>
    );
  }

  if (!data) {
    return <div className="p-8 text-center text-[13px] text-[var(--text-secondary)]">Loading Flood Risk Intelligence...</div>;
  }

  const focusZone = data.zones[0];
  const chartData = data.zones.map((z) => ({
    name: z.zone_name,
    "Rainfall (40%)": z.score_breakdown.rainfall.contribution,
    "Drainage (30%)": z.score_breakdown.drainage.contribution,
    "Low-Lying (30%)": z.score_breakdown.low_lying.contribution,
  }));

  return (
    <div className="space-y-4">
      <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.09em] text-[var(--accent)]">
            Geospatial Catchment Analysis
          </div>
          <h1 className="text-[19px] font-bold text-[var(--text-primary)] mt-0.5">Flood Risk Intelligence</h1>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Heuristic flood-risk assessment combining rainfall, drainage capacity, and terrain elevation.
          </p>
        </div>
        <Badge tone={isSim ? "moderate" : "accent"}>
          {isSim ? `Demo / What-if (${rainfallMm} mm)` : "Live Open-Meteo Forecast"}
        </Badge>
      </div>

      {/* Live Forecast Unavailable Banner */}
      {!isSim && data.forecast_available === false && (
        <div className="p-3 rounded-[4px] bg-[#D9635C]/15 border border-[#D9635C]/40 text-[#9E2F2A] dark:text-[#EFC3BE] text-[12.5px] space-y-1">
          <div className="font-bold">
            Live forecast unavailable — {data.forecast_error || "Provider unreachable."}
          </div>
          {data.last_successful_update_at && (
            <div className="text-[11px]">
              Last successful fetch by FloodIQ: {data.last_successful_update_at.slice(0, 19).replace("T", " ")} UTC
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-6 space-y-2">
          <div className="flex items-baseline justify-between border-b border-[var(--border-hairline)] pb-1.5">
            <h2 className="text-[14px] font-bold text-[var(--text-primary)]">Catchment Risk Zones</h2>
            <span className="text-[11px] text-[var(--text-muted)]">{data.source_label}</span>
          </div>
          <HyderabadMap zones={data.zones} height={425} showEntitiesLegend={false} />
        </div>

        <div className="xl:col-span-6 space-y-3">
          <details className="p-3.5 rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-[4px] border-l-[#15965B]">
            <summary className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent)] cursor-pointer select-none list-none flex items-center justify-between">
              <span>Heuristic Calculation Engine</span>
              <span className="text-[var(--text-muted)] font-normal normal-case">How the score is computed ▾</span>
            </summary>
            <div className="text-[13px] font-mono font-semibold text-[var(--text-primary)] mt-2">
              R = 0.40 &times; P (Rainfall) + 0.30 &times; D (Drainage) + 0.30 &times; L (Low-Lying)
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] mt-1">
              Normalization: <span className="font-mono text-[var(--text-primary)]">P = min(100, (rainfall_mm / 150) &times; 100)</span>. Bands: 0–29 Low, 30–49 Moderate, 50–74 High, 75–100 Critical.
            </div>
          </details>

          {focusZone && (
            <div className="p-3 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Highest-Risk Sector
                  </div>
                  <div className="text-[15px] font-bold text-[var(--text-primary)]">{focusZone.zone_name}</div>
                </div>
                <div className="text-right">
                  <div className="text-[22px] font-bold text-[var(--text-primary)] leading-none">
                    {focusZone.risk_score.toFixed(1)}
                    <span className="text-[12px] text-[var(--text-muted)]">/100</span>
                  </div>
                  <Badge tone={toneFromBand(focusZone.risk_level)} className="mt-1">
                    {focusZone.risk_level}
                  </Badge>
                </div>
              </div>

              {/* Factor Progress Bars matching Stitch Design */}
              <div className="space-y-1.5 pt-1">
                {[
                  {
                    label: "Rainfall Exposure (40% weight)",
                    raw: focusZone.score_breakdown.rainfall.raw,
                    contrib: focusZone.score_breakdown.rainfall.contribution,
                    color: isDark ? "#1AB36E" : "#15965B",
                  },
                  {
                    label: "Drainage Vulnerability (30% weight)",
                    raw: focusZone.score_breakdown.drainage.raw,
                    contrib: focusZone.score_breakdown.drainage.contribution,
                    color: isDark ? "#F5C928" : "#C4920A",
                  },
                  {
                    label: "Low-Lying Terrain (30% weight)",
                    raw: focusZone.score_breakdown.low_lying.raw,
                    contrib: focusZone.score_breakdown.low_lying.contribution,
                    color: isDark ? "#5FD397" : "#123D2B",
                  },
                ].map((f) => (
                  <div key={f.label} className="space-y-0.5">
                    <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                      <span>{f.label}</span>
                      <span>
                        {f.raw.toFixed(0)}/100 (<b style={{ color: f.color }}>+{f.contrib.toFixed(1)}</b>)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-[2px] bg-[var(--bg-elevated)] overflow-hidden">
                      <div
                        className="h-full rounded-[2px]"
                        style={{ width: `${Math.min(100, Math.max(0, f.raw))}%`, backgroundColor: f.color }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* ML Flood Likelihood & SHAP Factors */}
              {focusZone.flood_likelihood?.available && (
                <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--accent)]">
                      ML Prediction ({focusZone.flood_likelihood.model_name || "XGBoost + RF Ensemble"})
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)]">
                      Horizon: {focusZone.flood_likelihood.forecast_horizon || "Nowcast"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={toneFromBand(focusZone.flood_likelihood.risk_category || focusZone.flood_likelihood.band || "Low")}>
                      {focusZone.flood_likelihood.risk_category || focusZone.flood_likelihood.band} Risk
                    </Badge>
                    <span className="text-[13px] font-bold text-[var(--text-primary)]">
                      {focusZone.flood_likelihood.flood_probability != null
                        ? `${(focusZone.flood_likelihood.flood_probability * 100).toFixed(1)}% probability`
                        : `${focusZone.flood_likelihood.likelihood_index}% probability`}
                    </span>
                  </div>
                  {focusZone.flood_likelihood.contributing_factors && focusZone.flood_likelihood.contributing_factors.length > 0 && (
                    <div className="text-[11px] text-[var(--text-secondary)] space-y-0.5 pt-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Key Environmental Factors (SHAP Impact)
                      </div>
                      {focusZone.flood_likelihood.contributing_factors.map((f, i) => (
                        <div key={i} className="text-[11px] text-[var(--text-secondary)]">&bull; {f}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {focusZone.reasons.length > 0 && (
                <div className="pt-2 border-t border-[var(--border-hairline)] text-[11.5px] text-[var(--text-secondary)] space-y-0.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Heuristic Vulnerability Drivers
                  </div>
                  {focusZone.reasons.map((r, i) => (
                    <div key={i}>&bull; {r}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div style={{ boxShadow: "var(--card-shadow)" }} className="p-4 rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)]">
            <div className="text-[12px] font-bold text-[var(--text-primary)] mb-2">
              Weighted Risk Contribution by Zone ({data.source_label})
            </div>
            <div className="h-[235px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={isDark ? "#27483A" : "#D4E1D2"} />
                  <XAxis dataKey="name" tick={{ fill: isDark ? "#BDD0C5" : "#374A40", fontSize: 11 }} />
                  <YAxis tick={{ fill: isDark ? "#BDD0C5" : "#374A40", fontSize: 11 }} domain={[0, 100]} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: isDark ? "#172A22" : "#FFFFFF",
                      borderColor: isDark ? "#396954" : "#D4E1D2",
                      color: isDark ? "#F2F6F3" : "#111A17",
                      fontSize: 12,
                      borderRadius: 8,
                    }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: 11 }}
                    formatter={(value: string) => (
                      <span style={{ color: isDark ? "#BDD0C5" : "#374A40" }}>{value}</span>
                    )}
                  />
                  <Bar dataKey="Rainfall (40%)" stackId="a" fill="#15965B" />
                  <Bar dataKey="Drainage (30%)" stackId="a" fill="#F5C928" />
                  <Bar dataKey="Low-Lying (30%)" stackId="a" fill="#123D2B" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>

      {/* Predictive Flood Intelligence (Early Warning) */}
      <div style={{ boxShadow: "var(--card-shadow)" }} className="p-4 rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-[4px] border-l-[#F5C928]">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div>
            <h2 className="text-[13px] font-bold text-[var(--text-primary)]">
              Predictive Flood Intelligence (6 / 12 / 24 / 48{forecast?.zones?.some((z) => z.projections.some((p) => p.horizon === "72h")) ? " / 72h" : "h"})
            </h2>
            {forecast?.fetched_at && (
              <div className="text-[10.5px] text-[var(--text-muted)]">
                Source: {forecast.source || "Open-Meteo Forecast API"} · Fetched by FloodIQ: {forecast.fetched_at.slice(0, 19).replace("T", " ")} UTC
                {forecast.zones?.[0]?.coverage_start && forecast.zones?.[0]?.coverage_end && (
                  <> · Hourly coverage: {forecast.zones[0].coverage_start.slice(5, 16).replace("T", " ")} to {forecast.zones[0].coverage_end.slice(5, 16).replace("T", " ")} IST ({forecast.zones[0].coverage_hours}h)</>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Badge tone={forecast?.available ? "blue" : "moderate"}>
              {forecast?.available ? (forecast.source || "Live Forecast") : "Live forecast unavailable"}
            </Badge>
            <button
              type="button"
              onClick={() => void loadForecast()}
              disabled={forecastLoading}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--accent)] text-[11px] font-semibold text-[var(--text-primary)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${forecastLoading ? "animate-spin" : ""}`} />
              <span>{forecastLoading ? "Refreshing..." : "Refresh Forecast"}</span>
            </button>
          </div>
        </div>
        {forecastError && (
          <div className="mb-2 p-2 rounded-[4px] bg-[#D9635C]/15 border border-[#D9635C]/40 text-[11px] text-[#9E2F2A] dark:text-[#EFC3BE]">
            Latest forecast refresh failed: {forecastError}
          </div>
        )}
        {forecast?.available ? (
          (() => {
            const has72h = forecast.zones.some((z) => z.projections.some((p) => p.horizon === "72h"));
            const horizons = has72h ? ["6h", "12h", "24h", "48h", "72h"] : ["6h", "12h", "24h", "48h"];
            return (
              <>
                <p className="text-[11px] text-[var(--text-secondary)] mb-2">
                  {forecast.data_note || "Model estimates derived from live Open-Meteo rainfall forecasts. Not exact flood depth, precise timing, or confirmed affected areas."}
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px]">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-[10.5px] uppercase tracking-wider text-[var(--text-muted)] text-left">
                        <th className="py-2 pr-3">Zone</th>
                        {horizons.map((h) => (
                          <th key={h} className="py-2 pr-3">+{h}</th>
                        ))}
                        <th className="py-2 pr-3">Key Estimate Drivers</th>
                        <th className="py-2">Suggested Preparations</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {forecast.zones.map((z) => {
                        const peakProj =
                          z.projections.find((p) => p.horizon === z.peak_horizon) || z.projections[0];
                        return (
                          <tr key={z.zone_id}>
                            <td className="py-2 pr-3 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                              {z.zone_name}
                            </td>
                            {horizons.map((h) => {
                              const p = z.projections.find((x) => x.horizon === h);
                              return (
                                <td key={h} className="py-2 pr-3 whitespace-nowrap">
                                  {p ? (
                                    <span className="inline-flex items-center gap-1.5">
                                      <Badge tone={toneFromBand(p.risk_level)}>{p.risk_level}</Badge>
                                      <span className="text-[10.5px] text-[var(--text-muted)]">{p.rainfall_mm}mm</span>
                                    </span>
                                  ) : (
                                    <span className="text-[var(--text-muted)]">—</span>
                                  )}
                                </td>
                              );
                            })}
                            <td className="py-2 pr-3 text-[11px] text-[var(--text-secondary)] max-w-[260px]">
                              {peakProj?.reasons?.slice(0, 2).join(" ") || "Normal baseline conditions."}
                            </td>
                            <td className="py-2 text-[11px] text-[var(--text-secondary)] max-w-[260px]">
                              {z.prep_actions && z.prep_actions.length > 0
                                ? z.prep_actions.slice(0, 2).map((a) => a.action).join(" • ")
                                : "Monitor rainfall and drainage."}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            );
          })()
        ) : (
          <div className="text-[12px] text-[var(--text-secondary)] space-y-1">
            <p className="font-semibold text-[var(--text-primary)]">
              Live forecast unavailable — {forecast?.reason || (forecastLoading ? "Checking live provider..." : "Provider unreachable.")}
            </p>
            {forecast?.last_successful_update_at && (
              <p className="text-[11px] text-[var(--text-muted)]">
                Last successful fetch by FloodIQ: {forecast.last_successful_update_at.slice(0, 19).replace("T", " ")} UTC (not shown as current forecast).
              </p>
            )}
          </div>
        )}
      </div>

      {/* 5-Zone Comparison Matrix */}
      <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] overflow-x-auto">
        <div className="flex items-baseline justify-between mb-2">
          <h2 className="text-[13px] font-bold text-[var(--text-primary)]">5-Zone Comparison Matrix</h2>
          <span className="text-[11px] text-[var(--text-muted)]">Sorted highest illustrative risk first</span>
        </div>
        <div className="mb-2 p-2.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] text-[var(--text-secondary)] leading-snug">
          <b className="text-[var(--text-primary)]">Two complementary risk measures:</b>{" "}
          <b className="text-[var(--text-primary)]">Heuristic Risk Score (/100)</b> is an operational vulnerability <i>index</i> (rainfall + drainage + terrain elevation).{" "}
          <b className="text-[var(--text-primary)]">ML Flood Probability (%)</b> is an empirical estimate from the calibrated XGBoost + Random Forest soft-voting ensemble (with real-time SHAP feature attribution). High ML probabilities act as an early-warning signal; authority approval remains mandatory before any emergency dispatch.
        </div>
        <p className="text-[11px] text-[var(--text-secondary)] mb-2">
          The next 6-hour Open-Meteo precipitation outlook is shown separately; it does not change the illustrative heuristic risk score or represent a flood probability.
        </p>
        <table className="w-full text-[12px]">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-[10.5px] uppercase tracking-wider text-[var(--text-muted)] text-left">
              <th className="py-2 pr-3">Zone</th>
              <th className="py-2 pr-3">SRTM Elev.</th>
              <th className="py-2 pr-3">Current Rain</th>
              <th className="py-2 pr-3">Forecast Rain (6h)</th>
              <th className="py-2 pr-3">Drainage Vuln.</th>
              <th className="py-2 pr-3">Low-Lying</th>
              <th className="py-2 pr-3">Risk Score</th>
              <th className="py-2 pr-3">Band</th>
              <th className="py-2 pr-3" title="Calibrated soft-voting ensemble (XGBoost + Random Forest) flood probability and risk category with real-time SHAP factor attribution.">ML Flood Likelihood</th>
              <th className="py-2">Key Drivers</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)] text-[var(--text-primary)]">
            {data.zones.map((z) => {
              const dotColor =
                z.risk_level === "Critical"
                  ? "#C93B32"
                  : z.risk_level === "High"
                  ? "#D97706"
                  : z.risk_level === "Moderate"
                  ? "#F5C928"
                  : "#15965B";
              return (
                <tr key={z.zone_id}>
                  <td className="py-2 pr-3 font-semibold text-[var(--text-primary)]">
                    <span className="inline-flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: dotColor }} />
                      {z.zone_name}
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-[var(--text-secondary)]">
                    {z.elevation_m != null ? `${z.elevation_m.toFixed(0)} m` : "—"}
                  </td>
                  <td className="py-2 pr-3">
                    {z.rainfall_mm.toFixed(1)} mm <span className="text-[var(--text-muted)]">({z.rainfall_source})</span>
                  </td>
                  <td className="py-2 pr-3" title={z.forecast_source || "Forecast unavailable in simulation or fallback mode"}>
                    {z.forecast_precipitation_6h_mm != null ? (
                      <span>
                        {z.forecast_precipitation_6h_mm.toFixed(1)} mm
                        {z.forecast_window_start && z.forecast_window_end && (
                          <span className="block text-[10px] text-[var(--text-muted)]">
                            {z.forecast_window_start.slice(11, 16)}–{z.forecast_window_end.slice(11, 16)} IST
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="text-[var(--text-muted)]">Unavailable</span>
                    )}
                  </td>
                  <td className="py-2 pr-3">{z.drainage_score}/100</td>
                  <td className="py-2 pr-3">{z.low_lying_score}/100</td>
                  <td className="py-2 pr-3 font-bold text-[var(--text-primary)]">{z.risk_score.toFixed(1)}/100</td>
                  <td className="py-2 pr-3">
                    <Badge tone={toneFromBand(z.risk_level)}>{z.risk_level}</Badge>
                  </td>
                  <td className="py-2 pr-3" title={z.flood_likelihood?.note || "ML model unavailable"}>
                    {z.flood_likelihood?.available && z.flood_likelihood.likelihood_index != null ? (
                      <div>
                        <div className="flex items-center gap-1.5">
                          <Badge tone={toneFromBand(z.flood_likelihood.risk_category || z.flood_likelihood.band || "Low")}>
                            {z.flood_likelihood.risk_category || z.flood_likelihood.band}
                          </Badge>
                          <span className="font-bold text-[var(--text-primary)]">
                            {z.flood_likelihood.flood_probability != null
                              ? `${(z.flood_likelihood.flood_probability * 100).toFixed(1)}%`
                              : `${z.flood_likelihood.likelihood_index.toFixed(0)}%`}
                          </span>
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)] mt-0.5">
                          {z.flood_likelihood.model_name || "Ensemble (RF+XGB)"} &middot; {z.flood_likelihood.forecast_horizon || "nowcast"}
                        </div>
                      </div>
                    ) : (
                      <span className="text-[var(--text-muted)]">—</span>
                    )}
                  </td>
                  <td className="py-2 text-[var(--text-secondary)]">{z.reasons.slice(0, 2).join("; ")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Risk-Triggered Preparedness Actions (persisted in SQLite) */}
      {checklists.length > 0 && (
        <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-[3px] border-l-[var(--accent)] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-1.5">
            <h2 className="text-[13px] font-bold text-[var(--text-primary)]">
              Risk-Triggered Preparedness Actions
            </h2>
            <span className="text-[11px] text-[var(--text-muted)]">
              Triggered when zone risk rises &middot; Completion persisted in SQLite
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {checklists.map((chk) => (
              <div
                key={chk.checklist_id}
                className="p-3 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[12.5px] font-bold text-[var(--text-primary)]">{chk.zone_name}</div>
                    <div className="text-[10.5px] text-[var(--text-muted)]">
                      Trigger: {chk.triggered_from} &rarr; {chk.triggered_to} ({chk.trigger_source})
                    </div>
                  </div>
                  <Badge tone={toneFromBand(chk.triggered_to)}>{chk.progress_label}</Badge>
                </div>
                <div className="space-y-1.5">
                  {chk.actions.map((act) => (
                    <label
                      key={act.action_id}
                      className="flex items-start gap-2 text-[11.5px] text-[var(--text-secondary)] cursor-pointer select-none"
                    >
                      <input
                        type="checkbox"
                        checked={act.completed}
                        onChange={async (e) => {
                          const next = e.target.checked;
                          await api.togglePreparednessAction(act.action_id, next);
                          await loadChecklists();
                        }}
                        className="mt-0.5 accent-[var(--accent)] cursor-pointer"
                      />
                      <span className={act.completed ? "line-through text-[var(--text-muted)]" : "text-[var(--text-primary)]"}>
                        {act.action_text}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Real-World Dataset & Historical Context Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-1.5">
            <h2 className="text-[13px] font-bold text-[var(--text-primary)]">
              Real-World Dataset &amp; Model Status
            </h2>
            <Badge tone="accent">Explainable Heuristic (Data-Driven)</Badge>
          </div>
          {dsStatus?.available ? (
            <div className="space-y-2 text-[12px] text-[var(--text-secondary)]">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <div className="p-2 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[10px] uppercase text-[var(--text-muted)] font-bold">Training Rows</div>
                  <div className="text-[15px] font-bold text-[var(--text-primary)]">
                    {dsStatus.record_count?.toLocaleString()}
                  </div>
                </div>
                <div className="p-2 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[10px] uppercase text-[var(--text-muted)] font-bold">Zenodo India / Hyd</div>
                  <div className="text-[15px] font-bold text-[var(--text-primary)]">
                    {dsStatus.geographic_coverage?.zenodo_india_records} /{" "}
                    {dsStatus.geographic_coverage?.zenodo_within_300km_hyderabad}
                  </div>
                </div>
                <div className="p-2 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[10px] uppercase text-[var(--text-muted)] font-bold">Confirmed Events (1)</div>
                  <div className="text-[15px] font-bold text-[var(--accent)]">
                    {dsStatus.class_distribution?.["1"] ?? 0}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Sources: Open-Meteo Historical Archive (2010–2025), Zenodo Global Flood Records (19288171), and NASA SRTM 90m.
                A logistic-regression flood-likelihood model is trained on this archive and shown as a parallel signal beside
                the heuristic (full metrics and feature importances on the System page). Given only ~288 confirmed flood rows,
                it is a demonstration model, not a validated operational forecast.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <a
                  href={`${getApiBase()}/api/dataset/download`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-active)] hover:border-[var(--accent)] text-[var(--text-primary)] font-semibold text-[11.5px]"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download dataset (provenance)
                </a>
              </div>
            </div>
          ) : (
            <div className="text-[12px] text-[var(--text-secondary)]">Dataset metadata unavailable.</div>
          )}
        </div>

        <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-1.5">
            <h2 className="text-[13px] font-bold text-[var(--text-primary)]">
              Historical Rainfall Context ({histWeather?.zone_name || "Top Zone"})
            </h2>
            <Badge tone="blue">Open-Meteo Archive 2010–2025</Badge>
          </div>
          {histWeather?.summary ? (
            <div className="space-y-2 text-[12px] text-[var(--text-secondary)]">
              <div className="grid grid-cols-3 gap-2">
                <div className="p-2 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[10px] uppercase text-[var(--text-muted)] font-bold">Max 24h Peak</div>
                  <div className="text-[15px] font-bold text-[#9E2F2A] dark:text-[#E58A84]">
                    {histWeather.summary.max_24h_mm ?? "—"} mm
                  </div>
                </div>
                <div className="p-2 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[10px] uppercase text-[var(--text-muted)] font-bold">95th Pct (24h)</div>
                  <div className="text-[15px] font-bold text-[#8A4A12] dark:text-[#D08A4A]">
                    {histWeather.summary.p95_24h_mm ?? "—"} mm
                  </div>
                </div>
                <div className="p-2 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[10px] uppercase text-[var(--text-muted)] font-bold">SRTM Elevation</div>
                  <div className="text-[15px] font-bold text-[var(--text-primary)]">
                    {histWeather.elevation_m != null ? `${histWeather.elevation_m} m` : "—"}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Observed across <b className="text-[var(--text-primary)]">{histWeather.summary.total_days?.toLocaleString()}</b> historical days.
                Active scenario (<b className="text-[var(--accent)]">{data.source_label}</b>) is clearly separated from historical archive statistics.
              </p>
            </div>
          ) : (
            <div className="text-[12px] text-[var(--text-muted)]">Loading historical archive summary...</div>
          )}
        </div>
      </div>
    </div>
  );
}
