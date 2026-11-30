"use client";

import React, { useEffect, useState } from "react";
import { MapContainer, GeoJSON, CircleMarker, Popup, Tooltip } from "react-leaflet";
import type { GeoJsonObject } from "geojson";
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
  Low: "#5B84A8",
  Moderate: "#C3A855",
  High: "#D08A4A",
  Critical: "#D9635C",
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
    if (kind === "river") return { color: "#2f7fb5", weight: 2.5, opacity: 0.85 };
    if (kind === "lake") return { color: "#2f7fb5", weight: 1, fillColor: "#1f5f87", fillOpacity: 0.55 };
    return { color: "#24465F", weight: 1.5, fillColor: "#122431", fillOpacity: 0.55, dashArray: "4 3" };
  };

  return (
    <div className={`fiq-dark-map relative rounded-[4px] overflow-hidden border border-[#1E384D] ${basemapClass(basemap)}`} style={{ height }}>
      <div className="absolute top-2.5 right-2.5 z-[400]">
        <BasemapSwitch value={basemap} onChange={setBasemap} />
      </div>
      {basemap === "schematic" && (
        <div className="absolute bottom-2 left-2.5 z-[400] px-2 py-0.5 rounded-[4px] text-[9.5px] font-semibold bg-[#0D1C28]/85 text-[#91A5B3] border border-[#24465F]">
          Offline schematic — approximate geography
        </div>
      )}
      <MapContainer
        center={[17.415, 78.46]}
        zoom={11}
        style={{ height: "100%", width: "100%", background: "#09131D" }}
        scrollWheelZoom={false}
      >
        <BasemapTileLayers mode={basemap} />
        {basemap === "schematic" && context && (
          <GeoJSON key="hyd-context" data={context} style={contextStyle as never} />
        )}
        {points.map((p) => {
          const color = RISK_HEX[p.level] || "#3F6E9E";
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
                <div style={{ fontFamily: "Inter, sans-serif", fontSize: 12, color: "#102530", minWidth: 200 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>{p.name}</div>
                  <div>
                    <b>{label}:</b> {p.score.toFixed(1)}/100 ({p.level})
                  </div>
                  {p.detail.slice(0, 3).map((d, i) => (
                    <div key={i} style={{ color: "#5c707a", fontSize: 11 }}>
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
