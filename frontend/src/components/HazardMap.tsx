"use client";

import dynamic from "next/dynamic";
import type { HazardMapPoint } from "./HazardMapInner";

const HazardMapInner = dynamic(() => import("./HazardMapInner"), {
  ssr: false,
  loading: () => (
    <div className="h-[420px] rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] flex items-center justify-center text-[12px] text-[var(--text-secondary)]">
      Loading Hyderabad hazard map...
    </div>
  ),
});

export function HazardMap({
  points,
  height = 420,
  label = "Hazard exposure",
}: {
  points: HazardMapPoint[];
  height?: number;
  label?: string;
}) {
  return (
    <div>
      <HazardMapInner points={points} height={height} label={label} />
      <div className="mt-2 px-3 py-2 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold text-[var(--text-secondary)]">
        <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">{label}:</span>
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
      </div>
    </div>
  );
}
