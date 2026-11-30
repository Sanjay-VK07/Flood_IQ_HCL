"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutGrid,
  Waves,
  ShieldCheck,
  Megaphone,
  Radio,
  History,
  Server,
  RotateCcw,
  Menu,
  X,
  CloudRain,
  Activity,
  Signal,
  LogOut,
  UserCheck,
  SlidersHorizontal,
} from "lucide-react";
import { useAuth, roleHomePath } from "@/context/AuthContext";
import { useSimulation } from "@/context/SimulationContext";
import { ThemeToggle } from "@/components/ThemeToggle";

const NAV_ITEMS = [
  { href: "/", label: "Command Center", icon: LayoutGrid },
  { href: "/hazards", label: "All-Hazard Command", icon: Activity },
  { href: "/risk", label: "Flood Risk Intelligence", icon: Waves },
  { href: "/preparedness", label: "Preparedness", icon: ShieldCheck },
  { href: "/report", label: "Citizen Reporting", icon: Megaphone },
  { href: "/control-room", label: "Response Control Room", icon: Radio },
  { href: "/comms", label: "Field Comms & Voice", icon: Signal },
  { href: "/history", label: "Incident History", icon: History },
  { href: "/system", label: "System Information", icon: Server },
];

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
        <div className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[8px] p-6 max-w-sm w-full text-center space-y-3">
          <div className="text-[15px] font-bold text-[var(--text-primary)]">
            FloodIQ Disaster Management Platform
          </div>
          <p className="text-[12px] text-[var(--text-secondary)]">
            {authLoading ? "Verifying session..." : "Redirecting to portal sign-in..."}
          </p>
          <Link
            href="/login"
            className="inline-block px-4 py-2 rounded-[6px] bg-[var(--accent)] text-[var(--accent-fg)] text-[12px] font-bold"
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

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between p-3">
      <div>
        {/* Brand */}
        <div className="flex items-center justify-between pb-3 mb-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-[6px] bg-[var(--accent)] text-[var(--accent-fg)] flex items-center justify-center shrink-0">
              <Waves className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[15px] font-bold tracking-tight text-[var(--text-primary)] leading-none">
                FloodIQ
              </div>
              <div className="text-[9.5px] font-bold uppercase tracking-[0.08em] text-[var(--text-muted)] mt-1 truncate">
                Multi-Hazard Ops
              </div>
            </div>
          </div>
          <span className="px-1.5 py-0.5 text-[9px] font-bold tracking-wider bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--accent)] rounded-[3px] shrink-0 mr-7 lg:mr-0">
            OPS
          </span>
        </div>

        {/* Navigation */}
        <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--text-muted)] mb-2 px-1">
          Municipal Authority
        </div>
        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const active = pathname === item.href;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center gap-2.5 px-2.5 py-2 rounded-[6px] text-[12.5px] transition-colors ${active
                  ? "bg-[var(--accent)] text-[var(--accent-fg)] font-bold"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] font-medium"
                  }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Footer / User & Demo Reset */}
      <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
        <div className="p-2 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <UserCheck className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
              <span className="font-semibold text-[var(--text-primary)] truncate">
                {user.full_name}
              </span>
            </div>
            <span className="px-1.5 py-0.5 rounded-[3px] bg-[var(--bg-panel)] text-[var(--accent)] text-[9px] font-bold uppercase border border-[var(--border-hairline)]">
              Officer
            </span>
          </div>
          <button
            type="button"
            onClick={async () => {
              await logout();
              router.replace("/login");
            }}
            className="w-full flex items-center justify-center gap-1.5 px-2 py-1 rounded-[4px] bg-[var(--bg-panel)] hover:border-[var(--accent)] border border-[var(--border-hairline)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <LogOut className="w-3 h-3" />
            <span>Sign Out / Switch Role</span>
          </button>
        </div>

        <button
          type="button"
          onClick={resetDemo}
          disabled={resetting}
          className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-[6px] bg-[var(--bg-elevated)] hover:border-[var(--accent)] border border-[var(--border-hairline)] text-[11.5px] font-semibold text-[var(--text-primary)] transition-colors disabled:opacity-50 cursor-pointer"
        >
          <RotateCcw className={`w-3.5 h-3.5 ${resetting ? "animate-spin" : ""}`} />
          <span>{resetting ? "Resetting..." : "Reset Scenario Data"}</span>
        </button>

        <div className="p-2 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] space-y-1">
          <div className="flex justify-between">
            <span className="font-semibold text-[var(--text-primary)]">Hyderabad Coverage</span>
            <span className="text-[var(--accent)] font-semibold">5 Zones</span>
          </div>
          <div className="flex justify-between text-[var(--text-secondary)]">
            <span>Dispatch Gate</span>
            <span className="text-[var(--moderate)] font-semibold">Human Approval</span>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[236px] shrink-0 bg-[var(--bg-rail)] border-r border-[var(--border-hairline)] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[1100] lg:hidden flex">
          <div className="w-[240px] bg-[var(--bg-rail)] border-r border-[var(--border-hairline)] h-full relative">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute top-3 right-3 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
        <header className="sticky top-0 z-30 bg-[var(--bg-rail)]/95 backdrop-blur border-b border-[var(--border-hairline)] px-4 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden p-1.5 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                aria-label="Open navigation"
              >
                <Menu className="w-4 h-4" />
              </button>
              <span className="text-[12.5px] font-bold text-[var(--text-primary)]">
                FloodIQ Disaster Management Platform
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] text-[10px] font-bold uppercase tracking-[0.06em] border ${isSim
                  ? "bg-[#FEF2F2] text-[#991B1B] border-[#DCA8A3] dark:bg-[#D9635C]/15 dark:text-[#E5A099] dark:border-[#D9635C]/45"
                  : "bg-[#EFF4F9] text-[#2C4E6B] border-[#BFD3E3] dark:bg-[#5B84A8]/15 dark:text-[#9CC0E0] dark:border-[#5B84A8]/45"
                  }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${isSim ? "bg-[var(--critical)]" : "bg-[var(--low)]"
                    }`}
                />
                {isSim ? "Demo / What-if Mode" : "Live Open-Meteo Forecast"}
              </span>
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] text-[var(--text-secondary)]">
                <CloudRain className="w-3.5 h-3.5 text-[var(--accent)]" />
                {isSim ? `What-if Input: ${rainfallMm} mm` : "Open-Meteo Forecast (Auto)"}
              </span>
            </div>

            {/* Optional Demo / What-if Controls (kept separate from normal live forecast) + Theme Toggle */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {isSim && (
                <button
                  type="button"
                  onClick={() => {
                    setUseSimulation(false);
                    setCustomOpen(false);
                  }}
                  className="h-7 px-2 rounded-[5px] text-[11px] font-bold border border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)] cursor-pointer"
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
                  className={`h-7 px-2 rounded-[5px] text-[11px] font-semibold border transition-colors inline-flex items-center gap-1 cursor-pointer ${isSim
                    ? "bg-[#FEF2F2] text-[#991B1B] border-[#DCA8A3] dark:bg-[#D9635C]/15 dark:text-[#E5A099] dark:border-[#D9635C]/45 font-bold"
                    : "bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-hairline)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                    }`}
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>{isSim ? `Demo / What-if (${rainfallMm}mm)` : "Demo / What-if"}</span>
                </button>

                {customOpen && (
                  <div className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-64 p-3 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] shadow-lg z-50 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Demo / What-if Only
                      </span>
                      <button
                        type="button"
                        onClick={() => setUseSimulation(!isSim)}
                        className={`px-2 py-0.5 rounded-[4px] text-[10px] font-bold uppercase border cursor-pointer ${isSim
                          ? "bg-[#D9635C]/15 text-[#9E2F2A] dark:text-[#E5A099] border-[#D9635C]/40"
                          : "bg-[#EFF4F9] dark:bg-[#5B84A8]/15 text-[#2C4E6B] dark:text-[#9CC0E0] border-[#BFD3E3] dark:border-[#5B84A8]/40"
                          }`}
                      >
                        {isSim ? "Demo Active" : "Live Mode"}
                      </button>
                    </div>
                    <p className="text-[10.5px] text-[var(--text-muted)]">
                      Optional presentation/testing scenario. Does not replace or feed live Open-Meteo forecasts.
                    </p>
                    <div className="flex flex-wrap gap-1">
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
                          className="px-2 py-0.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--accent)] text-[10.5px] font-semibold text-[var(--text-secondary)] cursor-pointer"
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
                            className="px-2.5 py-1 rounded-[5px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] font-semibold text-[var(--text-secondary)] cursor-pointer"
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
                            className="px-3 py-1 rounded-[5px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11px] font-bold cursor-pointer"
                          >
                            Apply
                          </button>
                        </div>
                      </>
                    ) : (
                      <p className="text-[11.5px] text-[var(--text-secondary)]">
                        Weather Data mode retrieves Open-Meteo rainfall with automatic offline fallback. Switch to{" "}
                        <strong>Scenario</strong> to test custom rainfall inputs.
                      </p>
                    )}
                  </div>
                )}
              </div>

              <ThemeToggle />
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 max-w-[1520px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
