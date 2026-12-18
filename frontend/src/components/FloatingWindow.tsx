/** Draggable Liquid Glass window that floats over the live scene. ESC or × closes it. */
import { motion } from 'framer-motion'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { pushEscHandler } from '../store/simStore'

let zTop = 40

export function FloatingWindow({
  title,
  eyebrow,
  accent = 'var(--c-electric)',
  initial,
  width = 560,
  onClose,
  children,
}: {
  title: string
  eyebrow?: string
  accent?: string
  initial: { x: number; y: number }
  width?: number
  onClose: () => void
  children: ReactNode
}) {
  const [pos, setPos] = useState(() => clamp(initial.x, initial.y, width))
  const [z, setZ] = useState(() => ++zTop)
  const drag = useRef<{ dx: number; dy: number } | null>(null)

  useEffect(() => pushEscHandler(onClose), [onClose])
  useEffect(() => {
    const onResize = () => setPos((p) => clamp(p.x, p.y, width))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [width])

  return (
    <motion.div
      role="dialog"
      aria-label={title}
      className="glass glass-strong absolute flex flex-col pointer-events-auto"
      style={{ left: pos.x, top: pos.y, width: Math.min(width, window.innerWidth - 24), maxHeight: 'calc(100vh - 120px)', zIndex: z, borderRadius: 20 }}
      initial={{ opacity: 0, scale: 0.96, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97, y: 6 }}
      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
      onPointerDown={() => setZ(++zTop)}
    >
      <div
        className="flex items-center justify-between gap-3 px-5 pt-4 pb-3 cursor-grab active:cursor-grabbing select-none border-b border-white/[.07]"
        onPointerDown={(e) => {
          drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }
          ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => drag.current && setPos(clamp(e.clientX - drag.current.dx, e.clientY - drag.current.dy, width))}
        onPointerUp={() => (drag.current = null)}
      >
        <div>
          {eyebrow && <div className="eyebrow" style={{ color: accent }}>{eyebrow}</div>}
          <div className="text-[15px] font-semibold tracking-tight">{title}</div>
        </div>
        <button aria-label="Close" className="h-8 w-8 rounded-full border border-white/15 bg-white/5 hover:bg-white/15 cursor-pointer text-[16px] leading-none" onPointerDown={(e) => e.stopPropagation()} onClick={onClose}>
          ×
        </button>
      </div>
      <div className="px-5 py-4 scroll-y">{children}</div>
    </motion.div>
  )
}

function clamp(x: number, y: number, w: number) {
  const W = window.innerWidth
  const H = window.innerHeight
  return { x: Math.min(Math.max(x, 8), Math.max(8, W - Math.min(w, W - 24) - 8)), y: Math.min(Math.max(y, 64), H - 120) }
}
