import { motion } from 'framer-motion'
import { useSim } from '../store/simStore'
import { Glass } from '../components/ui'
import { MOTOR, VEHICLE } from '../sim/params'

export function Startup() {
  const setPhase = useSim((s) => s.setPhase)
  return (
    <div className="absolute inset-0 flex items-center justify-center overflow-hidden" style={{ background: 'radial-gradient(ellipse at 50% 120%, #1a2230 0%, #07080a 60%)' }}>
      <motion.div
        className="absolute rounded-full"
        style={{ width: 900, height: 900, border: '1px solid rgba(255,255,255,.05)' }}
        animate={{ rotate: 360 }}
        transition={{ duration: 120, repeat: Infinity, ease: 'linear' }}
      />
      <motion.div className="absolute rounded-full" style={{ width: 620, height: 620, border: '1px solid rgba(94,225,242,.08)' }} />
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }} className="relative text-center">
        <div className="text-[88px] font-semibold tracking-[0.28em] leading-none pl-[0.28em]">EVOS</div>
        <div className="mt-5 text-[13px] tracking-[0.42em] text-white/70">ELECTRIC VEHICLE OPERATING SYSTEM</div>
        <div className="mt-2 text-[11px] tracking-[0.42em]" style={{ color: 'var(--c-ai)' }}>AI-POWERED MOTOR INTELLIGENCE</div>
        <motion.button initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.6 }} className="btn btn-primary mt-12 h-11 px-8 text-[14px]" onClick={() => setPhase('vehicle')}>
          Start Simulation
        </motion.button>
      </motion.div>
      <div className="absolute bottom-6 text-[11px] text-white/30 text-center">
        Digital twin for AI-based predictive maintenance of electric motors · All data is simulated
      </div>
    </div>
  )
}

export function VehicleSelect() {
  const setPhase = useSim((s) => s.setPhase)
  return (
    <div className="absolute inset-0 flex items-center justify-center" style={{ background: 'radial-gradient(ellipse at 50% 90%, #1b2431 0%, #07080a 65%)' }}>
      <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.5 }} className="w-[760px]">
        <div className="eyebrow mb-2 text-center">Select vehicle</div>
        <Glass className="p-8">
          <div className="grid grid-cols-[1.1fr_1fr] gap-8 items-center">
            <div className="aspect-[4/3] rounded-2xl flex items-center justify-center" style={{ background: 'radial-gradient(ellipse at 50% 70%, rgba(255,255,255,.08), transparent 70%)' }}>
              <svg viewBox="0 0 320 140" className="w-full">
                <ellipse cx="160" cy="124" rx="140" ry="8" fill="rgba(0,0,0,.6)" />
                <path d="M20 100 Q18 78 40 72 L90 62 L130 34 Q140 28 160 28 L230 30 Q250 32 262 46 L282 66 Q302 72 302 92 L302 104 Q302 110 294 110 L28 110 Q20 110 20 104Z" fill="#c9ced6" />
                <path d="M134 38 Q142 34 158 34 L226 36 Q242 38 252 50 L264 64 L110 64Z" fill="#14181f" />
                <path d="M190 36 L194 64" stroke="#c9ced6" strokeWidth="3" />
                <rect x="276" y="76" width="20" height="4" rx="2" fill="#e8f6ff" />
                <rect x="22" y="80" width="12" height="4" rx="2" fill="#ff5b5b" />
                <circle cx="78" cy="108" r="20" fill="#0b0c0e" /><circle cx="78" cy="108" r="11" fill="#2b2f36" />
                <circle cx="246" cy="108" r="20" fill="#0b0c0e" /><circle cx="246" cy="108" r="11" fill="#2b2f36" />
              </svg>
            </div>
            <div>
              <div className="text-[28px] font-semibold tracking-tight">{VEHICLE.name}</div>
              <div className="text-[13px] text-white/50 mb-5">Electric SUV · single PMSM · rear-drive</div>
              <div className="grid grid-cols-2 gap-y-3 gap-x-6 text-[13px]">
                <Spec k="Peak power" v={`${MOTOR.maxPowerKw} kW`} />
                <Spec k="Peak torque" v={`${MOTOR.maxTorqueNm} N·m`} />
                <Spec k="Battery" v={`${VEHICLE.batteryCapacityKwh} kWh`} />
                <Spec k="Curb mass" v={`${VEHICLE.curbMassKg} kg`} />
                <Spec k="Drag (Cd·A)" v={`${(VEHICLE.dragCoefficient * VEHICLE.frontalAreaM2).toFixed(2)} m²`} />
                <Spec k="Max motor speed" v={`${MOTOR.maxRpm.toLocaleString()} rpm`} />
              </div>
              <button className="btn btn-primary mt-7 w-full h-11" onClick={() => setPhase('running')}>Enter vehicle</button>
              <div className="text-[11px] text-white/35 mt-3 text-center">More vehicles can be added in later phases</div>
            </div>
          </div>
        </Glass>
      </motion.div>
    </div>
  )
}

function Spec({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <div className="eyebrow">{k}</div>
      <div className="num mt-0.5">{v}</div>
    </div>
  )
}
