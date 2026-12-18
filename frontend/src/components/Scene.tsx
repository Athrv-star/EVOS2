/**
 * FALLBACK SCENE.
 *
 * A lightweight 2.5-D road view driven by the real simulation (speed, grade,
 * terrain, steering). Shown while the 3D world loads, and permanently if the
 * browser cannot create a WebGL context — so a missing GPU never stops EVOS.
 */
import { useEffect, useRef } from 'react'
import { getRenderPose, useSim } from '../store/simStore'
import type { Terrain } from '../types/telemetry'

const PALETTE: Record<Terrain, { sky: [string, string]; ground: string; road: string; hills: string }> = {
  city: { sky: ['#0b1020', '#2a3346'], ground: '#15171c', road: '#22252b', hills: '#1b2030' },
  highway: { sky: ['#0b1422', '#3a4a5e'], ground: '#1a1f1a', road: '#25282d', hills: '#1e2a2a' },
  mountain: { sky: ['#0a1020', '#46536a'], ground: '#1a201b', road: '#26292d', hills: '#2b3442' },
  gravel: { sky: ['#14130f', '#5a5345'], ground: '#2e2a22', road: '#4a4337', hills: '#3a3428' },
  sand: { sky: ['#1a1510', '#7a6648'], ground: '#5a4a32', road: '#6e5c40', hills: '#6a5538' },
  mud: { sky: ['#0f110f', '#3c4038'], ground: '#2a251c', road: '#3a3125', hills: '#262a22' },
}

export function Scene({ dim = false }: { dim?: boolean }) {
  const terrain = useSim((s) => s.config.terrain)
  const camera = useSim((s) => s.camera)
  const laneRef = useRef<HTMLDivElement>(null)
  const carRef = useRef<HTMLDivElement>(null)
  const horizonRef = useRef<HTMLDivElement>(null)
  const p = PALETTE[terrain]

  // Animate outside React: read the store imperatively each animation frame.
  useEffect(() => {
    let raf = 0
    let laneY = 0
    let carX = 0
    let last = performance.now()
    const loop = (now: number) => {
      const dt = (now - last) / 1000
      last = now
      const f = useSim.getState().frame
      const speed = f?.vehicle.speedKmh ?? 0
      laneY = (laneY + speed * dt * 9) % 160
      if (laneRef.current) laneRef.current.style.backgroundPositionY = `${laneY}px`
      const steer = (getRenderPose()?.steer ?? 0) / 0.55
      carX += (steer * 60 - carX) * Math.min(dt * 4, 1)
      if (carRef.current) carRef.current.style.transform = `translateX(calc(-50% + ${carX}px)) rotate(${carX / 30}deg)`
      // Grade tilts the horizon: uphill pushes it down in view.
      const grade = f?.vehicle.gradePct ?? 0
      if (horizonRef.current) horizonRef.current.style.transform = `translateY(${grade * 3}px)`
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: `linear-gradient(180deg, ${p.sky[0]}, ${p.sky[1]} 55%)`, transition: 'background 1s' }}>
      <div ref={horizonRef} className="absolute inset-0" style={{ transition: 'transform .3s' }}>
        {/* Distant silhouette */}
        <svg className="absolute left-0 right-0" style={{ top: '30%', height: '22%', width: '100%' }} viewBox="0 0 1000 200" preserveAspectRatio="none">
          {terrain === 'city' ? (
            <g fill={p.hills}>
              {Array.from({ length: 34 }).map((_, i) => {
                const h = 60 + ((i * 37) % 110)
                return <rect key={i} x={i * 30} y={200 - h} width={24} height={h} />
              })}
              {Array.from({ length: 60 }).map((_, i) => (
                <rect key={`w${i}`} x={(i * 53) % 1000} y={200 - ((i * 29) % 90) - 20} width={3} height={3} fill="#f4d58a" opacity={0.35} />
              ))}
            </g>
          ) : (
            <path
              fill={p.hills}
              d={
                terrain === 'mountain'
                  ? 'M0 200 L0 120 L120 30 L220 110 L330 10 L460 120 L560 50 L700 140 L820 20 L940 110 L1000 80 L1000 200Z'
                  : 'M0 200 L0 150 Q150 110 300 145 T600 135 T1000 140 L1000 200Z'
              }
            />
          )}
        </svg>
        {/* Ground */}
        <div className="absolute left-0 right-0 bottom-0" style={{ top: '52%', background: p.ground, transition: 'background 1s' }} />
        {/* Road in perspective */}
        <div
          className="absolute bottom-0 left-1/2 -translate-x-1/2"
          style={{
            top: '52%',
            width: '140%',
            background: p.road,
            clipPath: 'polygon(48.5% 0, 51.5% 0, 82% 100%, 18% 100%)',
            transition: 'background 1s',
          }}
        >
          <div
            ref={laneRef}
            className="absolute inset-0"
            style={{
              backgroundImage: 'linear-gradient(180deg, rgba(255,255,255,.55) 0 50%, transparent 50% 100%)',
              backgroundSize: '100% 80px',
              clipPath: 'polygon(49.85% 0, 50.15% 0, 50.8% 100%, 49.2% 100%)',
            }}
          />
          {terrain !== 'city' && terrain !== 'highway' && terrain !== 'mountain' && (
            <div className="absolute inset-0" style={{ backgroundImage: 'radial-gradient(rgba(0,0,0,.25) 1px, transparent 1.5px)', backgroundSize: '9px 7px' }} />
          )}
        </div>
      </div>

      {/* Vehicle (chase) or dashboard edge (cockpit) */}
      {camera === 'cockpit' ? (
        <div className="absolute left-0 right-0 bottom-0 h-[22%]" style={{ background: 'linear-gradient(180deg, transparent, #050607 40%)' }}>
          <div className="absolute left-1/2 -translate-x-1/2 bottom-[18%] w-[38%] h-[46%] rounded-t-[60px] border-t border-white/10" style={{ background: '#0b0c0f' }} />
        </div>
      ) : (
        <div ref={carRef} className="absolute left-1/2" style={{ bottom: camera === 'free' ? '22%' : '9%', width: camera === 'free' ? 180 : 300, transition: 'bottom .6s, width .6s' }}>
          <SuvRear />
        </div>
      )}

      {/* Vignette + optional dimming when another section is open */}
      <div className="absolute inset-0 pointer-events-none" style={{ background: 'radial-gradient(ellipse at 50% 45%, transparent 40%, rgba(0,0,0,.55))' }} />
      <div className="absolute inset-0 pointer-events-none transition-all duration-500" style={{ background: dim ? 'rgba(5,6,8,.55)' : 'transparent', backdropFilter: dim ? 'blur(6px)' : 'none' }} />
    </div>
  )
}

/** Stylised rear view of the EVOS Aurora SUV. */
function SuvRear() {
  return (
    <svg viewBox="0 0 300 170" className="w-full drop-shadow-[0_20px_30px_rgba(0,0,0,.6)]">
      <ellipse cx="150" cy="160" rx="140" ry="10" fill="rgba(0,0,0,.55)" />
      {/* tyres */}
      <rect x="22" y="110" width="44" height="50" rx="10" fill="#0a0a0b" />
      <rect x="234" y="110" width="44" height="50" rx="10" fill="#0a0a0b" />
      {/* body */}
      <path d="M30 120 Q28 80 52 70 L80 30 Q86 22 100 22 L200 22 Q214 22 220 30 L248 70 Q272 80 270 120 L270 138 Q270 146 262 146 L38 146 Q30 146 30 138Z" fill="#c9ced6" />
      <path d="M30 120 Q28 80 52 70 L248 70 Q272 80 270 120 L270 138 Q270 146 262 146 L38 146 Q30 146 30 138Z" fill="#aeb4bd" />
      {/* rear glass */}
      <path d="M90 32 Q94 28 102 28 L198 28 Q206 28 210 32 L232 66 L68 66Z" fill="#14181f" />
      <path d="M100 32 L140 32 L118 62 L80 62Z" fill="rgba(255,255,255,.06)" />
      {/* light bar */}
      <rect x="48" y="84" width="204" height="6" rx="3" fill="#ff3b3b" opacity=".85" />
      <rect x="48" y="84" width="204" height="6" rx="3" fill="url(#lb)" />
      <defs>
        <linearGradient id="lb" x1="0" x2="1">
          <stop offset="0" stopColor="#ff6b6b" />
          <stop offset=".5" stopColor="#ffb0b0" />
          <stop offset="1" stopColor="#ff6b6b" />
        </linearGradient>
      </defs>
      <text x="150" y="110" textAnchor="middle" fontSize="9" letterSpacing="4" fill="#3a3f48" fontWeight="700">EVOS</text>
      <rect x="40" y="128" width="220" height="10" rx="5" fill="#2a2e35" />
    </svg>
  )
}
