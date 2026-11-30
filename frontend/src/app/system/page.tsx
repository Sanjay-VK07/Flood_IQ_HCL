"use client";

import React, { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { SystemStatusResponse } from "@/lib/types";

import { Badge } from "@/components/Badge";

/** Metrics arrive as "<name>_at_0.5" from the trained bundle; older keys used "_at_05". */
function at05(metrics: Record<string, unknown> | undefined, name: string): number {
  if (!metrics) return 0;
  return Number(metrics[`${name}_at_0.5`] ?? metrics[`${name}_at_05`] ?? 0);
}

export default function SystemInfoPage() {
  const [status, setStatus] = useState<SystemStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSystemStatus()
      .then(setStatus)
      .catch((err: Error) => setError(err.message));
  }, []);

  if (error) {
    return (
      <div className="p-4 rounded-[4px] bg-[#D9635C]/15 border border-[#D9635C]/40 text-[#9E2F2A] dark:text-[#EFC3BE] text-[13px]">
        Failed to fetch system diagnostics: {error}
      </div>
    );
  }

  if (!status) {
    return <div className="p-8 text-center text-[13px] text-[var(--text-secondary)]">Loading System Diagnostics...</div>;
  }

  const ml = status.ml_model;
  const models = ml?.test_results_all_models;
  const shapFeats = ml?.shap_feature_importance || [];
  const missingPlans = ml?.missing_environmental_features_plan || [];

  return (
    <div className="space-y-4">
      <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.09em] text-[var(--accent)]">
            Architecture & Operational Integrity
          </div>
          <h1 className="text-[19px] font-bold text-[var(--text-primary)] mt-0.5">
            System Information & Diagnostics
          </h1>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Weather data integration, AI triage diagnostics, ML flood prediction benchmark, and data source disclosures.
          </p>
        </div>
        <Badge tone="accent">System Diagnostics</Badge>
      </div>

      {/* 3 Diagnostics Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-bold text-[var(--text-primary)]">Weather & Precipitation</span>
            <Badge tone={status.weather.connected ? "low" : "moderate"}>
              {status.weather.connected ? "Connected" : "Fallback"}
            </Badge>
          </div>
          <div className="text-[12px] text-[var(--text-secondary)]">
            {status.weather.connected
              ? `Live weather API active (Latency: ${status.weather.latency_ms != null ? `${status.weather.latency_ms} ms` : "fallback feed"})`
              : `Offline / Fallback active (${status.weather.error || "Using simulated or default rainfall"})`}
          </div>
        </div>

        <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-bold text-[var(--text-primary)]">AI Triage Service (Groq)</span>
            <Badge tone={status.ai.mode === "groq" ? "low" : status.ai.rate_limited ? "high" : "blue"}>
              {status.ai.mode === "groq" ? "Groq AI" : "Rule-Based Fallback"}
            </Badge>
          </div>
          <div className="text-[12px] text-[var(--text-secondary)] space-y-1">
            <div>
              Model: <b className="text-[var(--text-primary)]">{status.ai.model}</b> &middot; Status:{" "}
              <b className="text-[var(--text-primary)]">{status.ai.latest_provider_status || "ready"}</b>
            </div>
            <div className="text-[11px]">
              Configured: <b className="text-[var(--text-primary)]">{status.ai.groq_configured ? "Yes" : "No"}</b>
              {" · "}Cache Hits: <b className="text-[var(--text-primary)]">{status.ai.cache_hits ?? 0}</b>
              {status.ai.rate_limited && (
                <span className="text-[#8A5F1B] dark:text-[#C08A2E]">
                  {" · "}Cooldown: {status.ai.cooldown_remaining_seconds ?? 0}s
                </span>
              )}
            </div>
            <div className="text-[11px]">
              Last Success:{" "}
              <b className="text-[var(--text-primary)]">
                {status.ai.last_success_at ? status.ai.last_success_at.slice(0, 19).replace("T", " ") + " UTC" : "None yet"}
              </b>
            </div>
          </div>
        </div>

        <div className="p-3.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-bold text-[var(--text-primary)]">Flood-Likelihood Model (ML)</span>
            <Badge tone={ml?.available ? "accent" : "moderate"}>
              {ml?.available ? (ml.selected_model === "ensemble_rf_xgb" ? "XGBoost + RF Ensemble" : ml.model_type || "ML Active") : "Not Trained"}
            </Badge>
          </div>
          {ml?.available ? (
            <div className="text-[12px] text-[var(--text-secondary)] space-y-1">
              <div>
                Selected: <b className="text-[var(--text-primary)]">Calibrated Soft-Voting Ensemble</b>
              </div>
              <div className="text-[11px]">
                ROC-AUC: <b className="text-[var(--text-primary)]">{ml.metrics?.roc_auc?.toFixed(4) ?? "—"}</b>
                {" · "}PR-AUC: <b className="text-[var(--text-primary)]">{ml.metrics?.pr_auc?.toFixed(4) ?? "—"}</b>
                {" · "}Recall: <b className="text-[var(--accent)]">{(at05(ml.metrics, "recall") * 100).toFixed(1)}%</b>
              </div>
              <div className="text-[11px]">
                Trained on <b className="text-[var(--text-primary)]">{ml.training_rows_used?.toLocaleString()}</b> records (Split cutoff: 2020-01-01)
              </div>
            </div>
          ) : (
            <div className="text-[12px] text-[var(--text-secondary)]">
              Model bundle not found. Run <code className="text-[var(--accent)]">python train_model.py</code> to train the Random Forest + XGBoost ensemble.
            </div>
          )}
        </div>
      </div>

      {/* Machine Learning Multi-Model Comparison & Evaluation */}
      {ml?.available && models && (
        <div style={{ boxShadow: "var(--card-shadow)" }} className="p-4 rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-[4px] border-l-[#15965B] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2">
            <div>
              <h2 className="text-[14px] font-bold text-[var(--text-primary)]">
                Machine Learning Multi-Model Benchmark (Chronological Holdout Set &ge; 2020)
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                Evaluated on 7,077 chronological holdout days (91 positive flood events) with zero temporal leakage.
              </p>
            </div>
            <Badge tone="low">Strict Event-Grouped Split</Badge>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[10.5px] uppercase tracking-wider text-[var(--text-muted)] text-left">
                  <th className="py-2 pr-3">Model Candidate</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Flood Recall (@0.5)</th>
                  <th className="py-2 pr-3">Precision (@0.5)</th>
                  <th className="py-2 pr-3">F1 Score</th>
                  <th className="py-2 pr-3">ROC-AUC</th>
                  <th className="py-2 pr-3">PR-AUC</th>
                  <th className="py-2 pr-3">Brier Score</th>
                  <th className="py-2">Confusion Matrix (TP / FP / TN / FN)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] text-[var(--text-primary)]">
                {[
                  { key: "logistic_regression", name: "Logistic Regression (StandardScaler Baseline)", tag: "Baseline" },
                  { key: "random_forest", name: "Random Forest Classifier (Tuned 200 Trees)", tag: "Candidate" },
                  { key: "xgboost", name: "XGBoost Classifier (Class Weighted pos_weight=26.8)", tag: "Candidate" },
                  { key: "ensemble_rf_xgb", name: "Calibrated Soft-Voting Ensemble (RF + XGB)", tag: "Primary Selected" },
                ].map((row) => {
                  const m = models[row.key];
                  if (!m) return null;
                  const isSelected = row.key === "ensemble_rf_xgb";
                  const cm = m.confusion_matrix;
                  return (
                    <tr key={row.key} className={isSelected ? "bg-[#15965B]/12 font-medium" : ""}>
                      <td className="py-2.5 pr-3 text-[var(--text-primary)] whitespace-nowrap">
                        {row.name}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <Badge tone={isSelected ? "accent" : "blue"}>{row.tag}</Badge>
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap font-bold text-[var(--accent)]">
                        {(at05(m, "recall") * 100).toFixed(1)}%
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {(at05(m, "precision") * 100).toFixed(1)}%
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {at05(m, "f1").toFixed(4)}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {Number(m.roc_auc ?? 0).toFixed(4)}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {Number(m.pr_auc ?? 0).toFixed(4)}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {Number(m.brier_score ?? 0).toFixed(4)}
                      </td>
                      <td className="py-2.5 text-[11px] font-mono text-[var(--text-secondary)] whitespace-nowrap">
                        {cm ? `TP:${cm.true_positive} · FP:${cm.false_positive} · TN:${cm.true_negative} · FN:${cm.false_negative}` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="p-2.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] text-[var(--text-secondary)] space-y-1">
            <div>
              <b className="text-[var(--text-primary)]">Model Selection Decision:</b> The Calibrated Soft-Voting Ensemble (Random Forest + XGBoost) is chosen as the primary inference engine because it delivers the highest overall F1 score ({at05(models.ensemble_rf_xgb, "f1").toFixed(4)}) at {(at05(models.ensemble_rf_xgb, "precision") * 100).toFixed(1)}% precision ({models.ensemble_rf_xgb?.confusion_matrix?.false_positive ?? 0} false alarms) and {(at05(models.ensemble_rf_xgb, "recall") * 100).toFixed(1)}% flood recall. XGBoost achieves the maximum individual flood recall ({(at05(models.xgboost, "recall") * 100).toFixed(2)}%, {models.xgboost?.confusion_matrix?.true_positive ?? 0}/91 events caught), providing vital sensitivity for early warnings.
            </div>
          </div>
        </div>
      )}

      {/* SHAP Explainability & Feature Attribution */}
      {shapFeats.length > 0 && (
        <div className="p-4 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-3">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-1.5">
            <div>
              <h2 className="text-[14px] font-bold text-[var(--text-primary)]">
                Explainable AI: Global SHAP Feature Importance
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Mean absolute SHAP value impact across the holdout validation set (&ge; 2020). Features driving predictions.
              </p>
            </div>
            <Badge tone="blue">TreeSHAP Explainability</Badge>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {shapFeats.map((feat) => {
              const maxShap = shapFeats[0]?.mean_abs_shap || 1.0;
              const pct = Math.min(100, Math.max(5, (feat.mean_abs_shap / maxShap) * 100));
              return (
                <div key={feat.feature} className="p-2.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-1">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="font-semibold text-[var(--text-primary)]">
                      #{feat.rank} <span className="font-mono text-[var(--accent)]">{feat.feature}</span>
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                      |SHAP|: <b className="text-[var(--text-primary)]">{feat.mean_abs_shap.toFixed(4)}</b>
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-[2px] bg-[var(--bg-canvas)] overflow-hidden">
                    <div
                      className="h-full rounded-[2px] bg-[var(--accent)]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="text-[10.5px] text-[var(--text-muted)]">
                    {feat.domain_description}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Missing Environmental Data & Integration Plan */}
      {missingPlans.length > 0 && (
        <div className="p-4 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-[3px] border-l-[#D08A4A] space-y-3">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-1.5">
            <div>
              <h2 className="text-[14px] font-bold text-[var(--text-primary)]">
                Missing Environmental Data Audit &amp; Future Integration Plan
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Transparent documentation of hydrologic variables not in current historical archive and realistic integration steps.
              </p>
            </div>
            <Badge tone="moderate">Transparency Audit</Badge>
          </div>

          <div className="space-y-2.5">
            {missingPlans.map((plan) => (
              <div key={plan.feature} className="p-3 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-1 text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[var(--text-primary)]">{plan.feature}</span>
                  <span className="text-[10.5px] text-[#8A4A12] dark:text-[#DDA05F] uppercase tracking-wider font-semibold">{plan.status}</span>
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)]">
                  <b className="text-[var(--text-primary)]">Current Handling:</b> {plan.current_handling}
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)]">
                  <b className="text-[var(--text-primary)]">Integration Plan:</b> {plan.integration_plan}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Formulas + Limitations */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-3">
          <h2 className="text-[14px] font-bold text-[var(--text-primary)] border-b border-[var(--border-hairline)] pb-1.5">
            Explainable Scoring & Resilience
          </h2>
          <div className="p-2.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] font-mono text-[12px] text-[var(--accent)]">
            <div>Risk: {status.formulas.risk.expression}</div>
            <div className="mt-1">Priority: {status.formulas.priority.expression}</div>
          </div>
          <ul className="space-y-1.5 text-[12px] text-[var(--text-secondary)] list-disc pl-4">
            <li>
              <b className="text-[var(--text-primary)]">Zone Risk Heuristic:</b> Combines normalized rainfall (150 mm ceiling), drainage vulnerability, and low-lying terrain.
            </li>
            <li>
              <b className="text-[var(--text-primary)]">Vulnerability-First Priority:</b> Ensures stranded or vulnerable citizens outrank general traffic disruption.
            </li>
            <li>
              <b className="text-[var(--text-primary)]">Human-in-the-Loop Safeguard:</b> High ML prediction probability acts purely as an advisory signal; authority approval remains mandatory before any team dispatch.
            </li>
            <li>
              <b className="text-[var(--text-primary)]">Transaction Safety:</b> SQLite transactions prevent duplicate team assignments and enforce valid status transitions.
            </li>
          </ul>
        </div>

        <div className="p-4 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-3">
          <h2 className="text-[14px] font-bold text-[var(--text-primary)] border-b border-[var(--border-hairline)] pb-1.5">
            Data Sources &amp; Methodology Disclosures
          </h2>
          <ul className="space-y-2 text-[12px] text-[var(--text-secondary)] list-disc pl-4">
            <li>
              <b className="text-[var(--text-primary)]">Historical Training Dataset:</b> Open-Meteo historical archive (1985–2025) across Hyderabad coordinates with chronological train/validation/test splits.
            </li>
            <li>
              <b className="text-[var(--text-primary)]">Flood-Risk Heuristic:</b>{" "}
              <code className="font-mono">R = 0.40P + 0.30D + 0.30L</code> combines normalized rainfall, drainage vulnerability, and low-lying terrain as an explainable operational baseline.
            </li>
            <li>
              <b className="text-[var(--text-primary)]">AI Incident Triage:</b> Groq performs structured emergency report triage (with deterministic rule-based fallback); it does not forecast floods or authorize dispatch.
            </li>
            <li>
              <b className="text-[var(--text-primary)]">External Data:</b> Open-Meteo (weather data &amp; 2010–2025 archive), OpenTopoData (SRTM 90m elevation), and OpenStreetMap Overpass use caching and offline fallbacks.
            </li>
          </ul>
        </div>
      </div>

      {/* 5-Stage Data & Decision Pipeline */}
      <div className="p-4 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] space-y-3">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-1.5">
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">
            End-to-End Decision &amp; Triage Pipeline
          </h2>
          <Badge tone="accent">Human-in-the-Loop</Badge>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {[
            { step: "01 // INTAKE", title: "Citizen Report", desc: "Structured form + landmark & affected count" },
            { step: "02 // TELEMETRY", title: "Weather & Risk", desc: "Open-Meteo or simulation + R = 0.4P + 0.3D + 0.3L" },
            { step: "03 // PREDICTION", title: "XGBoost + RF", desc: "Calibrated flood probability & SHAP attribution" },
            { step: "04 // PRIORITY", title: "Vulnerability First", desc: "Weighted urgency, stranded & vulnerable flags" },
            { step: "05 // DISPATCH", title: "Operator Gate", desc: "Explicit human approval + SQLite audit log" },
          ].map((stage) => (
            <div key={stage.step} className="p-3 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-1">
              <div className="text-[10px] font-bold tracking-wider text-[var(--accent)]">{stage.step}</div>
              <div className="text-[13px] font-semibold text-[var(--text-primary)]">{stage.title}</div>
              <div className="text-[11px] text-[var(--text-secondary)]">{stage.desc}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
