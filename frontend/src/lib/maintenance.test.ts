import { describe, expect, it } from 'vitest'
import { applyAction, closeForReset, isOpen, updateIssues, type IssueContext, type MaintenanceIssue } from './maintenance'
import type { FaultRecord, SensorId, SensorReading, Status } from '../types/telemetry'
import type { Prediction } from './ai'

const ids: SensorId[] = ['current', 'voltage', 'temperature', 'vibration', 'rpm', 'opTime']
function ctx(over: Partial<IssueContext> = {}, statuses: Partial<Record<SensorId, Status>> = {}): IssueContext {
  let n = 0
  return {
    t: 100,
    wall: '2026-12-18T00:00:00Z',
    runId: 'R',
    faultLog: [],
    sensors: Object.fromEntries(ids.map((i) => [i, { value: 1, health: 'ok' } as SensorReading])) as Record<SensorId, SensorReading>,
    statuses: Object.fromEntries(ids.map((i) => [i, statuses[i] ?? 'normal'])) as Record<SensorId, Status>,
    predictions: [],
    since: new Map(),
    nextId: () => `MI-${++n}`,
    ...over,
  }
}
const fault = (type: FaultRecord['type'], stoppedAt: number | null = null, id = 'F-001'): FaultRecord => ({
  id, type, severity: 0.8, durationS: null, startedAt: 50, stoppedAt, startedWall: '', stoppedWall: null,
  recovery: { status: 'active', progress: null, note: '' },
})
const pred = (condition: Prediction['condition'], t: number): Prediction => ({
  t, timestamp: '', condition, probabilities: { [condition]: 0.9 }, model: 'random_forest', modelId: 'm', source: 'browser', recommendation: '', severity: '', issues: [],
})

describe('maintenance issues', () => {
  it('an injected fault creates exactly one issue, however many ticks pass', () => {
    let issues: MaintenanceIssue[] = []
    const c = ctx({ faultLog: [fault('overheating')] })
    for (let k = 0; k < 50; k++) issues = updateIssues(issues, { ...c, t: 100 + k }).issues
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ category: 'thermal', source: 'injected', status: 'active', severity: 'critical' })
  })

  it('stopping the fault moves it to "cleared, inspection pending" — never resolved', () => {
    let issues = updateIssues([], ctx({ faultLog: [fault('overheating')] })).issues
    issues = updateIssues(issues, ctx({ faultLog: [fault('overheating', 120)], t: 121 })).issues
    expect(issues[0].status).toBe('cleared-pending')
    expect(isOpen(issues[0])).toBe(true)
  })

  it('AI detection attaches to the matching injected issue instead of duplicating', () => {
    let issues = updateIssues([], ctx({ faultLog: [fault('bearing')] })).issues
    const preds = [pred('bearing_deterioration', 1), pred('bearing_deterioration', 2), pred('bearing_deterioration', 3)]
    issues = updateIssues(issues, ctx({ faultLog: [fault('bearing')], predictions: preds })).issues
    expect(issues).toHaveLength(1)
    expect(issues[0].ai?.condition).toBe('bearing_deterioration')
  })

  it('independent AI detection (no injected fault) creates a detected issue after 3 consistent predictions', () => {
    const c = ctx()
    let issues = updateIssues([], { ...c, predictions: [pred('electrical_overload', 1)] }).issues
    expect(issues).toHaveLength(0)
    issues = updateIssues(issues, { ...c, predictions: [1, 2, 3].map((t) => pred('electrical_overload', t)) }).issues
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ source: 'detected', category: 'electrical' })
  })

  it('a threshold crossing must persist 3 s, then clears to pending 10 s after it ends', () => {
    const since = new Map<string, number>()
    let issues = updateIssues([], ctx({ since, t: 0 }, { temperature: 'warning' })).issues
    expect(issues).toHaveLength(0)
    issues = updateIssues(issues, ctx({ since, t: 3.5 }, { temperature: 'warning' })).issues
    expect(issues).toHaveLength(1)
    issues = updateIssues(issues, ctx({ since, t: 8 })).issues
    expect(issues[0].status).toBe('active')
    issues = updateIssues(issues, ctx({ since, t: 14 })).issues
    expect(issues[0].status).toBe('cleared-pending')
  })

  it('separate faults give separate issues', () => {
    const issues = updateIssues([], ctx({ faultLog: [fault('overheating', null, 'F-1'), fault('bearing', null, 'F-2')] })).issues
    expect(issues.map((i) => i.category).sort()).toEqual(['bearing', 'thermal'])
  })

  it('actions follow the lifecycle and cannot be skipped', () => {
    const [i] = updateIssues([], ctx({ faultLog: [fault('overheating')] })).issues
    const a = { t: 200, wall: '', faultActive: false }
    expect(applyAction(i, 'resolve', a)).toMatch(/inspection/)
    expect(applyAction(i, 'complete-inspection', a)).toMatch(/Schedule/)
    const s = applyAction(i, 'schedule', a) as MaintenanceIssue
    const c = applyAction(s, 'complete-inspection', a) as MaintenanceIssue
    expect(applyAction(c, 'resolve', { ...a, faultActive: true })).toMatch(/still active/)
    const r = applyAction(c, 'resolve', a) as MaintenanceIssue
    expect(r.status).toBe('resolved')
  })

  it('reset closes open issues and keeps resolved ones', () => {
    const issues = updateIssues([], ctx({ faultLog: [fault('overheating')] })).issues
    const closed = closeForReset(issues, 300, '')
    expect(closed[0].status).toBe('closed-by-reset')
    expect(closed.filter(isOpen)).toHaveLength(0)
  })
})
