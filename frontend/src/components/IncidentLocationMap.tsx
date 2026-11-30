"use client";

import dynamic from "next/dynamic";

const IncidentLocationMapInner = dynamic(() => import("./IncidentLocationMapInner"), {
  ssr: false,
  loading: () => (
    <div className="h-[200px] rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] flex items-center justify-center text-[12px] text-[var(--text-secondary)]">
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
