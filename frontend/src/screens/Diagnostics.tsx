/** DIAGNOSTICS — engineering analysis of the recorded run. */
import { useMemo, useState } from 'react'
import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts'
import { exportRun, useSim, type HistoryPoint } from '../store/simStore'
import { Panel, Segmented, SimTag } from '../components/ui'
import { BANDS, FAULT_COLOR, FAULT_LABEL, TimeChart, faultMarkers } from '../components/charts'
import { Icon } from '../components/icons'
import { SENSORS, fmt } from '../lib/sensorMeta'
import { CONDITION_LABEL, type Condition } from '../lib/ai'
import { CONDITION_COLOR } from './Intelligence'
import type { SensorId } from '../types/telemetry'

type Param = SensorId | 'powerKw' | 'health'
const PARAMS: Param[] = ['temperature', 'current', 'voltage', 'vibration', 'rpm', 'powerKw', 'health', 'opTime']
const PARAM_META: Record<'powerKw' | 'health', { label: string; unit: string; color: string }> = {
  powerKw: { label: 'Power', unit: 'kW', color: 'var(--c-electric)' },
  health: { label: 'Health', unit: '/100', color: 'var(--c-ok)' },
}
const pLabel = (p: Param) => (p === 'powerKw' || p === 'health' ? PARAM_META[p].label : SENSORS[p].label)
const pUnit = (p: Param) => (p === 'powerKw' || p === 'health' ? PARAM_META[p].unit : SENSORS[p].unit)
const COLORS: Record<Param, string> = {
  powerKw: 'var(--c-electric)',
  health: 'var(--c-ok)',
  temperature: 'var(--c-warn)',
  current: 'var(--c-electric)',
  voltage: 'var(--c-electric)',
  vibration: 'var(--c-normal)',
  rpm: 'var(--c-normal)',
  opTime: 'rgba(255,255,255,.7)',
}

type CorrX = 'speedKmh' | 'powerKw' | 'gradePct'
const CORR_X: { value: CorrX; label: string; unit: string }[] = [
  { value: 'speedKmh', label: 'Speed', unit: 'km/h' },
  { value: 'powerKw', label: 'Power', unit: 'kW' },
  { value: 'gradePct', label: 'Grade', unit: '%' },
]

/** Pearson correlation coefficient, ignoring null samples. */
function pearson(xs: (number | null)[], ys: (number | null)[]): number | null {
  const pairs = xs.map((x, i) => [x, ys[i]] as const).filter((p): p is readonly [number, number] => p[0] !== null && p[1] !== null)
  const n = pairs.length
  if (n < 5) return null
  const mx = pairs.reduce((a, p) => a + p[0], 0) / n
  const my = pairs.reduce((a, p) => a + p[1], 0) / n
  let sxy = 0, sxx = 0, syy = 0
  for (const [x, y] of pairs) {
    sxy += (x - mx) * (y - my)
    sxx += (x - mx) ** 2
    syy += (y - my) ** 2
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null
}

function mean(rows: HistoryPoint[], k: SensorId): number | null {
  const v = rows.map((r) => r[k]).filter((x): x is number => x !== null)
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
}

export function Diagnostics() {
  const history = useSim((s) => s.history)
  const events = useSim((s) => s.events)
  const runId = useSim((s) => s.runId)
  const predictions = useSim((s) => s.predictions)
  const faultLog = useSim((s) => s.faultLog)
  const paused = useSim((s) => s.paused)
  const now = useSim((s) => s.frame?.t ?? 0)
  const [param, setParam] = useState<Param>('temperature')
  const [copied, setCopied] = useState(false)
  const [corrX, setCorrX] = useState<CorrX>('powerKw')
  const [corrY, setCorrY] = useState<SensorId>('temperature')

  const markerSensor: SensorId = param === 'powerKw' ? 'current' : param === 'health' ? 'temperature' : param
  const markers = param === 'health' ? faultMarkers(faultLog, now) : faultMarkers(faultLog, now, markerSensor)
  const normal = useMemo(() => history.filter((h) => !h.faultActive), [history])
  const abnormal = useMemo(() => history.filter((h) => h.faultActive), [history])
  const r = pearson(history.map((h) => h[corrX]), history.map((h) => h[corrY]))
  const xMeta = CORR_X.find((c) => c.value === corrX)!

  const download = () => {
    const blob = new Blob([exportRun()], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `evos-${runId}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between">
        <div>
          <div className="eyebrow mb-1">Diagnostics</div>
          <h1 className="text-[26px] font-semibold tracking-tight m-0">Engineering analysis</h1>
        </div>
        <div className="flex items-center gap-2">
          <span className="glass-pill inline-flex items-center gap-2 px-3 h-7 text-[12px]">
            <span className="h-2 w-2 rounded-full" style={{ background: paused ? 'var(--c-warn)' : 'var(--c-ok)' }} />
            {paused ? 'Paused' : 'Live'}
          </span>
          <SimTag>{runId} · {history.length} samples</SimTag>
          <button className="btn" onClick={download} disabled={!history.length}><Icon.download width={15} height={15} />Export run</button>
          <button
            className="btn"
            disabled={!history.length}
            onClick={() => navigator.clipboard?.writeText(exportRun()).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {})}
          >
            {copied ? 'Copied' : 'Copy JSON'}
          </button>
        </div>
      </div>

      <Panel
        eyebrow="History"
        title={`${pLabel(param)} history (${pUnit(param)})`}
        right={<Segmented value={param} onChange={setParam} options={PARAMS.map((p) => ({ value: p, label: pLabel(p).replace('Motor ', '').replace('Operating time', 'Op. time') }))} />}
      >
        <TimeChart
          data={history}
          series={[{ key: param, name: pLabel(param), color: COLORS[param], unit: pUnit(param) }]}
          bands={param in BANDS ? BANDS[param as SensorId] : []}
          markers={markers}
          height={250}
          brush
        />
        <p className="text-[11px] text-white/35 mt-2 mb-0">
          Shaded columns: injected faults (dashed start, solid stop line). Tinted horizontal bands: warning / critical limits. Hatched: periods with no sensor data. Hover to inspect; drag the handles to zoom.
        </p>
      </Panel>

      <Panel eyebrow="Faults & recovery" title="Injected faults and how the motor recovered" right={<span className="text-[11px] text-white/40">recovery computed from the simulation</span>}>
        {faultLog.length === 0 ? (
          <div className="text-[12.5px] text-white/45 py-2">No faults injected in this run. Use the Fault Lab to start one.</div>
        ) : (
          <div className="flex flex-col gap-2">
            {[...faultLog].reverse().map((f) => (
              <div key={f.id} className="grid grid-cols-[150px_120px_1fr_160px] items-center gap-3 text-[12.5px] py-1.5 border-b border-white/[.05]">
                <span className="flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: FAULT_COLOR[f.type] }} /><b>{f.id}</b> {FAULT_LABEL[f.type]}</span>
                <span className="num text-white/50">t {f.startedAt.toFixed(0)}–{f.stoppedAt === null ? 'now' : f.stoppedAt.toFixed(0)} s · {Math.round(f.severity * 100)}%</span>
                <span className="text-white/70">{f.recovery.note}</span>
                <span className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: f.recovery.status === 'active' ? 'var(--c-crit)' : f.recovery.status === 'recovering' ? 'var(--c-warn)' : f.recovery.status === 'repair-required' ? 'var(--c-warn)' : 'var(--c-ok)' }}>
                    {f.recovery.status.replace('-', ' ')}
                  </span>
                  {f.recovery.progress !== null && f.recovery.status === 'recovering' && (
                    <span className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden"><span className="block h-full bg-[var(--c-warn)]" style={{ width: `${f.recovery.progress * 100}%` }} /></span>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel eyebrow="Health" title="Motor health index over the run (simulated, 0–100)">
        <TimeChart data={history} series={[{ key: 'health', name: 'Health index', color: 'var(--c-ok)', unit: '' }]} markers={faultMarkers(faultLog, now)} height={140} />
      </Panel>

      <div className="grid grid-cols-2 gap-3">
        <Panel
          eyebrow="Correlation"
          title="Operating condition vs motor behaviour"
          right={<span className="num text-[13px] text-white/70">r = {r === null ? '—' : r.toFixed(2)}</span>}
        >
          <div className="flex gap-2 mb-3 flex-wrap">
            <Segmented value={corrX} onChange={setCorrX} options={CORR_X.map((c) => ({ value: c.value, label: c.label }))} />
            <Segmented value={corrY} onChange={setCorrY} options={(['temperature', 'current', 'vibration'] as SensorId[]).map((p) => ({ value: p, label: SENSORS[p].label }))} />
          </div>
          <div style={{ height: 230 }}>
            <ResponsiveContainer>
              <ScatterChart margin={{ top: 6, right: 8, left: -14, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" />
                <XAxis type="number" dataKey={corrX} name={xMeta.label} unit={` ${xMeta.unit}`} stroke="rgba(255,255,255,.35)" fontSize={10.5} tickLine={false} />
                <YAxis type="number" dataKey={corrY} name={SENSORS[corrY].label} stroke="rgba(255,255,255,.35)" fontSize={10.5} tickLine={false} width={48} />
                <ZAxis range={[14, 14]} />
                <Tooltip contentStyle={{ background: 'rgba(20,22,27,.92)', border: '1px solid rgba(255,255,255,.14)', borderRadius: 12, fontSize: 12 }} />
                <Scatter data={normal} fill="var(--c-normal)" fillOpacity={0.55} name="Normal" isAnimationActive={false} />
                <Scatter data={abnormal} fill="var(--c-crit)" fillOpacity={0.7} name="Fault injected" isAnimationActive={false} />
              </ScatterChart>
            </ResponsiveContainer>
          </div>
          <p className="text-[11px] text-white/35 mt-2 mb-0">Blue: no fault injected. Red: samples recorded while a simulated fault was active.</p>
        </Panel>

        <Panel eyebrow="Comparison" title="Normal vs abnormal operating conditions">
          <div className="grid grid-cols-[1fr_100px_100px_70px] text-[12.5px] gap-y-2">
            <span className="eyebrow">Parameter</span>
            <span className="eyebrow text-right">Normal</span>
            <span className="eyebrow text-right">Fault</span>
            <span className="eyebrow text-right">Δ</span>
            {(['current', 'voltage', 'temperature', 'vibration', 'rpm'] as SensorId[]).map((k) => {
              const a = mean(normal, k)
              const b = mean(abnormal, k)
              const d = a !== null && b !== null && a !== 0 ? ((b - a) / Math.abs(a)) * 100 : null
              return (
                <div key={k} className="contents">
                  <span className="text-white/70">{SENSORS[k].label} <span className="text-white/35">({SENSORS[k].unit})</span></span>
                  <span className="num text-right">{fmt(a, SENSORS[k].decimals)}</span>
                  <span className="num text-right">{fmt(b, SENSORS[k].decimals)}</span>
                  <span className="num text-right" style={{ color: d !== null && Math.abs(d) > 10 ? 'var(--c-warn)' : undefined }}>{d === null ? '—' : `${d > 0 ? '+' : ''}${d.toFixed(0)}%`}</span>
                </div>
              )
            })}
          </div>
          <p className="text-[11px] text-white/35 mt-3 mb-0">
            Means over {normal.length} normal and {abnormal.length} fault samples in this run. Inject a fault in the Fault Lab to populate the right-hand column.
          </p>
        </Panel>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Panel eyebrow="Timeline" title="Fault occurrence & run events">
          {events.length === 0 ? (
            <div className="text-[12.5px] text-white/45 py-2">No events yet.</div>
          ) : (
            <div className="flex flex-col max-h-56 scroll-y">
              {events.map((e, i) => (
                <div key={i} className="grid grid-cols-[70px_14px_1fr] items-center gap-2 py-1.5 text-[12.5px]">
                  <span className="num text-white/40">t={e.t.toFixed(0)}s</span>
                  <span className="h-2 w-2 rounded-full" style={{ background: e.kind === 'FAULT_STARTED' || e.kind === 'ABNORMALITY_DETECTED' ? 'var(--c-crit)' : e.kind === 'FAULT_STOPPED' || e.kind.startsWith('RECOVERY') ? 'var(--c-warn)' : e.kind.startsWith('MAINTENANCE') ? 'var(--c-normal)' : e.kind.startsWith('AI') ? 'var(--c-ai)' : 'var(--c-text-3)' }} title={e.kind} />
                  <span className="text-white/75">{e.message}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel eyebrow="AI" title="Prediction history" right={<span className="text-[11px] text-white/40">{predictions.length} predictions</span>}>
          <PredictionTimeline />
        </Panel>
      </div>
    </div>
  )
}

const LANES: Condition[] = ['normal', 'overheating', 'excessive_vibration', 'electrical_overload', 'bearing_deterioration', 'sensor_fault']

/** One lane per class; each tick is one prediction at its simulation time. */
function PredictionTimeline() {
  const preds = useSim((s) => s.predictions)
  const history = useSim((s) => s.history)
  const faultLog = useSim((s) => s.faultLog)
  if (!preds.length) return <div className="text-[12.5px] text-white/45 py-2">No predictions yet.</div>
  const t0 = Math.min(history[0]?.t ?? preds[0].t, preds[0].t)
  const t1 = Math.max(preds[preds.length - 1].t, t0 + 1)
  const W = 560
  const lane = 22
  return (
    <div>
      <svg viewBox={`0 0 ${W + 150} ${(LANES.length + 1) * lane + 18}`} className="w-full">
        <text x={0} y={LANES.length * lane + 14} fontSize={10.5} fill="rgba(255,255,255,.85)">Injected (truth)</text>
        {faultLog.map((f) => {
          const x1 = 150 + ((Math.max(f.startedAt, t0) - t0) / (t1 - t0)) * W
          const x2 = 150 + ((Math.min(f.stoppedAt ?? t1, t1) - t0) / (t1 - t0)) * W
          return <rect key={f.id} x={x1} y={LANES.length * lane + 4} width={Math.max(2, x2 - x1)} height={12} rx={3} fill={FAULT_COLOR[f.type]} opacity={0.75}><title>{`${f.id} ${FAULT_LABEL[f.type]}`}</title></rect>
        })}
        {LANES.map((c, i) => (
          <g key={c}>
            <text x={0} y={i * lane + 14} fontSize={10.5} fill="rgba(255,255,255,.6)">{CONDITION_LABEL[c].replace(' (not a motor fault)', '')}</text>
            <line x1={150} x2={150 + W} y1={i * lane + 10} y2={i * lane + 10} stroke="rgba(255,255,255,.06)" />
          </g>
        ))}
        {preds.map((p, i) => {
          const li = LANES.indexOf(p.condition)
          const x = 150 + ((p.t - t0) / (t1 - t0)) * W
          return <rect key={i} x={x - 1} y={li * lane + 3} width={2.2} height={14} rx={1} fill={CONDITION_COLOR[p.condition]} opacity={0.85}><title>{`t=${p.t.toFixed(0)}s · ${CONDITION_LABEL[p.condition]}`}</title></rect>
        })}
        <text x={150} y={(LANES.length + 1) * lane + 14} fontSize={10} fill="rgba(255,255,255,.35)">{t0.toFixed(0)} s</text>
        <text x={150 + W} y={(LANES.length + 1) * lane + 14} fontSize={10} fill="rgba(255,255,255,.35)" textAnchor="end">{t1.toFixed(0)} s</text>
      </svg>
      <p className="text-[11px] text-white/35 mt-1 mb-0">The bottom row is what was injected; the lanes above are what the model actually predicted. They are not forced to agree.</p>
    </div>
  )
}
