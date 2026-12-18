/**
 * Shared time-series chart. Every chart in EVOS plots the same timestamped
 * simulation history and can overlay:
 *   • reference bands (normal / warning / critical) for the plotted sensor,
 *   • fault markers: shaded interval from injection start to stop (or now),
 *   • data gaps: periods where the sensor reported nothing (sensor failure).
 */
import { Area, AreaChart, Brush, CartesianGrid, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { HistoryPoint } from '../store/simStore'
import type { FaultRecord, FaultType, SensorId } from '../types/telemetry'

export interface SeriesDef {
  key: keyof HistoryPoint
  name: string
  color: string
  unit: string
}
export interface Band {
  y1: number
  y2: number
  color: string
  label: string
}
export interface Marker {
  x1: number
  x2: number
  color: string
  label: string
  open: boolean
}

export const FAULT_COLOR: Record<FaultType, string> = {
  overheating: '#ff5d5d',
  overload: '#ff8a5d',
  vibration: '#f4b54a',
  bearing: '#e8c547',
  sensor: '#9aa3b2',
}
export const FAULT_LABEL: Record<FaultType, string> = {
  overheating: 'Overheating',
  overload: 'Overload',
  vibration: 'Imbalance',
  bearing: 'Bearing',
  sensor: 'Sensor failure',
}

/** Which faults matter for which sensor's chart. */
const RELEVANT: Record<SensorId, FaultType[]> = {
  temperature: ['overheating', 'overload', 'sensor'],
  current: ['overload', 'sensor'],
  voltage: ['overload', 'sensor'],
  vibration: ['vibration', 'bearing', 'sensor'],
  rpm: ['sensor'],
  opTime: [],
}

/** Display reference bands (same limits as the status colours; see sensorMeta). */
export const BANDS: Partial<Record<SensorId, Band[]>> = {
  temperature: [
    { y1: 110, y2: 140, color: '#f4b54a', label: 'warning' },
    { y1: 140, y2: 400, color: '#ff5d5d', label: 'critical' },
  ],
  vibration: [
    { y1: 2.8, y2: 7.1, color: '#f4b54a', label: 'warning (ISO 10816)' },
    { y1: 7.1, y2: 100, color: '#ff5d5d', label: 'critical' },
  ],
  current: [
    { y1: 320, y2: 420, color: '#f4b54a', label: 'warning' },
    { y1: 420, y2: 2000, color: '#ff5d5d', label: 'critical' },
  ],
  voltage: [
    { y1: 320, y2: 345, color: '#f4b54a', label: 'warning' },
    { y1: 0, y2: 320, color: '#ff5d5d', label: 'critical' },
  ],
  rpm: [
    { y1: 10500, y2: 11800, color: '#f4b54a', label: 'warning' },
    { y1: 11800, y2: 20000, color: '#ff5d5d', label: 'critical' },
  ],
}

export function faultMarkers(log: FaultRecord[], now: number, sensor?: SensorId): Marker[] {
  return log
    .filter((f) => !sensor || RELEVANT[sensor].includes(f.type) && (f.type !== 'sensor' || f.sensorTarget === sensor))
    .map((f) => ({ x1: f.startedAt, x2: f.stoppedAt ?? now, color: FAULT_COLOR[f.type], label: `${f.id} ${FAULT_LABEL[f.type]}`, open: f.stoppedAt === null }))
}

/** Intervals where the plotted key is null (sensor reported nothing). */
export function gaps(data: HistoryPoint[], key: keyof HistoryPoint): [number, number][] {
  const out: [number, number][] = []
  let start: number | null = null
  for (const p of data) {
    const missing = p[key] === null
    if (missing && start === null) start = p.t
    if (!missing && start !== null) {
      out.push([start, p.t])
      start = null
    }
  }
  if (start !== null && data.length) out.push([start, data[data.length - 1].t])
  return out
}

const axis = { stroke: 'rgba(255,255,255,0.35)', fontSize: 10.5, tickLine: false, axisLine: false } as const

/** Interactive time-series chart: hover tooltip, optional brush, bands, fault markers, gaps. */
export function TimeChart({
  data,
  series,
  height = 180,
  refLines = [],
  bands = [],
  markers = [],
  showGaps = true,
  brush = false,
  domain,
}: {
  data: HistoryPoint[]
  series: SeriesDef[]
  height?: number
  refLines?: { y: number; color: string; label: string }[]
  bands?: Band[]
  markers?: Marker[]
  showGaps?: boolean
  brush?: boolean
  domain?: [number | 'auto' | 'dataMin' | 'dataMax', number | 'auto' | 'dataMin' | 'dataMax']
}) {
  const t0 = data.length ? data[0].t : 0
  const t1 = data.length ? data[data.length - 1].t : 1
  const gapAreas = showGaps && series[0] ? gaps(data, series[0].key) : []
  const visible = markers.filter((m) => m.x2 >= t0 && m.x1 <= t1)
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 10, left: -14, bottom: 0 }}>
          <defs>
            {series.map((s) => (
              <linearGradient key={String(s.key)} id={`g-${String(s.key)}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor={s.color} stopOpacity={0.28} />
                <stop offset="1" stopColor={s.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
          <XAxis dataKey="t" type="number" domain={[t0, t1]} allowDataOverflow {...axis} tickFormatter={(t: number) => `${Math.round(t)}s`} minTickGap={40} />
          <YAxis {...axis} width={50} domain={domain ?? ['auto', 'auto']} tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${+v.toFixed(2)}`)} />
          {bands.map((b) => (
            <ReferenceArea key={b.label} y1={b.y1} y2={b.y2} fill={b.color} fillOpacity={0.07} stroke="none" ifOverflow="hidden" />
          ))}
          {visible.map((m) => (
            <ReferenceArea key={m.label + m.x1} x1={Math.max(m.x1, t0)} x2={Math.min(m.x2, t1)} fill={m.color} fillOpacity={0.12} stroke="none" ifOverflow="hidden" />
          ))}
          {visible.map((m) => (
            <ReferenceLine key={'s' + m.label + m.x1} x={Math.max(m.x1, t0)} stroke={m.color} strokeDasharray="3 3" ifOverflow="hidden" label={{ value: m.label, fill: m.color, fontSize: 10, position: 'insideTopLeft' }} />
          ))}
          {visible.filter((m) => !m.open).map((m) => (
            <ReferenceLine key={'e' + m.label + m.x2} x={m.x2} stroke={m.color} strokeOpacity={0.6} ifOverflow="hidden" label={{ value: 'stopped', fill: m.color, fontSize: 9.5, position: 'insideBottomLeft' }} />
          ))}
          {gapAreas.map(([a, b]) => (
            <ReferenceArea key={`gap${a}`} x1={a} x2={b} fill="url(#gaphatch)" fillOpacity={1} stroke="rgba(255,255,255,.25)" strokeDasharray="2 3" ifOverflow="hidden" label={{ value: 'no data', fill: 'rgba(255,255,255,.6)', fontSize: 10 }} />
          ))}
          <defs>
            <pattern id="gaphatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="rgba(255,255,255,0.03)" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />
            </pattern>
          </defs>
          <Tooltip
            contentStyle={{ background: 'rgba(20,22,27,.92)', border: '1px solid rgba(255,255,255,.14)', borderRadius: 12, fontSize: 12 }}
            labelFormatter={(t) => `t = ${Number(t).toFixed(1)} s (simulated)`}
            formatter={(value, name) => {
              const s = series.find((x) => x.name === name)
              return [value === null || value === undefined ? 'no data' : `${typeof value === 'number' ? value.toFixed(2) : value} ${s?.unit ?? ''}`, name]
            }}
          />
          {refLines.map((r) => (
            <ReferenceLine key={r.label} y={r.y} stroke={r.color} strokeDasharray="4 4" strokeOpacity={0.7} label={{ value: r.label, fill: r.color, fontSize: 10, position: 'insideTopRight' }} />
          ))}
          {series.map((s) => (
            <Area
              key={String(s.key)}
              type="monotone"
              dataKey={s.key as string}
              name={s.name}
              stroke={s.color}
              strokeWidth={1.6}
              fill={`url(#g-${String(s.key)})`}
              isAnimationActive={false}
              connectNulls={false}
              dot={false}
            />
          ))}
          {brush && data.length > 10 && <Brush dataKey="t" height={18} stroke="rgba(255,255,255,0.3)" fill="rgba(255,255,255,0.03)" travellerWidth={8} tickFormatter={(t: number) => `${Math.round(t)}s`} />}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
