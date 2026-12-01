# FloodIQ — Deployment & Production Architecture

This document covers how FloodIQ runs for the **demo** (local, offline) and how it
is designed to **scale in production**. It is intentionally honest about what is
implemented today versus what is a planned migration path.

---

## 1. What runs today (demo)

- **Backend:** FastAPI (`api.py`), single process.
- **Database:** **SQLite** (`floodiq.db`, WAL mode) — a local file, zero-setup.
- **Frontend:** Next.js (App Router), served by `next start`.
- **Intelligence:** explainable risk heuristic + a logistic-regression flood-likelihood
  model (`data/model/`) + deterministic rule-based triage (Groq optional). All local.
- **Offline:** `OFFLINE_MODE=true` disables all third-party calls; the map uses a
  local schematic; citizen reports use an **on-device offline queue** (store-and-forward).

### Run with Docker (demo)
```bash
docker compose up --build
# backend → http://localhost:8000 , frontend → http://localhost:3000
```
SQLite persists in the `floodiq_data` volume. No internet required.

---

## 2. Production architecture (target): edge + cloud

A city-scale, disaster-resilient deployment is a **hybrid**, not pure cloud —
because in a flood the public internet and cell network can go down, and a
cloud-only server would then be unreachable.

```
  Citizen device (PWA)                 Municipal control center            Cloud (managed)
  ┌───────────────────┐                ┌────────────────────────┐          ┌───────────────────┐
  │ Report form        │  online        │ Edge server (FastAPI)  │  sync    │ Managed Postgres  │
  │ Offline queue      │ ─────────────▶ │ Local DB (works on     │ ───────▶ │ Backups, HA,      │
  │ (store-and-forward)│  when signal   │ intranet during an     │  when    │ cross-city        │
  │                    │  returns       │ internet outage)       │  online  │ coordination      │
  └───────────────────┘                └────────────────────────┘          └───────────────────┘
```

- **Citizen edge (implemented):** the PWA offline queue saves reports on the
  device and transmits when connectivity returns. Each report carries a stable
  `client_report_id`; the backend dedupes re-sends so nothing is duplicated.
- **Municipal edge node (today's local-server design):** the command center keeps
  coordinating on the **intranet / LAN** even when the public internet is down,
  then syncs to the cloud when it returns.
- **Cloud (migration target):** managed Postgres for durability, backups, and
  no single point of failure; cross-city aggregation.

### Suggested hosting
- Hackathon / budget: **Render, Railway, Fly.io, or Supabase** (managed Postgres + app host).
- Production-grade: **AWS** (RDS Postgres + ECS/Fargate + S3 backups) or **GCP** (Cloud SQL + Cloud Run).

---

## 3. SQLite → PostgreSQL (migration path)

SQLite is correct for the demo (offline, zero-setup) but serializes writers, so
a city-scale system with many concurrent reporters should use Postgres.

**The migration is contained because all database access is already isolated in
`database.py`** — `api.py` and the engines never issue raw SQL. Migrating means:
1. Swap `_get_connection()` to a Postgres driver (e.g. `psycopg`), selected by a
   `DATABASE_URL` env var (keep SQLite as the default for local/edge).
2. Adjust dialect specifics: parameter style (`?` → `%s`), `PRAGMA`/WAL removal,
   `INSERT ... RETURNING`, and the SQLite-specific `_migrate_schema()` (use Alembic).
3. Keep the same function signatures so callers are unchanged.

`docker-compose.yml` already includes a Postgres service under the `cloud` profile
(`docker compose --profile cloud up`) to provision the target datastore.

> Status: **scaffolding + documented path.** The running application uses SQLite.
> This keeps the offline demo reliable while making the production direction concrete.

---

## 4. Connectivity resilience when towers are down

| Mechanism | Status | Notes |
|---|---|---|
| **PWA offline queue (store-and-forward)** | **Implemented** | Best answer for "citizen has no connectivity": report saved on device, auto-sent on reconnect, idempotent on the backend. |
| **MSG91 inbound SMS** | Integration ready; provider setup pending | Requires an MSG91 inbound-capable receiving number and keyword, plus a secret webhook token in the backend environment and MSG91 callback configuration. Citizens send the keyword and an FIQ2 packet generated in the Comms page. This can work when mobile data is unavailable but GSM SMS service remains; it does not work during a total tower outage. Verify inbound SMS is enabled for the MSG91 account/number before relying on it. |
| **Mesh / LoRa / satellite relay** | Research | The only thing that helps during a *total* tower outage. Out of scope for this project. |

---

## 5. Environment variables

See `.env.example`. Key ones for deployment:

| Variable | Purpose |
|---|---|
| `OFFLINE_MODE` | `true` disables all external API calls (recommended for edge/demo). |
| `FLOODIQ_AUTH_SECRET` | Fixed signing secret so tokens survive restarts. **Set in production.** |
| `DATABASE_PATH` | SQLite file path (demo/edge). A future `DATABASE_URL` selects Postgres. |
| `CORS_ORIGINS` | Allowed frontend origins. |
| `NEXT_PUBLIC_API_URL` | Frontend → backend base URL (defaults to dynamic `host:8000` in the browser). |
