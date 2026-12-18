/**
 * MAINTENANCE — issue management centre.
 *
 * Issues are created automatically (lib/maintenance.ts) and move through:
 *   Active → Fault cleared, inspection pending → Inspection scheduled →
 *   Inspection complete → Resolved
 * Stopping a simulated fault never resolves an issue; only these actions do.
 * Health index and remaining useful life stay separate concepts.
 */
import { useState } from 'react'
import { useSim } from '../store/simStore'
import { Gauge, Panel, SimTag, Stat } from '../components/ui'
import { SEV_COLOR, statusText } from '../components/Notifications'
import { CATEGORY_SENSOR, isOpen, type IssueAction, type MaintenanceIssue } from '../lib/maintenance'
import { CONDITION_LABEL } from '../lib/ai'
import { SENSORS, fmt, fmtHours } from '../lib/sensorMeta'

export function Maintenance() {
  const frame = useSim((s) => s.frame)
  const issues = useSim((s) => s.issues)
  const runId = useSim((s) => s.runId)
  const [notes, setNotes] = useState<{ at: string; text: string }[]>([])
  const [note, setNote] = useState('')
  if (!frame) return null

  const open = issues.filter((i) => i.runId === runId && isOpen(i)).sort((a, b) => (a.status === b.status ? b.detectedAt - a.detectedAt : a.status === 'active' ? -1 : 1))
  const history = issues.filter((i) => !isOpen(i)).reverse()
  const active = open.filter((i) => i.status === 'active').length
  const pending = open.length - active
  const h = frame.health
  const hColor = h.index > 80 ? 'var(--c-ok)' : h.index > 60 ? 'var(--c-warn)' : 'var(--c-crit)'

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between">
        <div>
          <div className="eyebrow mb-1">Maintenance</div>
          <h1 className="text-[26px] font-semibold tracking-tight m-0">Maintenance management centre</h1>
        </div>
        <SimTag>Simulated motor · not a validated asset</SimTag>
      </div>

      <div className="grid grid-cols-4 gap-3">
        <Panel eyebrow="Motor health index" title="0 – 100 (simulated)">
          <div className="flex items-center gap-4">
            <Gauge value={h.index} min={0} max={100} color={hColor} size={92} stroke={6}>
              <span className="num text-[22px] font-semibold">{fmt(h.index, 1)}</span>
            </Gauge>
            <div className="flex flex-col gap-1 text-[11.5px] flex-1">
              <Loss k="Thermal stress" v={h.thermal} />
              <Loss k="Vibration stress" v={h.vibration} />
              <Loss k="Electrical stress" v={h.electrical} />
              <Loss k="Accumulated wear" v={h.wear} />
            </div>
          </div>
        </Panel>
        <Panel eyebrow="Issues" title="This run">
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Active" value={String(active)} color={active ? 'var(--c-crit)' : undefined} />
            <Stat label="Pending" value={String(pending)} color={pending ? 'var(--c-warn)' : undefined} />
            <Stat label="Resolved" value={String(issues.filter((i) => i.runId === runId && i.status === 'resolved').length)} />
          </div>
        </Panel>
        <Panel eyebrow="Usage" title="Operating totals">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Op. hours" value={fmtHours(frame.motor.opTimeH)} />
            <Stat label="Distance" value={fmt(frame.vehicle.distanceKm, 2)} unit="km" />
          </div>
        </Panel>
        <Panel eyebrow="Remaining useful life" title="Not estimated">
          <div className="text-[12px] text-white/50 leading-relaxed">
            Needs a degradation model fitted to run-to-failure data, which this project does not have. The health index is a simulated stress score, not RUL.
          </div>
        </Panel>
      </div>

      <Panel eyebrow="Open issues" title={open.length ? `${open.length} issue${open.length > 1 ? 's' : ''} need attention` : 'No open issues'}>
        {open.length === 0 ? (
          <div className="text-[12.5px] text-white/50 py-3">
            Issues are created automatically when a fault is injected, a reading stays outside its limit for 3 s, a sensor fails validation, or the AI reports the same fault three times in a row.
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {open.map((i) => (
              <IssueRow key={i.id} issue={i} />
            ))}
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-2 gap-3">
        <Panel eyebrow="Maintenance history" title={`${history.length} closed issue${history.length === 1 ? '' : 's'}`}>
          {history.length === 0 ? (
            <div className="text-[12.5px] text-white/45">Resolved issues, and issues closed by a simulation reset, are kept here.</div>
          ) : (
            <div className="flex flex-col max-h-64 scroll-y">
              {history.map((i) => (
                <div key={i.id} className="grid grid-cols-[70px_1fr_150px] gap-2 py-1.5 border-b border-white/[.05] text-[12.5px]">
                  <span className="num text-white/50">{i.id}</span>
                  <span>{i.title} <span className="text-white/40">· {i.source === 'injected' ? 'injected' : 'detected'}{i.runId !== runId ? ' · earlier run' : ''}</span></span>
                  <span className="text-right" style={{ color: i.status === 'resolved' ? 'var(--c-ok)' : 'var(--c-text-2)' }}>{i.status === 'resolved' ? `Resolved ${i.resolvedWall ? new Date(i.resolvedWall).toLocaleTimeString() : ''}` : 'Closed by reset'}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel eyebrow="Inspection notes" title="Log a note">
          <div className="flex gap-2 mb-3">
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Bearings checked, coolant topped up" className="flex-1 h-9 px-3 rounded-full bg-white/5 border border-white/15 text-[13px] outline-none focus:border-white/40" />
            <button className="btn btn-primary" disabled={!note.trim()} onClick={() => { setNotes((n) => [{ at: new Date().toLocaleString(), text: note.trim() }, ...n]); setNote('') }}>Add</button>
          </div>
          {notes.length === 0 ? <div className="text-[12.5px] text-white/45">No notes in this session.</div> : notes.map((n, k) => (
            <div key={k} className="py-1.5 border-b border-white/[.05] text-[12.5px]"><div className="text-white/40 text-[11px]">{n.at}</div>{n.text}</div>
          ))}
        </Panel>
      </div>
    </div>
  )
}

const STEPS = ['Detected', 'Fault cleared', 'Inspection scheduled', 'Inspection complete', 'Resolved'] as const

function IssueRow({ issue: i }: { issue: MaintenanceIssue }) {
  const frame = useSim((s) => s.frame)!
  const fault = useSim((s) => (i.faultId ? s.faultLog.find((f) => f.id === i.faultId) : undefined))
  const pred = useSim((s) => s.predictions[s.predictions.length - 1])
  const act = useSim((s) => s.maintenanceAction)
  const [error, setError] = useState<string | null>(null)
  const [showLog, setShowLog] = useState(false)
  const sensor = i.category === 'sensor' && fault?.sensorTarget ? fault.sensorTarget : CATEGORY_SENSOR[i.category]
  const r = frame.sensors[sensor]
  const end = i.status === 'active' ? frame.t : (fault?.stoppedAt ?? i.lastSeenAt)
  const dur = Math.max(0, end - i.detectedAt)
  const stage = i.inspection === 'complete' ? 3 : i.inspection === 'scheduled' ? 2 : i.status === 'cleared-pending' ? 1 : 0
  const faultActive = fault?.stoppedAt === null
  const run = (a: IssueAction) => setError(act(i.id, a))
  const color = i.status === 'active' ? SEV_COLOR[i.severity] : SEV_COLOR.info

  return (
    <div className="rounded-2xl border border-white/10 px-5 py-4" style={{ background: 'rgba(255,255,255,.03)', boxShadow: `inset 3px 0 0 ${color}` }}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-[11px] uppercase tracking-[.12em] font-semibold" style={{ color }}>
            {i.status === 'active' ? 'Active maintenance issue' : 'Fault cleared — inspection pending'} · {i.severity}
          </div>
          <div className="text-[17px] font-semibold mt-0.5">{i.title} <span className="text-white/40 text-[13px] font-normal">{i.id} · {i.source === 'injected' ? `injected fault ${i.faultId}` : 'independently detected'}</span></div>
        </div>
        <div className="flex gap-2 shrink-0">
          {!i.acknowledged && <button className="btn h-8 text-[12px]" onClick={() => run('acknowledge')}>Acknowledge</button>}
          {i.inspection === 'not-scheduled' && <button className="btn h-8 text-[12px]" onClick={() => run('schedule')}>Schedule inspection</button>}
          {i.inspection === 'scheduled' && <button className="btn h-8 text-[12px]" onClick={() => run('complete-inspection')}>Mark inspection complete</button>}
          {i.inspection === 'complete' && (
            <button className="btn btn-primary h-8 text-[12px]" disabled={faultActive} title={faultActive ? 'Stop the fault in the Fault Lab first' : ''} onClick={() => run('resolve')}>
              {i.category === 'bearing' ? 'Replace bearing & resolve' : 'Resolve issue'}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-[1.1fr_1fr_1fr] gap-5 mt-3 text-[12.5px]">
        <div className="grid grid-cols-[120px_1fr] gap-y-1">
          <span className="text-white/45">{SENSORS[sensor].label}</span>
          <span className="num">{fmt(r.value, SENSORS[sensor].decimals)} {SENSORS[sensor].unit} <span className="text-white/40">live</span></span>
          <span className="text-white/45">At detection</span>
          <span className="num">{fmt(i.readingsAtDetection[sensor] ?? null, SENSORS[sensor].decimals)} {SENSORS[sensor].unit}</span>
          <span className="text-white/45">Duration</span>
          <span className="num">{String(Math.floor(dur / 60)).padStart(2, '0')}:{String(Math.floor(dur % 60)).padStart(2, '0')}{i.status !== 'active' ? ' (ended)' : ''}</span>
          <span className="text-white/45">Detected</span>
          <span>{new Date(i.detectedWall).toLocaleTimeString()} · t = {i.detectedAt.toFixed(0)} s</span>
          <span className="text-white/45">Through</span>
          <span>{i.detectedThrough}</span>
        </div>
        <div className="grid grid-cols-[100px_1fr] gap-y-1 content-start">
          <span className="text-white/45">AI diagnosis</span>
          <span style={{ color: i.ai ? 'var(--c-ai)' : undefined }}>
            {i.ai ? `${CONDITION_LABEL[i.ai.condition]}${i.ai.confidence !== null ? ` (${Math.round(i.ai.confidence * 100)} %)` : ''}` : 'Not reported by the model'}
          </span>
          <span className="text-white/45">AI now</span>
          <span>{pred ? CONDITION_LABEL[pred.condition] : '—'}</span>
          {fault && (
            <>
              <span className="text-white/45">Fault status</span>
              <span>{fault.recovery.note}{fault.recovery.status === 'recovering' && fault.recovery.progress !== null ? ` · ${Math.round(fault.recovery.progress * 100)} %` : ''}</span>
            </>
          )}
          <span className="text-white/45">Status</span>
          <span>{statusText(i)}{i.acknowledged ? ' · acknowledged' : ''}</span>
        </div>
        <div>
          <div className="text-white/45 mb-1">Recommended action</div>
          <div className="leading-snug">{i.recommendation}</div>
        </div>
      </div>

      <div className="flex items-center gap-2 mt-3">
        {STEPS.map((s, k) => {
          const done = k === 0 || (k <= stage && !(k === 1 && i.status === 'active'))
          return (
            <div key={s} className="flex items-center gap-2 text-[11px]">
              <span className="h-2 w-2 rounded-full" style={{ background: done ? 'var(--c-ok)' : 'rgba(255,255,255,.2)' }} />
              <span className={done ? 'text-white/80' : 'text-white/35'}>{s}</span>
              {k < STEPS.length - 1 && <span className="w-6 h-px bg-white/15" />}
            </div>
          )
        })}
        <button className="ml-auto text-[11.5px] text-white/50 hover:text-white/80 bg-transparent border-0 cursor-pointer" onClick={() => setShowLog(!showLog)}>{showLog ? 'Hide' : 'Show'} lifecycle log ({i.log.length})</button>
      </div>
      {error && <div className="mt-2 text-[12px]" style={{ color: 'var(--c-warn)' }}>{error}</div>}
      {faultActive && i.inspection === 'complete' && <div className="mt-2 text-[12px] text-white/50">The injected fault {i.faultId} is still active. Stop it in the Fault Lab before resolving.</div>}
      {showLog && (
        <div className="mt-2 flex flex-col gap-0.5 text-[11.5px] text-white/60">
          {i.log.map((l, k) => <div key={k}><span className="num text-white/40">t={l.t.toFixed(0)} s</span> · {l.text}</div>)}
        </div>
      )}
    </div>
  )
}

function Loss({ k, v }: { k: string; v: number }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-white/50">{k}</span>
      <span className="num">−{v.toFixed(2)}</span>
    </div>
  )
}
