"use client";

import dynamic from "next/dynamic";
import type { EvaluatedZone, Incident, ReportedHotspot, ResponseTeam } from "@/lib/types";

const HyderabadMapInner = dynamic(() => import("./HyderabadMapInner"), {
  ssr: false,
  loading: () => (
    <div className="h-[410px] rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] flex items-center justify-center text-[12px] text-[var(--text-secondary)]">
      Loading Hyderabad GIS Map...
    </div>
  ),
});

export function HyderabadMap({
  zones,
  incidents = [],
  hotspots = [],
  teams = [],
  highlightZoneId,
  height = 410,
  showEntitiesLegend = true,
}: {
  zones: EvaluatedZone[];
  incidents?: Incident[];
  hotspots?: ReportedHotspot[];
  teams?: ResponseTeam[];
  highlightZoneId?: string;
  height?: number;
  showEntitiesLegend?: boolean;
}) {
  return (
    <div>
      <HyderabadMapInner
        zones={zones}
        incidents={incidents}
        hotspots={hotspots}
        teams={teams}
        highlightZoneId={highlightZoneId}
        height={height}
      />
      <div className="mt-2 px-3 py-2 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold text-[var(--text-secondary)]">
        <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Zone Risk:</span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-2.5 h-2.5 rounded-full bg-[#C93B32]" /> Critical (&ge;75)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-2.5 h-2.5 rounded-full bg-[#D97706]" /> High (50–74)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-2.5 h-2.5 rounded-full bg-[#F5C928]" /> Moderate (30–49)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-2.5 h-2.5 rounded-full bg-[#15965B]" /> Low (&lt;30)
        </span>
        {showEntitiesLegend && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <i className="w-2.5 h-2.5 rounded-[3px] bg-[#C93B32]" /> Active Incident
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="w-2.5 h-2.5 rounded-full bg-[#123D2B] border border-[#F5C928]" /> Response Unit
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="w-2 h-2 rounded-full border border-dashed border-[#F59E0B] bg-[#F59E0B]/30" /> Reported Hotspots (Unconfirmed)
            </span>
          </>
        )}
      </div>
    </div>
  );
}
