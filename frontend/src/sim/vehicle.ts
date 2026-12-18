/**
 * Longitudinal vehicle dynamics (1-D, point mass).
 *
 * Phase 1 uses this 1-D model with a scripted road profile. In Phase 2 the
 * Rapier rigid body replaces position/heading integration, but the force
 * balance below stays the source of truth for motor torque demand.
 */
import { MODE, MOTOR, PHYS, TERRAIN, VEHICLE } from './params'
import type { DrivingMode, Terrain } from '../types/telemetry'

export interface ResistiveForces {
  drag: number
  roll: number
  grade: number
}

/**
 * Road-load forces opposing motion, in newtons.
 *   F_drag  = ½ · ρ · Cd · A · v²
 *   F_roll  = Crr · m · g · cos θ   (cos θ ≈ 1 for road grades)
 *   F_grade = m · g · sin θ
 */
export function resistiveForces(vMs: number, massKg: number, gradeRad: number, crr: number): ResistiveForces {
  const drag = 0.5 * PHYS.airDensity * VEHICLE.dragCoefficient * VEHICLE.frontalAreaM2 * vMs * Math.abs(vMs)
  const roll = vMs > 0.05 ? crr * massKg * PHYS.g * Math.cos(gradeRad) : 0
  const grade = massKg * PHYS.g * Math.sin(gradeRad)
  return { drag, roll, grade }
}

/** Road gradient (%) as a smooth function of distance travelled. */
export function gradeAt(terrain: Terrain, distanceM: number): number {
  const p = TERRAIN[terrain]
  // Two superimposed sinusoids give a non-repeating-looking but deterministic profile.
  const x = (2 * Math.PI * distanceM) / p.gradeWavelengthM
  return p.gradeAmplitudePct * (0.75 * Math.sin(x) + 0.25 * Math.sin(2.7 * x + 1.3))
}

/** Motor shaft speed from vehicle speed: N = (v / r) · G · 60 / 2π. */
export function motorRpmFromSpeed(vMs: number): number {
  const wheelOmega = vMs / VEHICLE.wheelRadiusM // rad/s
  return (wheelOmega * VEHICLE.gearRatio * 60) / (2 * Math.PI)
}

/**
 * Available motor torque at a given speed and driving mode.
 * Constant-torque region below base speed, constant-power region above:
 *   T_max(ω) = min(T_peak, P_max / ω)
 */
export function availableMotorTorque(rpm: number, mode: DrivingMode): number {
  const m = MODE[mode]
  const omega = (2 * Math.PI * Math.max(rpm, 1)) / 60
  const tPeak = MOTOR.maxTorqueNm * m.torqueScale
  const tPower = (MOTOR.maxPowerKw * 1000 * m.powerScale) / omega
  const rpmLimit = rpm >= MOTOR.maxRpm ? 0 : 1
  return Math.min(tPeak, tPower) * rpmLimit
}

/** Motor torque → tractive force at the tyre contact patch, accounting for drivetrain losses. */
export function tractiveForce(motorTorqueNm: number): number {
  const eta = motorTorqueNm >= 0 ? VEHICLE.drivetrainEfficiency : 1 / VEHICLE.drivetrainEfficiency
  return (motorTorqueNm * VEHICLE.gearRatio * eta) / VEHICLE.wheelRadiusM
}
