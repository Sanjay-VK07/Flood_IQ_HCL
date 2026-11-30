"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  MapContainer,
  TileLayer,
  GeoJSON,
  CircleMarker,
  Marker,
  Popup,
  Tooltip,
  useMap,
  useMapEvents,
} from "react-leaflet";
import type { GeoJsonObject } from "geojson";
import L from "leaflet";

const HYDERABAD_DEFAULT_LAT = 17.385;
const HYDERABAD_DEFAULT_LON = 78.4867;

// Local static reference points for offline Hyderabad geographic orientation (not live roads).
const HYDERABAD_LANDMARKS: Array<{ name: string; lat: number; lon: number }> = [
  { name: "Musi Riverfront", lat: 17.372, lon: 78.48 },
  { name: "Hussain Sagar", lat: 17.4239, lon: 78.4738 },
  { name: "Begumpet", lat: 17.444, lon: 78.467 },
  { name: "Secunderabad", lat: 17.4399, lon: 78.4983 },
  { name: "Charminar", lat: 17.3616, lon: 78.4747 },
  { name: "Kukatpally", lat: 17.4948, lon: 78.3996 },
  { name: "LB Nagar", lat: 17.3457, lon: 78.5522 },
  { name: "Jubilee Hills", lat: 17.4326, lon: 78.4071 },
];

function isUsableCoord(lat: unknown, lon: unknown): lat is number {
  return (
    typeof lat === "number" &&
    typeof lon === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

function makePinIcon(exact: boolean) {
  const bg = exact ? "#D9635C" : "#C3A855";
  const label = exact ? "!" : "~";
  return L.divIcon({
    className: "",
    html: `<div style="width:26px;height:26px;border-radius:999px;background:${bg};border:2.5px solid #09131D;display:flex;align-items:center;justify-content:center;color:#09131D;font-weight:800;font-size:13px;box-shadow:0 0 10px ${bg}88;">${label}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

function MapClickHandler({
  editable,
  onSelect,
}: {
  editable: boolean;
  onSelect?: (lat: number, lon: number) => void;
}) {
  useMapEvents({
    click(e) {
      if (!editable || !onSelect) return;
      onSelect(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
    },
  });
  return null;
}

function MapViewportController({
  lat,
  lon,
  zoom,
}: {
  lat: number;
  lon: number;
  zoom: number;
}) {
  const map = useMap();

  useEffect(() => {
    map.setView([lat, lon], zoom);
  }, [lat, lon, zoom, map]);

  useEffect(() => {
    const container = map.getContainer();
    const handleResize = () => {
      map.invalidateSize({ animate: false });
    };
    const timer = setTimeout(handleResize, 120);
    window.addEventListener("resize", handleResize);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && container) {
      observer = new ResizeObserver(handleResize);
      observer.observe(container);
    }

    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", handleResize);
      observer?.disconnect();
    };
  }, [map]);

  return null;
}

export default function IncidentLocationMapInner({
  latitude,
  longitude,
  fallbackLat = HYDERABAD_DEFAULT_LAT,
  fallbackLon = HYDERABAD_DEFAULT_LON,
  editable = false,
  approximate = false,
  label = "Incident Location",
  height = 220,
  onSelect,
}: {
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
  const [streetLayerEnabled, setStreetLayerEnabled] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [tilesUnavailable, setTilesUnavailable] = useState<boolean>(() =>
    typeof navigator === "undefined" ? false : !navigator.onLine,
  );
  const [context, setContext] = useState<GeoJsonObject | null>(null);
  const tileErrorCountRef = useRef(0);

  useEffect(() => {
    fetch("/hyderabad_context.geojson")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => data && setContext(data))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onOffline = () => {
      setTilesUnavailable(true);
      setStreetLayerEnabled(false);
    };
    const onOnline = () => {
      tileErrorCountRef.current = 0;
      setTilesUnavailable(false);
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  const hasValidPin = isUsableCoord(latitude, longitude);
  const hasInvalidPinInput =
    (latitude != null || longitude != null) && !hasValidPin;
  const safeFallbackLat = isUsableCoord(fallbackLat, fallbackLon)
    ? fallbackLat
    : HYDERABAD_DEFAULT_LAT;
  const safeFallbackLon = isUsableCoord(fallbackLat, fallbackLon)
    ? fallbackLon
    : HYDERABAD_DEFAULT_LON;

  const centerLat = hasValidPin ? (latitude as number) : safeFallbackLat;
  const centerLon = hasValidPin ? (longitude as number) : safeFallbackLon;

  const usingStreetTiles = streetLayerEnabled && !tilesUnavailable;
  const targetZoom = usingStreetTiles
    ? hasValidPin
      ? 15
      : 12
    : hasValidPin
      ? 13
      : 12;

  const contextStyle = (feature?: { properties?: { kind?: string } }) => {
    const kind = feature?.properties?.kind;
    if (kind === "river") return { color: "#3898EC", weight: 3, opacity: 0.9 };
    if (kind === "lake") return { color: "#3898EC", weight: 1.5, fillColor: "#246A99", fillOpacity: 0.65 };
    return {
      color: "#3A6687",
      weight: 1.5,
      fillColor: "#142A3B",
      fillOpacity: usingStreetTiles ? 0.15 : 0.72,
      dashArray: "4 3",
    };
  };

  return (
    <div
      className="fiq-dark-map relative rounded-[8px] overflow-hidden border border-[var(--border-hairline)]"
      style={{ height }}
    >
      <MapContainer
        center={[centerLat, centerLon]}
        zoom={targetZoom}
        scrollWheelZoom={false}
        style={{ height: "100%", width: "100%", background: "#09131D" }}
      >
        <MapViewportController lat={centerLat} lon={centerLon} zoom={targetZoom} />
        <MapClickHandler editable={editable} onSelect={onSelect} />

        {context && <GeoJSON data={context} style={contextStyle} />}

        {usingStreetTiles && (
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution="&copy; OpenStreetMap contributors"
            eventHandlers={{
              tileerror: () => {
                tileErrorCountRef.current += 1;
                if (tileErrorCountRef.current >= 1) {
                  setTilesUnavailable(true);
                  setStreetLayerEnabled(false);
                }
              },
              load: () => {
                tileErrorCountRef.current = 0;
                setTilesUnavailable(false);
              },
            }}
          />
        )}

        {!usingStreetTiles &&
          HYDERABAD_LANDMARKS.map((lm) => (
            <CircleMarker
              key={lm.name}
              center={[lm.lat, lm.lon]}
              radius={3.5}
              pathOptions={{
                color: "#7CC4FA",
                fillColor: "#3F6E9E",
                fillOpacity: 0.85,
                weight: 1,
              }}
            >
              <Tooltip
                permanent
                direction="top"
                offset={[0, -4]}
                className="!bg-[#0D1C28]/90 !text-[#D9E3F2] !border-[#24465F] !text-[9.5px] !font-semibold !px-1.5 !py-0.5 !shadow-none"
              >
                {lm.name}
              </Tooltip>
            </CircleMarker>
          ))}

        {hasValidPin ? (
          <Marker
            position={[latitude as number, longitude as number]}
            icon={makePinIcon(true)}
            draggable={editable}
            eventHandlers={
              editable && onSelect
                ? {
                    dragend: (e) => {
                      const pos = e.target.getLatLng();
                      onSelect(Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6)));
                    },
                  }
                : undefined
            }
          >
            <Popup>
              <div className="text-[12px] leading-snug">
                <b>{label}</b>
                <br />
                {Number(latitude).toFixed(5)}, {Number(longitude).toFixed(5)}
              </div>
            </Popup>
          </Marker>
        ) : (
          approximate && (
            <CircleMarker
              center={[safeFallbackLat, safeFallbackLon]}
              radius={22}
              pathOptions={{
                color: "#C3A855",
                fillColor: "#C3A855",
                fillOpacity: 0.22,
                weight: 2,
                dashArray: "4 4",
              }}
            >
              <Popup>
                <div className="text-[12px]">
                  <b>Approximate Zone Area</b>
                  <br />
                  No exact coordinates provided by reporter.
                </div>
              </Popup>
            </CircleMarker>
          )
        )}
      </MapContainer>

      <div className="absolute top-2 right-2 z-[800] flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            if (usingStreetTiles) {
              setStreetLayerEnabled(false);
            } else {
              tileErrorCountRef.current = 0;
              setTilesUnavailable(false);
              setStreetLayerEnabled(true);
            }
          }}
          className={`px-2 py-1 rounded-[4px] text-[10px] font-bold border transition-colors cursor-pointer shadow-sm ${
            usingStreetTiles
              ? "bg-[#3F6E9E] text-[#09131D] border-[#3F6E9E]"
              : "bg-[#0D1C28]/95 text-[#F0F5F8] border-[#24465F] hover:border-[#3F6E9E]"
          }`}
        >
          {usingStreetTiles ? "Street Map: ON" : "Use Street Map"}
        </button>
      </div>

      {tilesUnavailable && (
        <div
          role="status"
          className="absolute top-2 left-2 z-[800] max-w-[68%] px-2 py-1 rounded-[4px] text-[10.5px] font-semibold bg-[#0D1C28]/95 text-[#D8BB6A] border border-[#C08A2E]/50 shadow-sm pointer-events-none"
        >
          Street map unavailable; showing offline map
        </div>
      )}

      {!usingStreetTiles && (
        <div className="absolute bottom-2 left-2 z-[800] px-2 py-0.5 rounded-[4px] text-[9.5px] font-semibold bg-[#0D1C28]/95 text-[#A8BDCB] border border-[#24465F] shadow-sm pointer-events-none">
          Offline Hyderabad map — approximate context (not live roads)
        </div>
      )}

      {hasInvalidPinInput && (
        <div className="absolute bottom-2 right-2 z-[800] px-2 py-0.5 rounded-[4px] text-[9.5px] font-semibold bg-[#7F1D1D]/95 text-[#FECACA] border border-[#EF4444]/50 shadow-sm pointer-events-none">
          Invalid coordinates; showing zone fallback
        </div>
      )}
    </div>
  );
}
