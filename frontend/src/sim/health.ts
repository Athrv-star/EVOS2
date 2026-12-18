/**
 * Motor health index (0–100) — deterministic stress-accumulation model.
 *
 *   H = H₀ − D,   D = ∫ (r_thermal + r_vibration + r_electrical + r_wear) dt
 *
 * • Thermal ageing follows the insulation "10 °C rule" (Montsinger): the
 *   ageing rate doubles for every 10 °C above the 80 °C reference.
 * • Vibration damage grows with the square of the excess above ISO 10816
 *   zone A/B (1.8 mm/s).
 * • Electrical stress grows with the square of the current excess above the
 *   250 A continuous rating.
 * • Wear: a small constant rate while the motor runs.
 *
 * Rates are ACCELERATED for demonstration (AGEING_ACCEL) so changes are visible
 * within minutes of driving. This is a simulated health score, NOT a measured
 * state of health, and it is NOT a remaining-useful-life estimate.
 */
export const AGEING_ACCEL = 1 // rates below are already expressed per simulated second (accelerated)

const K_THERMAL = 0.0006 // %/s at 80 °C
const K_VIB = 0.0016 // %/s per (mm/s)²
const K_ELEC = 0.04 // %/s per (fractional overcurrent)²
const K_WEAR = 0.00025 // %/s while running

export interface HealthState {
  initial: number
  thermal: number
  vibration: number
  electrical: number
  wear: number
}

export function initialHealth(condition: 'healthy' | 'degraded' | 'fault'): HealthState {
  return { initial: condition === 'degraded' ? 72 : 100, thermal: 0, vibration: 0, electrical: 0, wear: 0 }
}

export function healthIndex(s: HealthState): number {
  return Math.max(0, s.initial - s.thermal - s.vibration - s.electrical - s.wear)
}

export function stepHealth(s: HealthState, tempC: number, vibMmS: number, currentA: number, running: boolean, dt: number): void {
  s.thermal += K_THERMAL * Math.pow(2, (tempC - 80) / 10) * (running ? 1 : 0.2) * dt
  s.vibration += K_VIB * Math.max(0, vibMmS - 1.8) ** 2 * dt
  s.electrical += K_ELEC * Math.max(0, (Math.abs(currentA) - 250) / 250) ** 2 * dt
  if (running) s.wear += K_WEAR * dt
}
