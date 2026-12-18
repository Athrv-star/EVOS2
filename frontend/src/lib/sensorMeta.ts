/**
 * Display metadata and DISPLAY thresholds for the six sensors.
 *
 * These thresholds only colour the UI (normal / warning / critical). They are
 * NOT the fault classifier — fault classification is the job of the ML model
 * served by the backend (Phase 4). Sources for the ranges are listed in
 * TECHNICAL_ASSUMPTIONS.md §6.
 */
import type { SensorId, SensorReading, Status } from '../types/telemetry'

export interface SensorMeta {
  id: SensorId
  label: string
  unit: string
  decimals: number
  /** Gauge range. */
  min: number
  max: number
  warn: (v: number) => boolean
  crit: (v: number) => boolean
  accent: string
}

export const SENSORS: Record<SensorId, SensorMeta> = {
  current: { id: 'current', label: 'Current', unit: 'A', decimals: 0, min: -150, max: 500, warn: (v) => v > 320, crit: (v) => v > 420, accent: 'var(--c-electric)' },
  voltage: { id: 'voltage', label: 'Voltage', unit: 'V', decimals: 0, min: 300, max: 420, warn: (v) => v < 345 || v > 412, crit: (v) => v < 320, accent: 'var(--c-electric)' },
  temperature: { id: 'temperature', label: 'Temperature', unit: '°C', decimals: 1, min: 0, max: 180, warn: (v) => v > 110, crit: (v) => v > 140, accent: 'var(--c-warn)' },
  vibration: { id: 'vibration', label: 'Vibration', unit: 'mm/s', decimals: 2, min: 0, max: 12, warn: (v) => v > 2.8, crit: (v) => v > 7.1, accent: 'var(--c-normal)' },
  rpm: { id: 'rpm', label: 'Motor RPM', unit: 'rpm', decimals: 0, min: 0, max: 12000, warn: (v) => v > 10500, crit: (v) => v > 11800, accent: 'var(--c-normal)' },
  opTime: { id: 'opTime', label: 'Operating time', unit: 'h', decimals: 3, min: 0, max: 1, warn: () => false, crit: () => false, accent: 'var(--c-text-2)' },
}

export function statusOf(id: SensorId, r: SensorReading | undefined): Status {
  if (!r || r.value === null || r.health !== 'ok') return 'unknown'
  const m = SENSORS[id]
  if (m.crit(r.value)) return 'critical'
  if (m.warn(r.value)) return 'warning'
  return 'normal'
}

export const STATUS_COLOR: Record<Status, string> = {
  normal: 'var(--c-ok)',
  warning: 'var(--c-warn)',
  critical: 'var(--c-crit)',
  unknown: 'var(--c-text-3)',
}

export const STATUS_LABEL: Record<Status, string> = {
  normal: 'Normal',
  warning: 'Warning',
  critical: 'Critical',
  unknown: 'No signal',
}

export function fmt(v: number | null | undefined, decimals = 0): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
}

/** Formats hours as h:mm:ss for operating time. */
export function fmtHours(h: number | null | undefined): string {
  if (h === null || h === undefined) return '—'
  const s = Math.floor(h * 3600)
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
