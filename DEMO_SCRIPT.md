# FloodIQ — 3-Minute Live Demo Script (`DEMO_SCRIPT.md`)

**0:00 – 0:45 | Citizen Portal (`/citizen`)**
1. Open `/citizen` and switch language between **English**, **हिन्दी**, and **తెలుగు**.
2. Point out the Zone Risk Advisory, 5 Hyderabad Neighborhood Risk Status cards, and `108` / `101` / `100` rapid emergency contacts.
3. Open **Report Emergency**: drop a pin on the Hyderabad map (or leave unpinned for approximate), optionally record a short voice message, and submit. Save the **Incident ID** and **Tracking Code (`TRK-...`)**.

**0:45 – 1:45 | Municipal Authority Control Room (`/login` → `/control-room`)**
1. Sign in as `authority@floodiq.demo` / `Authority@123`.
2. Select the new incident: show the **Language** badge, **Citizen Voice Message** audio player (`Load & Play Audio`), **INCIDENT SUMMARY** (`Automated triage suggestion — officer review required`), and **Priority Score Breakdown**.
3. Review the **Recommended Unit** (availability, specialty, distance/ETA) and click **Approve & Dispatch**.

**1:45 – 2:30 | Response Team Portal (`/team`) & Preparedness (`/preparedness`)**
1. Sign in as `alpha@floodiq.demo` / `Team@123` (or the dispatched unit).
2. Show the incident card on `/team`: **Incident Location Map** (online OSM tiles + toggle to **Offline Hyderabad Map** + **Open in Maps** link) and the **Citizen Voice Message** player.

**2:30 – 3:00 | Fallback Plan if Live Data Is Unavailable**
- If Open-Meteo is rate-limited (`429`) or internet drops: FloodIQ automatically shows either the cached assessment banner or `"Live weather temporarily unavailable"` while keeping emergency reporting, tracking, offline queuing, and the offline Hyderabad map operational. For an offline demo, set `OFFLINE_MODE=true` in `.env`.
