/**
 * SimulationEngine — couples driver input → vehicle dynamics (on the world
 * height field) → motor twin → virtual sensors → health model, at a fixed
 * time step. Framework-free: runs in the browser and in Node (dataset
 * generation), so training data and live data come from the same equations.
 */
import { LOAD, MODE, MOTOR, PHYS, TERRAIN, VEHICLE, WEATHER } from './params'
import { availableMotorTorque, motorRpmFromSpeed, resistiveForces, tractiveForce } from './vehicle'
import { VIB_RMS_TAU_S, stepMotor, type MotorState } from './motor'
import { SensorArray } from './sensors'
import { WORLD_HALF, ZONES, heightAt, hitsBuilding, slopeAlong, zoneAt, type Vec2 } from './world'
import { healthIndex, initialHealth, stepHealth, type HealthState } from './health'
import type { FaultRecord, FaultSpec, FaultType, SimulationConfig, TelemetryFrame, Terrain } from '../types/telemetry'

export interface DriverInput {
  throttle: number // 0..1 (W)
  brake: number // 0..1 (S)
  steer: number // -1 (left) .. 1 (right)
  handbrake: boolean
}

export const DEFAULT_CONFIG: SimulationConfig = {
  load: 'medium',
  mode: 'normal',
  terrain: 'city',
  weather: 'clear',
  motorCondition: 'healthy',
  samplingIntervalS: 1,
  sensorNoise: true,
  seed: 42,
  autopilot: true,
}

/** Fixed physics step (s). */
export const SIM_DT = 0.05
/** Wheelbase (m) for the kinematic bicycle model. */
const WHEELBASE = 2.95
const MAX_STEER = 0.55 // rad
const CAR_RADIUS = 2.4 // m, collision circle

export class SimulationEngine {
  config: SimulationConfig
  /**
   * Every fault injected in this run, active or stopped. The single source of
   * truth for fault state: the motor reads the active ones, the UI reads all.
   */
  faultLog: FaultRecord[] = []
  t = 0
  private faultSeq = 0
  /** Equilibrium temperature, smoothed (τ = 20 s) so recovery progress doesn't jitter with throttle. */
  private eqTempSmooth: number | null = null
  /** Set when a fault stops: the losses (and so T_eq) change in a step, so the smoothing restarts there. */
  private eqReset = false
  /** Winding temperature at the moment each thermal fault was stopped (by fault id). */
  private tempAtStop = new Map<string, number>()
  private vMs = 0
  private distanceM = 0
  private wheelTravel = 0
  private soc = 0.82
  private x = 0
  private z = 0
  private heading = 0
  private steer = 0
  private gear: 'D' | 'R' = 'D'
  private reverseHold = 0
  private routeIdx = 0
  private motor: MotorState
  private sensors: SensorArray
  private health: HealthState
  private throttle = 0
  private brake = 0
  private collided = false

  /**
   * @param initialOpTimeH  Hours already on the motor's counter. The dataset
   *   generator randomises this so operating time cannot leak fault labels.
   */
  constructor(config: SimulationConfig, initialOpTimeH = 0) {
    this.config = { ...config }
    this.motor = {
      windingTempC: WEATHER[config.weather].ambientC,
      opTimeS: initialOpTimeH * 3600,
      bearingDamage: 0,
      vibrationRmsMmS: MOTOR.baseVibrationMmS,
    }
    this.sensors = new SensorArray(config.seed)
    this.health = initialHealth(config.motorCondition)
    this.teleport(config.terrain)
  }

  /** Faults currently injected (influencing the physics). */
  get faults(): FaultRecord[] {
    return this.faultLog.filter((f) => f.stoppedAt === null)
  }

  /**
   * Start a fault. Faults of different types coexist; a type that is already
   * active is not restarted (its existing record is returned).
   */
  startFault(spec: FaultSpec, wallIso = new Date().toISOString()): FaultRecord {
    const existing = this.faults.find((f) => f.type === spec.type)
    if (existing) return existing
    const rec: FaultRecord = {
      ...spec,
      id: `F-${String(++this.faultSeq).padStart(3, '0')}`,
      startedAt: this.t,
      stoppedAt: null,
      startedWall: wallIso,
      stoppedWall: null,
      recovery: { status: 'active', progress: null, note: 'Fault injected' },
    }
    this.faultLog.push(rec)
    return rec
  }

  /** Stop a fault's active influence. Its record (and history) is kept. */
  stopFault(type: FaultType, wallIso = new Date().toISOString()): FaultRecord | null {
    const rec = this.faults.find((f) => f.type === type)
    if (!rec) return null
    rec.stoppedAt = this.t
    rec.stoppedWall = wallIso
    if (rec.type === 'overheating' || rec.type === 'overload') this.tempAtStop.set(rec.id, this.motor.windingTempC)
    rec.recovery = { status: 'recovering', progress: 0, note: 'Injection stopped' }
    this.eqReset = true
    return rec
  }

  /** Maintenance action: replace the bearing (resets simulated bearing damage). */
  repairBearing(): void {
    this.motor.bearingDamage = 0
    for (const r of this.faultLog) if (r.type === 'bearing' && r.stoppedAt !== null) r.recovery = { status: 'repaired', progress: 1, note: 'Bearing replaced during maintenance; vibration returning to baseline' }
  }

  /** Update each fault record's recovery state from the simulation itself. */
  private updateRecovery(eqTemp: number): void {
    const T = this.motor.windingTempC
    for (const r of this.faultLog) {
      if (r.stoppedAt === null) {
        const notes: Record<FaultType, string> = {
          overheating: 'Cooling degraded — temperature rising toward a higher equilibrium',
          overload: 'Excess electrical demand — current and losses elevated',
          vibration: 'Rotor imbalance — vibration rising with speed²',
          bearing: `Bearing defect developing (damage ${(this.motor.bearingDamage * 100).toFixed(0)} %)`,
          sensor: `${r.sensorTarget ?? 'sensor'} reading ${r.sensorMode ?? 'invalid'}`,
        }
        r.recovery = { status: 'active', progress: null, note: notes[r.type] }
        continue
      }
      if (r.recovery.status === 'recovered' || r.recovery.status === 'repaired') continue
      const since = this.t - r.stoppedAt
      switch (r.type) {
        case 'overheating':
        case 'overload': {
          // Thermal recovery: progress = (T_stop − T) / (T_stop − T_eq), from the thermal model.
          const T0 = this.tempAtStop.get(r.id) ?? T
          const span = T0 - eqTemp
          const progress = span > 2 ? Math.min(Math.max((T0 - T) / span, 0), 1) : 1
          const done = T - eqTemp < 2.5 || progress >= 0.97
          const lead = r.type === 'overload' ? 'Electrical load back to normal demand. ' : 'Normal cooling restored. '
          r.recovery = done
            ? { status: 'recovered', progress: 1, note: `${lead}Temperature settled near ${eqTemp.toFixed(0)} °C` }
            : { status: 'recovering', progress, note: `${lead}Temperature decreasing: ${T0.toFixed(1)} → ${T.toFixed(1)} °C (settling toward ≈ ${eqTemp.toFixed(0)} °C)` }
          break
        }
        case 'vibration': {
          // Imbalance removed; the measured RMS decays with the averaging filter: 1 − e^(−t/τ).
          const progress = 1 - Math.exp(-since / VIB_RMS_TAU_S)
          r.recovery = progress >= 0.99
            ? { status: 'recovered', progress: 1, note: 'Imbalance removed; vibration back at baseline for this speed' }
            : { status: 'recovering', progress, note: 'Imbalance removed; vibration decaying' }
          break
        }
        case 'bearing':
          r.recovery =
            this.motor.bearingDamage > 0.01
              ? { status: 'repair-required', progress: null, note: `Injection stopped. Bearing damage persists (${(this.motor.bearingDamage * 100).toFixed(0)} %): inspection and repair required` }
              : { status: 'repaired', progress: 1, note: 'Bearing repaired' }
          break
        case 'sensor':
          r.recovery = { status: 'recovered', progress: 1, note: `Valid readings resumed. Data gap t = ${r.startedAt.toFixed(0)}–${r.stoppedAt.toFixed(0)} s kept in history` }
          break
      }
    }
  }

  get massKg(): number {
    return VEHICLE.curbMassKg + LOAD[this.config.load].extraMassKg
  }

  /** Place the vehicle at the start of a zone's route, facing along it. */
  teleport(terrain: Terrain): void {
    const r = ZONES[terrain].route
    this.x = r[0][0]
    this.z = r[0][1]
    this.heading = Math.atan2(r[1][1] - r[0][1], r[1][0] - r[0][0])
    this.vMs = 0
    this.routeIdx = 0
    this.gear = 'D'
    this.config.terrain = terrain
  }

  /** Reset vehicle pose only (R key) — motor/thermal state is kept. */
  resetVehicle(): void {
    this.teleport(zoneAt(this.x, this.z).terrain)
  }

  /** Pure-pursuit autopilot on the current zone's loop. Returns [steerCmd, targetSpeedKmh]. */
  private autopilot(): [number, number] {
    const zone = ZONES[this.config.terrain]
    const route = zone.route
    const n = route.length
    // Advance the tracked index to the nearest point ahead (search a window).
    let best = this.routeIdx
    let bd = Infinity
    for (let k = -3; k < 25; k++) {
      const i = (this.routeIdx + k + n) % n
      const d = Math.hypot(route[i][0] - this.x, route[i][1] - this.z)
      if (d < bd) {
        bd = d
        best = i
      }
    }
    if (bd > 60) {
      // Far from the loop (e.g. after manual driving): global search.
      for (let i = 0; i < n; i++) {
        const d = Math.hypot(route[i][0] - this.x, route[i][1] - this.z)
        if (d < bd) {
          bd = d
          best = i
        }
      }
    }
    this.routeIdx = best
    const look = 9 + 0.55 * Math.abs(this.vMs)
    let target: Vec2 = route[best]
    let acc = 0
    for (let k = 1; k < n && acc < look; k++) {
      const a = route[(best + k - 1) % n]
      const b = route[(best + k) % n]
      acc += Math.hypot(b[0] - a[0], b[1] - a[1])
      target = b
    }
    const angTo = Math.atan2(target[1] - this.z, target[0] - this.x)
    let alpha = angTo - this.heading
    alpha = Math.atan2(Math.sin(alpha), Math.cos(alpha))
    // Pure pursuit: δ = atan(2·L·sin α / l_d)
    const delta = Math.atan((2 * WHEELBASE * Math.sin(alpha)) / look)

    let target_kmh = TERRAIN[zone.terrain].cruiseKmh * MODE[this.config.mode].speedScale
    // Curvature speed limit: v ≤ √(a_lat · R), a_lat ≈ 3.5 m/s² (comfort).
    const curv = Math.abs(Math.tan(delta)) / WHEELBASE
    if (curv > 1e-4) target_kmh = Math.min(target_kmh, Math.sqrt(3.5 / curv) * 3.6)
    // City: periodic stop at "traffic lights".
    if (zone.terrain === 'city' && this.t % 70 > 58) target_kmh = 0
    return [Math.max(-1, Math.min(1, delta / MAX_STEER)), target_kmh]
  }

  step(dt: number, manual: DriverInput): TelemetryFrame {
    const cfg = this.config
    const zone = zoneAt(this.x, this.z)
    cfg.terrain = zone.terrain
    const terrain = TERRAIN[zone.terrain]
    const weather = WEATHER[cfg.weather]
    const m = this.massKg

    // Time-limited faults stop themselves (record kept).
    for (const f of this.faults) if (f.durationS !== null && this.t - f.startedAt >= f.durationS) this.stopFault(f.type)
    const active = this.faults

    // ---- Driver -----------------------------------------------------------
    let thrCmd: number
    let brkCmd: number
    let steerCmd: number
    let handbrake = false
    if (cfg.autopilot) {
      const [s, targetKmh] = this.autopilot()
      steerCmd = s
      this.gear = 'D'
      const err = targetKmh - this.vMs * 3.6
      // PI-like: proportional term plus feed-forward for road load.
      thrCmd = Math.min(Math.max(err * 0.15 + 0.08, 0), 1)
      brkCmd = Math.min(Math.max(-err * 0.1, 0), 1)
      if (err < 0) thrCmd = 0
    } else {
      steerCmd = manual.steer
      handbrake = manual.handbrake
      // Gear logic: hold S at standstill to engage reverse; W at standstill returns to drive.
      if (this.gear === 'D' && Math.abs(this.vMs) < 0.3 && manual.brake > 0.5 && manual.throttle < 0.5) {
        this.reverseHold += dt
        if (this.reverseHold > 0.35) this.gear = 'R'
      } else this.reverseHold = 0
      if (this.gear === 'R' && this.vMs > -0.3 && manual.throttle > 0.5 && manual.brake < 0.5) this.gear = 'D'
      thrCmd = this.gear === 'D' ? manual.throttle : manual.brake
      brkCmd = this.gear === 'D' ? manual.brake : manual.throttle
    }
    const k = Math.min(dt / 0.25, 1)
    this.throttle += (thrCmd - this.throttle) * k
    this.brake += (brkCmd - this.brake) * k
    // Steering rate limit and speed-sensitive range.
    const maxAtSpeed = MAX_STEER / (1 + Math.abs(this.vMs) / 18)
    this.steer += (steerCmd * maxAtSpeed - this.steer) * Math.min(dt / 0.15, 1)

    // ---- Longitudinal dynamics on the height field ------------------------
    const fx = Math.cos(this.heading)
    const fz = Math.sin(this.heading)
    const slope = slopeAlong(this.x, this.z, fx, fz) // rise/run in the forward direction
    const theta = Math.atan(slope)
    const rpm = motorRpmFromSpeed(this.vMs) // signed
    const dir = this.gear === 'D' ? 1 : -1
    const v = this.vMs
    const sgn = Math.abs(v) > 0.05 ? Math.sign(v) : 0

    let motorTorque = dir * this.throttle * availableMotorTorque(Math.abs(rpm), cfg.mode) * (dir < 0 ? 0.35 : 1)
    let frictionBrakeN = 0
    if (this.brake > 0.02 && sgn !== 0) {
      // Regenerative braking first (opposes motion), friction for the rest.
      motorTorque = -sgn * this.brake * MOTOR.maxRegenTorqueNm * (Math.abs(v) > 1 ? 1 : Math.abs(v))
      frictionBrakeN = this.brake * VEHICLE.frictionBrakeMaxN * 0.6
    }
    if (handbrake) frictionBrakeN += 0.5 * terrain.tyreFriction * m * PHYS.g

    const mu = terrain.tyreFriction * weather.frictionScale
    const maxTraction = mu * m * PHYS.g * Math.cos(theta)
    let fTractive = tractiveForce(motorTorque)
    if (Math.abs(fTractive) > maxTraction) {
      const scale = maxTraction / Math.abs(fTractive)
      fTractive *= scale
      motorTorque *= scale
    }

    const res = resistiveForces(Math.abs(v), m, theta, terrain.rollingResistance)
    // Signed road load: drag & rolling oppose motion; grade acts along the slope.
    const drag = res.drag * sgn
    const roll = res.roll * sgn
    let fNet = fTractive - drag - roll - res.grade - frictionBrakeN * sgn
    const holding = sgn === 0 && Math.abs(fTractive) < Math.abs(res.grade) + 50 && this.throttle < 0.05
    if (holding) fNet = 0 // parking brake / hill hold
    const a = fNet / m
    let vNew = v + a * dt
    // Braking forces must not reverse the direction of travel.
    if (sgn !== 0 && Math.sign(vNew) !== sgn && (frictionBrakeN > 0 || Math.abs(fTractive) < 1)) vNew = 0
    this.vMs = vNew

    // ---- Lateral kinematics (bicycle model with grip limit) ---------------
    let yawRate = (this.vMs / WHEELBASE) * Math.tan(this.steer)
    const latAcc = Math.abs(this.vMs * yawRate)
    const latMax = mu * PHYS.g
    if (latAcc > latMax) yawRate *= latMax / latAcc // understeer at the grip limit
    if (handbrake && Math.abs(this.vMs) > 3) yawRate *= 1.7 // rear lock-up rotates the car
    this.heading += yawRate * dt

    const nx = this.x + this.vMs * Math.cos(this.heading) * dt
    const nz = this.z + this.vMs * Math.sin(this.heading) * dt
    this.collided = false
    if (hitsBuilding(nx, nz, CAR_RADIUS) || Math.abs(nx) > WORLD_HALF || Math.abs(nz) > WORLD_HALF) {
      this.collided = true
      this.vMs = 0
    } else {
      this.x = nx
      this.z = nz
    }
    const ds = Math.abs(this.vMs) * dt
    this.distanceM += ds
    this.wheelTravel += this.vMs * dt

    // ---- Motor twin -------------------------------------------------------
    const speedKmh = Math.abs(this.vMs) * 3.6
    const mo = stepMotor(this.motor, {
      torqueNm: motorTorque * Math.sign(rpm || 1), // shaft torque in the shaft's rotation frame
      rpm: Math.abs(rpm),
      socFrac: this.soc,
      ambientC: weather.ambientC,
      coolingScale: weather.coolingScale,
      roadRoughnessMmS: terrain.roughnessMmS,
      speedKmh,
      t: this.t,
      dt,
      condition: cfg.motorCondition,
      faults: active,
    })

    this.soc = Math.min(Math.max(this.soc - (mo.elecPowerKw * dt) / 3600 / VEHICLE.batteryCapacityKwh, 0), 1)
    this.t += dt

    const running = Math.abs(rpm) > 10 || Math.abs(motorTorque) > 1
    stepHealth(this.health, this.motor.windingTempC, mo.vibrationMmS, mo.currentA, running, dt)

    const motorTruth = {
      currentA: mo.currentA,
      voltageV: mo.voltageV,
      windingTempC: this.motor.windingTempC,
      vibrationMmS: mo.vibrationMmS,
      rpm: Math.abs(rpm),
      opTimeH: this.motor.opTimeS / 3600,
      lossesKw: mo.lossesKw,
      equilibriumTempC: mo.equilibriumTempC,
      bearingDamage: this.motor.bearingDamage,
    }
    this.eqTempSmooth =
      this.eqTempSmooth === null || this.eqReset ? mo.equilibriumTempC : this.eqTempSmooth + (mo.equilibriumTempC - this.eqTempSmooth) * (dt / 20)
    this.eqReset = false
    this.updateRecovery(this.eqTempSmooth)

    return {
      t: this.t,
      vehicle: {
        speedKmh,
        accelMs2: a,
        gradePct: slope * 100,
        socPct: this.soc * 100,
        motorTorqueNm: motorTorque,
        mechPowerKw: mo.mechPowerKw,
        elecPowerKw: mo.elecPowerKw,
        distanceKm: this.distanceM / 1000,
        throttle: this.throttle,
        brake: this.brake,
        forces: { drag: res.drag, roll: res.roll, grade: res.grade, inertia: m * a },
        x: this.x,
        z: this.z,
        y: heightAt(this.x, this.z),
        heading: this.heading,
        steer: this.steer,
        gear: this.gear,
        handbrake,
        wheelTravelM: this.wheelTravel,
        collided: this.collided,
      },
      motor: motorTruth,
      sensors: this.sensors.read(motorTruth, cfg.sensorNoise, active, this.t),
      health: { index: healthIndex(this.health), ...this.health },
    }
  }
}
