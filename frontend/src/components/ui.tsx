import { motion } from 'framer-motion'
import type { CSSProperties, ReactNode } from 'react'
import type { HistoryPoint } from '../store/simStore'
import { SENSORS, STATUS_COLOR, STATUS_LABEL, fmt, fmtHours, statusOf } from '../lib/sensorMeta'
import type { SensorId, SensorReading, Status } from '../types/telemetry'

export function Glass({
  children,
  className = '',
  style,
  strong,
}: {
  children: ReactNode
  className?: string
  style?: CSSProperties
  strong?: boolean
}) {
  return (
    <div className={`glass ${strong ? 'glass-strong' : ''} ${className}`} style={style}>
      {children}
    </div>
  )
}

export function Panel({
  title,
  eyebrow,
  right,
  children,
  className = '',
}: {
  title?: ReactNode
  eyebrow?: string
  right?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <Glass className={`p-5 flex flex-col min-w-0 ${className}`}>
      {(title || eyebrow || right) && (
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            {eyebrow && <div className="eyebrow mb-1">{eyebrow}</div>}
            {title && <div className="text-[15px] font-semibold tracking-tight">{title}</div>}
          </div>
          {right}
        </div>
      )}
      {children}
    </Glass>
  )
}

export function StatusDot({ status, pulse }: { status: Status; pulse?: boolean }) {
  const c = STATUS_COLOR[status]
  return (
    <span className="relative inline-flex h-2 w-2">
      {pulse && status !== 'normal' && (
        <motion.span
          className="absolute inset-0 rounded-full"
          style={{ background: c }}
          animate={{ scale: [1, 2.4], opacity: [0.6, 0] }}
          transition={{ duration: 1.6, repeat: Infinity }}
        />
      )}
      <span className="relative h-2 w-2 rounded-full" style={{ background: c, boxShadow: `0 0 8px ${c}` }} />
    </span>
  )
}

export function StatusPill({ status, label }: { status: Status; label?: string }) {
  return (
    <span className="glass-pill inline-flex items-center gap-2 px-2.5 h-6 text-[11px] font-medium" style={{ color: STATUS_COLOR[status] }}>
      <StatusDot status={status} pulse />
      {label ?? STATUS_LABEL[status]}
    </span>
  )
}

export function SimTag({ children = 'Simulated' }: { children?: ReactNode }) {
  return (
    <span className="inline-flex items-center h-5 px-2 rounded-full text-[10px] font-semibold tracking-wider uppercase border border-white/15 text-white/55">
      {children}
    </span>
  )
}

/** Radial arc gauge (270°). Pure SVG — cheap to re-render. */
export function Gauge({
  value,
  min,
  max,
  color,
  size = 120,
  stroke = 7,
  children,
}: {
  value: number | null
  min: number
  max: number
  color: string
  size?: number
  stroke?: number
  children?: ReactNode
}) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const arc = c * 0.75
  const frac = value === null ? 0 : Math.min(Math.max((value - min) / (max - min), 0), 1)
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(135deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={stroke} strokeDasharray={`${arc} ${c}`} strokeLinecap="round" />
        {frac > 0 && <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeDasharray={`${arc * frac} ${c}`}
          strokeLinecap="round"
          style={{ transition: 'stroke-dasharray 0.35s ease-out, stroke 0.4s', filter: `drop-shadow(0 0 6px ${color})` }}
        />}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>
    </div>
  )
}

/** Lightweight sparkline (SVG polyline) used in metric tiles. */
export function Sparkline({ data, color, height = 36 }: { data: (number | null)[]; color: string; height?: number }) {
  const vals = data.filter((v): v is number => v !== null)
  if (vals.length < 2) return <div style={{ height }} />
  const min = Math.min(...vals)
  const max = Math.max(...vals)
  const span = max - min || 1
  const w = 200
  const pts = data
    .map((v, i) => (v === null ? null : `${(i / (data.length - 1)) * w},${height - 2 - ((v - min) / span) * (height - 4)}`))
    .filter(Boolean)
    .join(' ')
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  )
}

export function trendOf(series: (number | null)[]): 'up' | 'down' | 'flat' {
  const v = series.filter((x): x is number => x !== null)
  if (v.length < 6) return 'flat'
  const n = Math.min(10, Math.floor(v.length / 2))
  const recent = v.slice(-n).reduce((a, b) => a + b, 0) / n
  const prior = v.slice(-2 * n, -n).reduce((a, b) => a + b, 0) / n
  const rel = (recent - prior) / (Math.abs(prior) + 1e-6)
  if (rel > 0.03) return 'up'
  if (rel < -0.03) return 'down'
  return 'flat'
}

export function TrendArrow({ trend }: { trend: 'up' | 'down' | 'flat' }) {
  const rot = trend === 'up' ? -45 : trend === 'down' ? 45 : 0
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-white/50">
      <svg width="12" height="12" viewBox="0 0 12 12" style={{ transform: `rotate(${rot}deg)`, transition: 'transform .4s' }}>
        <path d="M2 6h8M7 3l3 3-3 3" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" />
      </svg>
      {trend === 'flat' ? 'Stable' : trend === 'up' ? 'Rising' : 'Falling'}
    </span>
  )
}

/** Sensor tile: live reading, unit, gauge, mini history, status, trend. */
export function SensorTile({ id, reading, history, note }: { id: SensorId; reading?: SensorReading; history: HistoryPoint[]; note?: string }) {
  const m = SENSORS[id]
  const status = statusOf(id, reading)
  const series = history.slice(-60).map((h) => h[id as keyof HistoryPoint] as number | null)
  const color = status === 'normal' ? m.accent : STATUS_COLOR[status]
  const v = reading?.value ?? null
  return (
    <Glass className="p-4 flex flex-col gap-3 min-w-0">
      <div className="flex items-center justify-between">
        <div className="eyebrow">{m.label}</div>
        <StatusPill status={status} label={reading && reading.health !== 'ok' ? `Sensor ${reading.health}` : undefined} />
      </div>
      <div className="flex items-center gap-4">
        <Gauge value={id === 'opTime' ? (v ?? 0) % 1 : v} min={m.min} max={m.max} color={color} size={76} stroke={5}>
          <span className="text-[10px] text-white/45">{m.unit}</span>
        </Gauge>
        <div className="min-w-0">
          <div className="num text-[30px] font-semibold leading-none tracking-tight">
            {id === 'opTime' ? fmtHours(v) : fmt(v, m.decimals)}
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-[12px] text-white/45">
            <span>{m.unit}</span>
            <TrendArrow trend={trendOf(series)} />
          </div>
        </div>
      </div>
      <Sparkline data={series} color={color} />
      {note && <div className="text-[11px] -mt-1" style={{ color: 'var(--c-warn)' }}>⚑ {note}</div>}
    </Glass>
  )
}

export function Stat({ label, value, unit, color }: { label: string; value: string; unit?: string; color?: string }) {
  return (
    <div className="min-w-0">
      <div className="eyebrow mb-1">{label}</div>
      <div className="num text-[22px] font-semibold tracking-tight" style={{ color }}>
        {value}
        {unit && <span className="text-[12px] font-normal text-white/45 ml-1">{unit}</span>}
      </div>
    </div>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="seg" role="group">
      {options.map((o) => (
        <button key={o.value} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function EmptyState({ title, body, icon }: { title: string; body: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-6 gap-3">
      {icon}
      <div className="text-[14px] font-semibold">{title}</div>
      <div className="text-[12.5px] text-white/50 max-w-sm leading-relaxed">{body}</div>
    </div>
  )
}
