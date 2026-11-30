"use client";

import React from "react";
import { TileLayer } from "react-leaflet";

export type BasemapMode = "schematic" | "satellite" | "terrain";

const ESRI_IMAGERY =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const ESRI_HILLSHADE =
  "https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}";

const ATTRIBUTION =
  'Imagery &copy; <a href="https://www.esri.com" target="_blank" rel="noreferrer">Esri</a>, Maxar, Earthstar Geographics · Relief &copy; Esri';

export const BASEMAP_OPTIONS: { id: BasemapMode; label: string; hint: string }[] = [
  { id: "schematic", label: "Schematic", hint: "Offline vector context — works with no network" },
  { id: "satellite", label: "Satellite", hint: "Esri World Imagery — requires internet" },
  { id: "terrain", label: "Terrain 3D", hint: "Satellite imagery with hillshade relief — requires internet" },
];

export function BasemapTileLayers({ mode }: { mode: BasemapMode }) {
  if (mode === "schematic") return null;
  return (
    <>
      <TileLayer url={ESRI_IMAGERY} attribution={ATTRIBUTION} maxZoom={18} />
      {mode === "terrain" && <TileLayer url={ESRI_HILLSHADE} opacity={0.45} maxZoom={18} />}
    </>
  );
}

export function BasemapSwitch({
  value,
  onChange,
}: {
  value: BasemapMode;
  onChange: (mode: BasemapMode) => void;
}) {
  return (
    <div className="flex gap-1.5" role="group" aria-label="Map basemap">
      {BASEMAP_OPTIONS.map((option) => (
        <button
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
          aria-pressed={value === option.id}
          title={option.hint}
          className={`px-2.5 py-1 rounded-[4px] text-[10.5px] font-bold border transition-colors cursor-pointer ${
            value === option.id
              ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
              : "bg-[#0D1C28]/90 text-[#F0F5F8] border-[#24465F] hover:border-[var(--accent)]"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Extra wrapper class so dark mode does not invert photographic basemaps. */
export function basemapClass(mode: BasemapMode) {
  return mode === "schematic" ? "" : "fiq-map-imagery";
}