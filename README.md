# FloodIQ Disaster Management Platform

**AI-Assisted Urban Flood Intelligence & Emergency Response Coordination**

> **Technical Scope & Limitations**: In normal operation (`OFFLINE_MODE=false`), FloodIQ fetches **live Open-Meteo weather forecasts** (no API key required) for Hyderabad's 5 pilot zones across `6h / 12h / 24h / 48h` (and `72h` when available) to drive the Command Center, Risk Intelligence, and Risk-Triggered Preparedness checklists (`X of Y done`). Flood risk scores (`R = 0.40P + 0.30D + 0.30L`) and the parallel logistic-regression flood-likelihood index are **estimates**, not validated hydrological depth or street-level inundation predictions. Response team bases and readiness are configured/operator-reported demo units (not live GPS feeds), and seeded sample incidents are badged **Demo Data**. Optional rainfall scenarios are isolated under **Demo / What-if** in the header popover and never feed the normal live forecast. If Open-Meteo is unreachable or offline, FloodIQ shows **“Live forecast unavailable”** rather than silently substituting sample or stale data.

---

## Architecture & Portals

FloodIQ connects three roles through one **Next.js** frontend (`frontend/`), one **FastAPI** backend (`api.py`), and one shared **SQLite** database (`floodiq.db`):

1. **Citizen Portal (`/citizen`)**: Neighborhood risk advisories, emergency reporting with optional image upload and guest tracking (`TRK-...`), `My Reports`, and safety guidance.
2. **Municipal Authority Portal (`/`, `/hazards`, `/risk`, `/preparedness`, `/report`, `/control-room`, `/comms`, `/history`, `/system`)**: All-hazard command (flood + heatwave + earthquake), catchment risk assessment, preparedness checklists, incident intake, human-approved dispatch, no-tower relay and voice intake, audit timelines, and system diagnostics. The control room separates **Emergency** and **Civic restoration** queues; citizens without network can still report from `/citizen/offline` over SMS.
3. **Emergency Response Team Portal (`/team`)**: Scoped dispatch queue for assigned units, assignment acknowledgement, on-scene progress updates, field notes, and mission resolution.

> Multi-hazard, no-tower relay, and voice-intake details (including honesty boundaries and demo steps) are in [`MULTI_HAZARD.md`](MULTI_HAZARD.md). Civic restoration (fallen trees, waterlogging, blocked drainage, road and electrical hazards) on the same incident pipeline is documented in [`CIVIC_RESTORATION.md`](CIVIC_RESTORATION.md).

---

## Quick Start (Clean Clone)

### 1. Prerequisites
- **Python 3.11+** (tested on Python 3.11.15; `venv` + `pip`)
- **Node.js 20+** and **npm 10+** (tested on Node v22.23.4, npm 10.9.9)
- **Git**

### 2. Clone the Repository

```bash
git clone https://github.com/Sanjay-VK07/Flood_IQ_HCL.git
cd Flood_IQ_HCL
```

### 3. Backend Setup & Startup (Terminal 1)

**macOS / Linux:**
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn api:app --host 0.0.0.0 --port 8000
```

**Windows (PowerShell):**
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn api:app --host 0.0.0.0 --port 8000
```

- **Groq AI (Optional)**: Set `GROQ_API_KEY` in `.env` (get a key at `https://console.groq.com/keys`). Leave it blank to run with the built-in deterministic rule-based triage fallback (`GROQ_MODEL` defaults to `openai/gpt-oss-20b`).
- **SQLite Initialization**: `floodiq.db` is automatically created and seeded on FastAPI startup (`init_db()` in `api.py` using `data/hyderabad_zones.json` and `data/seed_data.json`).
- **Verify Backend**:
  - Health check: `http://localhost:8000/health`
  - OpenAPI docs: `http://localhost:8000/docs`

### 4. Frontend Setup & Startup (Terminal 2)

```bash
cd frontend
npm install

# Optional: copy frontend/.env.example to frontend/.env.local if overriding NEXT_PUBLIC_API_URL
# By default, the browser resolves FastAPI on port 8000 of the current hostname.

npm run build
npm run start -- -H 0.0.0.0 -p 3000
```

Open `http://localhost:3000/login` in your browser.

> If port `3000` is occupied on your machine, start Next.js on another port (e.g., `-p 3005`) and include `http://localhost:3005` in `CORS_ORIGINS` in `.env`.

---

## Environment Variables

### Backend (`.env`, template in `.env.example`)
| Variable | Default | Purpose |
|---|---|---|
| `GROQ_API_KEY` | *(empty)* | Optional Groq API key for structured LLM triage; empty/invalid/rate-limited triggers deterministic fallback |
| `GROQ_MODEL` | `openai/gpt-oss-20b` | Groq model supporting Structured Outputs (`json_schema`) |
| `GROQ_COOLDOWN_SECONDS` | `60` | Cooldown after HTTP `429` rate-limit responses |
| `GROQ_MAX_RETRIES` | `2` | Max bounded retries for transient provider errors |
| `DATABASE_PATH` | `floodiq.db` | SQLite database file path |
| `WEATHER_API_TIMEOUT` | `10` | Open-Meteo request timeout in seconds |
| `OFFLINE_MODE` | `false` | Forces offline/fallback modes for weather & AI |
| `CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated allowed frontend origins |

### Frontend (`frontend/.env.local`, template in `frontend/.env.example`)
| Variable | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` (or dynamic `http://<host>:8000` in browser) | FastAPI backend base URL |

---

## Dataset & Flood-Likelihood Model

The historical archive (`data/floodiq_training_dataset.csv`, 29,231 rows) and metadata (`data/dataset_metadata.json`) are pre-generated in the repository from Open-Meteo Historical Weather (2010–2025), Zenodo Global Flood Records, and NASA SRTM 90m (`data/cache/`). To regenerate it from cached/public sources:

```bash
python data_pipeline.py
```

**Flood-likelihood model (parallel ML signal).** `train_model.py` trains an explainable **logistic-regression** classifier on this archive to produce a *data-driven flood-likelihood index* per zone, shown **alongside** the heuristic (never replacing it). Features are limited to what the live app actually has at inference time — 24h rainfall (the operator's simulated/live value) and SRTM elevation — so inference is honest. The artifact and honest metrics are written to `data/model/`:

```bash
python train_model.py
```

Because confirmed flood rows are rare (576 flood rows vs 19,981 low-rainfall `< 2.0 mm` controls, ~2.8% base rate; 8,674 `uncertain` rows excluded), the model is a **demonstration**, not a validated operational forecast. It is evaluated by a **chronological event-grouped holdout** (trained on `1985-06-27` to `2019-12-31`: `13,480` rows / `485` positives; evaluated on `2020-01-01` to `2025-10-31`: `7,077` rows / `91` positives, `0` overlapping flood events; preprocessing fitted exclusively on training data), yielding **ROC-AUC `0.891`**, **PR-AUC `0.7966`**, **Precision `1.0`**, **Recall `0.6044`**, **F1 `0.7534`** (`TP=55, FP=0, TN=6986, FN=36`; accuracy is intentionally omitted under this imbalance). Live metrics and feature importances are visible on the `/system` page and `GET /api/system/status` (`ml_model` block). If the artifact is absent, the app degrades gracefully to the heuristic alone.

---

## Offline Demonstration (no internet)

FloodIQ is built to run **fully offline**. External services (Open-Meteo, RainViewer radar, OSM Overpass, Groq) all degrade gracefully, and the map uses a **local schematic** (`frontend/public/hyderabad_context.geojson`) so it never renders blank — real OpenStreetMap street tiles are an opt-in toggle that needs internet.

**One-time setup (while online):**
```bash
# Backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env            # (a demo .env is already provided; see below)
python train_model.py           # train the flood-likelihood model artifact
# Frontend (downloads deps + self-hosts the Inter font at build time)
cd frontend && npm install && npm run build && cd ..
```

**The provided `.env` is pre-set for offline demos** with `OFFLINE_MODE=true` (no external API calls / no network hangs) and a **fixed `FLOODIQ_AUTH_SECRET`** so bearer tokens survive a backend restart during the demo (otherwise every login is invalidated on restart).

**Run the demo (offline):**
```bash
uvicorn api:app --host 0.0.0.0 --port 8000          # Terminal 1
cd frontend && npm run start -- -H 0.0.0.0 -p 3000  # Terminal 2
```

> Note: the repository also contains a legacy Streamlit app (`app.py`, `ui_components.py`). It is **not** part of this FastAPI + Next.js submission and is not needed to run or demonstrate FloodIQ.

---

## Authentication & Demo Accounts

On `/login`, select a role tab (`Citizen`, `Municipal Authority`, `Response Team`), use **Report an Emergency** for unauthenticated guest access (`/citizen`), or expand **Explore Demo Accounts**:

| Role | Name / Unit | Email | Password | Landing Route |
|---|---|---|---|---|
| **Citizen** | Asha Reddy | `citizen@floodiq.demo` | `Citizen@123` | `/citizen` |
| **Citizen (Alt)** | Citizen 2 | `citizen2@floodiq.demo` | `Citizen@123` | `/citizen` |
| **Municipal Authority** | Duty Officer Verma | `authority@floodiq.demo` | `Authority@123` | `/` |
| **Response Team** | Water Rescue Bravo (`wrt_02`) | `bravo@floodiq.demo` | `Team@123` | `/team` |
| **Response Team (Alt)** | Water Rescue Alpha (`wrt_01`) | `alpha@floodiq.demo` | `Team@123` | `/team` |
| **Civic Crew** | Tree Clearing Crew (`mnt_tree_01`) | `trees@floodiq.demo` | `Team@123` | `/team` |
| **Civic Crew** | Drainage Response Crew (`mnt_drain_01`) | `drain@floodiq.demo` | `Team@123` | `/team` |
| **Civic Crew** | Road Maintenance Crew (`mnt_road_01`) | `roads@floodiq.demo` | `Team@123` | `/team` |
| **Civic Crew** | Electrical Maintenance Crew (`mnt_elec_01`) | `electrical@floodiq.demo` | `Team@123` | `/team` |

---

## End-to-End Walkthrough (2–3 Minutes)

1. **Citizen Report (`/login` → `/citizen`)**: Expand **Explore Demo Accounts** → click **Citizen Demo (Asha Reddy)** → open **Report** → choose `Musi Riverfront`, `Water Rescue / Stranded`, enter landmark and people count, and click **Transmit Emergency Report**. Note the generated Incident ID (`FIQ-...`) and Tracking Code (`TRK-...`).
2. **Authority Review & Dispatch (`/control-room`)**: Sign out → sign in as **Authority Demo (Officer Verma)** → open **Response Control Room** → select the new incident, inspect the AI/fallback triage and recommended unit (`Water Rescue Bravo`), and click **Authorize & Dispatch Team**.
3. **Response Team Execution (`/team`)**: Sign out → sign in as **Field Unit Demo (Bravo wrt_02)** → click **Acknowledge Assignment** → **On-Scene / Start Response** (with a field note) → **Mark Mission Resolved**.
4. **Cross-Portal Sync & Reset**: Check Citizen **My Reports** or Authority **Incident History** (`/history`) for the complete 6-step timeline. Use **Reset Scenario Data** in the Authority sidebar to restore the 2 baseline incidents and 5 available teams.

---

## Automated Verification & Checks

**Backend tests (136 tests):**
```bash
pytest tests/ -v
```
*(Note: `test_live_groq_api_integration` runs against Groq when `GROQ_API_KEY` is configured and skips cleanly when unset.)*

**Three-session integration script (writes to `DATABASE_PATH`):**
```bash
python scripts/verify_three_sessions.py
```

**Frontend lint, typecheck & production build:**
```bash
cd frontend
npm run lint
npx tsc --noEmit
npm run build
```

---

## Troubleshooting

- **Port `3000` or `8000` already in use**: Start Next.js on `-p 3005` and add `http://localhost:3005` to `CORS_ORIGINS` in `.env`, then restart Uvicorn.
- **PowerShell `Activate.ps1` execution policy error**: Run `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` before activating `.venv\Scripts\Activate.ps1`, or invoke `.venv\Scripts\python.exe` directly.
- **`GROQ_API_KEY` missing, invalid (`401`), or rate-limited (`429`)**: FloodIQ automatically switches to `rule_based` deterministic triage so all workflows continue without interruption. Check `/system` for current provider diagnostics.
- **Frontend build fails with `ERR_REQUIRE_ESM` / `require() of ES Module ... magic-string`**: you are on an older Node (e.g. Node 18). Use **Node 20.19+ or 22+** (`nvm use 22`), which supports `require()` of ESM modules, then re-run `npm run build`.
- **LAN access from another device**: Start both servers with `--host 0.0.0.0` / `-H 0.0.0.0`, allow TCP ports `8000` and `3000`/`3005` in your firewall, and add `http://<your-lan-ip>:3000` to `CORS_ORIGINS` in `.env`.

---

## License

MIT License.
