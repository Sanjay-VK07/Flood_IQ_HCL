"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  Bell,
  ChevronRight,
  CloudRain,
  History,
  LayoutGrid,
  LogOut,
  Megaphone,
  Menu,
  Radio,
  RotateCcw,
  Server,
  ShieldCheck,
  Signal,
  SlidersHorizontal,
  UserCheck,
  Waves,
  X,
} from "lucide-react";
import { useAuth, roleHomePath } from "@/context/AuthContext";
import { useSimulation } from "@/context/SimulationContext";
import { ThemeToggle } from "@/components/ThemeToggle";
import { HyQLogo } from "@/components/HyQBrand";

const NAV_GROUPS = [
  {
    title: "Monitoring & Intelligence",
    items: [
      { href: "/", label: "Command Center", icon: LayoutGrid },
      { href: "/hazards", label: "All-Hazard Command", icon: Activity },
      { href: "/risk", label: "Flood Risk Intelligence", icon: Waves },
      { href: "/preparedness", label: "Preparedness", icon: ShieldCheck },
    ],
  },
  {
    title: "Triage & Coordination",
    items: [
      { href: "/report", label: "Citizen Reporting", icon: Megaphone },
      { href: "/control-room", label: "Response Control Room", icon: Radio },
      { href: "/comms", label: "Field Comms & Voice", icon: Signal },
    ],
  },
  {
    title: "Records & Diagnostics",
    items: [
      { href: "/history", label: "Incident History", icon: History },
      { href: "/system", label: "System Information", icon: Server },
    ],
  },
];

const ROUTE_TITLES: Record<string, string> = {
  "/": "Command Center",
  "/hazards": "All-Hazard Command",
  "/risk": "Flood Risk Intelligence",
  "/preparedness": "Preparedness & SOPs",
  "/report": "Citizen Reporting Intake",
  "/control-room": "Response Control Room",
  "/comms": "Field Comms & Voice",
  "/history": "Incident History",
  "/system": "System Information",
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading: authLoading, logout } = useAuth();
  const { rainfallMm, useSimulation: isSim, setRainfallMm, setUseSimulation, resetDemo, resetting } =
    useSimulation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [draftMm, setDraftMm] = useState<number>(rainfallMm);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDraftMm(rainfallMm);
  }, [rainfallMm]);

  useEffect(() => {
    if (!customOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setCustomOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [customOpen]);

  const isStandalonePortal =
    pathname === "/login" || pathname.startsWith("/citizen") || pathname.startsWith("/team");

  useEffect(() => {
    if (authLoading || isStandalonePortal) return;
    if (!user) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    } else if (user.role !== "authority") {
      router.replace(roleHomePath(user.role));
    }
  }, [authLoading, isStandalonePortal, pathname, router, user]);

  if (isStandalonePortal) {
    return <>{children}</>;
  }

  if (authLoading || !user || user.role !== "authority") {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-6">
        <div className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[14px] p-6 max-w-sm w-full text-center space-y-3 shadow-sm">
          <div className="flex justify-center">
            <HyQLogo variant="light" className="w-14 h-10" />
          </div>
          <div className="text-[16px] font-bold text-[#123D2B] dark:text-[#F7F8F4]">
            HyQ · Hyderabad
          </div>
          <p className="text-[12.5px] text-[var(--text-secondary)]">
            {authLoading ? "Verifying session..." : "Redirecting to portal sign-in..."}
          </p>
          <Link
            href="/login"
            className="inline-block px-4 py-2 rounded-[8px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[12.5px] font-bold"
          >
            Go to Sign In
          </Link>
        </div>
      </div>
    );
  }

  const presets = [
    { mm: 5, label: "5mm Drizzle" },
    { mm: 20, label: "20mm Light" },
    { mm: 50, label: "50mm Monsoon" },
    { mm: 100, label: "100mm Cloudburst" },
  ];

  const pageLabel = ROUTE_TITLES[pathname] || "Operations";

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between p-3.5 bg-[#123D2B] text-[#F7F8F4]">
      <div className="space-y-4 overflow-y-auto pr-0.5">
        {/* HyQ Brand Header */}
        <div className="flex items-center justify-between pb-3 border-b border-[#255A42]">
          <Link href="/" className="flex items-center gap-2 min-w-0">
            <HyQLogo variant="dark" className="w-11 h-8 shrink-0" />
            <div className="min-w-0 leading-none">
              <div className="text-[17px] font-extrabold tracking-tight text-white">
                HyQ
              </div>
              <div className="text-[10.5px] font-semibold text-[#F5C928] tracking-wide mt-0.5 truncate">
                Hyderabad Command
              </div>
            </div>
          </Link>
          <span className="px-2 py-0.5 text-[9.5px] font-bold tracking-wider bg-[#1D543C] border border-[#347558] text-[#F5C928] rounded-[5px] shrink-0 mr-7 lg:mr-0">
            OPS
          </span>
        </div>

        {/* Grouped Navigation */}
        <nav className="space-y-4" aria-label="Municipal Authority Navigation">
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-[0.09em] text-[#8FB59F] px-2 pb-0.5">
                {group.title}
              </div>
              {group.items.map((item) => {
                const active = pathname === item.href;
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-2.5 px-2.5 py-2 rounded-[8px] text-[12.5px] transition-colors border ${
                      active
                        ? "bg-[#1A563D] border-[#F5C928]/70 text-white font-bold shadow-xs"
                        : "border-transparent text-[#D3E4D8] hover:bg-[#194E38] hover:text-white font-medium"
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? "text-[#F5C928]" : "text-[#9DC3AD]"
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                    {active && (
                      <span className="ml-auto w-1.5 h-1.5 rounded-full bg-[#F5C928] shrink-0" />
                    )}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
      </div>

      {/* Footer / User Profile & Scenario Reset */}
      <div className="pt-3 border-t border-[#255A42] space-y-2 shrink-0">
        <div className="p-2.5 rounded-[10px] bg-[#0E3122] border border-[#255A42] text-[11px] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <UserCheck className="w-3.5 h-3.5 text-[#F5C928] shrink-0" />
              <span className="font-semibold text-white truncate">{user.full_name}</span>
            </div>
            <span className="px-1.5 py-0.5 rounded-[4px] bg-[#1A523B] text-[#F5C928] text-[9px] font-bold uppercase border border-[#2F6E51]">
              Officer
            </span>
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

        <button
          type="button"
          onClick={resetDemo}
          disabled={resetting}
          className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-[8px] bg-[#184833] hover:border-[#F5C928] border border-[#2C654B] text-[11.5px] font-semibold text-white transition-colors disabled:opacity-50 cursor-pointer"
        >
          <RotateCcw className={`w-3.5 h-3.5 text-[#F5C928] ${resetting ? "animate-spin" : ""}`} />
          <span>{resetting ? "Resetting..." : "Reset Scenario Data"}</span>
        </button>

        <div className="px-2.5 py-2 rounded-[8px] bg-[#0E3122] border border-[#255A42] text-[10.5px] space-y-1">
          <div className="flex justify-between">
            <span className="font-semibold text-[#D3E4D8]">Hyderabad Coverage</span>
            <span className="text-[#5FD397] font-bold">5 Zones</span>
          </div>
          <div className="flex justify-between text-[#9DC3AD]">
            <span>Dispatch Gate</span>
            <span className="text-[#F5C928] font-semibold">Human Approval</span>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Forest-Green Sidebar */}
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

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Persistent Top Operational Bar */}
        <header className="sticky top-0 z-30 bg-[var(--bg-topbar)]/95 backdrop-blur border-b border-[var(--border-hairline)] px-4 sm:px-5 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 flex-wrap min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden p-1.5 rounded-[7px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
                aria-label="Open navigation"
              >
                <Menu className="w-4 h-4" />
              </button>

              {/* Breadcrumb */}
              <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[12.5px] min-w-0">
                <span className="font-bold text-[#123D2B] dark:text-[#5FD397] whitespace-nowrap">
                  HyQ Hyderabad
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                <span className="font-semibold text-[var(--text-primary)] truncate">
                  {pageLabel}
                </span>
              </nav>

              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-[0.06em] border ${
                  isSim
                    ? "bg-[#FEF2F2] text-[#991B1B] border-[#E7A9A4] dark:bg-[#C93B32]/18 dark:text-[#F29B95] dark:border-[#C93B32]/45"
                    : "bg-[#E8F5EE] text-[#0E683E] border-[#A5D9BE] dark:bg-[#15965B]/18 dark:text-[#5FD397] dark:border-[#15965B]/45"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isSim ? "bg-[var(--critical)]" : "bg-[var(--accent)]"
                  }`}
                />
                {isSim ? "Demo / What-if Mode" : "Live Open-Meteo Forecast"}
              </span>

              <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] font-medium text-[var(--text-secondary)]">
                <CloudRain className="w-3.5 h-3.5 text-[var(--accent)]" />
                {isSim ? `What-if Input: ${rainfallMm} mm` : "Open-Meteo Forecast (Auto)"}
              </span>
            </div>

            {/* Right Controls */}
            <div className="flex items-center gap-2 flex-wrap">
              {isSim && (
                <button
                  type="button"
                  onClick={() => {
                    setUseSimulation(false);
                    setCustomOpen(false);
                  }}
                  className="h-7 px-2.5 rounded-[7px] text-[11px] font-bold bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] cursor-pointer"
                >
                  Return to Live Forecast
                </button>
              )}

              {/* Demo / What-if Popover */}
              <div className="relative" ref={popoverRef}>
                <button
                  type="button"
                  aria-expanded={customOpen}
                  aria-label="Demo / What-if Scenario"
                  onClick={() => {
                    setDraftMm(rainfallMm);
                    setCustomOpen((prev) => !prev);
                  }}
                  className={`h-7 px-2.5 rounded-[7px] text-[11px] font-semibold border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                    isSim
                      ? "bg-[#FEF2F2] text-[#991B1B] border-[#E7A9A4] dark:bg-[#C93B32]/18 dark:text-[#F29B95] dark:border-[#C93B32]/45 font-bold"
                      : "bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-hairline)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>{isSim ? `Demo / What-if (${rainfallMm}mm)` : "Demo / What-if"}</span>
                </button>

                {customOpen && (
                  <div className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-68 p-3.5 rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] shadow-lg z-50 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Demo / What-if Only
                      </span>
                      <button
                        type="button"
                        onClick={() => setUseSimulation(!isSim)}
                        className={`px-2 py-0.5 rounded-[5px] text-[10px] font-bold uppercase border cursor-pointer ${
                          isSim
                            ? "bg-[#FEF2F2] text-[#991B1B] border-[#E7A9A4] dark:bg-[#C93B32]/20 dark:text-[#F29B95] dark:border-[#C93B32]/45"
                            : "bg-[#E8F5EE] text-[#0E683E] border-[#A5D9BE] dark:bg-[#15965B]/20 dark:text-[#5FD397] dark:border-[#15965B]/45"
                        }`}
                      >
                        {isSim ? "Demo Active" : "Live Mode"}
                      </button>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Optional presentation/testing scenario. Does not replace or feed live Open-Meteo forecasts.
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {presets.map((p) => (
                        <button
                          key={p.mm}
                          type="button"
                          onClick={() => {
                            setDraftMm(p.mm);
                            setUseSimulation(true);
                            setRainfallMm(p.mm);
                            setCustomOpen(false);
                          }}
                          className="px-2 py-1 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--accent)] text-[10.5px] font-semibold text-[var(--text-secondary)] cursor-pointer"
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    {isSim ? (
                      <>
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[12px]">
                            <span className="text-[var(--text-secondary)]">Scenario Rainfall</span>
                            <span className="font-bold text-[var(--accent)]">{draftMm} mm</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={150}
                            step={5}
                            value={draftMm}
                            onChange={(e) => setDraftMm(Number(e.target.value))}
                            className="w-full accent-[var(--accent)] cursor-pointer"
                            aria-label="Custom Scenario Rainfall (mm)"
                          />
                        </div>
                        <div className="flex items-center justify-end gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => setCustomOpen(false)}
                            className="px-2.5 py-1 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] font-semibold text-[var(--text-secondary)] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setUseSimulation(true);
                              setRainfallMm(draftMm);
                              setCustomOpen(false);
                            }}
                            className="px-3 py-1 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11px] font-bold cursor-pointer"
                          >
                            Apply
                          </button>
                        </div>
                      </>
                    ) : (
                      <p className="text-[11.5px] text-[var(--text-secondary)]">
                        Weather Data mode retrieves Open-Meteo rainfall with automatic offline fallback. Switch to{" "}
                        <strong>Demo Active</strong> to test custom rainfall inputs.
                      </p>
                    )}
                  </div>
                )}
              </div>

              <Link
                href="/control-room"
                title="Open Response Control Room alerts"
                aria-label="Open Response Control Room alerts"
                className="relative p-1.5 rounded-[7px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--accent)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Bell className="w-3.5 h-3.5" />
                <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#F5C928]" />
              </Link>

              <ThemeToggle compact />
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-5 max-w-[1520px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
