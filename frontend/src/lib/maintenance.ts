/**
 * Maintenance issue engine — pure functions, no React.
 *
 * Issues come from four sources and are deduplicated by category, so a
 * telemetry update never creates a duplicate:
 *   • an injected (simulated) fault           → source 'injected', linked by faultId
 *   • a display threshold crossed for ≥ 3 s   → source 'detected' (thermal / electrical / vibration / speed monitoring)
 *   • sensor validation failing               → source 'detected' (sensor validation)
 *   • the same non-normal AI class 3× in a row → source 'detected' (AI prediction)
 *
 * Lifecycle:  active → cleared-pending ("fault cleared — inspection pending")
 *             → (inspection scheduled → inspection complete) → resolved.
 * Stopping an injected fault NEVER resolves its issue: only the maintenance
 * actions do. A reset closes open issues as 'closed-by-reset' (kept in history).
 */
import type { FaultRecord, SensorId, SensorReading, Status } from '../types/telemetry'
import type { Condition, Prediction } from './ai'

export type IssueCategory = 'thermal' | 'electrical' | 'imbalance' | 'bearing' | 'vibration' | 'sensor' | 'speed'
export type IssueStatus = 'active' | 'cleared-pending' | 'resolved' | 'closed-by-reset'
export type InspectionStatus = 'not-scheduled' | 'scheduled' | 'complete'
export type IssueSeverity = 'warning' | 'critical'

export interface MaintenanceIssue {
  id: string
  runId: string
  category: IssueCategory
  title: string
  source: 'injected' | 'detected'
  faultId: string | null
  detectedThrough: string
  severity: IssueSeverity
  detectedAt: number // sim s
  detectedWall: string
  status: IssueStatus
  acknowledged: boolean
  inspection: InspectionStatus
  resolvedAt: number | null
  resolvedWall: string | null
  recommendation: string
  readingsAtDetection: Partial<Record<SensorId, number | null>>
  /** Latest AI prediction that matched this issue's category (null: the model has not reported it). */
  ai: { condition: Condition; confidence: number | null; t: number } | null
  /** Sim time the abnormal condition was last observed (detected issues). */
  lastSeenAt: number
  log: { t: number; wall: string; text: string }[]
}

export const CATEGORY_TITLE: Record<IssueCategory, string> = {
  thermal: 'Motor overheating',
  electrical: 'Electrical overload',
  imbalance: 'Excessive vibration (imbalance)',
  bearing: 'Bearing deterioration',
  vibration: 'Abnormal vibration',
  sensor: 'Sensor failure',
  speed: 'Motor over-speed',
}

export const CATEGORY_SENSOR: Record<IssueCategory, SensorId> = {
  thermal: 'temperature',
  electrical: 'current',
  imbalance: 'vibration',
  bearing: 'vibration',
  vibration: 'vibration',
  sensor: 'temperature',
  speed: 'rpm',
}

export const RECOMMENDATION: Record<IssueCategory, string> = {
  thermal: 'Inspect the cooling system (coolant flow, pump, heat exchanger) and investigate the abnormal thermal behaviour. Verify the winding temperature sensor.',
  electrical: 'Inspect the inverter, phase connections and insulation resistance; check for phase imbalance or leakage. Reduce torque demand until inspected.',
  imbalance: 'Check rotor balance, coupling alignment and motor mounts; schedule a vibration spectrum analysis.',
  bearing: 'Inspect bearings for lubrication, play and noise; replace the bearing if wear is confirmed.',
  vibration: 'Investigate the vibration source: bearings, rotor balance, mounts. Run a spectrum analysis.',
  sensor: 'Check the sensor wiring, connector and supply. Do not act on this channel until it reads valid data. Not a motor fault.',
  speed: 'Verify the speed sensor/resolver and investigate the over-speed event.',
}

const FAULT_CATEGORY: Record<FaultRecord['type'], IssueCategory> = {
  overheating: 'thermal',
  overload: 'electrical',
  vibration: 'imbalance',
  bearing: 'bearing',
  sensor: 'sensor',
}
const AI_CATEGORY: Partial<Record<Condition, IssueCategory>> = {
  overheating: 'thermal',
  electrical_overload: 'electrical',
  excessive_vibration: 'imbalance',
  bearing_deterioration: 'bearing',
  sensor_fault: 'sensor',
}
/** Categories that describe the same physical problem (for deduplication). */
const COMPATIBLE: Record<IssueCategory, IssueCategory[]> = {
  thermal: ['thermal'],
  electrical: ['electrical'],
  imbalance: ['imbalance', 'vibration'],
  bearing: ['bearing', 'vibration'],
  vibration: ['vibration', 'imbalance', 'bearing'],
  sensor: ['sensor'],
  speed: ['speed'],
}
const MONITORING: Record<IssueCategory, string> = {
  thermal: 'Thermal monitoring',
  electrical: 'Electrical monitoring',
  imbalance: 'Vibration monitoring',
  bearing: 'Vibration monitoring',
  vibration: 'Vibration monitoring',
  sensor: 'Sensor validation',
  speed: 'Speed monitoring',
}

export const isOpen = (i: MaintenanceIssue) => i.status === 'active' || i.status === 'cleared-pending'

export interface IssueContext {
  t: number
  wall: string
  runId: string
  faultLog: FaultRecord[]
  sensors: Record<SensorId, SensorReading>
  statuses: Record<SensorId, Status>
  predictions: Prediction[]
  /** Persistence tracker owned by the caller: key → sim time first seen. */
  since: Map<string, number>
  nextId: () => string
}

const THRESHOLD_PERSIST_S = 3
const DETECTED_CLEAR_S = 10

function readings(ctx: IssueContext): Partial<Record<SensorId, number | null>> {
  return Object.fromEntries(Object.entries(ctx.sensors).map(([k, r]) => [k, r.value]))
}

function confidenceOf(p: Prediction): number | null {
  if (p.source === 'validation') return null
  return p.probabilities[p.condition as keyof typeof p.probabilities] ?? null
}

function aiSeverity(c: Condition): IssueSeverity {
  return c === 'overheating' || c === 'electrical_overload' ? 'critical' : 'warning'
}

/** Is the abnormal condition of this category observed right now? */
function present(cat: IssueCategory, ctx: IssueContext): boolean {
  const bad = (id: SensorId) => ctx.statuses[id] === 'warning' || ctx.statuses[id] === 'critical'
  const p = ctx.predictions[ctx.predictions.length - 1]
  const ai = p ? AI_CATEGORY[p.condition] : undefined
  switch (cat) {
    case 'thermal':
      return bad('temperature') || ai === 'thermal'
    case 'electrical':
      return bad('current') || bad('voltage') || ai === 'electrical'
    case 'imbalance':
      return ai === 'imbalance'
    case 'bearing':
      return ai === 'bearing'
    case 'vibration':
      return bad('vibration')
    case 'sensor':
      return ai === 'sensor' || Object.values(ctx.sensors).some((r) => r.health !== 'ok')
    case 'speed':
      return bad('rpm')
  }
}

function newIssue(ctx: IssueContext, p: Partial<MaintenanceIssue> & Pick<MaintenanceIssue, 'category' | 'source' | 'detectedThrough' | 'severity'>): MaintenanceIssue {
  return {
    id: ctx.nextId(),
    runId: ctx.runId,
    title: CATEGORY_TITLE[p.category],
    faultId: null,
    detectedAt: ctx.t,
    detectedWall: ctx.wall,
    status: 'active',
    acknowledged: false,
    inspection: 'not-scheduled',
    resolvedAt: null,
    resolvedWall: null,
    recommendation: RECOMMENDATION[p.category],
    readingsAtDetection: readings(ctx),
    ai: null,
    lastSeenAt: ctx.t,
    log: [{ t: ctx.t, wall: ctx.wall, text: `Detected through ${p.detectedThrough}` }],
    ...p,
  }
}

const rank = (s: IssueSeverity) => (s === 'critical' ? 2 : 1)

/**
 * Advance the issue list by one UI tick. Returns the new list (unchanged items
 * keep their identity) and the issues created in this tick.
 */
export function updateIssues(prev: MaintenanceIssue[], ctx: IssueContext): { issues: MaintenanceIssue[]; created: MaintenanceIssue[] } {
  const issues = prev.map((i) => ({ ...i }))
  const created: MaintenanceIssue[] = []
  const openMatch = (cat: IssueCategory) => issues.find((i) => isOpen(i) && COMPATIBLE[cat].includes(i.category))
  const add = (i: MaintenanceIssue) => {
    issues.push(i)
    created.push(i)
  }

  // 1 · Injected faults: one issue per fault record.
  for (const f of ctx.faultLog) {
    let issue = issues.find((i) => i.faultId === f.id)
    if (!issue) {
      if (f.stoppedAt !== null) continue // stopped before we saw it — still recorded below by its own tick
      const cat = FAULT_CATEGORY[f.type]
      issue = newIssue(ctx, {
        category: cat,
        source: 'injected',
        faultId: f.id,
        detectedThrough: `Fault injection (simulated) · ${MONITORING[cat]}`,
        severity: f.severity >= 0.7 ? 'critical' : 'warning',
        detectedAt: f.startedAt,
      })
      if (f.type === 'sensor') issue.title = `Sensor failure: ${f.sensorTarget} (${f.sensorMode})`
      add(issue)
    } else if (f.stoppedAt !== null && issue.status === 'active') {
      issue.status = 'cleared-pending'
      issue.log = [...issue.log, { t: f.stoppedAt, wall: f.stoppedWall ?? ctx.wall, text: 'Fault injection stopped — fault cleared, inspection pending' }]
    }
  }

  // 2 · Sustained display-threshold crossings.
  const thresholdCats: [IssueCategory, SensorId[]][] = [
    ['thermal', ['temperature']],
    ['electrical', ['current', 'voltage']],
    ['vibration', ['vibration']],
    ['speed', ['rpm']],
  ]
  for (const [cat, ids] of thresholdCats) {
    const worst = ids.map((id) => ctx.statuses[id]).find((s) => s === 'critical') ?? ids.map((id) => ctx.statuses[id]).find((s) => s === 'warning')
    const key = `thr:${cat}`
    if (!worst) {
      ctx.since.delete(key)
      continue
    }
    if (!ctx.since.has(key)) ctx.since.set(key, ctx.t)
    if (ctx.t - ctx.since.get(key)! < THRESHOLD_PERSIST_S) continue
    const sev: IssueSeverity = worst === 'critical' ? 'critical' : 'warning'
    const m = openMatch(cat)
    if (m) {
      if (rank(sev) > rank(m.severity)) m.severity = sev
    } else add(newIssue(ctx, { category: cat, source: 'detected', detectedThrough: MONITORING[cat], severity: sev }))
  }

  // 3 · AI and sensor validation.
  const recent = ctx.predictions.slice(-3)
  const latest = recent[recent.length - 1]
  if (latest) {
    const cat = AI_CATEGORY[latest.condition]
    const consistent = recent.length === 3 && recent.every((p) => p.condition === latest.condition)
    if (cat) {
      const m = openMatch(cat)
      const ai = { condition: latest.condition, confidence: confidenceOf(latest), t: latest.t }
      if (m) {
        m.ai = ai
        if (!m.log.some((l) => l.text.startsWith('AI'))) m.log = [...m.log, { t: latest.t, wall: ctx.wall, text: `AI reported ${latest.condition}` }]
      } else if (consistent || latest.source === 'validation') {
        add(
          newIssue(ctx, {
            category: cat,
            source: 'detected',
            detectedThrough: latest.source === 'validation' ? 'Sensor validation' : `AI prediction (${latest.model === 'decision_tree' ? 'Decision Tree' : 'Random Forest'})`,
            severity: latest.source === 'validation' ? 'warning' : aiSeverity(latest.condition),
            ai,
          }),
        )
      }
    }
  }

  // 4 · Detected issues follow the observed condition.
  for (const i of issues) {
    if (i.source !== 'detected' || !isOpen(i)) continue
    if (present(i.category, ctx)) {
      i.lastSeenAt = ctx.t
      if (i.status === 'cleared-pending') {
        i.status = 'active'
        i.log = [...i.log, { t: ctx.t, wall: ctx.wall, text: 'Abnormality observed again' }]
      }
    } else if (i.status === 'active' && ctx.t - i.lastSeenAt >= DETECTED_CLEAR_S) {
      i.status = 'cleared-pending'
      i.log = [...i.log, { t: ctx.t, wall: ctx.wall, text: `No abnormality for ${DETECTED_CLEAR_S} s — cleared, inspection pending` }]
    }
  }

  // Keep identity of untouched issues (cheap React re-render).
  const out = issues.map((i, k) => (k < prev.length && JSON.stringify(i) === JSON.stringify(prev[k]) ? prev[k] : i))
  return { issues: out, created }
}

export type IssueAction = 'acknowledge' | 'schedule' | 'complete-inspection' | 'resolve'

/** Apply a maintenance action. Returns the updated issue or an error message. */
export function applyAction(
  i: MaintenanceIssue,
  action: IssueAction,
  ctx: { t: number; wall: string; faultActive: boolean },
): MaintenanceIssue | string {
  const entry = (text: string) => [...i.log, { t: ctx.t, wall: ctx.wall, text }]
  switch (action) {
    case 'acknowledge':
      if (i.acknowledged) return 'Already acknowledged'
      return { ...i, acknowledged: true, log: entry('Acknowledged') }
    case 'schedule':
      if (i.inspection !== 'not-scheduled') return 'Inspection already scheduled'
      return { ...i, inspection: 'scheduled', acknowledged: true, log: entry('Inspection scheduled') }
    case 'complete-inspection':
      if (i.inspection !== 'scheduled') return 'Schedule the inspection first'
      return { ...i, inspection: 'complete', log: entry('Inspection completed') }
    case 'resolve':
      if (i.inspection !== 'complete') return 'Complete the inspection before resolving'
      if (ctx.faultActive) return 'The fault is still active — stop it first'
      if (i.status === 'active' && i.source === 'detected') return 'The abnormality is still present'
      return { ...i, status: 'resolved', resolvedAt: ctx.t, resolvedWall: ctx.wall, log: entry(i.category === 'bearing' ? 'Resolved — bearing replaced' : 'Resolved') }
  }
}

/** Reset policy: open issues are closed (kept in history), resolved ones are kept as they are. */
export function closeForReset(issues: MaintenanceIssue[], t: number, wall: string): MaintenanceIssue[] {
  return issues.map((i) => (isOpen(i) ? { ...i, status: 'closed-by-reset' as const, log: [...i.log, { t, wall, text: 'Closed: simulation reset' }] } : i))
}
