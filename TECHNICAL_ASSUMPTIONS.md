# EVOS: Technical Assumptions

EVOS is a **simplified, physically informed** simulation. It does **not** reproduce any commercial EV drivetrain with experimental accuracy. All data in EVOS is **synthetic**, and every screen labels it as simulated.

## 1. Vehicle (`sim/params.ts → VEHICLE`)

| Parameter | Value | Basis |
|---|---|---|
| Curb mass | 2250 kg | Typical mid-size electric SUV |
| Added load | Light +90, Medium +350, Heavy +750 kg | Driver only / 4 occupants + luggage / near gross weight |
| Cd · A | 0.29 × 2.6 m² | Representative modern SUV |
| Wheel radius | 0.36 m | 255/45 R20-class tyre |
| Reduction ratio | 9.0 : 1 single speed | Typical EV single-speed gearbox |
| Drivetrain efficiency | 0.92 | Gearbox + shafts |
| Battery | 85 kWh | Mid-size SUV pack |

### Equations (`sim/vehicle.ts`, `sim/engine.ts`)

* Aerodynamic drag: `F_drag = ½ · ρ · Cd · A · v²`, with ρ = 1.225 kg/m³
* Rolling resistance: `F_roll = Crr · m · g · cos θ` (applied only while moving)
* Gradient resistance: `F_grade = m · g · sin θ`
* Tractive force: `F_t = T_m · G · η_d / r` when motoring, and `T_m · G / (η_d · r)` when regenerating
* Traction limit: `|F_t| ≤ μ · m · g · cos θ`. Excess torque is cut, like traction control.
* Newton's second law: `a = (F_t − F_drag − F_roll − F_grade − F_brake) / m`, integrated with explicit Euler at 20 Hz
* Motor speed: `N = (v / r) · G · 60 / 2π`
* Torque envelope: `T_max(ω) = min(T_peak · k_mode, P_max · k_mode / ω)` (constant torque, then constant power)
* State of charge: `ΔSOC = −P_elec · Δt / E_pack`

**Lateral motion:** a kinematic bicycle model, `ψ̇ = v · tan δ / L` with L = 2.95 m. Yaw rate is capped so that the lateral acceleration `v·ψ̇` stays at or below `μ·g`, which gives understeer at the grip limit. The handbrake locks the rear axle: it adds a braking force of `0.5·μ·m·g` and multiplies the yaw rate by 1.7. Reverse is engaged by holding S at standstill and is limited to 35 % torque.

**Road gradient comes from the 3D world.** `θ = atan(∂h/∂s)` is the slope of the shared height field `h(x, z)` along the car's heading (central difference over ±1.5 m). The rendered terrain is built from the same function, so the hill you see is the hill the motor climbs.

**Collisions:** city buildings are axis-aligned boxes. The car is a 2.4 m circle that stops on contact.

**Simplifications:** no tyre slip curves, no suspension travel (the body follows the terrain normal), and pedal input smoothed with a first-order lag (τ = 0.25 s).

### Terrain (`TERRAIN`)

| Terrain | Crr | μ | Max grade | Road vibration @ 50 km/h |
|---|---|---|---|---|
| City | 0.011 | 0.90 | 2 % | 0.15 mm/s |
| Highway | 0.009 | 0.95 | 3 % | 0.10 mm/s |
| Mountain | 0.011 | 0.85 | 9 % | 0.20 mm/s |
| Gravel | 0.022 | 0.60 | 4 % | 0.90 mm/s |
| Sand | 0.060 | 0.45 | 5 % | 0.60 mm/s |
| Mud | 0.080 | 0.35 | 3 % | 0.80 mm/s |

The Crr and μ values sit within commonly cited textbook ranges for each surface. Road gradient is a deterministic function of distance (two superimposed sinusoids), so runs are repeatable.

## 2. Motor digital twin (`sim/motor.ts`)

A single PMSM with 200 kW peak power, 380 N·m peak torque and a 12 000 rpm limit. It is lumped-parameter, not a field-oriented-control model.

* **Mechanical power:** `P_m = T · ω`, with `ω = 2πN/60`
* **Losses:** `P_loss = k_cu·T² + k_fe·(N/1000)^1.5 + P_fixed`
  * k_cu = 0.055 W/(N·m)², giving about 8 kW copper loss at peak torque
  * k_fe = 95 W/krpm^1.5, giving about 3 kW iron and friction loss at 10 000 rpm
  * P_fixed = 0.35 kW while the motor is energised
  * The resulting efficiency is about 90–95 % across normal operation. Real maps vary more with the operating point.
* **Electrical:** `P_e = P_m + P_loss`. Battery terminal voltage with internal resistance R comes from solving `V = OCV − I·R` and `P = V·I`, which gives `V = (OCV + √(OCV² − 4RP)) / 2`. OCV = 355 + 55·SOC volts and R = 0.075 Ω. **The "current" sensor reports DC-link current**, not phase current.
* **Thermal (lumped first-order):** `C · dT/dt = P_loss − (T − T_amb) / R_th`, with C = 6000 J/K and R_th = 0.018 K/W, so τ ≈ 110 s. The temperature evolves continuously and never jumps.
* **Vibration (mm/s RMS):** `v = v₀ + k·(N/1000)² + roughness · min(v/50 km/h, 2) + fault terms`, with v₀ = 0.35 and k = 0.012.

### Motor condition settings

| Setting | Effect |
|---|---|
| Healthy | Nominal parameters |
| Degraded | Copper loss ×1.15, R_th ×1.2, baseline vibration ×1.8 |

## 3. Fault models (Fault Lab)

Each fault changes a **physical parameter**. The resulting sensor readings follow from the equations above. No fault writes a warning directly. `s` is severity, from 0 to 1.

| Fault | Physical mechanism | Primary signature |
|---|---|---|
| Overheating | Cooling degraded: R_th × (1 + 3s) | Temperature rises toward a higher equilibrium, with a longer time constant |
| Electrical overload | Current per unit torque × (1 + 0.8s), so copper loss × (1+0.8s)², plus a parasitic draw of 6s kW | Current ↑, then temperature ↑ |
| Excessive vibration (imbalance) | Adds `0.25·s·(N/1000)²`. A centrifugal force `m·e·ω²` scales with ω² and vanishes at standstill | Vibration rises steeply with speed |
| Bearing deterioration | A damage state D grows while the fault is injected, `dD/dt = s/120 s` up to s, and **persists after injection stops** until a maintenance repair resets it. Adds `D · (2.0 + 0.25 · N/1000) · (1 + 0.25 sin(2π·0.7t))`. Defect impacts depend only weakly on speed | Progressive, modulated vibration, present even at low speed, and it stays after injection stops |
| Sensor failure | Frozen (holds the last value), missing (null) or spiking. **The motor is unchanged** | A single channel becomes implausible while the others stay consistent |

Fault signatures follow their physical mechanism. Overheating and overload both raise temperature, but only overload raises current. Imbalance grows with speed², while bearing wear is mostly speed-independent, progressive and modulated. An earlier version gave imbalance and bearing wear similar speed laws, and the confusion matrix showed the two classes could not be separated. The current laws match the physics better (imbalance ∝ ω²). The confusion matrix in §8 reports how well they separate now.

### Fault lifecycle and recovery (all from the simulation, no timers)

Faults are records with an ID, start and stop times (simulation and wall clock), severity and parameters. Stopping a fault ends its influence on the physics, and the record is kept. Several faults of different types can be active together.

| Fault stopped | What happens physically | How recovery is measured |
|---|---|---|
| Overheating | Nominal cooling returns. The winding cools along `C·dT/dt = P_loss − (T − T_amb)/R_th` | progress = (T_stop − T) / (T_stop − T_eq), where `T_eq = T_amb + P_loss·R_th,nominal` is smoothed over 20 s. Recovered when T is within 2.5 °C of T_eq |
| Electrical overload | The extra current per unit of torque and the parasitic draw are removed at once (electrical dynamics are fast). Heat follows the thermal model | Same thermal criterion |
| Imbalance | The imbalance term is removed. The measured RMS decays through the 0.5 s averaging | progress = 1 − e^(−t/τ) |
| Bearing | Damage D **persists**. Status: "repair required". It is never shown as repaired until a maintenance repair (resolving the bearing issue resets D) | — |
| Sensor | Valid readings resume. The missing, frozen or spiking period stays in history as a gap | — |

Vibration is reported as an RMS value averaged over τ = 0.5 s, so changes ramp over about a second instead of stepping.

## 4. Driving modes and weather

| Mode | Torque | Power | Autopilot cruise |
|---|---|---|---|
| Eco | 60 % | 55 % | ×0.85 |
| Normal | 85 % | 80 % | ×1.00 |
| Sport | 100 % | 100 % | ×1.15 |

| Weather | Ambient | Grip | Cooling |
|---|---|---|---|
| Clear | 25 °C | ×1.0 | ×1.0 |
| Rain | 18 °C | ×0.7 | ×1.1 |
| Hot | 42 °C | ×1.0 | ×0.8 |

## 5. Virtual sensors (`sim/sensors.ts`)

Gaussian noise with 1-σ values comparable to automotive-grade sensors. Noise can be switched off in the Control centre.

| Sensor | σ |
|---|---|
| Current | 0.5 A + 0.5 % of reading |
| Voltage | 0.4 V |
| Temperature | 0.25 °C |
| Vibration | 0.02 mm/s + 2 % |
| RPM | 4 rpm |
| Operating time | 0 (counter) |

The noise comes from a **seeded PRNG** (Mulberry32 with Box–Muller). The same seed and configuration in autopilot mode give an identical run, which the unit test `same seed gives identical runs` verifies. Noise is kept well below the fault signatures so it cannot by itself make the ML model unreliable (spec §9).

## 6a. Motor health index (`sim/health.ts`)

`H = H₀ − D`, with `D = ∫ (r_thermal + r_vibration + r_electrical + r_wear) dt`. The model is deterministic: the same seed and configuration always give the same H.

| Term | Rate (% per simulated second) | Basis |
|---|---|---|
| Thermal ageing | `0.0006 · 2^((T − 80)/10)` | Insulation "10 °C rule" (Montsinger) |
| Vibration | `0.0016 · max(0, v − 1.8)²` | Damage grows with the excess over ISO 10816 zone A/B |
| Electrical | `0.04 · max(0, (|I| − 250)/250)²` | Over-current stress relative to the 250 A continuous rating |
| Wear | `0.00025` while running | Baseline wear |

H₀ is 100 for a healthy motor and 72 for a degraded one. The rates are **accelerated** so that changes show within minutes of driving. H is a simulated stress score. It is **not** a measured state of health and **not** a remaining-useful-life estimate.

## 6. Display thresholds (UI colouring only)

These thresholds colour panels **only**. They are not the fault classifier. Fault classification is done by the ML model in Phase 4.

| Parameter | Warning | Critical | Basis |
|---|---|---|---|
| Temperature | > 110 °C | > 140 °C | Margin below the 155–180 °C ratings of class F and H insulation |
| Vibration | > 2.8 mm/s | > 7.1 mm/s | ISO 10816-3 zone boundaries (B/C and C/D) |
| Current | > 320 A | > 420 A | Relative to the simulated pack and motor rating |
| Voltage | < 345 V or > 412 V | < 320 V | Relative to the simulated pack window |
| RPM | > 10 500 | > 11 800 | Relative to the 12 000 rpm limit |

## 7. What EVOS does not claim

* No real-world validation. The ML model (Phase 4) is trained and tested on synthetic data only.
* **No remaining-useful-life estimate.** RUL needs a degradation model fitted to run-to-failure data, which this project does not have.
* The health index (Phase 6) is a documented, deterministic stress-accumulation score. It is not a measured state of health.
* Live prediction confidence (class probability) is never presented as model accuracy.

## 8. Machine-learning pipeline

1. **Data generation** (`frontend/scripts/generate-dataset.ts`, run with `npm run dataset`). The TypeScript engine that drives the live app runs headless for 400 seeded runs of 300 s each. Terrain, driving mode, load, weather and motor condition are drawn at random. About one third of runs have no fault. In the rest, one of the four motor faults starts between 40 s and 160 s, at a severity between 0.3 and 1.0. Operating hours start at a random value between 0 and 5000 h, so that operating time cannot leak the label. Samples are taken every 1 s with sensor noise on. Because the training data comes from the same code as the live data, the two cannot drift apart.
2. **Labelling.** A sample gets the injected fault's label only after the fault's physical effect has had time to develop: 45 s for overheating, 5 s for overload, 3 s for imbalance and 40 s for bearing wear. Onset samples (`transition`) and the first 20 s (`warmup`) are kept only as context for the rolling windows. They are **excluded** from training and testing, never labelled "normal".
3. **Preprocessing** (`backend/app/features.py`). The six original parameters plus rolling-window statistics of the same six streams: 90 s RMS current, temperature rate (30 s OLS slope), 30 s vibration mean and standard deviation, 30 s mean rpm, and the slope of vibration against rpm over 60 s. A single snapshot cannot tell a motor that is hot because of heavy load from one that is hot because its cooling failed. In the first version, which used snapshots only, overheating had F1 = 0.34. The TypeScript port (`frontend/src/lib/features.ts`) is tested for numerical parity with the Python code.
4. **Split.** `GroupShuffleSplit` by run, 75/25. No run appears in both sets, which the training script asserts. A random row split would leak near-identical neighbouring samples and inflate the scores.
5. **Models.** `RandomForestClassifier(n_estimators=80, max_depth=12, min_samples_leaf=8, class_weight="balanced")` is the primary model. `DecisionTreeClassifier(max_depth=10, min_samples_leaf=8, class_weight="balanced")` is the comparison. Hyper-parameters were fixed, not tuned on the test set.
6. **Evaluation** on the held-out test set, used once: accuracy, macro precision, recall and F1, per-class scores and the confusion matrix. 5-fold grouped cross-validation on the training set is reported as a stability check.

### Results (held-out test set, 26,738 samples from 100 unseen runs)

| Model | Accuracy | Precision (macro) | Recall (macro) | F1 (macro) | 5-fold grouped CV accuracy (train only) |
|---|---|---|---|---|---|
| Random Forest | 83.9 % | 76.6 % | 79.1 % | 77.3 % | 82.1 ± 2.9 % |
| Decision Tree | 75.0 % | 67.2 % | 71.3 % | 67.9 % | 75.9 ± 3.3 % |

Random Forest, per class:

| Class | Precision | Recall | F1 | Support |
|---|---|---|---|---|
| normal | 0.93 | 0.88 | 0.90 | 14976 |
| overheating | 0.39 | 0.62 | 0.48 | 1761 |
| excessive_vibration | 0.77 | 0.75 | 0.76 | 3685 |
| electrical_overload | 0.97 | 0.95 | 0.96 | 3519 |
| bearing_deterioration | 0.77 | 0.77 | 0.77 | 2797 |

Random Forest confusion matrix:

| true \ pred | normal | overheating | excessive_vibration | electrical_overload | bearing_deterioration |
|---|---|---|---|---|---|
| normal | 13117 | 1624 | 225 | 8 | 2 |
| overheating | 573 | 1095 | 0 | 93 | 0 |
| excessive_vibration | 280 | 1 | 2757 | 0 | 647 |
| electrical_overload | 104 | 89 | 0 | 3326 | 0 |
| bearing_deterioration | 74 | 0 | 583 | 0 | 2140 |

**Version history (all on held-out runs):**

| Version | Change | RF accuracy | RF macro-F1 |
|---|---|---|---|
| 1 | Single snapshots | 68.5 % | 0.59 |
| 2 | Rolling-window features; imbalance ∝ ω² | 85.9 % | 0.81 |
| 3 (current) | Vibration measured as a 0.5 s RMS average (realistic sensor), not an instantaneous value | **83.9 %** | **0.77** |

Version 3 scores lower because realistic averaging smooths part of the bearing-defect pulsing, which makes bearing wear and imbalance harder to tell apart. A 1.5 s average was also tried and scored 81.8 %. 0.5 s was kept because it matches typical vibration transmitters, not because it scored best.

**How to read these numbers.** They describe performance on *synthetic* data from the EVOS twin. They say nothing about real motors. Overheating is the weakest class. Mild overheating at low load produces only a small temperature excess, which looks like normal hot running. Precision is also low because `class_weight="balanced"` deliberately trades false alarms for recall. Operating time has non-zero importance even though it is random. Deep trees fit some noise, and the run-wise split keeps this from inflating the test score.

**Sensor failures are not an ML class.** Missing, implausible, physically impossible (> 8 °C/s) or frozen readings are caught by validation rules *before* inference. They are reported as `sensor_fault` with no probabilities, so the model is never asked to explain invalid input.

**Inference location.** The FastAPI backend serves both models. When the backend is unreachable, as in the static preview, the frontend evaluates the same trained Random Forest, exported tree-by-tree to `public/model/rf_forest.json`. A unit test confirms it matches sklearn's `predict_proba` to 3 decimal places. Inference is still done by the trained model in both cases, never by hand-written rules.
