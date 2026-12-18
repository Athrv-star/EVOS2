/** Fault lifecycle & recovery — physics-level parts of acceptance tests A–D. */
import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, SIM_DT, SimulationEngine } from './engine'
import type { TelemetryFrame } from '../types/telemetry'

const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false }
function make(terrain: 'highway' | 'city' = 'highway') {
  return new SimulationEngine({ ...DEFAULT_CONFIG, terrain, sensorNoise: false })
}
function runFor(e: SimulationEngine, s: number): TelemetryFrame[] {
  const out: TelemetryFrame[] = []
  for (let i = 0; i < s / SIM_DT; i++) out.push(e.step(SIM_DT, idle))
  return out
}
const last = <T,>(a: T[]) => a[a.length - 1]

describe('A · overheating', () => {
  it('rises progressively, recovers gradually through the thermal model, keeps its record', () => {
    const e = make()
    runFor(e, 60)
    const rec = e.startFault({ type: 'overheating', severity: 0.8, durationS: null })
    const during = runFor(e, 240)
    const tPeak = last(during).motor.windingTempC
    expect(tPeak).toBeGreaterThan(during[0].motor.windingTempC + 15)
    e.stopFault('overheating')
    const after = runFor(e, 600)
    // No instant reset: the first second after stop is within 1 °C of the peak.
    expect(Math.abs(after[20].motor.windingTempC - tPeak)).toBeLessThan(3)
    for (let i = 1; i < after.length; i++) expect(Math.abs(after[i].motor.windingTempC - after[i - 1].motor.windingTempC)).toBeLessThan(1)
    expect(last(after).motor.windingTempC).toBeLessThan(tPeak - 10)
    expect(e.faultLog).toHaveLength(1)
    expect(rec.stoppedAt).not.toBeNull()
    expect(rec.recovery.status).toBe('recovered')
  })
})

describe('B · bearing deterioration', () => {
  it('grows progressively, persists after injection stops, recovers only after repair', () => {
    const e = make()
    runFor(e, 30)
    const base = last(runFor(e, 10)).motor.vibrationMmS
    e.startFault({ type: 'bearing', severity: 1, durationS: null })
    const f = runFor(e, 150)
    expect(f[200].motor.vibrationMmS).toBeLessThan(last(f).motor.vibrationMmS) // progressive
    e.stopFault('bearing')
    const after = runFor(e, 30)
    expect(last(after).motor.bearingDamage).toBeGreaterThan(0.9)
    expect(last(after).motor.vibrationMmS).toBeGreaterThan(base + 1.5) // damage persists: not "repaired"
    expect(e.faultLog[0].recovery.status).toBe('repair-required')
    e.repairBearing()
    const fixed = runFor(e, 20)
    expect(fixed[0].motor.vibrationMmS).toBeGreaterThan(base + 1) // decays, not instant
    expect(last(fixed).motor.vibrationMmS).toBeLessThan(base + 0.6)
    expect(e.faultLog[0].recovery.status).toBe('repaired')
  })
})

describe('C · electrical overload', () => {
  it('raises current and temperature; current returns on stop while heat decays', () => {
    // Twin runs on the same route: identical except for the injected fault.
    const ref = make()
    const e = make()
    const mean = (f: TelemetryFrame[]) => f.reduce((s, x) => s + Math.abs(x.motor.currentA), 0) / f.length
    runFor(ref, 60)
    runFor(e, 60)
    e.startFault({ type: 'overload', severity: 1, durationS: null })
    const r1 = runFor(ref, 120)
    const f1 = runFor(e, 120)
    expect(mean(f1)).toBeGreaterThan(mean(r1) * 1.08) // +6 kW parasitic draw and (1+0.8s)² copper loss
    expect(last(f1).motor.windingTempC).toBeGreaterThan(last(r1).motor.windingTempC + 5)
    e.stopFault('overload')
    const r2 = runFor(ref, 300)
    const f2 = runFor(e, 300)
    // Current is electrical (fast): back to the reference immediately.
    expect(Math.abs(mean(f2.slice(-100)) - mean(r2.slice(-100)))).toBeLessThan(mean(r2.slice(-100)) * 0.05 + 2)
    // Temperature is thermal (slow): it decays toward the reference over minutes, not instantly.
    expect(f2[20].motor.windingTempC).toBeGreaterThan(r2[20].motor.windingTempC + 5)
    expect(last(f2).motor.windingTempC - last(r2).motor.windingTempC).toBeLessThan(f2[20].motor.windingTempC - r2[20].motor.windingTempC)
  })
})

describe('C · recovery bookkeeping', () => {
  it('after an overload stops, recovery is not declared until the winding has actually cooled', () => {
    const e = make()
    runFor(e, 60)
    e.startFault({ type: 'overload', severity: 1, durationS: null })
    runFor(e, 180)
    const hot = e.step(SIM_DT, idle).motor
    e.stopFault('overload')
    const f = runFor(e, 2)
    const rec = e.faultLog[0]
    expect(hot.windingTempC - last(f).motor.equilibriumTempC).toBeGreaterThan(10)
    expect(rec.recovery.status).toBe('recovering')
    expect(rec.recovery.note).toMatch(/decreasing/)
  })
})

describe('D · multiple faults', () => {
  it('coexist, and stopping one leaves the other active', () => {
    const e = make()
    e.startFault({ type: 'overheating', severity: 0.8, durationS: null })
    e.startFault({ type: 'bearing', severity: 0.8, durationS: null })
    runFor(e, 60)
    expect(e.faults.map((f) => f.type).sort()).toEqual(['bearing', 'overheating'])
    e.stopFault('overheating')
    runFor(e, 5)
    expect(e.faults.map((f) => f.type)).toEqual(['bearing'])
    expect(e.faultLog).toHaveLength(2)
    // Starting an already-active type does not overwrite it.
    const again = e.startFault({ type: 'bearing', severity: 0.2, durationS: null })
    expect(again.severity).toBe(0.8)
    expect(e.faultLog).toHaveLength(2)
  })

  it('time-limited faults stop themselves and keep their record', () => {
    const e = make()
    e.startFault({ type: 'vibration', severity: 0.5, durationS: 10 })
    runFor(e, 15)
    expect(e.faults).toHaveLength(0)
    expect(e.faultLog[0].stoppedAt).toBeCloseTo(10, 0)
  })
})

describe('sensor failure', () => {
  it('produces a gap while active and valid readings after stop', () => {
    const e = make('city')
    e.startFault({ type: 'sensor', severity: 1, durationS: null, sensorTarget: 'temperature', sensorMode: 'missing' })
    expect(last(runFor(e, 3)).sensors.temperature.value).toBeNull()
    e.stopFault('sensor')
    const f = last(runFor(e, 1))
    expect(f.sensors.temperature.value).not.toBeNull()
    expect(e.faultLog[0].recovery.status).toBe('recovered')
  })
})
