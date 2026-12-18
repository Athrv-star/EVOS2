# EVOS: Electric Vehicle Operating System

An AI-powered EV digital twin and predictive-maintenance simulator, built for the project *AI-Based Predictive Maintenance for Electric Motors*.

You drive an electric SUV through a 3D open world (city, highway, mountain, gravel, sand and mud). A physics model turns your driving into motor load. A motor digital twin produces six virtual sensor readings, and a trained Random Forest classifies the motor's condition live.

> **All data in EVOS is simulated.** The models are trained and tested on synthetic data from the EVOS twin. See `TECHNICAL_ASSUMPTIONS.md` §8.

## Quick start

**1. Frontend** (Node 20 or later):

```bash
cd frontend
npm install
npm run dev            # http://localhost:5173
```

That is enough to use everything. Without the backend, the app runs the same trained Random Forest in the browser, using the copy exported to `public/model/`.

**2. Backend (optional; adds the Decision Tree comparison and SQLite history).** Python 3.10 or later:

```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --port 8000
```

The app checks for the backend every 10 s and switches to it automatically. The Intelligence screen shows which source is active.

## Retrain from scratch (reproducible)

```bash
cd frontend && npm run dataset         # 400 seeded runs -> backend/data/motor_dataset.csv
cd ../backend && python -m training.train   # split by run -> RF + DT -> metrics + exported forest
```

## Tests

```bash
cd frontend && npm test                # physics, world, faults & recovery, maintenance lifecycle, Python<->TS parity (34 tests)
cd backend  && python -m pytest        # API, validation, persistence, per-class recognition (8 tests)
```

`frontend/e2e/acceptance.py` runs acceptance tests A–G from the upgrade spec in a real browser (about 8 minutes). `frontend/e2e/smoke.py` is a quick walkthrough of every screen.

## Controls

| Key | Action |
|---|---|
| W / ↑ | Accelerate |
| S / ↓ | Brake; hold at standstill to reverse |
| A / D, ← / → | Steer |
| Space | Handbrake |
| C | Camera: chase → cockpit → free (orbit with the mouse) |
| R | Reset vehicle to the route start |
| Esc | Pause |

The car starts on **autopilot**, which follows the zone's road loop. Pressing any drive key hands control to you. Click a zone on the minimap, or pick a terrain in Control, to drive there.

## Fault → recovery → maintenance (new)

* Start a fault in the **Fault Lab**. It appears at once in the nav indicator (⚠ 1 active fault), as a toast, as a maintenance issue, as a shaded marker in every relevant chart, and in the Drive HUD.
* **Stop** it. The readings recover through the physics: temperature cools along the thermal model, and vibration decays. Bearing damage stays until it is repaired. The issue moves to *Fault cleared — inspection pending*.
* In **Maintenance**: Acknowledge → Schedule inspection → Mark inspection complete → Resolve. For a bearing, "Replace bearing & resolve" resets the damage.
* On **Drive**, click any of the six sensor cards on the left to open a live analysis window (drag it by its header; ESC closes it).
* Open `?lite=1` to use the lightweight 2.5-D scene on machines without a capable GPU.

## Demo script (about 3 minutes)

1. **Drive:** watch the city loop. Press **C** for the cockpit view.
2. **Control:** choose Mountain, Sport and Heavy. Back in Drive, the *High motor load* and *Climbing* panels appear on the hills.
3. **Fault Lab:** start *Electrical overload* at 80 %. Within seconds the AI condition in Drive changes and a banner appears. The display thresholds may still be green, because the model catches the pattern first.
4. **Intelligence:** the live class probabilities, the recommendation, and the held-out metrics with the confusion matrix (kept separate from live confidence).
5. **Fault Lab:** start *Sensor failure → Temperature → Missing*. EVOS reports a sensor fault, not a motor fault.
6. **Diagnostics:** the fault timeline next to the AI prediction timeline, the health trend, and the normal-vs-fault comparison. Click **Export run** for the JSON.

## Optional custom car model

Put a GLB file at `frontend/public/models/evos_suv.glb` (forward = +X, about 4.8 m long, wheels excluded) and it replaces the procedural body automatically.

## Documents

* `PROJECT_ARCHITECTURE.md`: audit, architecture, module boundaries, API, technology decisions (including why Rapier is not used)
* `TECHNICAL_ASSUMPTIONS.md`: every equation, parameter, fault model, the health model and the ML methodology with real results
* `DEVELOPMENT_ROADMAP.md`: all phases and the test record
