/**
 * FAULT INJECTION LABORATORY.
 * Each fault changes physical parameters inside the motor twin (cooling,
 * current per torque, imbalance, bearing defect) or the sensor chain — it
 * never writes a warning directly.
 */
import { useState } from 'react'
import { useSim } from '../store/simStore'
import { Panel, SimTag, Sparkline } from '../components/ui'
import { Icon } from '../components/icons'
import { SENSORS, fmt } from '../lib/sensorMeta'
import type { FaultRecord, FaultType, SensorFailureMode, SensorId } from '../types/telemetry'
import { CONDITION_LABEL } from '../lib/ai'
import { CONDITION_COLOR } from './Intelligence'

const SCENARIOS: { type: FaultType; title: string; mechanism: string; watch: SensorId }[] = [
  { type: 'overheating', title: 'Overheating', mechanism: 'Cooling degraded: thermal resistance rises up to 4×. Temperature climbs through the thermal model (τ ≈ 2–7 min); the AI needs ~45 s+.', watch: 'temperature' },
  { type: 'bearing', title: 'Bearing deterioration', mechanism: 'Progressive defect: vibration grows over ~2 min, depends only weakly on speed, with periodic modulation. The AI detects it after ~40 s.', watch: 'vibration' },
  { type: 'overload', title: 'Electrical overload', mechanism: 'Current per unit torque rises by up to 80 % plus a parasitic draw; copper loss ∝ I² so temperature follows.', watch: 'current' },
  { type: 'vibration', title: 'Excessive vibration', mechanism: 'Rotor imbalance: centrifugal force ∝ ω², so vibration rises steeply with speed and vanishes at standstill.', watch: 'vibration' },
  { type: 'sensor', title: 'Sensor failure', mechanism: 'A sensor freezes, drops out or spikes. The motor itself is unchanged — the UI flags a sensor fault, not a motor fault.', watch: 'temperature' },
]

export function FaultLab() {
  const faults = useSim((s) => s.faults)
  const faultLog = useSim((s) => s.faultLog)
  const frame = useSim((s) => s.frame)
  const history = useSim((s) => s.history)
  const startFault = useSim((s) => s.startFault)
  const stopFault = useSim((s) => s.stopFault)
  const resetSimulation = useSim((s) => s.resetSimulation)
  const pred = useSim((s) => s.predictions[s.predictions.length - 1])

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between">
        <div>
          <div className="eyebrow mb-1" style={{ color: 'var(--c-warn)' }}>Fault Lab</div>
          <h1 className="text-[26px] font-semibold tracking-tight m-0">Fault injection laboratory</h1>
        </div>
        <div className="flex items-center gap-2">
          {pred && (
            <span className="glass-pill inline-flex items-center gap-2 px-3 h-7 text-[12px]">
              <span style={{ color: 'var(--c-ai)' }}>AI now:</span>
              <span style={{ color: CONDITION_COLOR[pred.condition] }}>{CONDITION_LABEL[pred.condition]}</span>
            </span>
          )}
          <SimTag>All faults are simulated</SimTag>
          <button className="btn btn-danger" onClick={resetSimulation}><Icon.reset width={15} height={15} />Reset simulation</button>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        {SCENARIOS.map((s) => (
          <FaultCard
            key={s.type}
            scenario={s}
            active={faults.find((f) => f.type === s.type)}
            latest={faultLog.filter((f) => f.type === s.type).at(-1)}
            simT={frame?.t ?? 0}
            liveValue={frame?.sensors[s.watch].value ?? null}
            series={history.slice(-90).map((h) => h[s.watch])}
            onStart={startFault}
            onStop={() => stopFault(s.type)}
          />
        ))}
      </div>
    </div>
  )
}

function FaultCard({
  scenario,
  active,
  latest,
  simT,
  liveValue,
  series,
  onStart,
  onStop,
}: {
  scenario: (typeof SCENARIOS)[number]
  active?: FaultRecord
  latest?: FaultRecord
  simT: number
  liveValue: number | null
  series: (number | null)[]
  onStart: ReturnType<typeof useSim.getState>['startFault']
  onStop: () => void
}) {
  const [severity, setSeverity] = useState(0.6)
  const [duration, setDuration] = useState(0) // 0 = until stopped
  const [target, setTarget] = useState<SensorId>('temperature')
  const [mode, setMode] = useState<SensorFailureMode>('frozen')
  const watch = scenario.type === 'sensor' ? active?.sensorTarget ?? target : scenario.watch
  const meta = SENSORS[watch]
  const state = active ? 'Active' : !latest ? 'Ready' : latest.recovery.status === 'recovering' ? 'Recovering' : latest.recovery.status === 'repair-required' ? 'Cleared · repair required' : 'Cleared'
  const stateColor = active ? 'var(--c-crit)' : state === 'Recovering' || state.includes('repair') ? 'var(--c-warn)' : state === 'Cleared' ? 'var(--c-ok)' : undefined

  return (
    <Panel
      eyebrow={state}
      title={scenario.title}
      right={active && <span className="h-2.5 w-2.5 rounded-full mt-1" style={{ background: 'var(--c-crit)', boxShadow: '0 0 10px var(--c-crit)' }} />}
      className={active ? '!border-[rgba(255,93,93,.4)]' : ''}
    >
      <p className="text-[12px] text-white/55 leading-relaxed mt-0 mb-4 min-h-[54px]">{scenario.mechanism}</p>

      <label className="flex justify-between text-[12px] text-white/60 mb-1"><span>Severity</span><span className="num">{Math.round(severity * 100)}%</span></label>
      <input type="range" min={0.1} max={1} step={0.05} value={severity} onChange={(e) => setSeverity(+e.target.value)} disabled={!!active} />

      <label className="flex justify-between text-[12px] text-white/60 mt-3 mb-1"><span>Duration</span><span className="num">{duration === 0 ? 'until stopped' : `${duration} s`}</span></label>
      <input type="range" min={0} max={300} step={15} value={duration} onChange={(e) => setDuration(+e.target.value)} disabled={!!active} />

      {scenario.type === 'sensor' && (
        <div className="grid grid-cols-2 gap-2 mt-3">
          <select className="h-8 rounded-full bg-white/5 border border-white/15 px-3 text-[12px]" value={target} onChange={(e) => setTarget(e.target.value as SensorId)} disabled={!!active}>
            {(['temperature', 'current', 'voltage', 'vibration', 'rpm'] as SensorId[]).map((id) => (
              <option key={id} value={id}>{SENSORS[id].label}</option>
            ))}
          </select>
          <select className="h-8 rounded-full bg-white/5 border border-white/15 px-3 text-[12px]" value={mode} onChange={(e) => setMode(e.target.value as SensorFailureMode)} disabled={!!active}>
            <option value="frozen">Frozen</option>
            <option value="missing">Missing</option>
            <option value="spike">Spiking</option>
          </select>
        </div>
      )}

      <div className="mt-4 pt-3 border-t border-white/[.06]">
        <div className="flex justify-between text-[12px] mb-1">
          <span className="text-white/50">{meta.label} (live)</span>
          <span className="num">{fmt(liveValue, meta.decimals)} {meta.unit}</span>
        </div>
        <Sparkline data={series} color={active ? 'var(--c-crit)' : meta.accent} height={34} />
      </div>

      {latest && (
        <div className="mt-3 text-[11.5px] leading-snug">
          <div className="text-white/45 num">
            {latest.id} · started {new Date(latest.startedWall).toLocaleTimeString()} (t = {latest.startedAt.toFixed(0)} s) · {Math.round(latest.severity * 100)} %
          </div>
          <div style={{ color: stateColor }}>
            {latest.recovery.note}
            {latest.recovery.status === 'recovering' && latest.recovery.progress !== null ? ` · ${Math.round(latest.recovery.progress * 100)} %` : ''}
          </div>
        </div>
      )}
      <div className="flex items-center justify-between mt-3">
        <span className="text-[11px] text-white/40 num">
          {active
            ? `Duration ${fmtDur(simT - active.startedAt)}${active.durationS ? ` / ${fmtDur(active.durationS)}` : ''}`
            : latest
              ? `Lasted ${fmtDur((latest.stoppedAt ?? simT) - latest.startedAt)}`
              : 'Not started in this run'}
        </span>
        {active ? (
          <button className="btn" onClick={onStop}>Stop fault</button>
        ) : (
          <button
            className="btn btn-primary"
            onClick={() =>
              onStart({
                type: scenario.type,
                severity,
                durationS: duration === 0 ? null : duration,
                ...(scenario.type === 'sensor' ? { sensorTarget: target, sensorMode: mode } : {}),
              })
            }
          >
            {latest ? 'Start again' : 'Start fault'}
          </button>
        )}
      </div>
    </Panel>
  )
}

function fmtDur(s: number) {
  const v = Math.max(0, Math.round(s))
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`
}
