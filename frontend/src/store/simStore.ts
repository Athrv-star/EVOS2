/**
 * Application state (Zustand) and the simulation loop.
 *
 * The engine lives OUTSIDE React. One rAF loop steps it at a fixed 20 Hz and:
 *   • publishes a UI snapshot to the store at UI_HZ (React never re-renders at
 *     the physics or 3D frame rate),
 *   • exposes an interpolated pose for the 3D view (getRenderPose) so motion is
 *     smooth at the display refresh rate,
 *   • feeds stored samples to the AI service (one inference per sample).
 */
import { create } from 'zustand'
import { DEFAULT_CONFIG, SIM_DT, SimulationEngine, type DriverInput } from '../sim/engine'
import { ZONES } from '../sim/world'
import {
  backendOnline,
  loadModelInfo,
  logToBackend,
  runInference,
  type InferenceSource,
  type MetricsFile,
  type ModelInfo,
  type ModelName,
  type Prediction,
} from '../lib/ai'
import type { ModelSample } from '../lib/features'
import { applyAction, closeForReset, isOpen, updateIssues, type IssueAction, type MaintenanceIssue } from '../lib/maintenance'
import { SENSOR_IDS } from '../sim/sensors'
import { statusOf } from '../lib/sensorMeta'
import type { FaultRecord, FaultSpec, FaultType, SensorId, SensorSample, SimulationConfig, Status, TelemetryFrame, Terrain, VehicleState } from '../types/telemetry'

export type Screen = 'drive' | 'monitor' | 'intelligence' | 'diagnostics' | 'maintenance' | 'lab' | 'control'
export type AppPhase = 'startup' | 'vehicle' | 'running'
export type CameraMode = 'chase' | 'cockpit' | 'free'

export interface HistoryPoint extends SensorSample {
  speedKmh: number
  powerKw: number
  gradePct: number
  terrain: Terrain
  faultActive: boolean
  /** Fault types injected when this sample was taken. */
  activeFaults: FaultType[]
  health: number
  equilibriumTempC: number
}

/** Application events (spec Part 13). Every state change of note is logged as one of these. */
export type SimEventName =
  | 'SIMULATION_STARTED'
  | 'SIMULATION_PAUSED'
  | 'SIMULATION_RESUMED'
  | 'SIMULATION_RESET'
  | 'CONFIG_CHANGED'
  | 'ZONE_ENTERED'
  | 'VEHICLE_RESET'
  | 'FAULT_STARTED'
  | 'FAULT_STOPPED'
  | 'AI_PREDICTION_UPDATED'
  | 'ABNORMALITY_DETECTED'
  | 'RECOVERY_STARTED'
  | 'RECOVERY_COMPLETED'
  | 'MAINTENANCE_ISSUE_CREATED'
  | 'MAINTENANCE_ISSUE_ACKNOWLEDGED'
  | 'MAINTENANCE_INSPECTION_SCHEDULED'
  | 'MAINTENANCE_INSPECTION_COMPLETED'
  | 'MAINTENANCE_ISSUE_RESOLVED'

export interface SimEvent {
  t: number
  timestamp: string
  kind: SimEventName
  message: string
}

export interface Toast {
  id: string
  title: string
  body: string
  severity: 'warning' | 'critical' | 'info' | 'ok'
}

export interface AiState {
  status: 'connecting' | 'ready' | 'error'
  source: InferenceSource | null
  info: ModelInfo | null
  metrics: MetricsFile | null
  error: string | null
  model: ModelName
}

const UI_HZ = 8
const MAX_HISTORY = 900
const MAX_PREDICTIONS = 600

interface SimStore {
  phase: AppPhase
  screen: Screen
  paused: boolean
  camera: CameraMode
  config: SimulationConfig
  frame: TelemetryFrame | null
  history: HistoryPoint[]
  events: SimEvent[]
  /** Every fault of this run (active and stopped) — snapshot of engine.faultLog. */
  faultLog: FaultRecord[]
  /** Active (injected) faults — derived from faultLog. */
  faults: FaultRecord[]
  /** Maintenance issues of this and earlier runs (earlier ones closed or resolved). */
  issues: MaintenanceIssue[]
  toasts: Toast[]
  notificationsOpen: boolean
  predictions: Prediction[]
  ai: AiState
  runId: string
  setPhase: (p: AppPhase) => void
  setScreen: (s: Screen) => void
  togglePause: () => void
  cycleCamera: () => void
  updateConfig: (patch: Partial<SimulationConfig>) => void
  startFault: (f: FaultSpec) => void
  stopFault: (type: FaultType) => void
  resetSimulation: () => void
  resetVehicle: () => void
  setModel: (m: ModelName) => void
  maintenanceAction: (issueId: string, action: IssueAction) => string | null
  dismissToast: (id: string) => void
  setNotificationsOpen: (open: boolean) => void
}

let engine = new SimulationEngine(DEFAULT_CONFIG)
const input: DriverInput = { throttle: 0, brake: 0, steer: 0, handbrake: false }
let lastSampleT = -Infinity

const newRunId = () => `RUN-${Date.now().toString(36).toUpperCase()}`

export const useSim = create<SimStore>((set, get) => ({
  phase: 'startup',
  screen: 'drive',
  paused: false,
  camera: 'chase',
  config: DEFAULT_CONFIG,
  frame: null,
  history: [],
  events: [],
  faultLog: [],
  faults: [],
  issues: [],
  toasts: [],
  notificationsOpen: false,
  predictions: [],
  ai: { status: 'connecting', source: null, info: null, metrics: null, error: null, model: 'random_forest' },
  runId: newRunId(),

  setPhase: (phase) => {
    set({ phase })
    if (phase === 'running') {
      startLoop()
      connectAi()
      emit('SIMULATION_STARTED', 'Simulation started')
      logToBackend('/api/simulation/reset', { run_id: get().runId, config: get().config })
    }
  },
  setScreen: (screen) => set({ screen }),
  togglePause: () => {
    const paused = !get().paused
    set({ paused })
    emit(paused ? 'SIMULATION_PAUSED' : 'SIMULATION_RESUMED', paused ? 'Simulation paused' : 'Simulation resumed')
  },
  cycleCamera: () => {
    const order: CameraMode[] = ['chase', 'cockpit', 'free']
    set({ camera: order[(order.indexOf(get().camera) + 1) % order.length] })
  },

  updateConfig: (patch) => {
    const config = { ...get().config, ...patch }
    if (patch.terrain) engine.teleport(patch.terrain) // choosing a terrain drives you there
    engine.config = { ...config }
    set({ config })
    emit('CONFIG_CHANGED', Object.entries(patch).map(([k, v]) => `${k} → ${v}`).join(', '))
  },

  startFault: (spec) => {
    const wall = new Date().toISOString()
    const rec = engine.startFault(spec, wall)
    syncFaults()
    emit('FAULT_STARTED', `SIMULATED ${spec.type} fault ${rec.id} started (severity ${(spec.severity * 100).toFixed(0)}%)`)
    logToBackend('/api/simulation/fault', { run_id: get().runId, t: engine.t, fault_type: spec.type, action: 'start', severity: spec.severity })
    tickIssues() // maintenance + notifications update immediately, not on the next publish
  },
  stopFault: (type) => {
    const rec = engine.stopFault(type)
    if (!rec) return
    syncFaults()
    emit('FAULT_STOPPED', `SIMULATED ${type} fault ${rec.id} stopped — recovery follows the simulation`)
    logToBackend('/api/simulation/fault', { run_id: get().runId, t: engine.t, fault_type: type, action: 'stop' })
    tickIssues()
  },

  resetSimulation: () => {
    // History-retention policy: telemetry, predictions, faults and events belong to
    // a run and are cleared. Maintenance issues are kept as history: open ones are
    // closed as "closed by reset", resolved ones stay. No active warning survives.
    const wall = new Date().toISOString()
    const issues = closeForReset(get().issues, engine.t, wall)
    engine = new SimulationEngine(get().config)
    lastSampleT = -Infinity
    prevPose = curPose = null
    liveFrame = null
    since.clear()
    recoverySeen.clear()
    const runId = newRunId()
    set({ frame: null, history: [], faultLog: [], faults: [], events: [], predictions: [], toasts: [], issues, runId })
    emit('SIMULATION_RESET', 'Simulation reset with current configuration (open maintenance issues closed and kept in history)')
    logToBackend('/api/simulation/reset', { run_id: runId, config: get().config })
  },
  resetVehicle: () => {
    engine.resetVehicle()
    prevPose = null
    emit('VEHICLE_RESET', 'Vehicle reset to route start')
  },
  maintenanceAction: (issueId, action) => {
    const issue = get().issues.find((i) => i.id === issueId)
    if (!issue) return 'Issue not found'
    const faultActive = !!issue.faultId && engine.faults.some((f) => f.id === issue.faultId)
    const out = applyAction(issue, action, { t: engine.t, wall: new Date().toISOString(), faultActive })
    if (typeof out === 'string') return out
    if (action === 'resolve' && out.category === 'bearing') engine.repairBearing() // maintenance repair resets the damage
    set({ issues: get().issues.map((i) => (i.id === issueId ? out : i)) })
    const names: Record<IssueAction, SimEventName> = {
      acknowledge: 'MAINTENANCE_ISSUE_ACKNOWLEDGED',
      schedule: 'MAINTENANCE_INSPECTION_SCHEDULED',
      'complete-inspection': 'MAINTENANCE_INSPECTION_COMPLETED',
      resolve: 'MAINTENANCE_ISSUE_RESOLVED',
    }
    emit(names[action], `${out.id} ${out.title}: ${action.replace('-', ' ')}`)
    syncFaults()
    return null
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  setNotificationsOpen: (notificationsOpen) => set({ notificationsOpen }),
  setModel: (model) => set((s) => ({ ai: { ...s.ai, model } })),
}))

function emit(kind: SimEventName, message: string) {
  const ev: SimEvent = { t: engine.t, timestamp: new Date().toISOString(), kind, message }
  useSim.setState((s) => ({ events: [ev, ...s.events].slice(0, 300) }))
}

/** Copy the engine's fault log into the store (new objects so React sees the change). */
function syncFaults() {
  const faultLog = engine.faultLog.map((f) => ({ ...f, recovery: { ...f.recovery } }))
  useSim.setState({ faultLog, faults: faultLog.filter((f) => f.stoppedAt === null) })
}

// ---- Maintenance, notifications, recovery events ----------------------------
const since = new Map<string, number>()
const recoverySeen = new Map<string, string>()
let issueSeq = 0
const nextIssueId = () => `MI-${String(++issueSeq).padStart(3, '0')}`

function pushToast(t: Omit<Toast, 'id'>) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  useSim.setState((s) => ({ toasts: [...s.toasts, { ...t, id }].slice(-4) }))
  setTimeout(() => useSim.getState().dismissToast(id), 6000)
}

/** One pass of the maintenance/notification logic over the current shared state. */
function tickIssues() {
  const st = useSim.getState()
  const f = liveFrame
  if (!f) return
  const statuses = Object.fromEntries(SENSOR_IDS.map((id) => [id, statusOf(id, f.sensors[id])])) as Record<SensorId, Status>
  const wall = new Date().toISOString()
  const current = st.issues.filter((i) => i.runId === st.runId)
  const older = st.issues.filter((i) => i.runId !== st.runId)
  const { issues, created } = updateIssues(current, {
    t: engine.t,
    wall,
    runId: st.runId,
    faultLog: engine.faultLog,
    sensors: f.sensors,
    statuses,
    predictions: st.predictions.slice(-3),
    since,
    nextId: nextIssueId,
  })
  if (issues !== current || created.length) useSim.setState({ issues: [...older, ...issues] })
  for (const i of created) {
    emit(i.source === 'injected' ? 'MAINTENANCE_ISSUE_CREATED' : 'ABNORMALITY_DETECTED', `${i.id} ${i.title} — ${i.detectedThrough}`)
    if (i.source === 'detected') emit('MAINTENANCE_ISSUE_CREATED', `${i.id} ${i.title}`)
    pushToast({ title: i.title, body: `${i.severity === 'critical' ? 'Critical' : 'Warning'} · ${i.detectedThrough}`, severity: i.severity })
  }
  // Recovery transitions, from the fault records' simulation-derived status.
  for (const r of engine.faultLog) {
    const prev = recoverySeen.get(r.id)
    if (prev === r.recovery.status) continue
    recoverySeen.set(r.id, r.recovery.status)
    if (r.recovery.status === 'recovering') emit('RECOVERY_STARTED', `${r.id} ${r.type}: ${r.recovery.note}`)
    if (r.recovery.status === 'recovered' || r.recovery.status === 'repaired') {
      emit('RECOVERY_COMPLETED', `${r.id} ${r.type}: ${r.recovery.note}`)
      pushToast({ title: `${r.type === 'overheating' ? 'Thermal' : r.type === 'overload' ? 'Electrical' : r.type[0].toUpperCase() + r.type.slice(1)} recovery complete`, body: r.recovery.note, severity: 'ok' })
    }
    if (r.recovery.status === 'repair-required') pushToast({ title: 'Bearing fault: injection stopped', body: 'Damage persists — inspection required before it is marked repaired', severity: 'info' })
  }
}

export const openIssueCount = (issues: MaintenanceIssue[]) => issues.filter((i) => i.status === 'active').length
export { isOpen }

// ---- Interpolated render pose ----------------------------------------------
type Pose = Pick<VehicleState, 'x' | 'y' | 'z' | 'heading' | 'steer' | 'wheelTravelM' | 'speedKmh' | 'gear' | 'accelMs2'>
let prevPose: Pose | null = null
let curPose: Pose | null = null
let alpha = 0
const lerp = (a: number, b: number, k: number) => a + (b - a) * k
const lerpAngle = (a: number, b: number, k: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k

/** Pose interpolated between the last two physics steps (for 60 fps rendering). */
export function getRenderPose(): Pose | null {
  if (!curPose) return null
  if (!prevPose) return curPose
  return {
    ...curPose,
    x: lerp(prevPose.x, curPose.x, alpha),
    y: lerp(prevPose.y, curPose.y, alpha),
    z: lerp(prevPose.z, curPose.z, alpha),
    heading: lerpAngle(prevPose.heading, curPose.heading, alpha),
    steer: lerp(prevPose.steer, curPose.steer, alpha),
    wheelTravelM: lerp(prevPose.wheelTravelM, curPose.wheelTravelM, alpha),
  }
}
/** Latest full frame (not throttled) — for imperative readers like the 3D view. */
let liveFrame: TelemetryFrame | null = null
export const getLiveFrame = () => liveFrame

// ---- Keyboard ---------------------------------------------------------------
/** Stack of ESC handlers registered by floating windows (topmost wins). */
const escHandlers: (() => void)[] = []
export function pushEscHandler(fn: () => void): () => void {
  escHandlers.push(fn)
  return () => {
    const i = escHandlers.lastIndexOf(fn)
    if (i >= 0) escHandlers.splice(i, 1)
  }
}
const keys = new Set<string>()
function onKey(e: KeyboardEvent, down: boolean) {
  const target = e.target as HTMLElement | null
  if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return
  const k = e.key.toLowerCase()
  const st = useSim.getState()
  if (down && !e.repeat) {
    if (k === 'escape') {
      // ESC closes an open floating window/panel first; otherwise it pauses.
      if (escHandlers.length) escHandlers[escHandlers.length - 1]()
      else st.togglePause()
    }
    if (k === 'c') st.cycleCamera()
    if (k === 'r') st.resetVehicle()
  }
  const driving = ['w', 's', 'a', 'd', ' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']
  if (driving.includes(k)) {
    if (down) keys.add(k)
    else keys.delete(k)
    if (st.screen === 'drive') e.preventDefault()
    // Touching the controls hands the car to the driver.
    if (down && st.config.autopilot && ['w', 's', 'a', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      st.updateConfig({ autopilot: false })
    }
  }
  input.throttle = keys.has('w') || keys.has('arrowup') ? 1 : 0
  input.brake = keys.has('s') || keys.has('arrowdown') ? 1 : 0
  input.steer = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0)
  input.handbrake = keys.has(' ')
}
window.addEventListener('blur', () => {
  keys.clear()
  Object.assign(input, { throttle: 0, brake: 0, steer: 0, handbrake: false })
})

// ---- Loop ---------------------------------------------------------------------
let looping = false
function startLoop() {
  if (looping) return
  looping = true
  window.addEventListener('keydown', (e) => onKey(e, true))
  window.addEventListener('keyup', (e) => onKey(e, false))

  let acc = 0
  let lastWall = performance.now()
  let lastPublish = 0
  let pending: HistoryPoint[] = []

  const tick = (now: number) => {
    const dtWall = Math.min((now - lastWall) / 1000, 0.25)
    lastWall = now
    const st = useSim.getState()
    if (!st.paused) {
      acc += dtWall
      while (acc >= SIM_DT) {
        liveFrame = engine.step(SIM_DT, input)
        prevPose = curPose
        curPose = liveFrame.vehicle
        acc -= SIM_DT
        if (liveFrame.t - lastSampleT >= st.config.samplingIntervalS - 1e-9) {
          lastSampleT = liveFrame.t
          pending.push(toHistory(liveFrame, engine.faults.map((f) => f.type)))
        }
      }
      alpha = acc / SIM_DT
    }
    if (liveFrame && now - lastPublish > 1000 / UI_HZ) {
      lastPublish = now
      const add = pending
      pending = []
      const zone = engine.config.terrain
      if (zone !== st.config.terrain) {
        useSim.setState({ config: { ...st.config, terrain: zone } })
        emit('ZONE_ENTERED', `Entered ${ZONES[zone].label} zone`)
      }
      useSim.setState((s) => ({
        frame: liveFrame,
        history: add.length ? [...s.history, ...add].slice(-MAX_HISTORY) : s.history,
      }))
      if (!st.paused) {
        syncFaults()
        tickIssues()
      }
      if (add.length) void predictLatest()
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

function toHistory(f: TelemetryFrame, activeFaults: FaultType[]): HistoryPoint {
  const s = f.sensors
  return {
    t: f.t,
    timestamp: new Date().toISOString(),
    current: s.current.value,
    voltage: s.voltage.value,
    temperature: s.temperature.value,
    vibration: s.vibration.value,
    rpm: s.rpm.value,
    opTime: s.opTime.value,
    speedKmh: f.vehicle.speedKmh,
    powerKw: f.vehicle.elecPowerKw,
    gradePct: f.vehicle.gradePct,
    terrain: engine.config.terrain,
    faultActive: activeFaults.length > 0,
    activeFaults,
    health: f.health.index,
    equilibriumTempC: f.motor.equilibriumTempC,
  }
}

// ---- AI ---------------------------------------------------------------------------
let aiBusy = false
async function connectAi() {
  const setAi = (p: Partial<AiState>) => useSim.setState((s) => ({ ai: { ...s.ai, ...p } }))
  try {
    const source: InferenceSource = (await backendOnline()) ? 'backend' : 'browser'
    const { info, metrics } = await loadModelInfo(source)
    setAi({ status: 'ready', source, info, metrics, error: null, model: 'random_forest' })
  } catch (e) {
    setAi({ status: 'error', error: (e as Error).message })
  }
  // Re-check periodically: switch to the backend when it comes up, fall back if it goes down.
  setTimeout(async function recheck() {
    const st = useSim.getState().ai
    const online = await backendOnline()
    if (online && st.source !== 'backend') {
      const { info, metrics } = await loadModelInfo('backend')
      setAi({ status: 'ready', source: 'backend', info, metrics, error: null })
    } else if (!online && st.source === 'backend') {
      const { info, metrics } = await loadModelInfo('browser')
      setAi({ status: 'ready', source: 'browser', info, metrics, model: 'random_forest' })
    }
    setTimeout(recheck, 10000)
  }, 10000)
}

async function predictLatest() {
  const st = useSim.getState()
  if (aiBusy || st.ai.status !== 'ready' || !st.ai.source || !st.ai.info) return
  const h = st.history
  const last = h[h.length - 1]
  const window: ModelSample[] = h
    .filter((p) => p.t > last.t - 90)
    .map((p) => ({ t: p.t, current: p.current, voltage: p.voltage, temperature: p.temperature, vibration: p.vibration, rpm: p.rpm, operating_time: p.opTime }))
  aiBusy = true
  try {
    const pred = await runInference(window, {
      source: st.ai.source,
      model: st.ai.source === 'backend' ? st.ai.model : 'random_forest',
      noiseOn: st.config.sensorNoise,
      runId: st.runId,
      modelId: st.ai.info.model_id,
    })
    const prev = useSim.getState().predictions.at(-1)
    useSim.setState((s) => ({ predictions: [...s.predictions, pred].slice(-MAX_PREDICTIONS) }))
    if (!prev || prev.condition !== pred.condition) emit('AI_PREDICTION_UPDATED', `AI: ${pred.condition} (${pred.source})`)
  } catch (e) {
    useSim.setState((s) => ({ ai: { ...s.ai, error: (e as Error).message } }))
  } finally {
    aiBusy = false
  }
}

/** Export the recorded run (config + samples + predictions) as JSON. */
export function exportRun(): string {
  const s = useSim.getState()
  return JSON.stringify(
    {
      runId: s.runId,
      label: 'SIMULATED DATA — EVOS synthetic run',
      config: s.config,
      model: s.ai.info?.model_id,
      faults: s.faultLog,
      maintenanceIssues: s.issues,
      events: s.events,
      samples: s.history,
      predictions: s.predictions,
    },
    null,
    2,
  )
}

// Read-only hook for automated acceptance tests (frontend/e2e). It exposes the
// same state the UI reads; tests drive the app through the UI, not through this.
if (typeof window !== 'undefined') (window as unknown as { __EVOS__: unknown }).__EVOS__ = { getState: () => useSim.getState() }
