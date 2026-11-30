"use client";

import dynamic from "next/dynamic";
import type { HazardMapPoint } from "./HazardMapInner";

const HazardMapInner = dynamic(() => import("./HazardMapInner"), {
  ssr: false,
  loading: () => (
    <div className="h-[420px] rounded-[4px] border border-[#1E384D] bg-[#0D1C28] flex items-center justify-center text-[12px] text-[#A8BDCB]">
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
      <div className="mt-2 px-3 py-1.5 rounded-[4px] bg-[#122431] border border-[#1E384D] flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold text-[#91A5B3]">
        <span className="text-[10px] uppercase tracking-wider text-[#A8BDCB]">{label}:</span>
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
      </div>
    </div>
  );
}
