"use client";

import React, { useEffect, useState } from "react";
import { MapContainer, GeoJSON, CircleMarker, Popup, Tooltip } from "react-leaflet";
import type { GeoJsonObject } from "geojson";
import { useTheme } from "@/context/ThemeContext";
import { BasemapTileLayers, BasemapSwitch, basemapClass, type BasemapMode } from "./MapBasemap";

export interface HazardMapPoint {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  score: number;
  level: string;
  detail: string[];
}

const RISK_HEX: Record<string, string> = {
  Low: "#15965B",
  Moderate: "#F5C928",
  High: "#D97706",
  Critical: "#C93B32",
};

export default function HazardMapInner({
  points,
  height = 420,
  label = "Hazard exposure",
}: {
  points: HazardMapPoint[];
  height?: number;
  label?: string;
}) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const [basemap, setBasemap] = useState<BasemapMode>("schematic");
  const [context, setContext] = useState<GeoJsonObject | null>(null);

  useEffect(() => {
    fetch("/hyderabad_context.geojson")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => data && setContext(data))
      .catch(() => {
        // schematic is optional
      });
  }, []);

  const contextStyle = (feature?: { properties?: { kind?: string } }) => {
    const kind = feature?.properties?.kind;
    if (kind === "river") return { color: isDark ? "#23A47E" : "#1B8A68", weight: 3, opacity: 0.9 };
    if (kind === "lake") {
      return {
        color: isDark ? "#23A47E" : "#1B8A68",
        weight: 1.5,
        fillColor: isDark ? "#176B53" : "#6BC4A6",
        fillOpacity: 0.6,
      };
    }
    return {
      color: isDark ? "#2C5843" : "#9BB999",
      weight: 1.5,
      fillColor: isDark ? "#162A21" : "#EBF2EA",
      fillOpacity: 0.72,
      dashArray: "4 3",
    };
  };

  return (
    <div
      className={`fiq-dark-map relative rounded-[10px] overflow-hidden border border-[var(--border-hairline)] shadow-xs ${basemapClass(basemap)}`}
      style={{ height }}
    >
      <div className="absolute top-2.5 right-2.5 z-[400]">
        <BasemapSwitch value={basemap} onChange={setBasemap} />
      </div>
      {basemap === "schematic" && (
        <div className="absolute bottom-2 left-2.5 z-[400] px-2.5 py-1 rounded-[6px] text-[10px] font-semibold bg-[#123D2B]/90 text-[#E8F1E7] border border-[#2B5E45]">
          Offline schematic — Musi River &amp; Hyderabad catchments
        </div>
      )}
      <MapContainer
        center={[17.415, 78.46]}
        zoom={11}
        style={{ height: "100%", width: "100%", background: isDark ? "#111A17" : "#F3F6F1" }}
        scrollWheelZoom={false}
      >
        <BasemapTileLayers mode={basemap} />
        {basemap === "schematic" && context && (
          <GeoJSON key={`hyd-context-${isDark ? "dark" : "light"}`} data={context} style={contextStyle as never} />
        )}
        {points.map((p) => {
          const color = RISK_HEX[p.level] || "#15965B";
          return (
            <CircleMarker
              key={p.id}
              center={[p.latitude, p.longitude]}
              radius={16 + Math.min(12, p.score / 8)}
              pathOptions={{ color, weight: 2, fillColor: color, fillOpacity: 0.35 }}
            >
              {basemap === "schematic" && (
                <Tooltip permanent direction="top" offset={[0, -6]} className="fiq-zone-label">
                  {p.name} · {Math.round(p.score)}
                </Tooltip>
              )}
              <Popup>
                <div style={{ fontFamily: "Inter, sans-serif", fontSize: 12, color: "#111A17", minWidth: 200 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4, color: "#123D2B" }}>{p.name}</div>
                  <div>
                    <b>{label}:</b> {p.score.toFixed(1)}/100 ({p.level})
                  </div>
                  {p.detail.slice(0, 3).map((d, i) => (
                    <div key={i} style={{ color: "#5A6E62", fontSize: 11 }}>
                      {d}
                    </div>
                  ))}
                </div>
              </Popup>
            </CircleMarker>
          );
        })}
      </MapContainer>
    </div>
  );
}
