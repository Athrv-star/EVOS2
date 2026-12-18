# EVOS upgrade: audit and plan

## Data flow traced (before the upgrade)

`Fault Lab "Start fault"` → `useSim.startFault()` → pushes into `engine.faults` → every 50 ms step, `stepMotor()` reads `faults` and changes **physical parameters**: thermal resistance for overheating, current per unit of torque for overload, imbalance and bearing vibration terms → `SensorArray.read()` turns the motor state into sensor readings (and applies sensor-failure modes) → history sample once a second → AI inference (backend, or the same forest in the browser) → store snapshot at 8 Hz → every screen.

There is **one** simulation loop and **one** engine. No screen generates its own readings, and there are no competing loops. Faults therefore do reach the sensors, the AI and the charts. The spec's premise that "faults only appear as homepage notifications" does not hold for this codebase.

## Real root causes of the disconnected behaviour

| # | Problem | Cause in the code |
|---|---|---|
| 1 | No fault history or lifecycle | `stopFault` **deleted** the entry from `engine.faults`. A fault had no ID, no stop time, no acknowledgement and no recovery state, so nothing downstream could show "cleared", "recovering" or "inspection pending". |
| 2 | Duplicate state | The store kept its own `faults` copy beside `engine.faults`, and `config.terrain` was mutated by the engine and mirrored into the store. |
| 3 | Bearing signature tied to fault age | Vibration came from `min(age/120, 1)` of the *active* fault, so stopping it made the damage vanish instantly (an implied repair), and restarting it began again from zero. |
| 4 | Vibration reading stepped instantly | The RMS vibration had no averaging, so imbalance appeared and vanished in one step. |
| 5 | Maintenance was stateless | It showed only *instantaneous* display-threshold crossings. When the AI detected an overload while all readings were inside their limits, Maintenance said "all within limits". Nothing was created, tracked or resolved. |
| 6 | Diagnostics had no fault context | Charts plotted the right telemetry but had no fault start/stop markers, reference bands, sensor-gap shading or recovery status. |
| 7 | Notifications existed only on DRIVE | The banner was a component inside `Drive.tsx`. Every other screen had no fault indicator. |
| 8 | DRIVE lacked the six sensors | Only speed, power, rpm, battery, temperature and torque were shown, and nothing could be inspected without leaving DRIVE. |

## Plan (spec priority order)

1. **Fault records** in the engine: stable ID, start and stop (sim time and wall time), severity, parameters, recovery state. Stopping a fault sets `stoppedAt` and nothing is deleted. Multiple faults of different types coexist.
2. **Recovery from the physics**: overheating and overload recover through the thermal model (progress measured against the equilibrium temperature). Imbalance recovers through the RMS averaging filter. Bearing **damage persists** after injection stops, until a maintenance repair. Sensor gaps stay in history.
3. **Maintenance issue engine** (`lib/maintenance.ts`, pure and tested): issues are created from injected faults, from sustained threshold crossings, from sensor validation and from repeated AI detections, deduplicated by category. Lifecycle: active → fault cleared, inspection pending → inspection scheduled → inspection complete → resolved.
4. **Global notifications** from the issue list: a nav indicator on every screen, a floating panel, subtle toasts, and a history of resolved issues.
5. **DRIVE HUD**: six live sensor cards (left, collapsible), an EV Intelligence panel (right), and draggable sensor analysis windows over the live scene (ESC closes).
6. **Pages**: shared chart markers and bands in Monitor, Diagnostics and the sensor windows; four-way separation (injected / observed / AI / maintenance) in Intelligence; lifecycle status in Fault Lab.
7. **Retrain** the models, because the vibration filter slightly changes the signals. Then run acceptance tests A–G.
