/**
 * Virtual sensor layer: turns motor ground truth into what a real
 * measurement chain would report — with optional Gaussian noise and
 * simulated sensor failures (frozen, missing, spiking).
 *
 * Noise uses a seeded PRNG so experiments are exactly repeatable.
 */
import type { FaultState, MotorTruth, SensorId, SensorReading } from '../types/telemetry'

/** Mulberry32 — small, fast, deterministic PRNG. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Standard normal sample via Box–Muller. */
function gaussian(rng: () => number): number {
  const u = Math.max(rng(), 1e-12)
  const v = rng()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/**
 * 1-σ measurement noise per channel. Chosen to be typical of automotive-grade
 * sensors and small relative to the fault signatures so the ML model stays
 * reliable (see TECHNICAL_ASSUMPTIONS.md §5).
 */
const NOISE_SIGMA: Record<SensorId, (v: number) => number> = {
  current: (v) => 0.5 + 0.005 * Math.abs(v),
  voltage: () => 0.4,
  temperature: () => 0.25,
  vibration: (v) => 0.02 + 0.02 * v,
  rpm: () => 4,
  opTime: () => 0,
}

export const SENSOR_IDS: SensorId[] = ['current', 'voltage', 'temperature', 'vibration', 'rpm', 'opTime']

export class SensorArray {
  private rng: () => number
  private last: Partial<Record<SensorId, number>> = {}

  constructor(seed: number) {
    this.rng = makeRng(seed)
  }

  read(truth: MotorTruth, noise: boolean, faults: FaultState[], t: number): Record<SensorId, SensorReading> {
    const raw: Record<SensorId, number> = {
      current: truth.currentA,
      voltage: truth.voltageV,
      temperature: truth.windingTempC,
      vibration: truth.vibrationMmS,
      rpm: truth.rpm,
      opTime: truth.opTimeH,
    }
    const sensorFault = faults.find((f) => f.type === 'sensor')
    const out = {} as Record<SensorId, SensorReading>

    for (const id of SENSOR_IDS) {
      // Always draw the noise sample so the random stream is independent of
      // which faults are active (keeps runs comparable).
      const n = gaussian(this.rng) * NOISE_SIGMA[id](raw[id])
      let value = raw[id] + (noise ? n : 0)
      if (id === 'vibration') value = Math.max(value, 0)

      if (sensorFault && sensorFault.sensorTarget === id) {
        const mode = sensorFault.sensorMode ?? 'frozen'
        if (mode === 'missing') {
          out[id] = { value: null, health: 'missing' }
          continue
        }
        if (mode === 'frozen') {
          out[id] = { value: this.last[id] ?? value, health: 'frozen' }
          continue
        }
        // Spike: intermittent implausible readings, deterministic pattern.
        if (Math.sin(t * 3.1) > 0.6) {
          value = value * (1 + 2.5 * sensorFault.severity) + 50 * sensorFault.severity
          out[id] = { value, health: 'spike' }
          continue
        }
      }
      this.last[id] = value
      out[id] = { value, health: 'ok' }
    }
    return out
  }
}
