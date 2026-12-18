/**
 * DRIVE — primary live monitoring interface over the 3D scene.
 *
 *   top-left      motor condition panel (status, health, AI condition, terrain)
 *   left          six live sensor cards — click one to open its analysis window
 *   right         EV Intelligence panel (AI status, prediction, warning, recommendation)
 *   bottom centre driving cluster
 *   bottom right  minimap
 * The centre stays clear so the car is always visible. Telemetry can be collapsed.
 */
import { AnimatePresence, motion } from 'framer-motion'
import { useCallback, useState } from 'react'
import { useSim } from '../store/simStore'
import { Gauge, Glass, Sparkline, StatusDot, trendOf } from '../components/ui'
import { Icon } from '../components/icons'
import { FloatingWindow } from '../components/FloatingWindow'
import { SensorWindowBody, WINDOW_TITLE } from '../components/SensorWindow'
import { Minimap } from '../components/Minimap'
import { SEV_COLOR } from '../components/Notifications'
import { SENSORS, STATUS_COLOR, fmt, fmtHours, statusOf } from '../lib/sensorMeta'
import { CONDITION_LABEL } from '../lib/ai'
import { CONDITION_COLOR } from './Intelligence'
import { MODE, MOTOR, TERRAIN } from '../sim/params'
import { SENSOR_IDS } from '../sim/sensors'
import type { SensorId, Status } from '../types/telemetry'
import type { HistoryPoint } from '../store/simStore'

const rank: Record<Status, number> = { unknown: 0, normal: 1, warning: 2, critical: 3 }

export function Drive() {
  const frame = useSim((s) => s.frame)
  const [collapsed, setCollapsed] = useState(false)
  const [windows, setWindows] = useState<SensorId[]>([])
  const toggle = useCallback((id: SensorId) => setWindows((w) => (w.includes(id) ? w.filter((x) => x !== id) : [...w, id])), [])
  if (!frame) return null

  return (
    <div className="absolute inset-0 pointer-events-none">
      <StatusPanel />
      <div className="absolute left-4 top-[168px] flex flex-col gap-2 pointer-events-auto" style={{ width: 214 }}>
        <button className="btn h-7 px-3 text-[11.5px] self-start" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}>
          {collapsed ? '▸ Show telemetry' : '▾ Live telemetry'}
        </button>
        <AnimatePresence initial={false}>
          {!collapsed && (
            <motion.div className="flex flex-col gap-1.5" initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.25 }}>
              {SENSOR_IDS.map((id) => (
                <SensorCard key={id} id={id} open={windows.includes(id)} onClick={() => toggle(id)} />
              ))}
              <div className="text-[10.5px] text-white/40 px-1">Click a sensor for its analysis</div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>{!collapsed && <IntelligencePanel key="intel" />}</AnimatePresence>
      <Cluster />
      <ControlsHint />
      <div className="absolute bottom-5 right-4 pointer-events-auto flex flex-col items-end gap-2">
        <Minimap />
        <div className="text-[10.5px] text-white/40 text-right">All readings are simulated</div>
      </div>

      <AnimatePresence>
        {windows.map((id, k) => (
          <FloatingWindow
            key={id}
            eyebrow="Sensor analysis · live"
            title={WINDOW_TITLE[id]}
            accent={SENSORS[id].accent}
            initial={{ x: 244 + k * 28, y: 120 + k * 28 }}
            width={420}
            onClose={() => setWindows((w) => w.filter((x) => x !== id))}
          >
            <SensorWindowBody id={id} />
          </FloatingWindow>
        ))}
      </AnimatePresence>
    </div>
  )
}

function StatusPanel() {
  const frame = useSim((s) => s.frame)!
  const config = useSim((s) => s.config)
  const pred = useSim((s) => s.predictions[s.predictions.length - 1])
  const setScreen = useSim((s) => s.setScreen)
  const statuses = SENSOR_IDS.map((id) => statusOf(id, frame.sensors[id]))
  const sensorFault = SENSOR_IDS.some((id) => frame.sensors[id].health !== 'ok')
  const worst = statuses.reduce<Status>((w, s) => (rank[s] > rank[w] ? s : w), 'normal')
  const h = frame.health.index
  return (
    <div className="absolute top-[76px] left-4 pointer-events-auto">
      <Glass className="px-4 py-3 flex items-center gap-4">
        <div>
          <div className="eyebrow">Motor</div>
          <div className="mt-1 flex items-center gap-2 text-[12.5px]" style={{ color: STATUS_COLOR[sensorFault ? 'unknown' : worst] }}>
            <StatusDot status={sensorFault ? 'unknown' : worst} pulse />
            {sensorFault ? 'Sensor fault' : worst === 'normal' ? 'Normal' : worst === 'warning' ? 'Warning' : 'Critical'}
          </div>
        </div>
        <div className="w-px h-9 bg-white/10" />
        <div>
          <div className="eyebrow">Health</div>
          <div className="num text-[15px] font-semibold mt-1" style={{ color: h > 80 ? 'var(--c-ok)' : h > 60 ? 'var(--c-warn)' : 'var(--c-crit)' }}>{fmt(h, 1)}</div>
        </div>
        <div className="w-px h-9 bg-white/10" />
        <button className="text-left bg-transparent border-0 p-0 cursor-pointer" onClick={() => setScreen('intelligence')}>
          <div className="eyebrow" style={{ color: 'var(--c-ai)' }}>AI condition</div>
          <div className="text-[13px] font-medium mt-1" style={{ color: pred ? CONDITION_COLOR[pred.condition] : undefined }}>
            {pred ? CONDITION_LABEL[pred.condition].replace(' (not a motor fault)', '') : 'Starting…'}
          </div>
        </button>
        <div className="w-px h-9 bg-white/10" />
        <div>
          <div className="eyebrow">Terrain</div>
          <div className="text-[13px] font-medium mt-1">{TERRAIN[config.terrain].label}</div>
        </div>
      </Glass>
    </div>
  )
}

function SensorCard({ id, open, onClick }: { id: SensorId; open: boolean; onClick: () => void }) {
  const r = useSim((s) => s.frame!.sensors[id])
  const history = useSim((s) => s.history)
  const m = SENSORS[id]
  const status = statusOf(id, r)
  const series = history.slice(-40).map((p) => p[id as keyof HistoryPoint] as number | null)
  const tr = trendOf(series)
  const color = status === 'normal' ? m.accent : STATUS_COLOR[status]
  return (
    <button
      onClick={onClick}
      aria-pressed={open}
      className="glass text-left px-3 py-2 cursor-pointer border-0 transition-transform hover:scale-[1.02] active:scale-[0.99]"
      style={{ borderRadius: 14, outline: open ? `1px solid ${color}` : 'none' }}
    >
      <div className="relative flex items-center justify-between">
        <span className="text-[10.5px] font-semibold tracking-[0.1em] uppercase text-white/50">{m.label.replace('Motor ', '')}</span>
        <span className="flex items-center gap-1.5 text-[10.5px]" style={{ color: STATUS_COLOR[status] }}>
          <StatusDot status={status} pulse />
          {r.health !== 'ok' ? r.health : status === 'normal' ? '' : status}
        </span>
      </div>
      <div className="relative flex items-end justify-between gap-2">
        <div className="flex items-baseline gap-1">
          <span className="num text-[19px] font-semibold leading-tight">{id === 'opTime' ? fmtHours(r.value) : fmt(r.value, id === 'vibration' ? 2 : id === 'temperature' ? 1 : 0)}</span>
          <span className="text-[10.5px] text-white/45">{m.unit}</span>
          <span className="text-[11px] text-white/45 ml-0.5" title={tr}>{tr === 'up' ? '↗' : tr === 'down' ? '↘' : '→'}</span>
        </div>
        <div className="w-[64px]">
          <Sparkline data={series} color={color} height={20} />
        </div>
      </div>
    </button>
  )
}

function IntelligencePanel() {
  const ai = useSim((s) => s.ai)
  const pred = useSim((s) => s.predictions[s.predictions.length - 1])
  const issues = useSim((s) => s.issues)
  const runId = useSim((s) => s.runId)
  const frame = useSim((s) => s.frame)!
  const setScreen = useSim((s) => s.setScreen)
  const setOpen = useSim((s) => s.setNotificationsOpen)
  const active = issues.filter((i) => i.runId === runId && i.status === 'active').sort((a, b) => (a.severity === b.severity ? b.detectedAt - a.detectedAt : a.severity === 'critical' ? -1 : 1))
  const top = active[0]
  const conf = pred && pred.source !== 'validation' ? Math.max(0, ...Object.values(pred.probabilities).map((v) => v ?? 0)) : null
  const v = frame.vehicle
  const highLoad = v.mechPowerKw > MOTOR.maxPowerKw * 0.45
  const climbing = v.gradePct > 4
  return (
    <motion.div className="absolute top-[76px] right-4 w-[272px] flex flex-col gap-2 pointer-events-auto" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }}>
      <Glass className="p-4 flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <span className="eyebrow" style={{ color: 'var(--c-ai)' }}>EV Intelligence</span>
          <span className="text-[10.5px] text-white/45">{ai.status !== 'ready' ? ai.status : ai.source === 'backend' ? `backend · ${ai.model === 'decision_tree' ? 'DT' : 'RF'}` : 'in-browser · RF'}</span>
        </div>
        <div>
          <div className="text-[16px] font-semibold leading-tight" style={{ color: pred ? CONDITION_COLOR[pred.condition] : undefined }}>
            {pred ? CONDITION_LABEL[pred.condition] : 'Waiting for first prediction'}
          </div>
          <div className="text-[11px] text-white/45 mt-0.5">
            {pred ? `${conf !== null ? `confidence ${(conf * 100).toFixed(0)} % · ` : 'validation · '}t = ${pred.t.toFixed(0)} s` : ''}
          </div>
        </div>
        <button
          className="text-left rounded-xl px-3 py-2 border-0 cursor-pointer"
          style={{ background: top ? 'rgba(255,93,93,.08)' : 'rgba(95,214,138,.07)', boxShadow: `inset 3px 0 0 ${top ? SEV_COLOR[top.severity] : 'var(--c-ok)'}` }}
          onClick={() => setOpen(true)}
        >
          <div className="text-[12px] font-semibold" style={{ color: top ? SEV_COLOR[top.severity] : 'var(--c-ok)' }}>
            {top ? `${top.title}${active.length > 1 ? ` +${active.length - 1}` : ''}` : 'No active warnings'}
          </div>
          <div className="text-[11px] text-white/55 mt-0.5 leading-snug">{top ? top.detectedThrough : 'All monitored conditions normal'}</div>
        </button>
        <div className="text-[11.5px] text-white/70 leading-snug">
          <span className="text-white/40">Recommended: </span>
          {top ? top.recommendation : pred?.recommendation ?? 'Continue routine monitoring.'}
        </div>
        <button className="btn h-7 text-[11.5px] self-start" onClick={() => setScreen('intelligence')}>Open Intelligence →</button>
      </Glass>
      {(highLoad || climbing) && (
        <Glass className="px-4 py-3 text-[12px] flex gap-4">
          {highLoad && (
            <span className="flex items-center gap-1.5" style={{ color: 'var(--c-electric)' }}>
              <Icon.bolt width={13} height={13} /> {fmt(v.motorTorqueNm)} N·m · {fmt(v.elecPowerKw)} kW
            </span>
          )}
          {climbing && (
            <span className="flex items-center gap-1.5" style={{ color: 'var(--c-warn)' }}>
              <Icon.thermo width={13} height={13} /> grade {fmt(v.gradePct, 1)} %
            </span>
          )}
        </Glass>
      )}
    </motion.div>
  )
}

function Cluster() {
  const frame = useSim((s) => s.frame)!
  const config = useSim((s) => s.config)
  const v = frame.vehicle
  const s = frame.sensors
  return (
    <div className="absolute bottom-5 left-1/2 -translate-x-1/2 pointer-events-auto">
      <Glass className="px-6 py-4 flex items-center gap-7">
        <MiniGauge label="Power" value={v.elecPowerKw} min={-80} max={220} unit="kW" color="var(--c-electric)" />
        <div className="text-center w-[120px]">
          <div className="num text-[56px] font-semibold leading-none tracking-tighter">{fmt(v.speedKmh)}</div>
          <div className="eyebrow mt-1.5">
            km/h · {MODE[config.mode].label} · <span style={{ color: v.gear === 'R' ? 'var(--c-warn)' : 'var(--c-text)' }}>{v.gear}</span>
            {v.handbrake && <span style={{ color: 'var(--c-crit)' }}> · P</span>}
          </div>
        </div>
        <MiniGauge label="Motor" value={s.rpm.value} min={0} max={12000} unit="rpm" color="var(--c-normal)" />
        <div className="w-px h-14 bg-white/10" />
        <div className="flex flex-col gap-2 w-[130px]">
          <div className="flex justify-between text-[12px]"><span className="text-white/50">Battery</span><span className="num">{fmt(v.socPct, 1)}%</span></div>
          <div className="h-1.5 rounded-full bg-white/10 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${v.socPct}%`, background: 'var(--c-ok)' }} /></div>
          <div className="flex justify-between text-[12px]"><span className="text-white/50">Motor temp</span><span className="num">{fmt(s.temperature.value, 0)}°C</span></div>
          <div className="flex justify-between text-[12px]"><span className="text-white/50">Torque</span><span className="num">{fmt(v.motorTorqueNm)} N·m</span></div>
        </div>
      </Glass>
    </div>
  )
}

function MiniGauge({ label, value, min, max, unit, color }: { label: string; value: number | null; min: number; max: number; unit: string; color: string }) {
  return (
    <Gauge value={value} min={min} max={max} color={color} size={86} stroke={5}>
      <span className="num text-[15px] font-semibold">{fmt(value)}</span>
      <span className="text-[9.5px] text-white/45">{unit}</span>
      <span className="eyebrow !text-[8.5px] mt-0.5">{label}</span>
    </Gauge>
  )
}

function ControlsHint() {
  const [open, setOpen] = useState(false)
  const config = useSim((s) => s.config)
  const camera = useSim((s) => s.camera)
  const update = useSim((s) => s.updateConfig)
  return (
    <div className="absolute bottom-5 left-4 pointer-events-auto flex flex-col items-start gap-2">
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}>
            <Glass className="px-4 py-3 text-[11.5px] text-white/55 flex flex-col gap-1.5">
              <div className="flex items-center gap-2"><kbd>W</kbd><kbd>S</kbd> throttle / brake · hold <kbd>S</kbd> to reverse</div>
              <div className="flex items-center gap-2"><kbd>A</kbd><kbd>D</kbd> steer · <kbd>Space</kbd> handbrake</div>
              <div className="flex items-center gap-2"><kbd>C</kbd> camera: {camera} · <kbd>R</kbd> reset car · <kbd>Esc</kbd> close / pause</div>
            </Glass>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="flex gap-2">
        <button className="btn h-8 text-[11.5px]" onClick={() => setOpen(!open)}>{open ? 'Hide controls' : 'Controls'}</button>
        {config.autopilot ? (
          <span className="glass-pill h-8 px-3 inline-flex items-center text-[11.5px]" style={{ color: 'var(--c-electric)' }}>Autopilot · press a drive key to take over</span>
        ) : (
          <button className="btn h-8 text-[11.5px]" onClick={() => update({ autopilot: true })}>Engage autopilot</button>
        )}
      </div>
    </div>
  )
}
