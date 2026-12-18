/**
 * EV motor digital twin (lumped-parameter PMSM + inverter + battery link).
 *
 * Inputs come from the vehicle model (torque demand, shaft speed) and the
 * environment (ambient temperature, road roughness). Faults modify the
 * physical parameters — they never write sensor values directly.
 */
import { MOTOR, PACK } from './params'
import type { FaultState, MotorConditionSetting } from '../types/telemetry'

/** Copper loss coefficient, W/(N·m)². Calibrated: ≈8 kW at 380 N·m. */
const K_COPPER = 0.055
/** Iron + friction loss coefficient, W per (krpm)^1.5. ≈3 kW at 10 000 rpm. */
const K_IRON = 95

export interface MotorInputs {
  torqueNm: number // shaft torque (negative = regeneration)
  rpm: number
  socFrac: number // 0..1
  ambientC: number
  coolingScale: number // weather influence on cooling
  roadRoughnessMmS: number
  speedKmh: number
  t: number // sim time (s)
  dt: number
  condition: MotorConditionSetting
  faults: FaultState[]
}

export interface MotorState {
  windingTempC: number
  opTimeS: number
  /** Simulated bearing damage 0..1. Grows while a bearing fault is injected and
   *  PERSISTS after injection stops — only a maintenance repair resets it. */
  bearingDamage: number
  /** RMS vibration as measured (first-order RMS averaging, τ = 0.5 s, typical of vibration transmitters). */
  vibrationRmsMmS: number
}

/** RMS averaging time constant of the vibration measurement (s). */
export const VIB_RMS_TAU_S = 0.5
/** Time for a fully severe bearing defect to develop (s). */
const BEARING_DEVELOP_S = 120

export interface MotorOutputs {
  currentA: number
  voltageV: number
  vibrationMmS: number
  lossesKw: number
  mechPowerKw: number
  elecPowerKw: number
  /** Steady-state temperature for these losses with nominal cooling (°C). */
  equilibriumTempC: number
}

function faultSeverity(faults: FaultState[], type: FaultState['type']): number {
  return faults.filter((f) => f.type === type).reduce((s, f) => Math.max(s, f.severity), 0)
}


/**
 * Advance the motor twin by dt seconds. Mutates `state` (temperature,
 * operating time, bearing damage, measured vibration) and returns
 * instantaneous electrical/mechanical outputs. `faults` must contain only the
 * ACTIVE (still injected) faults.
 */
export function stepMotor(state: MotorState, inp: MotorInputs): MotorOutputs {
  const degraded = inp.condition === 'degraded'
  const overload = faultSeverity(inp.faults, 'overload')
  const overheat = faultSeverity(inp.faults, 'overheating')
  const bearing = faultSeverity(inp.faults, 'bearing')
  const imbalance = faultSeverity(inp.faults, 'vibration')

  // Mechanical power: P = T · ω, with ω = 2πN / 60.
  const omega = (2 * Math.PI * inp.rpm) / 60
  const mechPowerW = inp.torqueNm * omega

  // Losses. Copper loss ∝ I² ∝ T². An electrical-overload fault (e.g. phase
  // imbalance / inverter fault) raises the current needed per unit torque by
  // (1 + 0.8·s), so copper loss scales by (1 + 0.8·s)².
  const currentFactor = 1 + 0.8 * overload
  const copperW = K_COPPER * inp.torqueNm ** 2 * currentFactor ** 2 * (degraded ? 1.15 : 1)
  const ironW = K_IRON * Math.pow(Math.abs(inp.rpm) / 1000, 1.5)
  const spinning = Math.abs(inp.rpm) > 10 || Math.abs(inp.torqueNm) > 1
  const fixedW = spinning ? MOTOR.fixedLossKw * 1000 : 0
  // Parasitic electrical draw caused by the overload fault itself.
  const parasiticW = overload * 6000 * (spinning ? 1 : 0.3)
  const lossesW = copperW + ironW + fixedW + parasiticW

  // Electrical power at the DC link. Motoring: P_e = P_m + losses.
  // Regenerating (P_m < 0): P_e = P_m + losses (less energy returned).
  const elecPowerW = mechPowerW + lossesW

  // Battery terminal voltage with internal resistance R:
  //   V = OCV − I·R and P = V·I  ⇒  V = (OCV + √(OCV² − 4·R·P)) / 2
  const ocv = PACK.ocvMinV + PACK.ocvSpanV * inp.socFrac
  const disc = Math.max(ocv * ocv - 4 * PACK.internalResistanceOhm * elecPowerW, 0)
  const voltageV = (ocv + Math.sqrt(disc)) / 2
  const currentA = elecPowerW / voltageV

  // Lumped thermal model:
  //   C · dT/dt = P_loss − (T − T_amb) / R_th
  // Overheating fault = degraded cooling (R_th rises up to 4× at severity 1).
  const rThNominal = (MOTOR.thermalResistanceKW / inp.coolingScale) * (degraded ? 1.2 : 1)
  const rTh = rThNominal * (1 + 3 * overheat)
  const dTdt = (lossesW - (state.windingTempC - inp.ambientC) / rTh) / MOTOR.thermalCapacityJK
  state.windingTempC += dTdt * inp.dt

  if (spinning) state.opTimeS += inp.dt

  // Vibration (mm/s RMS):
  //   healthy baseline + speed-dependent term + road-transmitted term
  //   + rotor imbalance + progressive bearing signature.
  const rpmK = Math.abs(inp.rpm) / 1000
  const base = MOTOR.baseVibrationMmS * (degraded ? 1.8 : 1)
  const speedTerm = MOTOR.vibrationSpeedCoeff * rpmK * rpmK
  const roadTerm = inp.roadRoughnessMmS * Math.min(inp.speedKmh / 50, 2)
  // Imbalance: centrifugal force F = m·e·ω², so the vibration it causes scales
  // with ω² and vanishes at standstill.
  const imbalanceTerm = imbalance * 0.25 * rpmK * rpmK
  // Bearing defect: damage D develops while the fault is injected
  //   dD/dt = s / 120 s   (until D reaches the injected severity s)
  // and is NOT undone when injection stops — a damaged bearing stays damaged
  // until it is repaired. Impact energy depends only weakly on speed (large
  // constant part) and is amplitude-modulated (deterministic).
  if (bearing > 0 && state.bearingDamage < bearing) {
    state.bearingDamage = Math.min(bearing, state.bearingDamage + (bearing / BEARING_DEVELOP_S) * inp.dt)
  }
  const bearingTerm =
    state.bearingDamage * (2.0 + 0.25 * rpmK) * (1 + 0.25 * Math.sin(inp.t * 2 * Math.PI * 0.7))
  const vibrationInstant = base + speedTerm + roadTerm + imbalanceTerm + bearingTerm
  // The sensor reports an RMS level averaged over ~0.5 s (first-order filter),
  // so changes appear and fade smoothly rather than in one step.
  state.vibrationRmsMmS += (vibrationInstant - state.vibrationRmsMmS) * Math.min(inp.dt / VIB_RMS_TAU_S, 1)
  const vibrationMmS = state.vibrationRmsMmS

  return {
    currentA,
    voltageV,
    vibrationMmS,
    lossesKw: lossesW / 1000,
    mechPowerKw: mechPowerW / 1000,
    elecPowerKw: elecPowerW / 1000,
    // T_eq = T_amb + P_loss · R_th(nominal): where the winding settles once
    // cooling works normally — the target of a thermal recovery.
    equilibriumTempC: inp.ambientC + lossesW * rThNominal,
  }
}
