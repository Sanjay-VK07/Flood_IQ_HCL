"use client";

import React, { useEffect } from "react";
import { TileLayer, useMap } from "react-leaflet";

export type BasemapMode = "schematic" | "satellite" | "terrain";

const ESRI_IMAGERY =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const ESRI_HILLSHADE =
  "https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}";

const ATTRIBUTION =
  'Imagery &copy; <a href="https://www.esri.com" target="_blank" rel="noreferrer">Esri</a>, Maxar, Earthstar Geographics · Relief &copy; Esri';

export function MapResizeHandler() {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    const resize = () => map.invalidateSize({ animate: false, pan: false });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(container);
    const frame = requestAnimationFrame(resize);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [map]);

  return null;
}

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
    <div
      className="flex gap-1 p-1 rounded-[8px] bg-[#123D2B]/90 border border-[#2B5E45] shadow-sm"
      role="group"
      aria-label="Map basemap"
    >
      {BASEMAP_OPTIONS.map((option) => (
        <button
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
          aria-pressed={value === option.id}
          title={option.hint}
          className={`px-2.5 py-1 rounded-[6px] text-[10.5px] font-bold transition-colors cursor-pointer ${
            value === option.id
              ? "bg-[#F5C928] text-[#111A17]"
              : "text-[#E8F1E7] hover:bg-[#1A523B]"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function basemapClass(mode: BasemapMode) {
  return mode === "schematic" ? "" : "fiq-map-imagery";
}
