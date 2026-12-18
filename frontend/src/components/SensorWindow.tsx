/**
 * Sensor analysis windows opened from the DRIVE HUD. All content is computed
 * from the shared simulation state (history, fault log, live frame) — nothing
 * here generates its own data.
 */
import { useSim, type HistoryPoint } from '../store/simStore'
import { BANDS, TimeChart, faultMarkers, FAULT_COLOR, FAULT_LABEL, type SeriesDef } from './charts'
import { Stat, StatusPill, trendOf, TrendArrow } from './ui'
import { SENSORS, fmt, fmtHours, statusOf } from '../lib/sensorMeta'
import { ZONES } from '../sim/world'
import type { FaultRecord, SensorId, Terrain } from '../types/telemetry'

export const WINDOW_TITLE: Record<SensorId, string> = {
  temperature: 'Thermal analysis',
  current: 'Electrical current analysis',
  voltage: 'Voltage analysis',
  vibration: 'Vibration analysis',
  rpm: 'Motor speed analysis',
  opTime: 'Operating history',
}

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0)
const std = (v: number[]) => {
  const m = mean(v)
  return v.length > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / v.length) : 0
}
const vals = (h: HistoryPoint[], k: keyof HistoryPoint) => h.map((p) => p[k]).filter((x): x is number => typeof x === 'number')

export function SensorWindowBody({ id }: { id: SensorId }) {
  const frame = useSim((s) => s.frame)
  const history = useSim((s) => s.history)
  const faultLog = useSim((s) => s.faultLog)
  if (!frame) return null
  const m = SENSORS[id]
  const r = frame.sensors[id]
  const recent = history.slice(-240)
  const last60 = history.filter((p) => p.t > frame.t - 60)
  const series = vals(last60, id as keyof HistoryPoint)
  const markers = faultMarkers(faultLog, frame.t, id)
  const relevant = faultLog.filter((f) => markers.some((mk) => mk.label.startsWith(f.id)))

  const chart = (s: SeriesDef[], h = 170) => <TimeChart data={recent} series={s} bands={BANDS[id] ?? []} markers={markers} height={h} />

  return (
    <div className="flex flex-col gap-4 text-[13px]">
      <div className="flex items-center justify-between">
        <div className="flex items-baseline gap-2">
          <span className="num text-[34px] font-semibold tracking-tight">{id === 'opTime' ? fmtHours(r.value) : fmt(r.value, m.decimals)}</span>
          <span className="text-white/50">{m.unit}</span>
          <TrendArrow trend={trendOf(history.slice(-30).map((p) => p[id as keyof HistoryPoint] as number | null))} />
        </div>
        <StatusPill status={statusOf(id, r)} label={r.health !== 'ok' ? `Sensor ${r.health}` : undefined} />
      </div>

      {id === 'temperature' && <Thermal frame={frame} last60={last60} chart={chart} />}
      {id === 'current' && (
        <>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2">
            <Stat label="Now" value={fmt(r.value)} unit="A" />
            <Stat label="RMS 90 s" value={fmt(Math.sqrt(mean(vals(history.filter((p) => p.t > frame.t - 90), 'current').map((x) => x * x))))} unit="A" />
            <Stat label="Power" value={fmt(frame.vehicle.elecPowerKw, 1)} unit="kW" />
            <Stat label="Load" value={fmt((Math.abs(frame.vehicle.mechPowerKw) / 200) * 100)} unit="% of peak" />
          </div>
          {chart([{ key: 'current', name: 'Current', color: 'var(--c-electric)', unit: 'A' }])}
          <TimeChart data={recent} series={[{ key: 'powerKw', name: 'Power demand', color: 'var(--c-normal)', unit: 'kW' }]} markers={markers} height={110} />
        </>
      )}
      {id === 'voltage' && (
        <>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2">
            <Stat label="Supply" value={fmt(r.value)} unit="V" />
            <Stat label="Stability (σ 60 s)" value={fmt(std(series), 2)} unit="V" />
            <Stat label="Min 60 s" value={fmt(series.length ? Math.min(...series) : null)} unit="V" />
            <Stat label="Battery" value={fmt(frame.vehicle.socPct, 1)} unit="%" />
          </div>
          {chart([{ key: 'voltage', name: 'Voltage', color: 'var(--c-electric)', unit: 'V' }])}
          <p className="text-[11.5px] text-white/45 m-0">Voltage sags under load (V = OCV − I·R). Below 345 V is abnormal for this pack.</p>
        </>
      )}
      {id === 'vibration' && <Vibration frame={frame} history={history} chart={chart} />}
      {id === 'rpm' && (
        <>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2">
            <Stat label="Speed" value={fmt(frame.vehicle.speedKmh)} unit="km/h" />
            <Stat label="Torque" value={fmt(frame.vehicle.motorTorqueNm)} unit="N·m" />
            <Stat label="Δ rpm 10 s" value={fmt((r.value ?? 0) - (history.filter((p) => p.t > frame.t - 10)[0]?.rpm ?? r.value ?? 0))} />
            <Stat label="Limit" value="12,000" unit="rpm" />
          </div>
          {chart([{ key: 'rpm', name: 'Motor speed', color: 'var(--c-normal)', unit: 'rpm' }])}
          <p className="text-[11.5px] text-white/45 m-0">Condition: {statusOf('rpm', r) === 'normal' ? 'within the normal speed range' : 'near the speed limit'} · N = (v / r) · G · 60 / 2π.</p>
        </>
      )}
      {id === 'opTime' && <Operating frame={frame} history={history} />}

      <FaultList relevant={relevant} />
    </div>
  )
}

function Thermal({ frame, last60, chart }: { frame: NonNullable<ReturnType<typeof useSim.getState>['frame']>; last60: HistoryPoint[]; chart: (s: SeriesDef[]) => JSX.Element }) {
  const T = frame.sensors.temperature.value
  const pts = last60.filter((p) => p.temperature !== null)
  const rate = pts.length > 5 ? ((pts[pts.length - 1].temperature! - pts[0].temperature!) / Math.max(pts[pts.length - 1].t - pts[0].t, 1)) * 60 : 0
  const stress = T === null ? 0 : Math.min(Math.max((T - 40) / 100, 0), 1)
  return (
    <>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        <Stat label="Trend" value={`${rate >= 0 ? '+' : ''}${fmt(rate, 1)}`} unit="°C/min" />
        <Stat label="Settles at" value={fmt(frame.motor.equilibriumTempC, 0)} unit="°C" />
        <Stat label="Thermal stress" value={fmt(stress * 100)} unit="%" color={stress > 0.7 ? 'var(--c-crit)' : stress > 0.45 ? 'var(--c-warn)' : undefined} />
        <Stat label="Health" value={fmt(frame.health.index, 1)} />
      </div>
      {chart([{ key: 'temperature', name: 'Temperature', color: 'var(--c-warn)', unit: '°C' }])}
      <p className="text-[11.5px] text-white/45 m-0">
        Normal operating range below 110 °C (warning band 110–140 °C, critical above 140 °C). “Settles at” is the equilibrium T_amb + P_loss·R_th with nominal cooling at the present load.
      </p>
    </>
  )
}

function Vibration({ frame, history, chart }: { frame: NonNullable<ReturnType<typeof useSim.getState>['frame']>; history: HistoryPoint[]; chart: (s: SeriesDef[]) => JSX.Element }) {
  const v30 = vals(history.filter((p) => p.t > frame.t - 30), 'vibration')
  const v = frame.sensors.vibration.value ?? 0
  const zone = v < 1.8 ? 'A (new machine)' : v < 2.8 ? 'B (acceptable)' : v < 7.1 ? 'C (restricted)' : 'D (damaging)'
  return (
    <>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        <Stat label="Mean 30 s" value={fmt(mean(v30), 2)} unit="mm/s" />
        <Stat label="Spread 30 s" value={fmt(std(v30), 2)} unit="mm/s" />
        <Stat label="ISO 10816 zone" value={zone.split(' ')[0]} />
        <Stat label="Bearing damage" value={fmt(frame.motor.bearingDamage * 100)} unit="%" color={frame.motor.bearingDamage > 0.05 ? 'var(--c-warn)' : undefined} />
      </div>
      {chart([{ key: 'vibration', name: 'Vibration', color: 'var(--c-normal)', unit: 'mm/s' }])}
      <p className="text-[11.5px] text-white/45 m-0">
        Zone {zone}. Bearing damage is the simulated defect state; it stays after a fault injection stops until a maintenance repair. Imbalance grows with speed²; bearing vibration pulses and barely depends on speed.
      </p>
    </>
  )
}

function Operating({ frame, history }: { frame: NonNullable<ReturnType<typeof useSim.getState>['frame']>; history: HistoryPoint[] }) {
  const byZone = new Map<Terrain, number>()
  for (let i = 1; i < history.length; i++) byZone.set(history[i].terrain, (byZone.get(history[i].terrain) ?? 0) + (history[i].t - history[i - 1].t))
  const total = [...byZone.values()].reduce((a, b) => a + b, 0) || 1
  return (
    <>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        <Stat label="Motor running" value={fmtHours(frame.motor.opTimeH)} />
        <Stat label="Session" value={fmtHours(frame.t / 3600)} />
        <Stat label="Accumulated" value={fmt(frame.motor.opTimeH, 4)} unit="h" />
        <Stat label="Distance" value={fmt(frame.vehicle.distanceKm, 2)} unit="km" />
      </div>
      <div>
        <div className="eyebrow mb-2">Time per zone (recorded history)</div>
        <div className="flex flex-col gap-1.5">
          {[...byZone.entries()].sort((a, b) => b[1] - a[1]).map(([z, s]) => (
            <div key={z} className="grid grid-cols-[90px_1fr_60px] items-center gap-2 text-[12px]">
              <span className="text-white/70">{ZONES[z].label}</span>
              <div className="h-1.5 rounded-full bg-white/10"><div className="h-full rounded-full bg-[var(--c-normal)]" style={{ width: `${(s / total) * 100}%` }} /></div>
              <span className="num text-right text-white/50">{Math.round(s)} s</span>
            </div>
          ))}
        </div>
      </div>
      <TimeChart data={history.slice(-240)} series={[{ key: 'speedKmh', name: 'Speed', color: 'var(--c-normal)', unit: 'km/h' }]} height={110} />
    </>
  )
}

function FaultList({ relevant }: { relevant: FaultRecord[] }) {
  if (!relevant.length) return <div className="text-[12px] text-white/40">No injected faults affecting this sensor in this run.</div>
  return (
    <div>
      <div className="eyebrow mb-2">Faults affecting this sensor</div>
      <div className="flex flex-col gap-1.5">
        {[...relevant].reverse().map((f) => (
          <div key={f.id} className="flex items-start gap-2 text-[12px]">
            <span className="h-2 w-2 rounded-full mt-1.5 shrink-0" style={{ background: FAULT_COLOR[f.type] }} />
            <span>
              <b>{f.id} {FAULT_LABEL[f.type]}</b> <span className="text-white/45">· {Math.round(f.severity * 100)}% · t={f.startedAt.toFixed(0)}{f.stoppedAt !== null ? `–${f.stoppedAt.toFixed(0)}` : '–now'} s</span>
              <br />
              <span className="text-white/60">{f.recovery.status.replace('-', ' ')}: {f.recovery.note}{f.recovery.progress !== null && f.recovery.status === 'recovering' ? ` (${Math.round(f.recovery.progress * 100)} %)` : ''}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
