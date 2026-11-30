"use client";

import dynamic from "next/dynamic";
import type { EvaluatedZone, Incident, ResponseTeam } from "@/lib/types";

const HyderabadMapInner = dynamic(() => import("./HyderabadMapInner"), {
  ssr: false,
  loading: () => (
    <div className="h-[410px] rounded-[4px] border border-[#1E384D] bg-[#0D1C28] flex items-center justify-center text-[12px] text-[#A8BDCB]">
      Loading Hyderabad GIS Map...
    </div>
  ),
});

export function HyderabadMap({
  zones,
  incidents = [],
  teams = [],
  highlightZoneId,
  height = 410,
  showEntitiesLegend = true,
}: {
  zones: EvaluatedZone[];
  incidents?: Incident[];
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
        teams={teams}
        highlightZoneId={highlightZoneId}
        height={height}
      />
      <div className="mt-2 px-3 py-1.5 rounded-[4px] bg-[#122431] border border-[#1E384D] flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold text-[#91A5B3]">
        <span className="text-[10px] uppercase tracking-wider text-[#A8BDCB]">Zone Risk:</span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-2 h-2 rounded-full bg-[#D9635C]" /> Critical (&ge;75)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-2 h-2 rounded-full bg-[#D08A4A]" /> High (50–74)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-2 h-2 rounded-full bg-[#C3A855]" /> Moderate (30–49)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-2 h-2 rounded-full bg-[#5B84A8]" /> Low (&lt;30)
        </span>
        {showEntitiesLegend && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <i className="w-2 h-2 rounded-[2px] bg-[#D9635C]" /> Active Incident
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="w-2 h-2 rounded-full bg-[#3F6E9E]" /> Response Unit
            </span>
          </>
        )}
      </div>
    </div>
  );
}
