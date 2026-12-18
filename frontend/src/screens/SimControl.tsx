/** SIMULATION CONTROL CENTRE — experiment configuration (§13). */
import { useSim } from '../store/simStore'
import { Panel, Segmented, SimTag } from '../components/ui'
import { Icon } from '../components/icons'
import { LOAD, MODE, TERRAIN, VEHICLE, WEATHER } from '../sim/params'
import type { DrivingMode, MotorConditionSetting, Terrain, VehicleLoad, Weather } from '../types/telemetry'

export function SimControl() {
  const config = useSim((s) => s.config)
  const update = useSim((s) => s.updateConfig)
  const reset = useSim((s) => s.resetSimulation)
  const setScreen = useSim((s) => s.setScreen)
  const runId = useSim((s) => s.runId)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between">
        <div>
          <div className="eyebrow mb-1">Control</div>
          <h1 className="text-[26px] font-semibold tracking-tight m-0">Simulation control centre</h1>
        </div>
        <div className="flex items-center gap-2">
          <SimTag>{runId}</SimTag>
          <button className="btn btn-danger" onClick={reset}><Icon.reset width={15} height={15} />Reset entire simulation</button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Panel eyebrow="Vehicle" title="Load & driving mode">
          <Row label="Vehicle load" hint={`Adds ${LOAD[config.load].extraMassKg} kg → ${VEHICLE.curbMassKg + LOAD[config.load].extraMassKg} kg total`}>
            <Segmented<VehicleLoad> value={config.load} onChange={(load) => update({ load })} options={(Object.keys(LOAD) as VehicleLoad[]).map((k) => ({ value: k, label: LOAD[k].label }))} />
          </Row>
          <Row label="Driving mode" hint={`Torque ${Math.round(MODE[config.mode].torqueScale * 100)}% · power ${Math.round(MODE[config.mode].powerScale * 100)}% of motor peak`}>
            <Segmented<DrivingMode> value={config.mode} onChange={(mode) => update({ mode })} options={(Object.keys(MODE) as DrivingMode[]).map((k) => ({ value: k, label: MODE[k].label }))} />
          </Row>
          <Row label="Driver" hint={config.autopilot ? 'Scripted, repeatable drive cycle' : 'Keyboard: W throttle, S brake'}>
            <Segmented value={config.autopilot ? 'auto' : 'manual'} onChange={(v) => update({ autopilot: v === 'auto' })} options={[{ value: 'auto', label: 'Autopilot cycle' }, { value: 'manual', label: 'Manual' }]} />
          </Row>
        </Panel>

        <Panel eyebrow="Environment" title="Terrain & weather">
          <Row label="Terrain" hint={`Takes you to that zone · Crr ${TERRAIN[config.terrain].rollingResistance} · μ ${TERRAIN[config.terrain].tyreFriction} · grades up to ${TERRAIN[config.terrain].gradeAmplitudePct}%`}>
            <Segmented<Terrain> value={config.terrain} onChange={(terrain) => update({ terrain })} options={(Object.keys(TERRAIN) as Terrain[]).map((k) => ({ value: k, label: TERRAIN[k].label }))} />
          </Row>
          <Row label="Weather" hint={`Ambient ${WEATHER[config.weather].ambientC} °C · grip ×${WEATHER[config.weather].frictionScale} · cooling ×${WEATHER[config.weather].coolingScale}`}>
            <Segmented<Weather> value={config.weather} onChange={(weather) => update({ weather })} options={(Object.keys(WEATHER) as Weather[]).map((k) => ({ value: k, label: WEATHER[k].label }))} />
          </Row>
        </Panel>

        <Panel eyebrow="Motor" title="Motor condition">
          <Row label="Condition" hint="Degraded: +15 % copper loss, +20 % thermal resistance, 1.8× baseline vibration">
            <Segmented<MotorConditionSetting>
              value={config.motorCondition}
              onChange={(motorCondition) => {
                if (motorCondition === 'fault') setScreen('lab')
                else update({ motorCondition })
              }}
              options={[{ value: 'healthy', label: 'Healthy' }, { value: 'degraded', label: 'Degraded' }, { value: 'fault', label: 'Fault injection →' }]}
            />
          </Row>
        </Panel>

        <Panel eyebrow="Sensors & reproducibility" title="Sampling and noise">
          <Row label="Sampling interval" hint="How often a sample is stored in history">
            <Segmented value={String(config.samplingIntervalS)} onChange={(v) => update({ samplingIntervalS: +v })} options={['0.5', '1', '2', '5'].map((v) => ({ value: v, label: `${v} s` }))} />
          </Row>
          <Row label="Sensor noise" hint="Gaussian, automotive-grade σ (see TECHNICAL_ASSUMPTIONS.md)">
            <Segmented value={config.sensorNoise ? 'on' : 'off'} onChange={(v) => update({ sensorNoise: v === 'on' })} options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
          </Row>
          <Row label="Random seed" hint="Same seed + same configuration + autopilot = identical run. Applied on reset.">
            <input
              type="number"
              value={config.seed}
              onChange={(e) => update({ seed: Math.max(0, Math.floor(+e.target.value || 0)) })}
              className="w-28 h-8 px-3 rounded-full bg-white/5 border border-white/15 text-[13px] num outline-none"
            />
          </Row>
        </Panel>
      </div>
      <p className="text-[11px] text-white/35 m-0">Configuration changes are applied live and logged with the run; they are exported alongside the sensor data from Diagnostics.</p>
    </div>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 border-b border-white/[.06] last:border-0">
      <div className="min-w-0">
        <div className="text-[13px] font-medium">{label}</div>
        {hint && <div className="text-[11.5px] text-white/45 mt-0.5">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}
