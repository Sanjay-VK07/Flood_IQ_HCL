# FloodIQ — Civic Restoration Extension (`CIVIC_RESTORATION.md`)

Municipal civic issues now travel through the **same incidents pipeline** as emergencies — same table,
same triage, same authority approval, same team portal, same tracking. There is no second
service-request database.

---

## 1. Scope implemented

| Feature | Status |
|---|---|
| `request_type` (`emergency` \| `civic`) on the existing `incidents` table, default `emergency` | Additive migration; old rows unchanged |
| Civic categories: Fallen Tree, Waterlogging, Blocked Drainage, Road Obstruction, Road Damage, Electrical Hazard | Backend allow-list + citizen selector |
| Municipal crews: Tree Clearing, Drainage, Road Maintenance, Electrical Maintenance | Seeded teams + demo logins |
| Specialty-restricted recommendation, allocation and dispatch | Enforced server-side |
| Civic priority ceiling so emergencies always outrank civics | Enforced in priority calculation and API breakdowns |
| Emergency / Civic split in the authority control room | Queue tabs with live counts |
| Citizen report type selector with type-specific categories | `/citizen` → Report |
| Reuse of response-team acknowledgement → progress → resolution | Unchanged `/team` portal |

Out of scope by design: household damage claims, insurance/compensation, separate request DB,
relief inventory, shelter management.

---

## 2. Rules the code enforces

**Rule 1 — emergency first.**
Civic incidents are capped at **49/100** (below the High band). Live-electrical hazards get a
**74/100** ceiling because they are genuinely dangerous, but still rank below Critical rescue
and medical dispatch. Emergency incidents are never capped. The dispatch planner also sorts
emergencies ahead of civics regardless of score.

**Rule 2 — specialty eligibility.**

| Civic category | Required crew |
|---|---|
| Fallen Tree | Tree Clearing |
| Waterlogging, Blocked Drainage | Drainage |
| Road Obstruction, Road Damage | Road Maintenance |
| Electrical Hazard | Electrical Maintenance |

`recommend_team` only scores eligible available crews, `allocate_teams` leaves a request
unassigned when no eligible crew is free, and `POST /approve-dispatch` returns **409** for an
ineligible team — so a water-rescue unit cannot be sent to clear a tree, and ordinary crews are
not sent to live-electrical work.

---

## 3. Demo accounts (response-team portal)

| Role | Name | Email | Password | Crew |
|---|---|---|---|---|
| Response Team | Tree Clearing Crew Lead | `trees@floodiq.demo` | `Team@123` | `mnt_tree_01` |
| Response Team | Drainage Crew Lead | `drain@floodiq.demo` | `Team@123` | `mnt_drain_01` |
| Response Team | Road Maintenance Lead | `roads@floodiq.demo` | `Team@123` | `mnt_road_01` |
| Response Team | Electrical Crew Lead | `electrical@floodiq.demo` | `Team@123` | `mnt_elec_01` |

Existing emergency accounts and workflows are unchanged.

---

## 4. Demo flow (60 seconds)

1. Citizen (`/citizen` → Report) chooses **Civic Issue** → **Fallen Tree**, adds a landmark, submits. Note the case and tracking code.
2. Authority (`/control-room`) opens the **Civic** tab, selects the case, and sees the recommended **Tree Clearing** crew.
3. Trying to dispatch a water-rescue unit returns `Team is not eligible for 'Fallen Tree'`.
4. Approve the Tree Clearing crew → sign in as `trees@floodiq.demo` → acknowledge → in progress → resolved.
5. Switch to the **Emergency** tab: the rescue incident still sits above every civic request.

---

## 5. Verification

- `./venv/bin/pytest tests/ -q` → **167 passed**, including `tests/test_civic.py`:
  - civic reuses the pipeline and is capped below High
  - emergency outranks civic
  - only eligible specialties are recommended
  - unavailable eligible crews are not recommended
  - dispatch rejects an ineligible team, accepts the eligible one
  - electrical hazards are capped below Critical and routed to electricians
  - existing emergency reporting still works
  - an old database gains `request_type` with `emergency` defaults
- Frontend `tsc`, `eslint` and production build pass (17 routes).
- Browser-verified: civic categories render on `/citizen`, control room tabs show All/Emergency/Civic
  counts, and a civic case dispatched to `mnt_tree_01` end-to-end via the API.

**Limitation:** the seeded municipal crews are demo units, not a live GHMC workforce feed; ETA is
straight-line, not road routing.
