import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, SIM_DT, SimulationEngine } from './engine'
import type { FaultSpec, SimulationConfig, TelemetryFrame } from '../types/telemetry'

function run(cfg: Partial<SimulationConfig>, seconds: number, faults: FaultSpec[] = []): TelemetryFrame[] {
  const e = new SimulationEngine({ ...DEFAULT_CONFIG, ...cfg })
  faults.forEach((f) => e.startFault(f))
  const frames: TelemetryFrame[] = []
  for (let i = 0; i < seconds / SIM_DT; i++) frames.push(e.step(SIM_DT, { throttle: 0, brake: 0, steer: 0, handbrake: false }))
  return frames
}
const last = (f: TelemetryFrame[]) => f[f.length - 1]
const maxOf = (f: TelemetryFrame[], g: (x: TelemetryFrame) => number) => Math.max(...f.map(g))

describe('vehicle physics', () => {
  it('reaches highway cruise speed and P = T·ω holds', () => {
    const f = run({ terrain: 'highway', sensorNoise: false }, 90)
    const x = last(f)
    expect(maxOf(f, (y) => y.vehicle.speedKmh)).toBeGreaterThan(90)
    const omega = (2 * Math.PI * x.motor.rpm) / 60
    expect(x.vehicle.mechPowerKw).toBeCloseTo((x.vehicle.motorTorqueNm * omega) / 1000, 3)
  })

  it('heavier load draws more average current', () => {
    const mean = (f: TelemetryFrame[]) => f.reduce((s, x) => s + x.motor.currentA, 0) / f.length
    const light = mean(run({ load: 'light', terrain: 'mountain', sensorNoise: false }, 120))
    const heavy = mean(run({ load: 'heavy', terrain: 'mountain', sensorNoise: false }, 120))
    expect(heavy).toBeGreaterThan(light)
  })

  it('mud has higher rolling resistance than highway at equal speed logic', () => {
    const mud = last(run({ terrain: 'mud', sensorNoise: false }, 60))
    const hwy = last(run({ terrain: 'highway', sensorNoise: false }, 60))
    expect(mud.vehicle.forces.roll).toBeGreaterThan(hwy.vehicle.forces.roll)
  })
})

describe('motor twin', () => {
  it('temperature evolves gradually (no jumps > 1 °C per step)', () => {
    const f = run({ terrain: 'mountain', mode: 'sport', sensorNoise: false }, 200)
    for (let i = 1; i < f.length; i++) {
      expect(Math.abs(f[i].motor.windingTempC - f[i - 1].motor.windingTempC)).toBeLessThan(1)
    }
  })

  it('overheating fault raises temperature vs healthy', () => {
    const healthy = last(run({ terrain: 'highway', sensorNoise: false }, 300)).motor.windingTempC
    const fault = last(
      run({ terrain: 'highway', sensorNoise: false }, 300, [{ type: 'overheating', severity: 1, durationS: null }]),
    ).motor.windingTempC
    expect(fault).toBeGreaterThan(healthy + 20)
  })

  it('bearing fault raises vibration progressively', () => {
    // Same route with and without the fault: the vehicle path is identical, so the
    // vibration difference isolates the fault signature.
    const healthy = run({ terrain: 'highway', sensorNoise: false }, 200)
    const f = run({ terrain: 'highway', sensorNoise: false }, 200, [{ type: 'bearing', severity: 1, durationS: null }])
    const i20 = Math.round(20 / SIM_DT)
    const early = f[i20].motor.vibrationMmS - healthy[i20].motor.vibrationMmS
    const late = last(f).motor.vibrationMmS - last(healthy).motor.vibrationMmS
    expect(late).toBeGreaterThan(early + 1)
  })

  it('overload fault raises current', () => {
    const a = last(run({ terrain: 'highway', sensorNoise: false }, 150)).motor.currentA
    const b = last(run({ terrain: 'highway', sensorNoise: false }, 150, [{ type: 'overload', severity: 1, durationS: null }])).motor.currentA
    expect(b).toBeGreaterThan(a * 1.2)
  })
})

describe('sensors', () => {
  it('same seed gives identical runs', () => {
    const a = run({ seed: 7 }, 30).map((x) => x.sensors.current.value)
    const b = run({ seed: 7 }, 30).map((x) => x.sensors.current.value)
    expect(a).toEqual(b)
  })

  it('missing sensor reports null without changing the motor', () => {
    const f = run({}, 10, [{ type: 'sensor', severity: 1, durationS: null, sensorTarget: 'temperature', sensorMode: 'missing' }])
    expect(last(f).sensors.temperature.value).toBeNull()
    expect(last(f).motor.windingTempC).toBeGreaterThan(0)
  })
})

it('prints a summary table', () => {
  for (const terrain of ['city', 'highway', 'mountain', 'gravel', 'sand', 'mud'] as const) {
    const f = run({ terrain, sensorNoise: false }, 300)
    const x = last(f)
    console.log(
      terrain.padEnd(9),
      `v=${x.vehicle.speedKmh.toFixed(0)}km/h`,
      `Imax=${maxOf(f, (y) => y.motor.currentA).toFixed(0)}A`,
      `T=${x.motor.windingTempC.toFixed(1)}C`,
      `vib=${x.motor.vibrationMmS.toFixed(2)}`,
      `rpm=${x.motor.rpm.toFixed(0)}`,
      `V=${x.motor.voltageV.toFixed(0)}`,
    )
  }
})
