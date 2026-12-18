/**
 * EVOS synthetic dataset generator.
 *
 * Runs the SAME TypeScript simulation engine used by the live app (vehicle
 * dynamics on the world height field → motor twin → virtual sensors) for
 * many randomised, seeded runs with and without injected faults, and writes
 * labelled samples to backend/data/motor_dataset.csv.
 *
 * Labelling rule: a sample is labelled with the injected fault only after the
 * fault's physical effect has had time to develop (ONSET_S). Samples inside
 * the onset window are labelled 'transition' — they are kept in the file so
 * the rolling-window features of later samples can be computed, but they are
 * EXCLUDED from training and testing (ambiguous), never mislabelled as normal.
 * The first WARMUP_S seconds are labelled 'warmup' for the same reason.
 *
 *   npm run dataset            (defaults: 400 runs, seed 2026)
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_CONFIG, SIM_DT, SimulationEngine } from '../src/sim/engine'
import { makeRng } from '../src/sim/sensors'
import type { DrivingMode, FaultType, Terrain, VehicleLoad, Weather } from '../src/types/telemetry'

const N_RUNS = Number(process.env.RUNS ?? 400)
const SEED = Number(process.env.SEED ?? 2026)
const RUN_S = 300
const SAMPLE_S = 1
const WARMUP_S = 20

const LABEL: Record<FaultType | 'none', string> = {
  none: 'normal',
  overheating: 'overheating',
  vibration: 'excessive_vibration',
  overload: 'electrical_overload',
  bearing: 'bearing_deterioration',
  sensor: 'sensor', // never generated — sensor failures are handled by validation, not ML
}
/** Seconds after fault start before its signature is considered developed. */
const ONSET_S: Record<string, number> = { overheating: 45, overload: 5, vibration: 3, bearing: 40 }

const rng = makeRng(SEED)
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rng() * a.length)]
const uni = (a: number, b: number) => a + (b - a) * rng()

const terrains: Terrain[] = ['city', 'highway', 'mountain', 'gravel', 'sand', 'mud']
const modes: DrivingMode[] = ['eco', 'normal', 'sport']
const loads: VehicleLoad[] = ['light', 'medium', 'heavy']
const weathers: Weather[] = ['clear', 'rain', 'hot']
const faultTypes: (FaultType | 'none')[] = ['none', 'none', 'overheating', 'overload', 'vibration', 'bearing']

const header = 'run_id,terrain,mode,load,weather,motor_condition,fault_type,fault_severity,t,current,voltage,temperature,vibration,rpm,operating_time,label'
const rows: string[] = [header]
const counts: Record<string, number> = {}

for (let run = 0; run < N_RUNS; run++) {
  const cfg = {
    ...DEFAULT_CONFIG,
    terrain: pick(terrains),
    mode: pick(modes),
    load: pick(loads),
    weather: pick(weathers),
    motorCondition: rng() < 0.25 ? ('degraded' as const) : ('healthy' as const),
    sensorNoise: true,
    seed: Math.floor(rng() * 1e9),
    autopilot: true,
  }
  const fault = pick(faultTypes)
  const severity = fault === 'none' ? 0 : uni(0.3, 1)
  const faultStart = uni(40, 160)
  const e = new SimulationEngine(cfg, uni(0, 5000))
  let nextSample = 0
  const steps = Math.round(RUN_S / SIM_DT)
  for (let i = 0; i < steps; i++) {
    if (fault !== 'none' && e.faults.length === 0 && e.t >= faultStart) {
      e.startFault({ type: fault, severity, durationS: null }, '')
    }
    const f = e.step(SIM_DT, { throttle: 0, brake: 0, steer: 0, handbrake: false })
    if (f.t + 1e-9 < nextSample) continue
    nextSample += SAMPLE_S
    let label = f.t < WARMUP_S ? 'warmup' : 'normal'
    if (e.faults.length) {
      const elapsed = f.t - e.faults[0].startedAt
      label = elapsed < ONSET_S[fault] ? 'transition' : LABEL[fault]
    }
    const s = f.sensors
    counts[label] = (counts[label] ?? 0) + 1
    rows.push(
      [
        run, cfg.terrain, cfg.mode, cfg.load, cfg.weather, cfg.motorCondition, fault, severity.toFixed(3), f.t.toFixed(1),
        s.current.value!.toFixed(3), s.voltage.value!.toFixed(3), s.temperature.value!.toFixed(3),
        s.vibration.value!.toFixed(4), s.rpm.value!.toFixed(1), s.opTime.value!.toFixed(5), label,
      ].join(','),
    )
  }
}

const here = dirname(fileURLToPath(import.meta.url))
const out = resolve(here, '../../backend/data/motor_dataset.csv')
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, rows.join('\n') + '\n')
console.log(`Wrote ${rows.length - 1} samples from ${N_RUNS} runs → ${out}`)
console.log('Class counts:', counts)
