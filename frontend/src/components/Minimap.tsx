/** Open-world minimap. Click a zone to drive there (teleport). */
import { useEffect, useRef } from 'react'
import { getRenderPose, useSim } from '../store/simStore'
import { CONNECTORS, WORLD_HALF, ZONE_LIST } from '../sim/world'
import { Glass } from './ui'

const S = 190
const k = S / (WORLD_HALF * 2)
const px = (x: number) => (x + WORLD_HALF) * k
const ZONE_FILL: Record<string, string> = {
  city: '#6aa8ff',
  highway: '#5ee1f2',
  mountain: '#a3b8a0',
  gravel: '#a89c86',
  sand: '#d9bd85',
  mud: '#8a6a4a',
}

export function Minimap() {
  const marker = useRef<SVGGElement>(null)
  const terrain = useSim((s) => s.config.terrain)
  const update = useSim((s) => s.updateConfig)
  useEffect(() => {
    let raf = 0
    const loop = () => {
      const p = getRenderPose()
      if (p && marker.current) marker.current.setAttribute('transform', `translate(${px(p.x)} ${px(p.z)}) rotate(${(p.heading * 180) / Math.PI})`)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <Glass className="p-2.5">
      <svg width={S} height={S} className="block">
        <rect width={S} height={S} rx={12} fill="rgba(255,255,255,.03)" />
        {CONNECTORS.map((c, i) => (
          <line key={i} x1={px(c.from[0])} y1={px(c.from[1])} x2={px(c.to[0])} y2={px(c.to[1])} stroke="rgba(255,255,255,.25)" strokeWidth={1.2} />
        ))}
        <rect x={px(-262)} y={px(-262)} width={524 * k} height={524 * k} fill="none" stroke="rgba(255,255,255,.25)" />
        {ZONE_LIST.map((z) => (
          <g key={z.terrain} className="cursor-pointer" onClick={() => update({ terrain: z.terrain })}>
            <polygon
              points={z.route.map((p) => `${px(p[0])},${px(p[1])}`).join(' ')}
              fill={terrain === z.terrain ? `${ZONE_FILL[z.terrain]}33` : 'transparent'}
              stroke={ZONE_FILL[z.terrain]}
              strokeWidth={terrain === z.terrain ? 2 : 1.2}
              strokeOpacity={0.85}
            />
            <text x={px(z.center[0])} y={px(z.center[1]) + 3} textAnchor="middle" fontSize={8.5} fill="rgba(255,255,255,.75)" style={{ pointerEvents: 'none' }}>
              {z.label}
            </text>
          </g>
        ))}
        <g ref={marker}>
          <circle r={7} fill="rgba(255,255,255,.12)" />
          <path d="M5 0 L-3.5 -3.5 L-1.8 0 L-3.5 3.5Z" fill="#fff" />
        </g>
      </svg>
      <div className="text-[10px] text-white/40 text-center mt-1">Click a zone to drive there</div>
    </Glass>
  )
}
