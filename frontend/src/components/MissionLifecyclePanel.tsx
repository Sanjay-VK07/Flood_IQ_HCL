"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MessageSquarePlus,
  Navigation,
  RefreshCw,
  ShieldCheck,
  Truck,
  WifiOff,
} from "lucide-react";
import type { Incident, IncidentUpdate, MissionActionType } from "@/lib/types";
import type { QueuedTeamAction } from "@/lib/teamOfflineQueue";

interface MissionLifecyclePanelProps {
  incident: Incident;
  timeline: IncidentUpdate[];
  queuedActions: QueuedTeamAction[];
  busyAction: string | null;
  actionError: string | null;
  onExecuteAction: (
    incidentId: string,
    payload: {
      action: MissionActionType;
      note?: string;
      confirm_resolution?: boolean;
    }
  ) => Promise<boolean>;
  onRetryQueueSync: () => Promise<void>;
  onDismissError: () => void;
}

const MISSION_STAGES = [
  {
    key: "Team Assigned",
    label: "Assigned",
    tsKey: "created_at" as const,
  },
  {
    key: "Acknowledged",
    label: "Acknowledged",
    tsKey: "acknowledged_at" as const,
  },
  {
    key: "En Route",
    label: "En Route",
    tsKey: "en_route_at" as const,
  },
  {
    key: "In Progress",
    label: "On Scene",
    tsKey: "on_scene_at" as const,
  },
  {
    key: "Resolved",
    label: "Resolved",
    tsKey: "resolved_at" as const,
  },
];

const FIELD_NOTE_PRESETS = [
  "Resources deployed: pumps & rescue kit active",
  "Rescue progress: residents safely assisted",
  "Access obstacle: heavy waterlogging / debris blocking lane",
  "Condition update: water level stabilizing",
  "Condition update: water level rising — backup advised",
];

function formatUtcShort(iso?: string | null): string | null {
  if (!iso) return null;
  const clean = iso.replace("T", " ").slice(0, 19);
  return `${clean} UTC`;
}

function stageIndexForStatus(status: string): number {
  const idx = MISSION_STAGES.findIndex((s) => s.key === status);
  return idx < 0 ? 0 : idx;
}

function actionDisplayLabel(action: MissionActionType): string {
  switch (action) {
    case "acknowledge":
      return "Acknowledge Mission";
    case "en_route":
      return "Mark En Route";
    case "on_scene":
      return "Mark On Scene";
    case "progress_note":
      return "Field Progress Update";
    case "resolve":
      return "Mark Mission Resolved";
  }
}

function updateBadgeLabel(update: IncidentUpdate): string {
  if (update.update_type === "field_note") return "Field Update";
  if (update.new_status === "In Progress") return "On Scene";
  return update.new_status || "Update";
}

export function MissionLifecyclePanel({
  incident,
  timeline,
  queuedActions,
  busyAction,
  actionError,
  onExecuteAction,
  onRetryQueueSync,
  onDismissError,
}: MissionLifecyclePanelProps) {
  const [stageNote, setStageNote] = useState("");
  const [fieldNote, setFieldNote] = useState("");
  const [resolutionNote, setResolutionNote] = useState("");
  const [confirmResolution, setConfirmResolution] = useState(false);
  const [showFullTimeline, setShowFullTimeline] = useState(false);

  const curStageIdx = stageIndexForStatus(incident.status);
  const isResolved = incident.status === "Resolved";
  const isActiveMission =
    incident.status === "Acknowledged" ||
    incident.status === "En Route" ||
    incident.status === "In Progress";

  const fieldNotes = useMemo(
    () =>
      timeline
        .filter((u) => u.update_type === "field_note")
        .slice()
        .reverse(),
    [timeline]
  );

  const chronologicalTimeline = useMemo(
    () => timeline.slice().reverse(),
    [timeline]
  );

  async function runStageTransition(action: "acknowledge" | "en_route" | "on_scene") {
    const ok = await onExecuteAction(incident.incident_id, {
      action,
      note: stageNote.trim() || undefined,
    });
    if (ok) {
      setStageNote("");
    }
  }

  async function runFieldProgressNote() {
    const trimmed = fieldNote.trim();
    if (trimmed.length < 3) return;
    const ok = await onExecuteAction(incident.incident_id, {
      action: "progress_note",
      note: trimmed,
    });
    if (ok) {
      setFieldNote("");
    }
  }

  async function runResolve() {
    if (!confirmResolution || resolutionNote.trim().length < 3) return;
    const ok = await onExecuteAction(incident.incident_id, {
      action: "resolve",
      note: resolutionNote.trim(),
      confirm_resolution: true,
    });
    if (ok) {
      setResolutionNote("");
      setConfirmResolution(false);
    }
  }

  const isBusy = busyAction !== null;

  return (
    <div className="pt-3 border-t border-[var(--border-hairline)] space-y-3.5">
      {/* Header & Current Stage */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
          Mission Lifecycle Execution
        </div>
        <span className="text-[11.5px] font-bold px-2.5 py-0.5 rounded-[999px] bg-[#E8F1E7] text-[#123D2B] border border-[#B6D2B2] dark:bg-[#1E3327] dark:text-[#7CE0AC] dark:border-[#325140]">
          Current Stage: {incident.status === "In Progress" ? "On Scene / In Progress" : incident.status}
        </span>
      </div>

      {/* 5-Stage Mission Progress Stepper with Timestamps */}
      <div className="p-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] overflow-x-auto">
        <div className="min-w-[460px] flex items-start justify-between gap-1">
          {MISSION_STAGES.map((stage, idx) => {
            const done = idx < curStageIdx || (isResolved && idx === curStageIdx);
            const active = !isResolved && idx === curStageIdx;
            const milestoneTs = formatUtcShort(incident[stage.tsKey] ?? null);

            return (
              <React.Fragment key={stage.key}>
                <div className="flex flex-col items-center text-center min-w-[78px] shrink-0">
                  <div
                    className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-extrabold border-2 transition-colors ${
                      done
                        ? "bg-[#15965B] border-[#15965B] text-white"
                        : active
                        ? "bg-[#F5C928] border-[#123D2B] text-[#111A17] shadow-[0_0_0_3px_rgba(245,201,40,0.3)]"
                        : "bg-[var(--bg-panel)] border-[var(--border-active)] text-[var(--text-muted)]"
                    }`}
                  >
                    {done ? "✓" : idx + 1}
                  </div>
                  <div
                    className={`mt-1.5 text-[11px] font-bold leading-tight ${
                      done || active ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"
                    }`}
                  >
                    {stage.label}
                  </div>
                  <div className="text-[9.5px] font-mono text-[var(--text-muted)] mt-0.5 min-h-[14px]">
                    {milestoneTs ? milestoneTs.slice(11, 16) + " UTC" : done ? "Recorded" : "Pending"}
                  </div>
                </div>
                {idx < MISSION_STAGES.length - 1 && (
                  <div
                    className={`flex-1 h-[2.5px] mt-3 rounded-full ${
                      idx < curStageIdx ? "bg-[#15965B]" : "bg-[var(--border-hairline)]"
                    }`}
                  />
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Offline Pending Queue Banner */}
      {queuedActions.length > 0 && (
        <div className="p-3 rounded-[9px] bg-[#FEF9E2] dark:bg-[#F5C928]/15 border border-[#EED46D] dark:border-[#F5C928]/45 flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="text-[12px] font-bold text-[#7A5B00] dark:text-[#F5D65C] flex items-center gap-1.5">
              <WifiOff className="w-3.5 h-3.5" />
              <span>
                {queuedActions.length} update{queuedActions.length > 1 ? "s" : ""} queued offline — waiting for server sync
              </span>
            </div>
            <div className="text-[11px] text-[#7A5B00]/90 dark:text-[#F5D65C]/90">
              Pending:{" "}
              {queuedActions.map((q) => actionDisplayLabel(q.action)).join(" → ")}. Server status stays unchanged until synced.
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onRetryQueueSync()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[7px] bg-[#123D2B] text-white text-[11px] font-bold cursor-pointer hover:bg-[#15965B]"
          >
            <RefreshCw className="w-3 h-3" />
            Retry Sync
          </button>
        </div>
      )}

      {/* Server Error / Rejected Transition Banner */}
      {actionError && (
        <div
          role="alert"
          className="p-3 rounded-[9px] bg-[#FEF2F2] dark:bg-[#C93B32]/20 border border-[#E7A9A4] dark:border-[#C93B32]/45 flex items-start justify-between gap-2 text-[12px] text-[#991B1B] dark:text-[#F29B95]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Update Rejected: </span>
              <span>{actionError}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissError}
            className="text-[11px] font-bold underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Next Valid Action Controls (Stages 1, 2, 3, and 5) */}
      {!isResolved && (
        <div className="p-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-active)] space-y-2.5">
          {incident.status === "Team Assigned" && (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="text-[12px] font-bold text-[var(--text-primary)]">
                  Stage 1 — Confirm Assignment Receipt
                </div>
                <span className="text-[10.5px] font-semibold text-[#7A5B00] dark:text-[#F5D65C]">
                  Required First Step
                </span>
              </div>
              <input
                id={`stage-note-${incident.incident_id}`}
                name="stage_note"
                aria-label="Optional acknowledgement note"
                type="text"
                value={stageNote}
                onChange={(e) => setStageNote(e.target.value)}
                placeholder="Optional acknowledgement note (e.g., Team briefed, boarding rescue van)..."
                className="w-full px-3 py-2 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-active)] text-[12.5px] text-[var(--text-primary)]"
              />
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void runStageTransition("acknowledge")}
                className="w-full py-2.5 px-4 rounded-[8px] bg-[#F5C928] hover:bg-[#FFD743] text-[#111A17] text-[13px] font-extrabold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{busyAction === "acknowledge" ? "Acknowledging..." : "Acknowledge Mission"}</span>
              </button>
            </>
          )}

          {incident.status === "Acknowledged" && (
            <>
              <div className="text-[12px] font-bold text-[var(--text-primary)]">
                Stage 2 — Depart for Incident Location
              </div>
              <input
                id={`enroute-note-${incident.incident_id}`}
                name="enroute_note"
                aria-label="Optional travel note"
                type="text"
                value={stageNote}
                onChange={(e) => setStageNote(e.target.value)}
                placeholder="Optional travel note (e.g., En route via Chaderghat main road)..."
                className="w-full px-3 py-2 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-active)] text-[12.5px] text-[var(--text-primary)]"
              />
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void runStageTransition("en_route")}
                className="w-full py-2.5 px-4 rounded-[8px] bg-[#123D2B] hover:bg-[#19513A] text-white text-[13px] font-extrabold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <Truck className="w-4 h-4 text-[#F5C928]" />
                <span>{busyAction === "en_route" ? "Updating..." : "Mark En Route"}</span>
              </button>
            </>
          )}

          {incident.status === "En Route" && (
            <>
              <div className="text-[12px] font-bold text-[var(--text-primary)]">
                Stage 3 — Confirm Arrival On Scene
              </div>
              <input
                id={`onscene-note-${incident.incident_id}`}
                name="onscene_note"
                aria-label="Optional arrival note"
                type="text"
                value={stageNote}
                onChange={(e) => setStageNote(e.target.value)}
                placeholder="Optional arrival note (e.g., Arrived on scene, assessing flood depth)..."
                className="w-full px-3 py-2 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-active)] text-[12.5px] text-[var(--text-primary)]"
              />
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void runStageTransition("on_scene")}
                className="w-full py-2.5 px-4 rounded-[8px] bg-[#D97706] hover:bg-[#B45309] text-white text-[13px] font-extrabold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <Navigation className="w-4 h-4" />
                <span>{busyAction === "on_scene" ? "Confirming Arrival..." : "Mark On Scene"}</span>
              </button>
            </>
          )}

          {incident.status === "In Progress" && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[12px] font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#15965B]" />
                  <span>Stage 5 — Complete &amp; Resolve Mission</span>
                </div>
                <span className="text-[10.5px] font-semibold text-[var(--text-muted)]">
                  Requires confirmation + note
                </span>
              </div>

              <label className="flex items-start gap-2 p-2.5 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] cursor-pointer select-none">
                <input
                  id={`confirm-resolve-${incident.incident_id}`}
                  name="confirm_resolution"
                  type="checkbox"
                  checked={confirmResolution}
                  onChange={(e) => setConfirmResolution(e.target.checked)}
                  className="mt-0.5 accent-[#15965B] w-4 h-4 cursor-pointer"
                />
                <span>
                  I confirm all rescue/restoration work is complete, affected residents are safe, and the site is handed over.
                </span>
              </label>

              <textarea
                id={`resolution-note-${incident.incident_id}`}
                name="resolution_note"
                aria-label="Required resolution summary"
                rows={2}
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                placeholder="Required resolution summary (e.g., Culvert cleared, 5 stranded residents relocated safely, water receding)..."
                className="w-full px-3 py-2 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-active)] text-[12.5px] text-[var(--text-primary)]"
              />

              <button
                type="button"
                disabled={isBusy || !confirmResolution || resolutionNote.trim().length < 3}
                onClick={() => void runResolve()}
                className="w-full py-2.5 px-4 rounded-[8px] bg-[#15965B] hover:bg-[#127D4C] text-white text-[13px] font-extrabold flex items-center justify-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {busyAction === "resolve" ? "Resolving Mission..." : "Mark Mission Resolved"}
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Stage 4 — Field Progress Updates (available during active execution stages) */}
      {isActiveMission && (
        <div className="p-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[12px] font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <MessageSquarePlus className="w-4 h-4 text-[#15965B]" />
              <span>Stage 4 — Submit Field Progress Update</span>
            </div>
            <span className="text-[10.5px] text-[var(--text-muted)]">
              Saved immediately to Authority &amp; Incident Timeline
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {FIELD_NOTE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setFieldNote(preset)}
                className="text-[10.5px] font-semibold px-2 py-1 rounded-[999px] bg-[#E8F1E7] dark:bg-[#1E3327] text-[#123D2B] dark:text-[#C5DAC8] border border-[#C8DEC6] dark:border-[#2F4B3B] hover:border-[#15965B] cursor-pointer"
              >
                + {preset.split(":")[0]}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id={`field-note-${incident.incident_id}`}
              name="field_note"
              aria-label="Field progress update"
              type="text"
              value={fieldNote}
              onChange={(e) => setFieldNote(e.target.value)}
              placeholder="Report deployed resources, rescue progress, obstacles, or changing conditions..."
              className="flex-1 px-3 py-2 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-active)] text-[12.5px] text-[var(--text-primary)]"
            />
            <button
              type="button"
              disabled={isBusy || fieldNote.trim().length < 3}
              onClick={() => void runFieldProgressNote()}
              className="px-4 py-2 rounded-[8px] bg-[#123D2B] hover:bg-[#15965B] text-white text-[12px] font-bold disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer shrink-0"
            >
              {busyAction === "progress_note" ? "Saving..." : "Log Field Update"}
            </button>
          </div>
        </div>
      )}

      {/* Field Updates & Timeline */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)] flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#15965B]" />
            <span>
              Field Updates ({fieldNotes.length}) &amp; Mission Timeline ({timeline.length})
            </span>
          </div>
          {timeline.length > 0 && (
            <button
              type="button"
              onClick={() => setShowFullTimeline((v) => !v)}
              className="text-[11.5px] font-bold text-[var(--accent)] hover:underline cursor-pointer"
            >
              {showFullTimeline ? "Show Field Notes Only" : `Show Full Timeline (${timeline.length})`}
            </button>
          )}
        </div>

        {(showFullTimeline ? chronologicalTimeline : fieldNotes.length > 0 ? fieldNotes : chronologicalTimeline.slice(0, 4)).length === 0 ? (
          <div className="p-2.5 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
            No timeline events logged yet.
          </div>
        ) : (
          <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
            {(showFullTimeline
              ? chronologicalTimeline
              : fieldNotes.length > 0
              ? fieldNotes
              : chronologicalTimeline.slice(0, 4)
            ).map((u) => {
              const isField = u.update_type === "field_note";
              return (
                <div
                  key={u.update_id}
                  className={`p-2.5 rounded-[8px] border text-[12px] flex flex-wrap items-start justify-between gap-2 ${
                    isField
                      ? "bg-[#E8F1E7]/70 dark:bg-[#15965B]/12 border-[#B6D2B2] dark:border-[#15965B]/35"
                      : "bg-[var(--bg-elevated)] border-[var(--border-hairline)]"
                  }`}
                >
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <span
                      className={`inline-block text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded mr-1.5 ${
                        isField
                          ? "bg-[#15965B] text-white"
                          : "bg-[#123D2B]/10 dark:bg-white/10 text-[var(--text-primary)]"
                      }`}
                    >
                      {updateBadgeLabel(u)}
                    </span>
                    <span className="text-[var(--text-primary)] font-medium">{u.note}</span>
                  </div>
                  <span className="text-[10.5px] font-mono text-[var(--text-muted)] shrink-0">
                    {u.updated_at.slice(0, 19).replace("T", " ")} UTC
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
