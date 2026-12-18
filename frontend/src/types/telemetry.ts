/**
 * EVOS shared types.
 *
 * These types are the contract between the vehicle physics, the motor
 * digital twin, the virtual sensor layer and the UI. They are deliberately
 * independent of React so that the simulation can later move into a Web
 * Worker or the Python backend without changes.
 */

export type Terrain = 'city' | 'highway' | 'mountain' | 'gravel' | 'sand' | 'mud'
export type DrivingMode = 'eco' | 'normal' | 'sport'
export type VehicleLoad = 'light' | 'medium' | 'heavy'
export type Weather = 'clear' | 'rain' | 'hot'
export type MotorConditionSetting = 'healthy' | 'degraded' | 'fault'

export type FaultType =
  | 'overheating'
  | 'bearing'
  | 'overload'
  | 'vibration'
  | 'sensor'

export type SensorFailureMode = 'frozen' | 'missing' | 'spike'

/** What a fault needs to be started (Fault Lab / dataset generator). */
export interface FaultSpec {
  type: FaultType
  /** 0..1 — scales the physical effect of the fault. */
  severity: number
  /** Optional automatic stop after this many seconds. null = until stopped. */
  durationS: number | null
  /** Only used when type === 'sensor'. */
  sensorTarget?: SensorId
  sensorMode?: SensorFailureMode
}

export type RecoveryStatus =
  | 'active' // fault still injected
  | 'recovering' // injection stopped, readings returning through the physics
  | 'recovered' // readings back at their normal operating values
  | 'repair-required' // injection stopped but simulated damage persists (bearing)
  | 'repaired' // maintenance repair performed

/**
 * One injected fault, from start to finish. Records are never deleted while a
 * run lasts: stopping a fault sets `stoppedAt`, so history is preserved.
 */
export interface FaultRecord extends FaultSpec {
  id: string
  /** Simulation time (s) at start / stop. */
  startedAt: number
  stoppedAt: number | null
  startedWall: string
  stoppedWall: string | null
  recovery: {
    status: RecoveryStatus
    /** 0..1, computed from the simulation (e.g. thermal decay); null where not applicable. */
    progress: number | null
    note: string
  }
}
/** Backwards-compatible name: an active entry of the fault log. */
export type FaultState = FaultRecord

export interface SimulationConfig {
  load: VehicleLoad
  mode: DrivingMode
  terrain: Terrain
  weather: Weather
  motorCondition: MotorConditionSetting
  /** Sensor sampling interval for stored history, in seconds. */
  samplingIntervalS: number
  sensorNoise: boolean
  /** Seed for the deterministic noise generator — same seed, same run. */
  seed: number
  /** Scripted drive cycle (true) or keyboard throttle (false). */
  autopilot: boolean
}

/** The six original project parameters. */
export type SensorId = 'current' | 'voltage' | 'temperature' | 'vibration' | 'rpm' | 'opTime'

export type SensorHealth = 'ok' | 'frozen' | 'missing' | 'spike'

export interface SensorReading {
  /** null when the sensor is reporting nothing (missing). */
  value: number | null
  health: SensorHealth
}

/** One timestamped sample from the six virtual sensors. */
export interface SensorSample {
  /** Simulation time in seconds. */
  t: number
  /** Wall-clock ISO timestamp. */
  timestamp: string
  current: number | null // A
  voltage: number | null // V
  temperature: number | null // °C
  vibration: number | null // mm/s RMS
  rpm: number | null // rev/min
  opTime: number | null // h
}

/** Vehicle-side state (not sensor readings). */
export interface VehicleState {
  speedKmh: number
  accelMs2: number
  gradePct: number
  socPct: number
  motorTorqueNm: number
  mechPowerKw: number
  elecPowerKw: number
  distanceKm: number
  throttle: number // 0..1
  brake: number // 0..1
  /** Breakdown of resistive forces (N) for engineering readouts. */
  forces: { drag: number; roll: number; grade: number; inertia: number }
  /** World pose (m, rad). Forward direction = (cos heading, sin heading) in x–z. */
  x: number
  z: number
  y: number
  heading: number
  /** Front-wheel steering angle (rad). */
  steer: number
  gear: 'D' | 'R'
  handbrake: boolean
  /** Signed distance rolled by the wheels (m) — drives wheel rotation. */
  wheelTravelM: number
  collided: boolean
}

export interface HealthSnapshot {
  index: number
  initial: number
  thermal: number
  vibration: number
  electrical: number
  wear: number
}

/** Ground-truth motor state inside the twin (before sensors). */
export interface MotorTruth {
  currentA: number
  voltageV: number
  windingTempC: number
  vibrationMmS: number
  rpm: number
  opTimeH: number
  lossesKw: number
  /** Steady-state winding temperature for the present losses with NOMINAL cooling (°C). */
  equilibriumTempC: number
  /** Accumulated simulated bearing damage, 0..1 (persists until repaired). */
  bearingDamage: number
}

export interface TelemetryFrame {
  t: number
  vehicle: VehicleState
  motor: MotorTruth
  sensors: Record<SensorId, SensorReading>
  health: HealthSnapshot
}

export type Status = 'normal' | 'warning' | 'critical' | 'unknown'
