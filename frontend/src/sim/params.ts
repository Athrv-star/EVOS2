/**
 * Configurable physical parameters for the EVOS simulation.
 *
 * All values are representative of a mid-size electric SUV with a single
 * permanent-magnet synchronous motor (PMSM). They are NOT taken from any
 * specific commercial vehicle. See TECHNICAL_ASSUMPTIONS.md.
 */
import type { DrivingMode, Terrain, VehicleLoad, Weather } from '../types/telemetry'

export const PHYS = {
  g: 9.81, // m/s²
  airDensity: 1.225, // kg/m³ at 15 °C, sea level
}

export const VEHICLE = {
  name: 'EVOS Aurora',
  curbMassKg: 2250,
  dragCoefficient: 0.29, // Cd
  frontalAreaM2: 2.6, // A
  wheelRadiusM: 0.36,
  gearRatio: 9.0, // single-speed reduction
  drivetrainEfficiency: 0.92, // gearbox + shafts
  batteryCapacityKwh: 85,
  frictionBrakeMaxN: 14000,
}

export const MOTOR = {
  maxTorqueNm: 380,
  maxPowerKw: 200,
  maxRegenTorqueNm: 150,
  maxRpm: 12000,
  /** Peak efficiency; part-load efficiency is derived in motor.ts. */
  peakEfficiency: 0.95,
  /** Constant losses (iron, windage, inverter idle) in kW while spinning. */
  fixedLossKw: 0.35,
  /** Lumped thermal capacity of the winding/stator node, J/K (τ = R·C ≈ 110 s). */
  thermalCapacityJK: 6000,
  /** Thermal resistance winding→coolant at nominal coolant flow, K/W. */
  thermalResistanceKW: 0.018,
  /** Baseline vibration of a healthy, balanced motor at rest, mm/s RMS. */
  baseVibrationMmS: 0.35,
  /** Vibration growth with speed: v = base + k·(rpm/1000)². */
  vibrationSpeedCoeff: 0.012,
}

export const PACK = {
  /** Open-circuit voltage = ocvMin + ocvSpan · SOC. */
  ocvMinV: 355,
  ocvSpanV: 55,
  internalResistanceOhm: 0.075,
}

export interface TerrainParams {
  label: string
  rollingResistance: number // Crr
  tyreFriction: number // μ peak
  /** Road gradient profile amplitude (%) and wavelength (m). */
  gradeAmplitudePct: number
  gradeWavelengthM: number
  /** Extra vibration transmitted from road surface, mm/s RMS at 50 km/h. */
  roughnessMmS: number
  cruiseKmh: number
}

export const TERRAIN: Record<Terrain, TerrainParams> = {
  city: { label: 'City', rollingResistance: 0.011, tyreFriction: 0.9, gradeAmplitudePct: 2, gradeWavelengthM: 600, roughnessMmS: 0.15, cruiseKmh: 45 },
  highway: { label: 'Highway', rollingResistance: 0.009, tyreFriction: 0.95, gradeAmplitudePct: 3, gradeWavelengthM: 2400, roughnessMmS: 0.1, cruiseKmh: 110 },
  mountain: { label: 'Mountain', rollingResistance: 0.011, tyreFriction: 0.85, gradeAmplitudePct: 9, gradeWavelengthM: 3000, roughnessMmS: 0.2, cruiseKmh: 60 },
  gravel: { label: 'Gravel', rollingResistance: 0.022, tyreFriction: 0.6, gradeAmplitudePct: 4, gradeWavelengthM: 900, roughnessMmS: 0.9, cruiseKmh: 50 },
  sand: { label: 'Sand', rollingResistance: 0.06, tyreFriction: 0.45, gradeAmplitudePct: 5, gradeWavelengthM: 500, roughnessMmS: 0.6, cruiseKmh: 35 },
  mud: { label: 'Mud', rollingResistance: 0.08, tyreFriction: 0.35, gradeAmplitudePct: 3, gradeWavelengthM: 400, roughnessMmS: 0.8, cruiseKmh: 25 },
}

export const MODE: Record<DrivingMode, { label: string; torqueScale: number; powerScale: number; speedScale: number }> = {
  eco: { label: 'Eco', torqueScale: 0.6, powerScale: 0.55, speedScale: 0.85 },
  normal: { label: 'Normal', torqueScale: 0.85, powerScale: 0.8, speedScale: 1 },
  sport: { label: 'Sport', torqueScale: 1, powerScale: 1, speedScale: 1.15 },
}

export const LOAD: Record<VehicleLoad, { label: string; extraMassKg: number }> = {
  light: { label: 'Light', extraMassKg: 90 },
  medium: { label: 'Medium', extraMassKg: 350 },
  heavy: { label: 'Heavy', extraMassKg: 750 },
}

export const WEATHER: Record<Weather, { label: string; ambientC: number; frictionScale: number; coolingScale: number }> = {
  clear: { label: 'Clear', ambientC: 25, frictionScale: 1, coolingScale: 1 },
  rain: { label: 'Rain', ambientC: 18, frictionScale: 0.7, coolingScale: 1.1 },
  hot: { label: 'Hot', ambientC: 42, frictionScale: 1, coolingScale: 0.8 },
}
