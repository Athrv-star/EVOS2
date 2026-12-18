/**
 * Global fault notifications — visible from every section.
 *   • FaultIndicator: lives in the navigation dock (green "System normal" or "⚠ N active").
 *   • NotificationPanel: floating list of open issues with live readings; history of resolved ones.
 *   • Toasts: short, subtle announcements of new issues and completed recoveries.
 * Everything is derived from the shared maintenance issues and fault log.
 */
import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useState } from 'react'
import { pushEscHandler, useSim } from '../store/simStore'
import { CATEGORY_SENSOR, isOpen, type MaintenanceIssue } from '../lib/maintenance'
import { CONDITION_LABEL } from '../lib/ai'
import { SENSORS, fmt } from '../lib/sensorMeta'
import { Glass } from './ui'

export const SEV_COLOR = { critical: 'var(--c-crit)', warning: 'var(--c-warn)', info: 'var(--c-normal)', ok: 'var(--c-ok)' } as const

export function FaultIndicator() {
  const issues = useSim((s) => s.issues)
  const runId = useSim((s) => s.runId)
  const open = useSim((s) => s.notificationsOpen)
  const setOpen = useSim((s) => s.setNotificationsOpen)
  const mine = issues.filter((i) => i.runId === runId)
  const active = mine.filter((i) => i.status === 'active')
  const pending = mine.filter((i) => i.status === 'cleared-pending')
  const critical = active.some((i) => i.severity === 'critical')
  const color = active.length ? (critical ? 'var(--c-crit)' : 'var(--c-warn)') : 'var(--c-ok)'
  return (
    <button
      onClick={() => setOpen(!open)}
      title="Fault notifications"
      className="relative h-9 px-3 rounded-full flex items-center gap-2 text-[12.5px] whitespace-nowrap cursor-pointer border-0 bg-transparent hover:bg-white/10"
      style={{ color: active.length ? color : 'rgba(255,255,255,.75)' }}
    >
      <span className="relative inline-flex h-2 w-2">
        {active.length > 0 && <motion.span className="absolute inset-0 rounded-full" style={{ background: color }} animate={{ scale: [1, 2.2], opacity: [0.5, 0] }} transition={{ duration: 1.8, repeat: Infinity }} />}
        <span className="relative h-2 w-2 rounded-full" style={{ background: color }} />
      </span>
      {active.length ? `⚠ ${active.length} active fault${active.length > 1 ? 's' : ''}` : 'System normal'}
      {pending.length > 0 && <span className="text-[11px] text-white/50">· {pending.length} pending</span>}
    </button>
  )
}

export function NotificationPanel() {
  const open = useSim((s) => s.notificationsOpen)
  const setOpen = useSim((s) => s.setNotificationsOpen)
  const issues = useSim((s) => s.issues)
  const runId = useSim((s) => s.runId)
  const [showHistory, setShowHistory] = useState(false)
  useEffect(() => (open ? pushEscHandler(() => setOpen(false)) : undefined), [open, setOpen])
  const current = issues.filter((i) => i.runId === runId && isOpen(i)).sort((a, b) => (a.status === b.status ? b.detectedAt - a.detectedAt : a.status === 'active' ? -1 : 1))
  const history = issues.filter((i) => !isOpen(i)).reverse()
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="absolute z-[60] right-4 top-[72px] w-[440px] max-w-[calc(100vw-32px)] pointer-events-auto"
          initial={{ opacity: 0, y: -8, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -8, scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 380, damping: 32 }}
        >
          <Glass strong className="flex flex-col max-h-[calc(100vh-110px)]">
            <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-white/[.07]">
              <div>
                <div className="eyebrow">Notifications</div>
                <div className="text-[15px] font-semibold">{current.length ? `${current.length} open issue${current.length > 1 ? 's' : ''}` : 'No open issues'}</div>
              </div>
              <button aria-label="Close" className="h-8 w-8 rounded-full border border-white/15 bg-white/5 hover:bg-white/15 cursor-pointer" onClick={() => setOpen(false)}>×</button>
            </div>
            <div className="scroll-y px-4 py-3 flex flex-col gap-2.5">
              {current.length === 0 && <div className="text-[12.5px] text-white/50 px-1 py-4 text-center">All systems normal. New faults and detected abnormalities appear here.</div>}
              {current.map((i) => (
                <IssueCard key={i.id} issue={i} />
              ))}
              {history.length > 0 && (
                <button className="text-left text-[12px] text-white/50 hover:text-white/80 bg-transparent border-0 cursor-pointer px-1 pt-2" onClick={() => setShowHistory(!showHistory)}>
                  {showHistory ? '▾' : '▸'} Notification history ({history.length})
                </button>
              )}
              {showHistory &&
                history.map((i) => (
                  <div key={i.id} className="text-[12px] px-3 py-2 rounded-xl bg-white/[.03] border border-white/[.06]">
                    <div className="flex justify-between">
                      <span className="font-medium">{i.id} {i.title}</span>
                      <span className="text-white/45">{i.status === 'resolved' ? 'Resolved' : 'Closed by reset'}</span>
                    </div>
                    <div className="text-white/45">{i.detectedThrough} · detected {new Date(i.detectedWall).toLocaleTimeString()}</div>
                  </div>
                ))}
            </div>
          </Glass>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function statusText(i: MaintenanceIssue): string {
  if (i.status === 'resolved') return 'Resolved'
  if (i.status === 'closed-by-reset') return 'Closed (simulation reset)'
  const insp = i.inspection === 'complete' ? 'inspection complete — ready to resolve' : i.inspection === 'scheduled' ? 'inspection scheduled' : 'inspection pending'
  return i.status === 'active' ? `Active · ${insp}` : `Fault cleared — ${insp}`
}

function IssueCard({ issue: i }: { issue: MaintenanceIssue }) {
  const frame = useSim((s) => s.frame)
  const fault = useSim((s) => (i.faultId ? s.faultLog.find((f) => f.id === i.faultId) : undefined))
  const pred = useSim((s) => s.predictions[s.predictions.length - 1])
  const act = useSim((s) => s.maintenanceAction)
  const setScreen = useSim((s) => s.setScreen)
  const setOpen = useSim((s) => s.setNotificationsOpen)
  const sensor = i.category === 'sensor' && fault?.sensorTarget ? fault.sensorTarget : CATEGORY_SENSOR[i.category]
  const reading = frame?.sensors[sensor]
  const end = i.status === 'active' ? (frame?.t ?? i.detectedAt) : (fault?.stoppedAt ?? i.lastSeenAt)
  const dur = Math.max(0, end - i.detectedAt)
  const aiText = i.ai
    ? `Abnormal condition detected: ${CONDITION_LABEL[i.ai.condition]}${i.ai.confidence !== null ? ` (${Math.round(i.ai.confidence * 100)} %)` : ''}`
    : pred
      ? `Not yet detected by the model (now: ${CONDITION_LABEL[pred.condition]})`
      : 'Waiting for prediction'
  const color = i.status === 'active' ? SEV_COLOR[i.severity] : SEV_COLOR.info
  return (
    <motion.div layout className="rounded-2xl px-4 py-3 border" style={{ borderColor: 'rgba(255,255,255,.1)', background: 'rgba(255,255,255,.035)', boxShadow: `inset 3px 0 0 ${color}` }}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13.5px] font-semibold uppercase tracking-wide">{i.title}</span>
        <span className="text-[11px] font-semibold px-2 h-5 inline-flex items-center rounded-full" style={{ color, border: `1px solid ${color}` }}>
          {i.status === 'active' ? (i.severity === 'critical' ? 'Critical' : 'Warning') : 'Cleared'}
        </span>
      </div>
      <div className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-0.5 mt-2 text-[12px]">
        <span className="text-white/45">{SENSORS[sensor].label}</span>
        <span className="num">{reading ? `${fmt(reading.value, SENSORS[sensor].decimals)} ${SENSORS[sensor].unit}${reading.health !== 'ok' ? ` (sensor ${reading.health})` : ''}` : '—'}</span>
        <span className="text-white/45">Duration</span>
        <span className="num">{String(Math.floor(dur / 60)).padStart(2, '0')}:{String(Math.floor(dur % 60)).padStart(2, '0')}{i.status !== 'active' ? ' (ended)' : ''}</span>
        <span className="text-white/45">Detected</span>
        <span>{new Date(i.detectedWall).toLocaleTimeString()} · {i.detectedThrough}</span>
        {fault && (
          <>
            <span className="text-white/45">Fault status</span>
            <span>{fault.recovery.note}{fault.recovery.status === 'recovering' && fault.recovery.progress !== null ? ` · ${Math.round(fault.recovery.progress * 100)} %` : ''}</span>
          </>
        )}
        <span className="text-white/45">AI status</span>
        <span style={{ color: i.ai ? 'var(--c-ai)' : undefined }}>{aiText}</span>
        <span className="text-white/45">Maintenance</span>
        <span>{statusText(i)}{i.acknowledged ? ' · acknowledged' : ''}</span>
      </div>
      <div className="flex gap-2 mt-2.5">
        {!i.acknowledged && <button className="btn h-7 text-[11.5px] px-3" onClick={() => act(i.id, 'acknowledge')}>Acknowledge</button>}
        <button className="btn h-7 text-[11.5px] px-3" onClick={() => { setScreen('maintenance'); setOpen(false) }}>Open in Maintenance</button>
      </div>
    </motion.div>
  )
}

export function Toasts() {
  const toasts = useSim((s) => s.toasts)
  const dismiss = useSim((s) => s.dismissToast)
  const open = useSim((s) => s.notificationsOpen)
  const setOpen = useSim((s) => s.setNotificationsOpen)
  return (
    <div className="absolute left-1/2 -translate-x-1/2 top-[72px] z-[55] flex flex-col gap-2 w-[360px] pointer-events-none" style={{ visibility: open ? 'hidden' : 'visible' }}>
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} layout initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} className="pointer-events-auto">
            <Glass strong className="px-4 py-3 cursor-pointer" style={{ boxShadow: `inset 3px 0 0 ${SEV_COLOR[t.severity]}, 0 18px 40px -12px rgba(0,0,0,.5)` }}>
              <div onClick={() => { setOpen(true); dismiss(t.id) }}>
                <div className="text-[13px] font-semibold" style={{ color: SEV_COLOR[t.severity] }}>{t.title}</div>
                <div className="text-[12px] text-white/60 mt-0.5">{t.body}</div>
              </div>
            </Glass>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
