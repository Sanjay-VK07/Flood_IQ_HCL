"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronRight,
  ExternalLink,
  History,
  LogOut,
  MapPin,
  Menu,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { roleHomePath, useAuth } from "@/context/AuthContext";
import { useAutoPoll } from "@/hooks/useAutoPoll";
import { api } from "@/lib/api";
import { ThemeToggle } from "@/components/ThemeToggle";
import { HyQLogo } from "@/components/HyQBrand";
import { IncidentLocationMap } from "@/components/IncidentLocationMap";
import { MissionLifecyclePanel } from "@/components/MissionLifecyclePanel";
import { VoiceAudioPlayer } from "@/components/VoiceAudioPlayer";
import { formatReportLanguageLabel } from "@/lib/citizenI18n";
import {
  clearTeamSyncRejections,
  flushTeamOfflineQueue,
  getTeamOfflineQueue,
  getTeamSyncRejections,
  submitMissionWithOfflineQueue,
  type QueuedTeamAction,
  type TeamSyncRejection,
} from "@/lib/teamOfflineQueue";
import type { CheckinState, Incident, IncidentUpdate, MissionActionType, ResponseTeam } from "@/lib/types";

type TeamTab = "active" | "completed" | "unit";

const STATUS_BADGE: Record<string, string> = {
  "Team Assigned":
    "bg-[#FEF9E2] text-[#7A5B00] border-[#EED46D] dark:bg-[#F5C928]/20 dark:text-[#F5D65C] dark:border-[#F5C928]/45",
  Acknowledged:
    "bg-[#E8F1E7] text-[#123D2B] border-[#B6D2B2] dark:bg-[#15965B]/20 dark:text-[#7CE0AC] dark:border-[#15965B]/45",
  "En Route":
    "bg-[#FEF9E2] text-[#7A5B00] border-[#D9B43A] dark:bg-[#F5C928]/25 dark:text-[#F5D65C] dark:border-[#F5C928]/50",
  "In Progress":
    "bg-[#FFF7ED] text-[#9A4A0B] border-[#F6C78A] dark:bg-[#D97706]/20 dark:text-[#F5B76E] dark:border-[#D97706]/45",
  Resolved:
    "bg-[#E8F5EE] text-[#0E683E] border-[#A5D9BE] dark:bg-[#15965B]/20 dark:text-[#5FD397] dark:border-[#15965B]/45",
};

export default function TeamPortalPage() {
  const router = useRouter();
  const { user, loading: authLoading, logout } = useAuth();

  const [tab, setTab] = useState<TeamTab>("active");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [team, setTeam] = useState<ResponseTeam | null>(null);
  const [incidents, setIncidents] = useState<(Incident & { checkin_state?: CheckinState })[]>([]);
  const [checkinIntervalMinutes, setCheckinIntervalMinutes] = useState<number>(15);
  const [checkinStatuses, setCheckinStatuses] = useState<Record<string, "OK" | "Delayed" | "Need Assistance">>({});
  const [checkinNotes, setCheckinNotes] = useState<Record<string, string>>({});
  const [checkinBusyId, setCheckinBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyActionMap, setBusyActionMap] = useState<Record<string, string | null>>({});
  const [actionErrors, setActionErrors] = useState<Record<string, string | null>>({});
  const [timelines, setTimelines] = useState<Record<string, IncidentUpdate[]>>({});
  const [queuedActions, setQueuedActions] = useState<QueuedTeamAction[]>([]);
  const [syncRejections, setSyncRejections] = useState<TeamSyncRejection[]>([]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.replace("/login?next=/team");
    } else if (user.role !== "response_team") {
      router.replace(roleHomePath(user.role));
    }
  }, [authLoading, router, user]);

  const refreshTimelinesForActive = useCallback(async (list: Incident[]) => {
    const active = list.filter((i) => i.status !== "Resolved");
    if (active.length === 0) return;
    const settled = await Promise.all(
      active.map(async (inc) => {
        try {
          const tl = await api.getTimeline(inc.incident_id);
          return [inc.incident_id, tl] as const;
        } catch {
          return null;
        }
      })
    );
    setTimelines((prev) => {
      const next = { ...prev };
      for (const entry of settled) {
        if (entry) next[entry[0]] = entry[1];
      }
      return next;
    });
  }, []);

  const syncQueueState = useCallback(() => {
    setQueuedActions(getTeamOfflineQueue());
    setSyncRejections(getTeamSyncRejections());
  }, []);

  const loadAssigned = useCallback(async () => {
    if (!user || user.role !== "response_team") return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listTeamIncidents();
      setTeam(res.team);
      setIncidents(res.incidents);
      void refreshTimelinesForActive(res.incidents);
      if (res.checkin_interval_minutes) setCheckinIntervalMinutes(res.checkin_interval_minutes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load assigned incidents.");
    } finally {
      setLoading(false);
    }
  }, [refreshTimelinesForActive, user]);

  useEffect(() => {
    syncQueueState();
    void loadAssigned();
    const onQueueFlushed = () => {
      syncQueueState();
      void loadAssigned();
    };
    window.addEventListener("hyq:team-queue-flushed", onQueueFlushed);
    return () => window.removeEventListener("hyq:team-queue-flushed", onQueueFlushed);
  }, [loadAssigned, syncQueueState]);

  useAutoPoll(
    useCallback(async () => {
      if (!user || user.role !== "response_team") return;
      try {
        const res = await api.listTeamIncidents();
        setTeam(res.team);
        setIncidents(res.incidents);
        void refreshTimelinesForActive(res.incidents);
        if (res.checkin_interval_minutes) setCheckinIntervalMinutes(res.checkin_interval_minutes);
      } catch {
        // silent background poll
      }
    }, [refreshTimelinesForActive, user]),
    Boolean(user && user.role === "response_team"),
    4000
  );

  async function handleMissionAction(
    incidentId: string,
    payload: {
      action: MissionActionType;
      note?: string;
      confirm_resolution?: boolean;
    }
  ): Promise<boolean> {
    if (busyActionMap[incidentId]) return false;
    setBusyActionMap((prev) => ({ ...prev, [incidentId]: payload.action }));
    setActionErrors((prev) => ({ ...prev, [incidentId]: null }));
    setError(null);
    try {
      const outcome = await submitMissionWithOfflineQueue(incidentId, payload);
      syncQueueState();
      if (outcome.status === "synced") {
        setIncidents((prev) =>
          prev.map((item) =>
            item.incident_id === incidentId ? { ...item, ...outcome.result.incident } : item
          )
        );
        setTimelines((prev) => ({ ...prev, [incidentId]: outcome.result.timeline }));
        await loadAssigned();
      }
      return true;
    } catch (err) {
      setActionErrors((prev) => ({
        ...prev,
        [incidentId]: err instanceof Error ? err.message : "Failed to update mission status.",
      }));
      return false;
    } finally {
      setBusyActionMap((prev) => ({ ...prev, [incidentId]: null }));
    }
  }

  async function handleRetryQueueSync(): Promise<void> {
    await flushTeamOfflineQueue();
    syncQueueState();
    await loadAssigned();
  }

  async function handleManualCheckin(incidentId: string) {
    setCheckinBusyId(incidentId);
    setError(null);
    try {
      const st = checkinStatuses[incidentId] || "OK";
      const note = checkinNotes[incidentId]?.trim() || undefined;
      await api.submitTeamCheckin(incidentId, st, note);
      setCheckinNotes((prev) => ({ ...prev, [incidentId]: "" }));
      await loadAssigned();
      if (timelines[incidentId]) {
        const tl = await api.getTimeline(incidentId);
        setTimelines((prev) => ({ ...prev, [incidentId]: tl }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit safety check-in.");
    } finally {
      setCheckinBusyId(null);
    }
  }

  if (authLoading || !user || user.role !== "response_team") {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-6">
        <div className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[14px] p-6 max-w-sm w-full text-center space-y-3 shadow-sm">
          <div className="flex justify-center">
            <HyQLogo variant="light" className="w-14 h-10" />
          </div>
          <div className="text-[15px] font-bold">HyQ Emergency Response Team Portal</div>
          <p className="text-[12px] text-[var(--text-secondary)]">
            {authLoading ? "Verifying team credentials..." : "Redirecting to sign in..."}
          </p>
          <Link
            href="/login"
            className="inline-block px-4 py-2 rounded-[8px] bg-[var(--accent)] text-[var(--accent-fg)] text-[12px] font-bold"
          >
            Go to Sign In
          </Link>
        </div>
      </div>
    );
  }

  const assignedCount = incidents.filter((i) => i.status === "Team Assigned").length;
  const activeCount = incidents.filter(
    (i) => i.status === "Acknowledged" || i.status === "En Route" || i.status === "In Progress"
  ).length;
  const resolvedCount = incidents.filter((i) => i.status === "Resolved").length;
  const activeIncidents = incidents.filter((i) => i.status !== "Resolved");
  const resolvedIncidents = incidents.filter((i) => i.status === "Resolved");

  const NAV_ITEMS: { id: TeamTab; label: string; icon: React.ComponentType<{ className?: string }>; count?: number }[] = [
    { id: "active", label: "Active Dispatches", icon: Radio, count: activeIncidents.length },
    { id: "completed", label: "Completed History", icon: History, count: resolvedIncidents.length },
    { id: "unit", label: "Unit Status & Base", icon: ShieldCheck },
  ];

  const activeNav = NAV_ITEMS.find((n) => n.id === tab) ?? NAV_ITEMS[0];

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between p-3.5 bg-[#123D2B] text-[#F7F8F4]">
      <div className="space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[#255A42]">
          <div className="flex items-center gap-2 min-w-0">
            <HyQLogo variant="dark" className="w-11 h-8 shrink-0" />
            <div className="min-w-0 leading-none">
              <div className="text-[17px] font-extrabold tracking-tight text-white">HyQ</div>
              <div className="text-[10.5px] font-semibold text-[#F5C928] tracking-wide mt-0.5 truncate">
                Field Responder
              </div>
            </div>
          </div>
          <span className="px-2 py-0.5 text-[9.5px] font-bold tracking-wider bg-[#1D543C] border border-[#347558] text-[#F5C928] rounded-[5px] shrink-0 mr-7 lg:mr-0">
            UNIT
          </span>
        </div>

        <nav className="space-y-1" aria-label="Response Team Navigation">
          <div className="text-[10px] font-bold uppercase tracking-[0.09em] text-[#8FB59F] px-2 pb-1">
            Field Operations
          </div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setMobileOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2.5 rounded-[8px] text-[12.5px] transition-colors border cursor-pointer text-left ${
                  active
                    ? "bg-[#1A563D] border-[#F5C928]/70 text-white font-bold shadow-xs"
                    : "border-transparent text-[#D3E4D8] hover:bg-[#194E38] hover:text-white font-medium"
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? "text-[#F5C928]" : "text-[#9DC3AD]"}`} />
                <span className="truncate">{item.label}</span>
                {item.count != null && (
                  <span
                    className={`ml-auto px-1.5 py-0.5 rounded-[4px] text-[10px] font-bold ${
                      active ? "bg-[#F5C928] text-[#111A17]" : "bg-[#0E3122] text-[#D3E4D8]"
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="pt-3 border-t border-[#255A42] space-y-2 shrink-0">
        <div className="p-2.5 rounded-[10px] bg-[#0E3122] border border-[#255A42] text-[11px] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <UserCheck className="w-3.5 h-3.5 text-[#F5C928] shrink-0" />
              <span className="font-semibold text-white truncate">
                {team?.team_name || user.full_name}
              </span>
            </div>
            <span className="px-1.5 py-0.5 rounded-[4px] bg-[#15965B]/25 text-[#5FD397] text-[9px] font-bold uppercase border border-[#15965B]/50">
              {team?.status || "Active"}
            </span>
          </div>
          <div className="text-[10.5px] text-[#9DC3AD] truncate">
            {team?.specialty || "Emergency Response Unit"}
          </div>
          <button
            type="button"
            onClick={async () => {
              await logout();
              router.replace("/login");
            }}
            className="w-full flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-[6px] bg-[#184833] hover:bg-[#1F5A41] border border-[#2E6B4F] text-[11px] font-semibold text-[#E8F1E7] transition-colors cursor-pointer"
          >
            <LogOut className="w-3 h-3" />
            <span>Sign Out / Switch Role</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[248px] shrink-0 bg-[#123D2B] border-r border-[#245740] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[1100] lg:hidden flex">
          <div className="w-[252px] bg-[#123D2B] border-r border-[#245740] h-full relative">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute top-3 right-3 text-[#D3E4D8] hover:text-white cursor-pointer"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
            {sidebarContent}
          </div>
          <div className="flex-1 bg-black/50" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0 pb-16">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 bg-[var(--bg-topbar)]/95 backdrop-blur border-b border-[var(--border-hairline)] px-4 sm:px-6 py-2.5">
          <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden p-1.5 rounded-[7px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
                aria-label="Open menu"
              >
                <Menu className="w-4 h-4" />
              </button>
              <div className="lg:hidden shrink-0">
                <HyQLogo variant="light" className="w-9 h-6" />
              </div>
              <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[12.5px] min-w-0">
                <span className="font-bold text-[#123D2B] dark:text-[#5FD397] whitespace-nowrap">
                  HyQ Hyderabad
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                <span className="font-semibold text-[var(--text-primary)] truncate">
                  {activeNav.label}
                </span>
              </nav>
              <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full bg-[#FEF9E2] dark:bg-[#F5C928]/18 border border-[#EED46D] dark:border-[#F5C928]/45 text-[#7A5B00] dark:text-[#F5D65C] text-[10px] font-bold uppercase">
                Field Ops
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <ThemeToggle compact />
              <button
                type="button"
                onClick={() => void loadAssigned()}
                className="p-2 rounded-[7px] bg-[var(--bg-elevated)] hover:border-[var(--accent)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label="Refresh assigned queue"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                onClick={async () => {
                  await logout();
                  router.replace("/login");
                }}
                className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[7px] bg-[var(--bg-elevated)] hover:border-[var(--accent)] border border-[var(--border-hairline)] text-[11.5px] font-semibold text-[var(--text-primary)] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            </div>
          </div>
        </header>

        <main className="max-w-5xl w-full mx-auto px-4 sm:px-6 pt-4 space-y-4">
          {/* Tactical Unit Banner */}
          <div className="p-4 rounded-[14px] bg-[#123D2B] border border-[#2A684C] text-white flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-3">
              <span className="w-3 h-3 rounded-full bg-[#4ADE80] shadow-[0_0_8px_#4ADE80] shrink-0" />
              <div>
                <div className="text-[13px] font-bold uppercase tracking-wider text-[#F5C928]">
                  {team?.team_name || user.full_name} · {team?.team_id || user.team_id}
                </div>
                <div className="text-[11.5px] text-[#D3E4D8]">
                  Base Zone: {team?.base_zone || "Assigned Sector"} · {team?.specialty || "Rescue Unit"} · Auto-Refresh (4s)
                </div>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full bg-[#1A523B] border border-[#F5C928]/50 text-[11px] font-bold text-[#F5C928] inline-flex items-center gap-1.5">
              <Radio className="w-3.5 h-3.5" />
              ASSIGNED QUEUE ({activeIncidents.length})
            </span>
          </div>

          {/* Mobile / Tablet Tabs */}
          <div className="flex lg:hidden gap-1.5 bg-[var(--bg-panel)] p-1.5 rounded-[10px] border border-[var(--border-hairline)]">
            {NAV_ITEMS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex-1 py-2 px-2 rounded-[7px] text-[11.5px] font-semibold cursor-pointer ${
                    active
                      ? "bg-[#123D2B] text-[#F5C928] font-bold"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Queue KPIs */}
          <div className="grid grid-cols-3 gap-3">
            <div
              style={{ boxShadow: "var(--card-shadow)" }}
              className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-4 border-l-[#F5C928] rounded-[12px] p-3.5"
            >
              <div className="text-[10.5px] font-bold uppercase text-[var(--text-muted)]">
                New Dispatch
              </div>
              <div className="text-[22px] font-bold text-[#A97A07] dark:text-[#F5C928] mt-0.5">
                {assignedCount}
              </div>
            </div>
            <div
              style={{ boxShadow: "var(--card-shadow)" }}
              className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-4 border-l-[#D97706] rounded-[12px] p-3.5"
            >
              <div className="text-[10.5px] font-bold uppercase text-[var(--text-muted)]">
                Active Field
              </div>
              <div className="text-[22px] font-bold text-[#D97706] dark:text-[#F5B76E] mt-0.5">
                {activeCount}
              </div>
            </div>
            <div
              style={{ boxShadow: "var(--card-shadow)" }}
              className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-4 border-l-[#15965B] rounded-[12px] p-3.5"
            >
              <div className="text-[10.5px] font-bold uppercase text-[var(--text-muted)]">
                Resolved
              </div>
              <div className="text-[22px] font-bold text-[#15965B] dark:text-[#5FD397] mt-0.5">
                {resolvedCount}
              </div>
            </div>
          </div>

          <div className="p-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-secondary)] flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <span>
              Showing only incidents approved and dispatched to{" "}
              <strong className="text-[var(--text-primary)]">{team?.team_id || user.team_id}</strong>{" "}
              by Municipal Authority.
            </span>
          </div>

          {error && (
            <div className="p-3 rounded-[10px] bg-[#FEF2F2] dark:bg-[#C93B32]/18 border border-[#E7A9A4] dark:border-[#C93B32]/45 text-[12.5px] text-[#991B1B] dark:text-[#F29B95]">
              {error}
            </div>
          )}

          {syncRejections.length > 0 && (
            <div className="p-3 rounded-[10px] bg-[#FEF2F2] dark:bg-[#C93B32]/18 border border-[#E7A9A4] dark:border-[#C93B32]/45 text-[12.5px] text-[#991B1B] dark:text-[#F29B95] flex items-start justify-between gap-3">
              <div className="space-y-0.5">
                <div className="font-bold">Queued offline mission updates rejected on sync:</div>
                {syncRejections.map((r) => (
                  <div key={r.client_update_id} className="text-[12px]">
                    <span className="font-mono font-bold">{r.incident_id}</span> ({r.action}): {r.error}
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  clearTeamSyncRejections();
                  setSyncRejections([]);
                }}
                className="text-[11px] font-bold underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {tab === "unit" && (
            <div
              style={{ boxShadow: "var(--card-shadow)" }}
              className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[12px] p-5 space-y-3"
            >
              <h2 className="text-[16px] font-bold text-[var(--text-primary)]">
                Assigned Unit Profile &amp; Staging Telemetry
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12.5px]">
                <div className="p-3 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[10.5px] font-bold uppercase text-[var(--text-muted)]">Unit Name</div>
                  <div className="font-bold text-[var(--text-primary)] mt-0.5">{team?.team_name || user.full_name}</div>
                </div>
                <div className="p-3 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[10.5px] font-bold uppercase text-[var(--text-muted)]">Specialty</div>
                  <div className="font-bold text-[var(--text-primary)] mt-0.5">{team?.specialty || "Emergency Response"}</div>
                </div>
                <div className="p-3 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[10.5px] font-bold uppercase text-[var(--text-muted)]">Base Zone</div>
                  <div className="font-bold text-[var(--text-primary)] mt-0.5">{team?.base_zone || "—"}</div>
                </div>
                <div className="p-3 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <div className="text-[10.5px] font-bold uppercase text-[var(--text-muted)]">Current Status</div>
                  <div className="font-bold text-[var(--accent)] mt-0.5">{team?.status || "Available"}</div>
                </div>
              </div>
            </div>
          )}

          {(tab === "active" || tab === "completed") && (
            <>
              {tab === "active" && (
                <>
                  {loading && incidents.length === 0 ? (
                    <div className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[12px] p-6 text-center text-[13px] text-[var(--text-secondary)]">
                      Loading assigned dispatch queue...
                    </div>
                  ) : activeIncidents.length === 0 ? (
                    <div
                      style={{ boxShadow: "var(--card-shadow)" }}
                      className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[12px] p-6 text-center space-y-2"
                    >
                      <div className="text-[15px] font-bold text-[var(--text-primary)]">
                        No Active Incidents
                      </div>
                      <p className="text-[12.5px] text-[var(--text-secondary)]">
                        Your unit currently has no active dispatched incidents. Stand by for Municipal Authority
                        approval.
                        {resolvedCount > 0 && ` ${resolvedCount} mission${resolvedCount > 1 ? "s" : ""} resolved.`}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {activeIncidents.map((inc) => {
                        const tl = timelines[inc.incident_id] || [];
                        const isCrit = inc.priority_score >= 75;
                        const cardBorder = isCrit
                          ? "border-l-[4px] border-l-[#C93B32]"
                          : inc.status === "Team Assigned"
                          ? "border-l-[4px] border-l-[#F5C928]"
                          : "border-l-[4px] border-l-[#15965B]";

                        return (
                          <div
                            key={inc.incident_id}
                            style={{ boxShadow: "var(--card-shadow)" }}
                            className={`bg-[var(--bg-panel)] border border-[var(--border-hairline)] ${cardBorder} rounded-[12px] p-4 sm:p-5 space-y-3.5`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span
                                    className={`px-2 py-0.5 rounded-[5px] text-white text-[10.5px] font-bold uppercase ${
                                      isCrit ? "bg-[#C93B32]" : "bg-[#123D2B]"
                                    }`}
                                  >
                                    Priority {inc.priority_score}
                                  </span>
                                  <span className="font-mono text-[12.5px] font-bold text-[var(--text-muted)]">
                                    #{inc.incident_id}
                                  </span>
                                  {Boolean(inc.vulnerable_flag) && (
                                    <span className="px-2 py-0.5 rounded-[5px] bg-[#FEF9E2] dark:bg-[#F5C928]/18 border border-[#EED46D] dark:border-[#F5C928]/45 text-[#7A5B00] dark:text-[#F5D65C] text-[10.5px] font-bold">
                                      {inc.vulnerable_group || "Vulnerable Group"}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[13px] font-semibold text-[var(--text-secondary)] flex flex-wrap items-center gap-1.5 mt-1.5">
                                  <MapPin className="w-4 h-4 text-[var(--accent)]" />
                                  <span>
                                    {inc.zone_name || inc.zone_id} {inc.location_text ? `· ${inc.location_text}` : ""}
                                  </span>
                                  {inc.latitude != null && inc.longitude != null ? (
                                    <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-primary)]">
                                      {inc.latitude.toFixed(5)}, {inc.longitude.toFixed(5)}
                                    </span>
                                  ) : (
                                    <span className="text-[10.5px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#FEF9E2] dark:bg-[#F5C928]/15 text-[#7A5B00] dark:text-[#F5D65C] border border-[#EED46D] dark:border-[#F5C928]/40">
                                      Approximate location
                                    </span>
                                  )}
                                </div>
                              </div>

                              <span
                                className={`px-2.5 py-1 rounded-[6px] text-[11px] font-bold border shrink-0 ${
                                  STATUS_BADGE[inc.status] ||
                                  "bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-hairline)]"
                                }`}
                              >
                                {inc.status}
                              </span>
                            </div>

                            <div className="space-y-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--accent)]">
                                  Language: {formatReportLanguageLabel(inc.report_language)}
                                </span>
                              </div>
                              {inc.description ? (
                                <p className="text-[14px] text-[var(--text-primary)] leading-relaxed">
                                  {inc.description}
                                </p>
                              ) : (
                                <p className="text-[13px] italic text-[var(--text-muted)]">
                                  Voice-only report (no typed description)
                                </p>
                              )}
                              {inc.voice_audio_path && (
                                <VoiceAudioPlayer
                                  incidentId={inc.incident_id}
                                  durationSec={inc.voice_duration_sec}
                                  transcript={inc.voice_transcript}
                                  transcriptStatus={inc.voice_transcript_status}
                                  transcriptConfidence={inc.voice_transcript_confidence}
                                />
                              )}
                            </div>

                            {/* 3-Card Telemetry Row */}
                            <div className="grid grid-cols-3 gap-2 text-[12px]">
                              <div className="p-2.5 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                                <div className="text-[10px] font-bold uppercase text-[var(--text-muted)]">
                                  Affected
                                </div>
                                <div className="font-bold text-[var(--text-primary)] flex items-center gap-1 mt-0.5">
                                  <Users className="w-3.5 h-3.5 text-[var(--accent)]" />
                                  {inc.people_affected}
                                </div>
                              </div>
                              <div className="p-2.5 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                                <div className="text-[10px] font-bold uppercase text-[var(--text-muted)]">
                                  Category
                                </div>
                                <div className="font-bold text-[var(--text-primary)] truncate mt-0.5">
                                  {inc.ai_category || inc.reported_category}
                                </div>
                              </div>
                              <div className="p-2.5 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                                <div className="text-[10px] font-bold uppercase text-[var(--text-muted)]">
                                  Urgency
                                </div>
                                <div className="font-bold text-[var(--critical)] mt-0.5">
                                  {inc.ai_urgency || "Medium"}
                                </div>
                              </div>
                            </div>

                            {inc.ai_rationale && (
                              <div className="p-3 rounded-[8px] bg-[var(--bg-elevated)] border-l-4 border-[var(--accent)] text-[12px] text-[var(--text-secondary)]">
                                <strong className="text-[var(--accent)] uppercase text-[10.5px] block mb-0.5">
                                  INCIDENT SUMMARY
                                </strong>
                                <div>{inc.ai_rationale}</div>
                                <div className="text-[10.5px] text-[var(--text-muted)] mt-1">
                                  Automated triage suggestion — officer review required.
                                </div>
                              </div>
                            )}

                            {/* Incident Destination Map */}
                            <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <div className="text-[11px] font-bold uppercase text-[var(--text-secondary)]">
                                    Incident Navigation Map
                                  </div>
                                  {inc.latitude != null && inc.longitude != null ? (
                                    <p className="text-[12px] text-[var(--text-muted)]">
                                      Destination pin saved by reporter ({inc.latitude.toFixed(5)},{" "}
                                      {inc.longitude.toFixed(5)}).
                                      {inc.location_text ? ` Landmark: ${inc.location_text}.` : ""}
                                    </p>
                                  ) : (
                                    <p className="text-[12px] text-[#7A5B00] dark:text-[#F5D65C]">
                                      Approximate location (zone-level only — no exact coordinates provided).
                                      {inc.location_text
                                        ? ` Use reported landmark: ${inc.location_text}.`
                                        : ` Centered on ${inc.zone_name || inc.zone_id} zone area.`}
                                    </p>
                                  )}
                                </div>
                                {inc.latitude != null && inc.longitude != null && (
                                  <a
                                    href={`https://www.google.com/maps/search/?api=1&query=${inc.latitude},${inc.longitude}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[7px] border border-[var(--border-active)] bg-[var(--bg-panel)] hover:border-[var(--accent)] text-[11.5px] font-bold text-[var(--accent)]"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                    Open in Maps
                                  </a>
                                )}
                              </div>
                              <IncidentLocationMap
                                latitude={inc.latitude}
                                longitude={inc.longitude}
                                fallbackLat={inc.zone_latitude ?? 17.385}
                                fallbackLon={inc.zone_longitude ?? 78.4867}
                                approximate={inc.latitude == null || inc.longitude == null}
                                label={inc.location_text || inc.zone_name || inc.zone_id}
                                height={200}
                              />
                            </div>

                            {inc.photo_data_url && (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img
                                src={inc.photo_data_url}
                                alt="Citizen uploaded incident evidence"
                                className="max-h-48 rounded-[8px] border border-[var(--border-hairline)] object-cover"
                              />
                            )}

                            {inc.status !== "Resolved" && (
                              <div className="p-3 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                                  <span className="font-bold uppercase tracking-wider text-[var(--accent)]">
                                    Responder Safety Check-In (every {inc.checkin_state?.interval_minutes ?? checkinIntervalMinutes} min)
                                  </span>
                                  {inc.checkin_state?.is_overdue ? (
                                    <span className="px-2 py-0.5 rounded bg-[#FEF2F2] dark:bg-[#D9635C]/20 border border-[#DCA8A3] dark:border-[#D9635C]/45 text-[#991B1B] dark:text-[#EFC3BE] font-bold text-[10.5px]">
                                      Overdue by {inc.checkin_state.minutes_overdue} min — late check-in allowed
                                    </span>
                                  ) : inc.checkin_state?.due_at ? (
                                    <span className="text-[11px] text-[var(--text-muted)]">
                                      Next due: {inc.checkin_state.due_at.slice(11, 16)} UTC
                                    </span>
                                  ) : null}
                                </div>
                                {inc.checkin_state?.last_checkin && (
                                  <div className="text-[11px] text-[var(--text-secondary)]">
                                    Last check-in: <b>{inc.checkin_state.last_checkin.status}</b> at{" "}
                                    {inc.checkin_state.last_checkin.checked_in_at.slice(0, 19).replace("T", " ")} UTC
                                    {inc.checkin_state.last_checkin.is_late ? " (Late)" : ""}
                                  </div>
                                )}
                                <div className="flex flex-wrap items-center gap-2">
                                  <select
                                    aria-label={`Safety check-in status for ${inc.incident_id}`}
                                    value={checkinStatuses[inc.incident_id] || "OK"}
                                    onChange={(e) =>
                                      setCheckinStatuses((prev) => ({
                                        ...prev,
                                        [inc.incident_id]: e.target.value as "OK" | "Delayed" | "Need Assistance",
                                      }))
                                    }
                                    className="px-2.5 py-1.5 rounded-[6px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)]"
                                  >
                                    <option value="OK">OK — Safe on assignment</option>
                                    <option value="Delayed">Delayed — En route / blocked</option>
                                    <option value="Need Assistance">Need Assistance — Officer alert</option>
                                  </select>
                                  <input
                                    type="text"
                                    value={checkinNotes[inc.incident_id] || ""}
                                    onChange={(e) =>
                                      setCheckinNotes((prev) => ({ ...prev, [inc.incident_id]: e.target.value }))
                                    }
                                    placeholder="Optional check-in note..."
                                    className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-[6px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)]"
                                  />
                                  <button
                                    type="button"
                                    disabled={checkinBusyId === inc.incident_id}
                                    onClick={() => void handleManualCheckin(inc.incident_id)}
                                    className="px-3 py-1.5 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] font-bold text-[12px] disabled:opacity-50 cursor-pointer"
                                  >
                                    {checkinBusyId === inc.incident_id ? "Checking in..." : "Check In Now"}
                                  </button>
                                </div>
                              </div>
                            )}

                            <MissionLifecyclePanel
                              incident={inc}
                              timeline={tl}
                              queuedActions={queuedActions.filter((q) => q.incident_id === inc.incident_id)}
                              busyAction={busyActionMap[inc.incident_id] || null}
                              actionError={actionErrors[inc.incident_id] || null}
                              onExecuteAction={handleMissionAction}
                              onRetryQueueSync={handleRetryQueueSync}
                              onDismissError={() =>
                                setActionErrors((prev) => ({ ...prev, [inc.incident_id]: null }))
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {(tab === "completed" || (tab === "active" && resolvedIncidents.length > 0)) && (
                <div
                  style={{ boxShadow: "var(--card-shadow)" }}
                  className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[12px] p-4 space-y-2.5"
                >
                  <div className="text-[12px] font-bold text-[var(--text-secondary)] uppercase tracking-wide">
                    Completed Missions ({resolvedIncidents.length})
                  </div>
                  {resolvedIncidents.length === 0 ? (
                    <p className="text-[12px] text-[var(--text-muted)]">No completed missions recorded yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {resolvedIncidents.map((inc) => (
                        <div
                          key={inc.incident_id}
                          className="p-3 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-1 text-[12px] text-[var(--text-secondary)]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-bold text-[var(--text-primary)]">{inc.incident_id}</span>
                            <span className="truncate flex-1">{inc.ai_category || inc.reported_category} · {inc.location_text || inc.zone_id}</span>
                            <span className="px-2 py-0.5 rounded-[5px] bg-[#E8F5EE] dark:bg-[#15965B]/20 border border-[#A5D9BE] dark:border-[#15965B]/45 text-[#0E683E] dark:text-[#5FD397] text-[10.5px] font-bold shrink-0">
                              Resolved
                            </span>
                          </div>
                          {inc.resolution_note && (
                            <div className="text-[11.5px] text-[var(--text-primary)]">
                              <span className="font-bold text-[#15965B]">Resolution: </span>
                              {inc.resolution_note}
                            </div>
                          )}
                          {(inc.acknowledged_at || inc.en_route_at || inc.on_scene_at || inc.resolved_at) && (
                            <div className="text-[10.5px] font-mono text-[var(--text-muted)] flex flex-wrap gap-x-3 gap-y-0.5">
                              {inc.acknowledged_at && <span>Ack: {inc.acknowledged_at.slice(11, 16)}</span>}
                              {inc.en_route_at && <span>En Route: {inc.en_route_at.slice(11, 16)}</span>}
                              {inc.on_scene_at && <span>On Scene: {inc.on_scene_at.slice(11, 16)}</span>}
                              {inc.resolved_at && <span>Resolved: {inc.resolved_at.slice(11, 16)} UTC</span>}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
