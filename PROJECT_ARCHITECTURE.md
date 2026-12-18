# EVOS: Project Architecture

EVOS (Electric Vehicle Operating System) is a digital twin and predictive-maintenance simulator built on the academic project *AI-Based Predictive Maintenance for Electric Motors*. The driving simulator extends that project. It does not replace it.

## 1. Phase 0 audit

| Item | Finding |
|---|---|
| Existing repository | **None was provided.** Only the specification was supplied. No source files, notebooks or folders were available to inspect. |
| Existing frontend None in this workspace. The team's earlier prototype was built in Google AI Studio. Its code was not supplied, so it was not reused. |
| Existing backend | None. |
| Existing ML models (`.joblib`/`.pkl`) | None found. Per spec §10, Phase 4 creates a reproducible training pipeline on labelled simulated data. |
| Existing datasets | None found. Phase 4 generates the dataset from the motor twin in this repo, so labels follow from injected faults. |
| Existing simulation code | None. A new one was written (`frontend/src/sim`). |
| Missing dependencies | Python: `fastapi`, `uvicorn` and `pydantic` are not installed in the build environment. Only scikit-learn, pandas and NumPy are present. They are added in Phase 4 through `backend/requirements.txt`. Nothing blocks Phase 1. |

**Action for the team:** if you have trained models, a dataset or the AI Studio code, add them under `backend/models/`, `backend/data/` and `legacy/`. Phase 4 will then inspect and reuse them rather than retraining. Spec §10 and Rule 3 require this.

## 2. System overview

```
┌──────────────────────────── Browser (React + TypeScript) ─────────────────────────────┐
│                                                                                       │
│  Driver input ──► Vehicle dynamics ──► Motor digital twin ──► Virtual sensors ──┐     │
│  (keys / autopilot)  sim/vehicle.ts      sim/motor.ts          sim/sensors.ts   │     │
│                          ▲                                                      ▼     │
│                    Terrain, load,                                    SimulationEngine │
│                    mode, weather                                       sim/engine.ts  │
│                    (sim/params.ts)                                          │         │
│                                                     20 Hz fixed step        │         │
│  ┌───────────────────────────────────────────────────────────────────────── ▼ ──────┐ │
│  │ Zustand store (store/simStore.ts): snapshot published at 8 Hz, history at the     │ │
│  │ configured sampling interval, events, faults, config                              │ │
│  └───────┬─────────────┬──────────────┬──────────────┬─────────────┬───────────┬─────┘ │
│        Drive        Monitor      Intelligence    Diagnostics   Maintenance  Fault Lab/ │
│   (scene + HUD)                       │                                     Control   │
└───────────────────────────────────────┼───────────────────────────────────────────────┘
                                        │ REST (POST /api/predict, GET /api/model/*)
                                        │ WebSocket /ws/telemetry (Phase 4, optional)
┌───────────────────────────────────────▼───────────────────────────────────────────────┐
│  FastAPI backend (Phase 4)                                                            │
│   api/  ──► services/inference.py ──► models/*.joblib (RandomForest, DecisionTree)    │
│   training/ (generate → split → train → evaluate → save metrics.json)                │
│   db/ SQLite via SQLAlchemy (Postgres-ready): runs, samples, predictions, events      │
└───────────────────────────────────────────────────────────────────────────────────────┘
```

## 3. Module boundaries

| Layer | Location | Responsibility | Must not |
|---|---|---|---|
| Parameters | `frontend/src/sim/params.ts` | All physical constants and the terrain, mode, load and weather tables | Contain logic |
| Vehicle dynamics | `frontend/src/sim/vehicle.ts` | Road-load forces, torque↔force, speed↔rpm | Know about sensors or the UI |
| Motor twin | `frontend/src/sim/motor.ts` | Losses, thermal state, DC-link current and voltage, vibration. Faults alter *physical parameters* | Write warnings or labels |
| Virtual sensors | `frontend/src/sim/sensors.ts` | Noise, sensor failures, frozen and missing values | Change motor state |
| Engine | `frontend/src/sim/engine.ts` | Fixed-step orchestration and the scripted drive cycle | Import React |
| State | `frontend/src/store/simStore.ts` | Runs the loop outside React, throttles publishing, keeps history and events | Render |
| UI | `frontend/src/screens`, `frontend/src/components` | Presentation and display-level status colouring | Classify faults (ML only) |
| API client | `frontend/src/lib/api.ts` | Talks to the backend. Reports *offline* honestly | Fabricate predictions |
| Backend | `backend/` (Phase 4) | Inference, training, metrics, persistence | Run vehicle physics |

**Why the simulation runs in the frontend.** The 3D world needs the vehicle state every frame. Sending every physics step over the network would add latency for no benefit. The engine is framework-free TypeScript. The dataset generator runs **the same engine** in Node (`npm run dataset`), so there is no Python port that could drift. Feature engineering is the one piece that exists in both languages: Python is the reference, and a TypeScript port is used for in-browser inference. A unit test checks that they produce the same values.

**Inference path.** `store/simStore.ts` stores a history sample and then calls `lib/ai.ts`. That module validates the readings first: a sensor fault means no inference. It then sends the last 90 s of samples to `POST /api/predict`. If the backend is unreachable, it evaluates the exported copy of the same trained forest in the browser. Every prediction records its source (`backend`, `browser` or `validation`).

## 4. Data flow and rates

| Stage | Rate | Notes |
|---|---|---|
| Physics and motor step | 20 Hz fixed (`SIM_DT = 0.05 s`) | Accumulator loop. Clamped after a tab switch |
| UI snapshot publish | 8 Hz | React never renders at the physics or 3D frame rate (§16) |
| History sample | configurable: 0.5, 1, 2 or 5 s | Ring buffer of 900 samples, exportable as JSON with config and events |
| ML inference (Phase 4) | one call per history sample | REST first. WebSocket only if call overhead matters |
| 3D render (Phase 2) | display refresh | Reads the store imperatively in `useFrame`. No React re-render |

## 4a. Fault, maintenance and notification flow (upgrade)

```
Fault Lab ─► store.startFault ─► engine.startFault (FaultRecord F-xxx) ─► motor physics ─► sensors
                                                                     │
every 125 ms publish ─► syncFaults (engine.faultLog → store) ─► tickIssues (lib/maintenance.ts)
                         │                                          │
                         ▼                                          ▼
       Monitor · Diagnostics · sensor windows             issues MI-xxx ─► nav indicator,
       (fault markers, bands, gaps, recovery)             notification panel, toasts,
                                                           Maintenance centre, Drive HUD
history sample (1 s) ─► AI inference ─► predictions ─► Intelligence; feeds tickIssues
```

* **One source of truth per concept:** fault state is `engine.faultLog`. The store keeps only a synchronised snapshot, plus `faults` derived as the active subset. Telemetry is the frame and history. Issues are computed from faults, telemetry and predictions by pure functions.
* **Events:** state changes are logged as typed events (`FAULT_STARTED`, `FAULT_STOPPED`, `RECOVERY_STARTED`, `RECOVERY_COMPLETED`, `ABNORMALITY_DETECTED`, `MAINTENANCE_ISSUE_*`, `AI_PREDICTION_UPDATED`, `SIMULATION_*`) in the store's event log. They are shown in Diagnostics and exported with the run. There are no subscriptions to leak: components read the store with selectors.
* **Reset policy:** telemetry, predictions, fault records and events belong to a run and are cleared. Maintenance issues are history: open ones become "closed by reset", resolved ones stay, and both stay visible in the Maintenance history and the notification history. No active warning survives a reset.

## 5. Backend API (used by `lib/ai.ts`)

| Method | Path | Returns |
|---|---|---|
| POST | `/api/predict` | `{condition, probabilities, model_id, timestamp, recommendation}` |
| GET | `/api/model/info` | `{model_id, algorithm, classes, trained_at, training_data}` |
| GET | `/api/model/metrics` | Held-out accuracy, precision, recall, F1 and confusion matrix for RF and DT |
| GET | `/api/health` | Liveness |
| GET | `/api/telemetry/history?run_id=` | Stored samples, predictions and events for a run |
| POST | `/api/simulation/fault` | Logs a fault event to the DB (the fault itself runs in the twin) |
| POST | `/api/simulation/reset` | Starts a new run record |

`POST /api/predict` takes `{samples: [{t, current, voltage, temperature, vibration, rpm, operating_time}, …], model?, run_id?}`. That is either the latest sample alone or, as recommended, the last 90 s of samples. The backend computes the rolling-window features itself.

## 6. Technology decisions

| Choice | Reason |
|---|---|
| Vite 8 + React 18 + TypeScript 7 | As specified. TS 7 is the current stable `typescript` release |
| Tailwind CSS v4 (`@tailwindcss/vite`) | As specified. v4 needs no PostCSS config. Design tokens live in `index.css`. Custom styles sit in `@layer` blocks so utilities still win |
| **Zustand** (added) | Spec §16 asks for "efficient state management" and separating the simulation from the UI. Zustand allows imperative reads from the rAF and 3D loops without re-renders, at about 1 kB. React Context would re-render every consumer at the publish rate |
| Recharts | As specified, for interactive history charts with tooltip and brush |
| Framer Motion | As specified, for panel transitions and the context-aware HUD |
| Vitest (dev only) | Unit tests for the physics and twin. It shares the Vite config |
| Three.js, React Three Fiber 8, Drei 9 | 3D world (Phase 2). Versions 8 and 9 are the lines that support React 18 |
| **Rapier: not used** (deviation from §3, explained) | The vehicle needs one consistent force balance shared with the motor twin and with the Node-based dataset generator. A Rapier rigid body with raycast wheels would make torque and grade depend on solver contacts that the dataset generator cannot run identically. Its results are also frame-rate dependent, which breaks the seeded reproducibility required by §13. Instead, the physics uses an analytical height field `h(x, z)` (shared with the renderer) with a longitudinal force balance and a kinematic bicycle model. It is deterministic, testable in Node, and the visible terrain is exactly the terrain the physics sees. What this gives up: suspension travel and rigid-body collision response. Both are listed as known limitations |
| FastAPI + Pydantic + scikit-learn + joblib | Backend inference, training and metrics (Phase 4) |
| SQLite (stdlib `sqlite3`) | Runs, samples, predictions and events. All SQL is in `backend/app/db.py`, so a PostgreSQL swap touches one module |
| tsx (dev only) | Runs the TypeScript engine in Node for dataset generation |

## 7. Repository layout

```
evos/
├─ PROJECT_ARCHITECTURE.md   DEVELOPMENT_ROADMAP.md   TECHNICAL_ASSUMPTIONS.md   README.md
├─ frontend/
│  ├─ src/
│  │  ├─ types/telemetry.ts         shared contracts
│  │  ├─ sim/                       params, world, vehicle, motor, sensors, health, engine (+ tests)
│  │  ├─ store/simStore.ts          loop + state
│  │  ├─ lib/                       sensor metadata/thresholds, API client
│  │  ├─ components/                glass UI kit, charts, minimap, fallback scene
│  │  │  └─ world/                  3D: terrain, roads, city, nature, car, cameras, weather
│  │  └─ screens/                   Startup, Drive, Monitor, Intelligence, Diagnostics,
│  │                                Maintenance, FaultLab, SimControl
│  ├─ scripts/generate-dataset.ts   synthetic dataset from the live engine
│  ├─ public/model/                 exported forest, metrics, parity vectors
│  └─ package.json
└─ backend/
   ├─ app/        main.py (API), features.py, inference.py, recommendations.py, schemas.py, db.py
   ├─ training/   train.py (split → train → evaluate → export)
   ├─ data/       motor_dataset.csv (synthetic)
   ├─ models/     random_forest.joblib, decision_tree.joblib, metrics.json, model_info.json
   └─ tests/      test_api.py
```
