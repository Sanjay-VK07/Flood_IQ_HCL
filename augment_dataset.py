"""
FloodIQ — Dataset Augmentation (more positive flood examples)

Harvests additional CONFIRMED flood-event rows from the project's existing Zenodo
Global Flood Records source — broadening from the ~28 Hyderabad-area events to all
~316 India events — to address the scarcity of positive examples (~288 rows today).

Same source, same feature columns, same labelling logic as data_pipeline.py §3b, so
the result stays compatible with the live inference features (rainfall_24h, elevation).
Writes a SEPARATE file (data/floodiq_training_dataset_augmented.csv) and never touches
the original dataset. Needs network (Open-Meteo archive + SRTM elevation).

Usage:
    python augment_dataset.py
"""

from __future__ import annotations

import csv
import time
from datetime import datetime, timedelta
from pathlib import Path

import pandas as pd

import data_pipeline as dp

PROJECT_ROOT = Path(__file__).parent.resolve()
ORIG_CSV = PROJECT_ROOT / "data" / "floodiq_training_dataset.csv"
AUG_CSV = PROJECT_ROOT / "data" / "floodiq_training_dataset_augmented.csv"


def _event_row(ev, elev_map):
    s_dt = ev.get("start_date")
    e_dt = ev.get("end_date") or s_dt
    if not s_dt or s_dt < "1940-01-01":
        return None
    try:
        dt_start = (datetime.strptime(s_dt, "%Y-%m-%d") - timedelta(days=3)).strftime("%Y-%m-%d")
        dt_end = min(datetime.strptime(e_dt, "%Y-%m-%d") + timedelta(days=1), datetime(2025, 10, 31)).strftime("%Y-%m-%d")
    except ValueError:
        return None
    ev_df = dp.fetch_open_meteo_archive(ev["latitude"], ev["longitude"], dt_start, dt_end, force_refresh=False)
    if ev_df is None or ev_df.empty:
        return None
    ev_df["date"] = ev_df["timestamp"].astype(str).str.slice(0, 10)
    window = ev_df[(ev_df["date"] >= s_dt) & (ev_df["date"] <= e_dt)]
    if window.empty:
        window = ev_df
    if window["rainfall_24h"].dropna().empty:
        return None
    peak = window.loc[window["rainfall_24h"].idxmax()]
    elev_m = elev_map.get(f"{ev['latitude']},{ev['longitude']}")

    def num(v, nd):
        return round(float(v), nd) if pd.notna(v) else None

    return {
        "timestamp": peak["timestamp"],
        "location_id": f"event_{ev['event_id']}",
        "latitude": ev["latitude"],
        "longitude": ev["longitude"],
        "rainfall_1h": num(peak["rainfall_1h"], 3),
        "rainfall_3h": num(peak["rainfall_3h"], 3),
        "rainfall_6h": num(peak["rainfall_6h"], 3),
        "rainfall_24h": num(peak["rainfall_24h"], 3),
        "rainfall_72h": num(peak["rainfall_72h"], 3),
        "relative_humidity": num(peak["relative_humidity"], 2),
        "temperature": num(peak["temperature"], 2),
        "soil_moisture": num(peak["soil_moisture"], 4),
        "elevation_m": elev_m,
        "flood_event": 1,
        "label_confidence": "confirmed_event",
        "flood_event_id": ev["event_id"],
        "flood_severity": ev["severity"],
        "source": "open_meteo_archive+srtm90m+zenodo_19288171",
    }


def main() -> None:
    base = pd.read_csv(ORIG_CSV)
    existing_ids = {
        str(loc)[len("event_"):]
        for loc in base["location_id"].astype(str).unique()
        if str(loc).startswith("event_")
    }
    print(f"Existing rows: {len(base)} | existing event snapshots: {len(existing_ids)}")

    z = dp.fetch_zenodo_flood_records(force_refresh=False)
    fs = dp.extract_indian_and_hyderabad_events(z["dataframe"], gpkg_path=z.get("gpkg_path"))
    india = [
        e for e in fs["india_events"]
        if e.get("latitude") is not None and e.get("start_date") and e["start_date"] >= "1940-01-01"
    ]
    new_events = [e for e in india if str(e["event_id"]) not in existing_ids]
    print(f"India events usable: {len(india)} | new to harvest: {len(new_events)}")

    # Batch elevation fetch for all new event coordinates (cached + rate-limited inside).
    coords = [(e["latitude"], e["longitude"]) for e in new_events]
    elev_map = dp.fetch_srtm_elevations(coords, force_refresh=False)

    new_rows = []
    for i, ev in enumerate(new_events, 1):
        row = _event_row(ev, elev_map)
        if row is not None and row["rainfall_24h"] is not None and row["elevation_m"] is not None:
            new_rows.append(row)
        if i % 25 == 0:
            print(f"  harvested {i}/{len(new_events)} (kept {len(new_rows)})")
        time.sleep(0.12)

    print(f"New positive rows harvested: {len(new_rows)}")
    aug = pd.concat([base, pd.DataFrame(new_rows)], ignore_index=True) if new_rows else base
    aug.to_csv(AUG_CSV, index=False, quoting=csv.QUOTE_MINIMAL)

    dist = aug["flood_event"].astype(str).value_counts().to_dict()
    print(f"Augmented dataset: {len(aug)} rows -> {AUG_CSV}")
    print(f"Class distribution: {dist}")


if __name__ == "__main__":
    main()
