# FloodIQ — Multi-Hazard Expansion (`MULTI_HAZARD.md`)

This document covers the additions made for the CIPHERCOP 2026 problem statement:

> **AI Disaster Response** — Develop an AI powered disaster response system to predict, prepare and respond to natural disasters.

FloodIQ already covered floods end-to-end (live forecast → explainable risk → citizen intake → AI triage → human-approved dispatch → field resolution). This expansion closes the four gaps a jury is most likely to probe: **other hazards, the map, communication without towers, and voice reports reaching an officer as text.**

---

## 1. What was added

| Capability | Where | Status |
|---|---|---|
| Earthquake + heatwave assessment, merged with flood into one per-zone "dominant hazard" index | `multi_hazard_engine.py`, `GET /api/hazards` | Implemented, unit-tested |
| Live heat stress from Open-Meteo temperature + humidity (Rothfusz heat index, 48h peak) | `multi_hazard_engine.py` | Live-verified (peak 27.9 °C on 30 Nov 2026) |
| Live regional seismicity from the USGS M2.5+ 7-day feed, 500 km radius, distance-attenuated MMI + soil proxy | `multi_hazard_engine.py` | Live-verified (0 events in range at check time) |
| All-hazard dashboard with hazard tabs, exposure map, per-zone matrix, EN/HI/TE guidance | `/hazards` | Built + rendered in browser |
| No-tower store-and-forward relay gateway (SMS / LoRa mesh / satellite / HTTP bridge) | `relay_engine.py`, `POST /api/relay/ingest` | Implemented, unit-tested, exercised end-to-end in the browser |
| Idempotent packets (`PKT:id`) so flaky uplinks never duplicate an incident | `relay_engine.py` | Tested |
| Plain-SMS fallback that infers the zone from the message text | `relay_engine.py` | Tested ("Water rising fast near Begumpet…") |
| Citizen low-network SMS page with emergency numbers | `/citizen/offline` | Built |
| Voice → transcript → officer inbox (RBAC playback, honest "transcription failed" states) | `GET /api/voice/intake`, `/comms` | Built; shows the 9 stored voice reports with real HI/TE transcripts |

---

## 2. How each hazard is computed (and what it is not)

**Flood** — unchanged: `R = 0.40·P + 0.30·D + 0.30·L` from live rainfall, drainage score, low-lying score.

**Heatwave**

1. Open-Meteo current + hourly `temperature_2m`, `relative_humidity_2m` per zone.
2. Rothfusz heat-index regression (°F internally, reported in °C).
3. Peak over the next 48 h drives the score: `score = clamp((HI_c − 27) / 27 × 100)`.
4. Bands use the same Low/Moderate/High/Critical thresholds as flood.

*Not:* a mortality or morbidity forecast, and not a wet-bulb globe temperature measurement.

**Earthquake**

1. USGS `2.5_week.geojson`, filtered to ≤500 km of Hyderabad.
2. Per zone, the nearest event gives an intensity estimate
   `MMI ≈ 1.5·M − 2.5·log10(R) + 2`, plus a bounded soil-amplification proxy from the zone's low-lying score.
3. `score = clamp((MMI − 2) / 8 × 100)`; no event in range ⇒ Low baseline (explicitly stated, not fabricated).
4. If the largest nearby event is M4.5+, an aftershock *heuristic* (not a seismological forecast) is shown with its basis.

**Composite** — each zone names its highest-scoring hazard; the header reports how many zones rank each hazard highest. This is how the dashboard answers "which hazard do we prepare for right now?" without hiding the per-hazard numbers.

Every response carries `data_source`, `source_label`, `fetched_at`, and a `note`; unreachable providers return `available: false` plus a reason. `demo=true` produces clearly labelled synthetic heat/seismic values for offline demos and never touches the live path.

---

## 3. The no-tower path, end to end

```
Citizen phone (no data / no tower)
  └─ types a short report on /citizen/offline  →  SMS body
       │
       ├─ SMS to gateway number ────────────┐
       ├─ LoRa mesh hop-by-hop ─────────────┤
       └─ Satellite / radio room operator ──┘
                                             ▼
                        POST /api/relay/ingest   (FIQ2 packet)
                                             ▼
                 parse → zone resolve → AI triage → incident + timeline
                                             ▼
                       Relay Inbox → Control Room → officer approves dispatch
```

Packet format (human-typeable, ≤480 characters):

```
FIQ2|hazard|zone|category|lat,lng|P:people|U:urgency|lang|H:hops|PKT:id|message
```

Verified behaviours:

- `POST /api/relay/ingest` creates a triaged incident; the browser flow produced `FIQ-5AEEF6E7` from a mesh packet.
- Re-posting the same packet returns `duplicate: true` and leaves the original incident unchanged.
- A bare SMS with no header is accepted; the zone is inferred from the message text (`"…near Begumpet…"` → `begumpet`).
- Unresolvable zone/empty body returns `400` with the valid zone ids instead of guessing.
- `/api/relay/packets` and `/api/voice/intake` are authority-only (`403` for citizens, covered by tests).

**Honest boundary:** the HTTP gateway is live and tested. SMS/LoRa/satellite need a physical bridge (MSG91/Twilio webhook, or a LoRa-to-internet node) that calls this same endpoint. Never claim the telecom link itself is live.

---

## 4. Voice → text → officer

1. Citizen records ≤65 s audio in EN/HI/TE from the existing Citizen Portal.
2. Server validates MIME/size, stores the file outside SQLite with a UUID name, and calls Groq Whisper (`whisper-large-v3-turbo`).
3. The transcript is persisted on the incident and surfaced in **Field Comms → Voice → Transcript → Officer**, next to the case, zone, language, status, and priority.
4. Officers open the case and dispatch through the existing human-approval gate.
5. If transcription is unavailable (offline mode, no key, failure), the audio is preserved, triage still runs on the deterministic fallback, and the UI says exactly why no transcript exists.

---

## 5. Demo script additions (90 seconds)

1. **`/hazards`** — "One screen, three hazards." Point at the dominant-hazard strip and the per-zone matrix. Switch to *Earthquake*, then *Heatwave*. Say the sources out loud (USGS / Open-Meteo) and note that no event in range is reported as *no event*, not as a fake score.
2. Toggle **Demo Scenario** — the synthetic earthquake/heatwave produces a High zone so the jury can see the decision surface. Toggle it off before quoting any number.
3. **`/comms`** — build a packet for Musi Riverfront, choose *via mesh*, press **Deliver**. Show the receipt case id and the packet in the Relay Inbox. Explain `PKT:id` idempotency.
4. Open **`/citizen/offline`** on a phone-sized window — the same flow over SMS, with 108/100/101 visible.
5. Scroll to **Voice → Transcript → Officer** and open a Hindi or Telugu report. "This is what arrives when a caller cannot type."
6. Click through to the incident in the Control Room — same triage, same dispatch approval, same audit timeline.

---

## 6. Likely jury questions

**"Did you just add three independent scores?"**
No — every zone has one dominant hazard and the underlying three scores are visible. The composite is a max over comparable 0–100 exposure indices, not a sum, so it never invents a risk larger than its strongest signal.

**"Is the earthquake model real?"**
It uses a real USGS feed and a standard distance-attenuation form with a soil proxy. It is not a ShakeMap, not a GMPE calibration, and not an engineering damage estimate — the payload says so.

**"How is this different from an SMS blast service?"**
It is bidirectional and operational: the packet becomes a triaged incident with a tracking code, dispatch eligibility, and an audit timeline. Deduplication and zone inference are implemented, and the same endpoint accepts a physical gateway.

**"What fails at demo time?"**
Every external dependency degrades explicitly: weather → "Live forecast unavailable", heat/USGS → `available: false` with a reason, transcription → audio preserved + status shown, gateway → citizen keeps the SMS copy. The offline schematic map means the dashboard still renders without internet.

**"Can AI dispatch automatically?"**
No. AI triage and unit ranking only suggest; an authenticated authority officer must approve each dispatch (enforced atomically in SQLite).

---

## 7. Verification snapshot

- Backend: `./venv/bin/pytest tests/ -q` → **167 passed** (4 multi-hazard/relay tests + 8 civic-restoration tests).
- Frontend: `npm run lint`, `npx tsc --noEmit`, `npm run build` → pass, 17 routes.
- Live checks: `/api/hazards` returned live flood + heat (19.2 °C / 64% / 18.8 °C, 48h peak 27.9 °C) + USGS data for 5 zones; `/comms` built and delivered a packet to `FIQ-5AEEF6E7`; browser console had no errors.
- `/citizen/offline` browser-verified: zone list loaded, a civic fallback packet was built and delivered through the gateway (`FIQ-B79592DD`, tracking code returned).
- Scenario mode verified: toggling it switches heat values to synthetic readings and the UI labels them as scenario data in the KPI, tab cards, table note and footer.
