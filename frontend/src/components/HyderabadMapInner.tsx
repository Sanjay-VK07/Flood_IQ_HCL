"use client";

import React, { useState } from "react";
import { MapContainer, GeoJSON, CircleMarker, Marker, Popup, Tooltip } from "react-leaflet";
import type { GeoJsonObject } from "geojson";
import L from "leaflet";
import type { EvaluatedZone, Incident, ReportedHotspot, ResponseTeam } from "@/lib/types";
import { useTheme } from "@/context/ThemeContext";
import { bandFromScore } from "./Badge";
import { BasemapTileLayers, BasemapSwitch, MapResizeHandler, basemapClass, type BasemapMode } from "./MapBasemap";
import localHyderabadContext from "@/data/hyderabad_context.json";

const RISK_HEX: Record<string, string> = {
  Low: "#15965B",
  Moderate: "#F5C928",
  High: "#D97706",
  Critical: "#C93B32",
};

function makeIncidentIcon(band: string) {
  const color = RISK_HEX[band] || "#C93B32";
  const fg = band === "Moderate" ? "#111A17" : "#FFFFFF";
  return L.divIcon({
    className: "",
    html: `<div style="width:22px;height:22px;border-radius:5px;background:${color};border:2px solid #111A17;display:flex;align-items:center;justify-content:center;color:${fg};font-weight:800;font-size:12px;box-shadow:0 2px 8px ${color}88;">!</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

function makeTeamIcon(status: string) {
  const bg = status === "Available" ? "#15965B" : "#123D2B";
  const ring = status === "Available" ? "#FFFFFF" : "#F5C928";
  return L.divIcon({
    className: "",
    html: `<div style="width:20px;height:20px;border-radius:999px;background:${bg};border:2px solid ${ring};display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-weight:800;font-size:9px;box-shadow:0 2px 6px rgba(17,26,23,0.35);">U</div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
}

export default function HyderabadMapInner({
  zones,
  incidents = [],
  hotspots = [],
  teams = [],
  highlightZoneId,
  height = 410,
}: {
  zones: EvaluatedZone[];
  incidents?: Incident[];
  hotspots?: ReportedHotspot[];
  teams?: ResponseTeam[];
  highlightZoneId?: string;
  height?: number;
}) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const zoneCoords = new Map(zones.map((z) => [z.zone_id, [z.latitude, z.longitude] as [number, number]]));
  const zoneCounts = new Map<string, number>();

  const [basemap, setBasemap] = useState<BasemapMode>("schematic");
  const context = localHyderabadContext as unknown as GeoJsonObject;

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

  const openIncidents = incidents.filter((i) => i.status !== "Resolved");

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
        <MapResizeHandler />
        <BasemapTileLayers mode={basemap} />
        {basemap === "schematic" && context && (
          <GeoJSON
            key={`hyd-context-${isDark ? "dark" : "light"}`}
            data={context}
            style={contextStyle as never}
          />
        )}

        {zones.map((z) => {
          const color = RISK_HEX[z.risk_level] || "#15965B";
          const isHl = z.zone_id === highlightZoneId;
          return (
            <CircleMarker
              key={z.zone_id}
              center={[z.latitude, z.longitude]}
              radius={isHl ? 24 : 18}
              pathOptions={{
                color: isHl ? "#F5C928" : color,
                weight: isHl ? 3 : 2,
                fillColor: color,
                fillOpacity: 0.34,
              }}
            >
              {basemap === "schematic" ? (
                <Tooltip permanent direction="top" offset={[0, -6]} className="fiq-zone-label">
                  {z.zone_name}
                </Tooltip>
              ) : (
                <Tooltip>
                  {z.zone_name} — {z.risk_level} ({z.risk_score.toFixed(0)}/100)
                </Tooltip>
              )}
              <Popup>
                <div style={{ fontFamily: "Inter, sans-serif", fontSize: 12, color: "#111A17", minWidth: 195 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4, color: "#123D2B" }}>{z.zone_name}</div>
                  <div>
                    <b>Risk Score:</b> {z.risk_score.toFixed(1)}/100 ({z.risk_level})
                  </div>
                  <div>
                    <b>Rainfall:</b> {z.rainfall_mm.toFixed(1)} mm ({z.rainfall_source})
                  </div>
                  <div>
                    <b>Drainage Vuln.:</b> {z.drainage_score}/100
                  </div>
                  <div>
                    <b>Low-Lying:</b> {z.low_lying_score}/100
                  </div>
                  <div style={{ marginTop: 4, color: "#5A6E62", fontSize: 11 }}>
                    Heuristic risk assessment score
                  </div>
                </div>
              </Popup>
            </CircleMarker>
          );
        })}

        {openIncidents.map((inc) => {
          const coords = zoneCoords.get(inc.zone_id);
          if (!coords) return null;
          const idx = zoneCounts.get(inc.zone_id) || 0;
          zoneCounts.set(inc.zone_id, idx + 1);
          const hasReporterPin =
            typeof inc.latitude === "number" &&
            Number.isFinite(inc.latitude) &&
            inc.latitude >= -90 &&
            inc.latitude <= 90 &&
            typeof inc.longitude === "number" &&
            Number.isFinite(inc.longitude) &&
            inc.longitude >= -180 &&
            inc.longitude <= 180;
          const pos: [number, number] = hasReporterPin
            ? [inc.latitude as number, inc.longitude as number]
            : [coords[0] + 0.003 * (idx + 1), coords[1] - 0.003 * (idx + 1)];
          const band = bandFromScore(inc.priority_score);
          return (
            <Marker key={inc.incident_id} position={pos} icon={makeIncidentIcon(band)}>
              <Tooltip>
                {inc.incident_id} ({band}, {inc.priority_score.toFixed(0)}/100)
              </Tooltip>
              <Popup>
                <div style={{ fontFamily: "Inter, sans-serif", fontSize: 12, color: "#111A17", minWidth: 195 }}>
                  <div style={{ fontWeight: 700, color: "#123D2B" }}>
                    {inc.incident_id} · {inc.ai_category || inc.reported_category}
                  </div>
                  <div>
                    <b>Priority:</b> {inc.priority_score.toFixed(0)}/100 ({band})
                  </div>
                  <div>
                    <b>Status:</b> {inc.status}
                  </div>
                  <div>
                    <b>Affected:</b> {inc.people_affected}
                  </div>
                  <div>
                    <b>Location:</b> {inc.location_text || inc.zone_id}
                  </div>
                  <div>
                    <b>Map position:</b> {hasReporterPin ? "Reporter pin" : "Approximate zone location"}
                  </div>
                </div>
              </Popup>
            </Marker>
          );
        })}

        {hotspots.map((hs) => (
          <CircleMarker
            key={hs.hotspot_id}
            center={[hs.approx_latitude, hs.approx_longitude]}
            radius={Math.min(26, 12 + hs.report_count * 2)}
            pathOptions={{
              color: "#F59E0B",
              weight: 2,
              dashArray: "4 3",
              fillColor: "#F59E0B",
              fillOpacity: 0.22,
            }}
          >
            <Tooltip>
              Reported hotspot (unconfirmed) — {hs.report_count} reports ({hs.zone_name} area)
            </Tooltip>
            <Popup>
              <div style={{ fontFamily: "Inter, sans-serif", fontSize: 12, color: "#102530", minWidth: 195 }}>
                <div style={{ fontWeight: 700, marginBottom: 4 }}>{hs.label}</div>
                <div>
                  <b>Area:</b> {hs.zone_name}
                </div>
                <div>
                  <b>Aggregated Reports:</b> {hs.report_count}
                </div>
                <div style={{ marginTop: 4, color: "#5c707a", fontSize: 11 }}>
                  {hs.privacy_note}
                </div>
              </div>
            </Popup>
          </CircleMarker>
        ))}

        {teams.map((t) => (
          <Marker key={t.team_id} position={[t.latitude, t.longitude]} icon={makeTeamIcon(t.status)}>
            <Tooltip>
              {t.team_name} ({t.status})
            </Tooltip>
            <Popup>
              <div style={{ fontFamily: "Inter, sans-serif", fontSize: 12, color: "#111A17", minWidth: 185 }}>
                <div style={{ fontWeight: 700, color: "#123D2B" }}>{t.team_name}</div>
                <div>
                  <b>Specialty:</b> {t.specialty}
                </div>
                <div>
                  <b>Status:</b> {t.status}
                </div>
                <div style={{ marginTop: 4, color: "#5A6E62", fontSize: 11 }}>
                  Configured response unit base
                </div>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}
