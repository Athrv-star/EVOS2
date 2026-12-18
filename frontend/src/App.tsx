import { AnimatePresence, motion } from 'framer-motion'
import { Component, Suspense, lazy, useMemo, type ReactNode } from 'react'
import { useSim, type Screen } from './store/simStore'
import { Scene } from './components/Scene'
import { Glass } from './components/ui'
import { Icon } from './components/icons'
import { Startup, VehicleSelect } from './screens/Startup'
import { Drive } from './screens/Drive'
import { FaultIndicator, NotificationPanel, Toasts } from './components/Notifications'

// Code-split: the 3D world and the analysis screens load on demand.
const World3D = lazy(() => import('./components/world/World3D'))
const Monitor = lazy(() => import('./screens/Monitor').then((m) => ({ default: m.Monitor })))
const Intelligence = lazy(() => import('./screens/Intelligence').then((m) => ({ default: m.Intelligence })))
const Diagnostics = lazy(() => import('./screens/Diagnostics').then((m) => ({ default: m.Diagnostics })))
const Maintenance = lazy(() => import('./screens/Maintenance').then((m) => ({ default: m.Maintenance })))
const FaultLab = lazy(() => import('./screens/FaultLab').then((m) => ({ default: m.FaultLab })))
const SimControl = lazy(() => import('./screens/SimControl').then((m) => ({ default: m.SimControl })))

const NAV: { id: Screen; label: string; icon: (p: object) => ReactNode }[] = [
  { id: 'drive', label: 'Drive', icon: Icon.drive },
  { id: 'monitor', label: 'Monitor', icon: Icon.monitor },
  { id: 'intelligence', label: 'Intelligence', icon: Icon.ai },
  { id: 'diagnostics', label: 'Diagnostics', icon: Icon.diag },
  { id: 'maintenance', label: 'Maintenance', icon: Icon.wrench },
  { id: 'lab', label: 'Fault Lab', icon: Icon.lab },
  { id: 'control', label: 'Control', icon: Icon.sliders },
]

const SCREENS: Record<Exclude<Screen, 'drive'>, React.ComponentType> = {
  monitor: Monitor,
  intelligence: Intelligence,
  diagnostics: Diagnostics,
  maintenance: Maintenance,
  lab: FaultLab,
  control: SimControl,
}

export default function App() {
  const phase = useSim((s) => s.phase)
  return (
    <AnimatePresence mode="wait">
      {phase === 'startup' && <Fade key="s"><Startup /></Fade>}
      {phase === 'vehicle' && <Fade key="v"><VehicleSelect /></Fade>}
      {phase === 'running' && <Fade key="r"><Running /></Fade>}
    </AnimatePresence>
  )
}

function Fade({ children }: { children: ReactNode }) {
  return (
    <motion.div className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.45 }}>
      {children}
    </motion.div>
  )
}

function Running() {
  const screen = useSim((s) => s.screen)
  const frame = useSim((s) => s.frame)
  const Overlay = screen === 'drive' ? null : SCREENS[screen]

  return (
    <div className="absolute inset-0">
      {/* The world is always mounted and the simulation keeps running behind every section. */}
      <WorldLayer dim={screen !== 'drive'} />
      {screen === 'drive' && <Drive />}
      <AnimatePresence mode="wait">
        {Overlay && (
          <motion.div
            key={screen}
            className="absolute inset-x-0 top-0 bottom-[84px] scroll-y px-8 pt-6 pb-6"
            initial={{ opacity: 0, y: 14, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}
          >
            <div className="max-w-[1320px] mx-auto">
              <Suspense fallback={<Loading />}>{frame ? <Overlay /> : <Loading />}</Suspense>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <Dock />
      <Toasts />
      <NotificationPanel />
      <PauseOverlay />
    </div>
  )
}

/** 3D world with graceful fallback: no WebGL or a load error → 2.5-D scene. */
function WorldLayer({ dim }: { dim: boolean }) {
  const webgl = useMemo(() => {
    // ?lite=1 forces the lightweight 2.5-D scene (low-end machines, automated tests).
    if (new URLSearchParams(window.location.search).has('lite')) return false
    try {
      const c = document.createElement('canvas')
      return !!(c.getContext('webgl2') || c.getContext('webgl'))
    } catch {
      return false
    }
  }, [])
  const fallback = <Scene dim={dim} />
  if (!webgl) return fallback
  return (
    <div className="absolute inset-0">
      <WorldBoundary fallback={fallback}>
        <Suspense fallback={fallback}>
          <World3D />
        </Suspense>
      </WorldBoundary>
      <div
        className="absolute inset-0 pointer-events-none transition-all duration-500"
        style={{ background: dim ? 'rgba(5,6,8,.6)' : 'transparent', backdropFilter: dim ? 'blur(8px)' : 'none', WebkitBackdropFilter: dim ? 'blur(8px)' : 'none' }}
      />
    </div>
  )
}

class WorldBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(e: unknown) {
    console.warn('3D world failed, using fallback scene:', e)
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

function Dock() {
  const screen = useSim((s) => s.screen)
  const setScreen = useSim((s) => s.setScreen)
  const paused = useSim((s) => s.paused)
  const togglePause = useSim((s) => s.togglePause)
  const t = useSim((s) => s.frame?.t ?? 0)
  const faults = useSim((s) => s.faults.length)

  // In Drive the bottom centre holds the instrument cluster, so the dock moves to the top.
  const top = screen === 'drive'
  return (
    <div className={`absolute left-1/2 -translate-x-1/2 z-20 ${top ? 'top-4' : 'bottom-4'}`}>
      <Glass strong className="flex items-center gap-1 p-1.5 !rounded-full">
        <div className="px-3 text-[12px] font-semibold tracking-[0.25em]">EVOS</div>
        {NAV.map((n) => {
          const active = n.id === screen
          return (
            <button
              key={n.id}
              onClick={() => setScreen(n.id)}
              className="relative h-9 px-3 rounded-full flex items-center gap-2 text-[12.5px] whitespace-nowrap cursor-pointer border-0 bg-transparent transition-colors"
              style={{ color: active ? '#0a0b0d' : 'rgba(255,255,255,.7)' }}
              title={n.label}
            >
              {active && <motion.span layoutId="dock-active" className="absolute inset-0 rounded-full bg-white/90" transition={{ type: 'spring', stiffness: 400, damping: 34 }} />}
              <span className="relative flex items-center gap-2">
                {n.icon({ width: 16, height: 16 })}
                {n.label}
                {n.id === 'lab' && faults > 0 && <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--c-crit)' }} />}
              </span>
            </button>
          )
        })}
        <div className="w-px h-6 bg-white/10 mx-1" />
        <FaultIndicator />
        <span className="num text-[12px] text-white/50 px-2 w-[64px] text-right" title={paused ? 'Paused' : 'Live'}>
          {paused ? '❚❚ ' : ''}{formatClock(t)}
        </span>
        <button className="h-9 w-9 rounded-full flex items-center justify-center hover:bg-white/10 border-0 bg-transparent cursor-pointer" onClick={togglePause} title={paused ? 'Resume (Esc)' : 'Pause (Esc)'}>
          {paused ? <Icon.play width={15} height={15} /> : <Icon.pause width={15} height={15} />}
        </button>
      </Glass>
    </div>
  )
}

function PauseOverlay() {
  const paused = useSim((s) => s.paused)
  const togglePause = useSim((s) => s.togglePause)
  return (
    <AnimatePresence>
      {paused && (
        <motion.div className="absolute inset-0 z-30 flex items-center justify-center" style={{ background: 'rgba(5,6,8,.45)' }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <Glass strong className="px-10 py-8 text-center">
            <div className="eyebrow mb-2">Simulation paused</div>
            <div className="text-[13px] text-white/55 mb-5">Physics, motor twin and sensors are frozen.</div>
            <button className="btn btn-primary" onClick={togglePause}>Resume</button>
          </Glass>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function Loading() {
  return <div className="text-center text-white/50 text-[13px] py-20">Starting simulation…</div>
}

function formatClock(t: number) {
  const s = Math.floor(t)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
