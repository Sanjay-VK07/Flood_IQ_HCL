"use client";

import dynamic from "next/dynamic";

const IncidentLocationMapInner = dynamic(() => import("./IncidentLocationMapInner"), {
  ssr: false,
  loading: () => (
    <div className="h-[200px] rounded-[8px] border border-[var(--border-hairline)] bg-[#0D1C28] flex items-center justify-center text-[12px] text-[#6A8294]">
      Loading map...
    </div>
  ),
});

export function IncidentLocationMap(props: {
  latitude?: number | null;
  longitude?: number | null;
  fallbackLat?: number;
  fallbackLon?: number;
  editable?: boolean;
  approximate?: boolean;
  label?: string;
  height?: number;
  onSelect?: (lat: number, lon: number) => void;
}) {
  return <IncidentLocationMapInner {...props} />;
}
