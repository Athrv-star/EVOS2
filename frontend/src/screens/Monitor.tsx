/** MONITOR — the six original project parameters plus analytical windows. */
import { useSim } from '../store/simStore'
import { Panel, SensorTile, Stat, StatusPill, SimTag } from '../components/ui'
import { BANDS, FAULT_LABEL, TimeChart, faultMarkers } from '../components/charts'
import { SENSOR_IDS } from '../sim/sensors'
import { fmt, statusOf } from '../lib/sensorMeta'

export function Monitor() {
  const frame = useSim((s) => s.frame)
  const history = useSim((s) => s.history)
  const faultLog = useSim((s) => s.faultLog)
  if (!frame) return null
  const mk = (id: Parameters<typeof faultMarkers>[2]) => faultMarkers(faultLog, frame.t, id)
  const noteFor = (id: string) => {
    const ms = faultMarkers(faultLog, frame.t, id as never).filter((m) => m.x2 >= frame.t - 1)
    const recs = faultLog.filter((f) => ms.some((m) => m.label.startsWith(f.id)) && f.recovery.status !== 'recovered' && f.recovery.status !== 'repaired')
    return recs.length ? recs.map((f) => `${FAULT_LABEL[f.type]} ${f.recovery.status === 'active' ? 'active' : f.recovery.status.replace('-', ' ')}`).join(' · ') : undefined
  }
  const s = frame.sensors
  const recent = history.slice(-180)
  const temps = recent.map((h) => h.temperature).filter((x): x is number => x !== null)
  const dTdt = temps.length > 20 ? ((temps[temps.length - 1] - temps[temps.length - 21]) / 20) * 60 : 0 // °C/min
  const vibs = recent.map((h) => h.vibration).filter((x): x is number => x !== null)
  const vibMean = vibs.length ? vibs.reduce((a, b) => a + b, 0) / vibs.length : 0

  return (
    <div className="flex flex-col gap-4">
      <Header />
      <div className="grid grid-cols-3 gap-3">
        {SENSOR_IDS.map((id) => (
          <SensorTile key={id} id={id} reading={s[id]} history={history} note={noteFor(id)} />
        ))}
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Panel eyebrow="Thermal analysis" title="Winding temperature" right={<StatusPill status={statusOf('temperature', s.temperature)} />}>
          <div className="grid grid-cols-3 gap-3 mb-3">
            <Stat label="Now" value={fmt(s.temperature.value, 1)} unit="°C" />
            <Stat label="Trend" value={`${dTdt >= 0 ? '+' : ''}${fmt(dTdt, 1)}`} unit="°C/min" />
            <Stat label="Thermal stress" value={fmt(Math.max(((s.temperature.value ?? 40) - 40) / 100, 0) * 100)} unit="%" />
          </div>
          <TimeChart data={recent} series={[{ key: 'temperature', name: 'Temperature', color: 'var(--c-warn)', unit: '°C' }]} bands={BANDS.temperature} markers={mk('temperature')} />
        </Panel>

        <Panel eyebrow="Electrical analysis" title="Current, voltage & power" right={<StatusPill status={statusOf('current', s.current)} />}>
          <div className="grid grid-cols-3 gap-3 mb-3">
            <Stat label="Current" value={fmt(s.current.value)} unit="A" color="var(--c-electric)" />
            <Stat label="Voltage" value={fmt(s.voltage.value)} unit="V" />
            <Stat label="Power" value={fmt(frame.vehicle.elecPowerKw, 1)} unit="kW" />
          </div>
          <TimeChart data={recent} series={[{ key: 'current', name: 'Current', color: 'var(--c-electric)', unit: 'A' }, { key: 'powerKw', name: 'Power', color: 'var(--c-normal)', unit: 'kW' }]} markers={mk('current')} />
        </Panel>

        <Panel eyebrow="Vibration analysis" title="Vibration (ISO 10816 bands)" right={<StatusPill status={statusOf('vibration', s.vibration)} />}>
          <div className="grid grid-cols-3 gap-3 mb-3">
            <Stat label="RMS now" value={fmt(s.vibration.value, 2)} unit="mm/s" />
            <Stat label="3-min mean" value={fmt(vibMean, 2)} unit="mm/s" />
            <Stat label="Bearing damage" value={`${Math.round(frame.motor.bearingDamage * 100)} %`} color={frame.motor.bearingDamage > 0.05 ? 'var(--c-warn)' : 'var(--c-ok)'} />
          </div>
          <TimeChart data={recent} series={[{ key: 'vibration', name: 'Vibration', color: 'var(--c-normal)', unit: 'mm/s' }]} bands={BANDS.vibration} markers={mk('vibration')} />
        </Panel>
      </div>
      <p className="text-[11px] text-white/35">
        Shaded columns mark injected faults. Bearing damage is the simulated defect state (it persists until a maintenance repair). Fault classification comes from the ML model (Intelligence).
      </p>
    </div>
  )
}

function Header() {
  return (
    <div className="flex items-end justify-between">
      <div>
        <div className="eyebrow mb-1">Monitor</div>
        <h1 className="text-[26px] font-semibold tracking-tight m-0">Live motor telemetry</h1>
      </div>
      <SimTag>Virtual sensors · simulated</SimTag>
    </div>
  )
}
