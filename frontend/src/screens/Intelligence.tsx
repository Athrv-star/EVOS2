/**
 * INTELLIGENCE — AI predictive maintenance centre.
 *
 * Everything here comes from the trained models: live predictions from
 * inference, evaluation metrics from the training output file. Live class
 * probability and model accuracy are shown in separate panels and never mixed.
 */
import { useSim } from '../store/simStore'
import { EmptyState, Panel, Segmented, SimTag } from '../components/ui'
import { Icon } from '../components/icons'
import { CONDITION_LABEL, FAULT_CLASSES, API_URL, type FaultClass, type ModelName } from '../lib/ai'
import { SENSORS, fmt } from '../lib/sensorMeta'
import { SENSOR_IDS } from '../sim/sensors'
import { FAULT_LABEL } from '../components/charts'
import { isOpen } from '../lib/maintenance'
import { statusOf } from '../lib/sensorMeta'

export const CONDITION_COLOR: Record<string, string> = {
  normal: 'var(--c-ok)',
  overheating: 'var(--c-crit)',
  excessive_vibration: 'var(--c-warn)',
  electrical_overload: 'var(--c-crit)',
  bearing_deterioration: 'var(--c-warn)',
  sensor_fault: 'var(--c-text-2)',
}

export function Intelligence() {
  const frame = useSim((s) => s.frame)
  const ai = useSim((s) => s.ai)
  const preds = useSim((s) => s.predictions)
  const setModel = useSim((s) => s.setModel)
  const current = preds[preds.length - 1]
  const faults = useSim((s) => s.faults)
  const issues = useSim((s) => s.issues)
  const runId = useSim((s) => s.runId)
  const observed = frame ? SENSOR_IDS.filter((id) => statusOf(id, frame.sensors[id]) !== 'normal') : []
  const openIssues = issues.filter((i) => i.runId === runId && isOpen(i))
  const m = ai.metrics?.models[ai.model]
  const top = current ? Math.max(0, ...Object.values(current.probabilities).map((v) => v ?? 0)) : 0

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between">
        <div>
          <div className="eyebrow mb-1" style={{ color: 'var(--c-ai)' }}>Intelligence</div>
          <h1 className="text-[26px] font-semibold tracking-tight m-0">Predictive maintenance centre</h1>
        </div>
        <div className="flex items-center gap-2">
          <span className="glass-pill inline-flex items-center gap-2 px-3 h-7 text-[12px]">
            <span className="h-2 w-2 rounded-full" style={{ background: ai.status === 'ready' ? 'var(--c-ok)' : ai.status === 'error' ? 'var(--c-crit)' : 'var(--c-text-3)' }} />
            {ai.status === 'connecting'
              ? 'Loading model…'
              : ai.status === 'error'
                ? `Model unavailable: ${ai.error}`
                : ai.source === 'backend'
                  ? `FastAPI backend · ${API_URL}`
                  : 'In-browser inference (exported model)'}
          </span>
          <SimTag>Synthetic training data</SimTag>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Panel
          eyebrow="Live prediction"
          title="Predicted motor condition"
          className="col-span-2"
          right={
            <Segmented<ModelName>
              value={ai.source === 'backend' ? ai.model : 'random_forest'}
              onChange={(v) => ai.source === 'backend' && setModel(v)}
              options={[
                { value: 'random_forest', label: 'Random Forest' },
                { value: 'decision_tree', label: ai.source === 'backend' ? 'Decision Tree' : 'Decision Tree (backend only)' },
              ]}
            />
          }
        >
          {current ? (
            <div className="flex flex-col gap-4">
              <div className="flex items-baseline gap-4">
                <div className="text-[34px] font-semibold tracking-tight" style={{ color: CONDITION_COLOR[current.condition] }}>
                  {CONDITION_LABEL[current.condition]}
                </div>
                {current.source !== 'validation' && <div className="text-[13px] text-white/50">confidence <span className="num text-white/80">{(top * 100).toFixed(1)}%</span></div>}
              </div>
              {current.source === 'validation' ? (
                <div className="text-[13px] text-white/70 leading-relaxed">
                  Inference withheld: the input failed sensor validation ({current.issues.join('; ')}). The model is not asked to explain invalid readings, so this is reported as a sensor fault, not a motor fault.
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {FAULT_CLASSES.map((c) => {
                    const p = current.probabilities[c.id] ?? 0
                    return (
                      <div key={c.id} className="grid grid-cols-[180px_1fr_64px] items-center gap-3 text-[12.5px]">
                        <span className="text-white/70">{c.label}</span>
                        <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                          <div className="h-full rounded-full transition-all duration-500" style={{ width: `${p * 100}%`, background: 'var(--c-ai)' }} />
                        </div>
                        <span className="num text-right">{(p * 100).toFixed(1)}%</span>
                      </div>
                    )
                  })}
                </div>
              )}
              <div className="glass-pill !rounded-2xl px-4 py-3 text-[12.5px] leading-relaxed">
                <span className="eyebrow !text-[10px] mr-2" style={{ color: 'var(--c-ai)' }}>Recommendation</span>
                {current.recommendation}
              </div>
              <p className="text-[11px] text-white/40 m-0">
                Confidence is the model's class probability for this one reading — it is not model accuracy (see Evaluation metrics). Model {current.modelId} · t = {current.t.toFixed(0)} s · source: {current.source}.
              </p>
            </div>
          ) : (
            <EmptyState icon={<Icon.ai width={30} height={30} style={{ color: 'var(--c-ai)' }} />} title="Waiting for the first sample…" body="A prediction is made for every stored sensor sample using the last 90 s of readings." />
          )}
        </Panel>

        <Panel eyebrow="Model input" title="Latest sensor vector">
          <div className="flex flex-col divide-y divide-white/[.06]">
            {SENSOR_IDS.map((id) => (
              <div key={id} className="flex justify-between py-2 text-[13px]">
                <span className="text-white/60">{SENSORS[id].label}</span>
                <span className="num">
                  {fmt(frame?.sensors[id].value, id === 'opTime' ? 4 : SENSORS[id].decimals)} <span className="text-white/40">{SENSORS[id].unit}</span>
                </span>
              </div>
            ))}
          </div>
          {current?.features && (
            <div className="mt-3 pt-3 border-t border-white/[.06]">
              <div className="eyebrow mb-1.5">Rolling-window features used ({current.t.toFixed(0)} s)</div>
              {Object.entries(current.features)
                .filter(([k]) => k.includes('_') && !['operating_time'].includes(k))
                .map(([k, v]) => (
                  <div key={k} className="flex justify-between text-[12px] py-0.5">
                    <span className="text-white/55">{k}</span>
                    <span className="num">{v.toFixed(2)}</span>
                  </div>
                ))}
            </div>
          )}
          <p className="text-[11px] text-white/35 mt-2 mb-0">Prediction made {current ? new Date(current.timestamp).toLocaleTimeString() : '—'} (sim t = {current?.t.toFixed(0) ?? '—'} s).</p>
        </Panel>
      </div>

      <Panel eyebrow="Four separate things" title="Injected fault · observed abnormality · AI prediction · maintenance issue">
        <div className="grid grid-cols-4 gap-3 text-[12.5px]">
          <View title="Injected fault (truth)" color="var(--c-crit)" empty="None injected">
            {faults.map((f) => <div key={f.id}>{f.id} {FAULT_LABEL[f.type]} · {Math.round(f.severity * 100)}%</div>)}
          </View>
          <View title="Observed abnormality (limits)" color="var(--c-warn)" empty="All readings within limits">
            {observed.map((id) => <div key={id}>{SENSORS[id].label}: {frame?.sensors[id].health !== 'ok' ? `sensor ${frame?.sensors[id].health}` : statusOf(id, frame!.sensors[id])}</div>)}
          </View>
          <View title="AI prediction (model)" color="var(--c-ai)" empty="Waiting for first prediction">
            {current && <div>{CONDITION_LABEL[current.condition]}{current.source !== 'validation' ? ` · ${(top * 100).toFixed(0)} %` : ''}</div>}
          </View>
          <View title="Maintenance issues (open)" color="var(--c-normal)" empty="No open issues">
            {openIssues.map((i) => <div key={i.id}>{i.id} {i.title}</div>)}
          </View>
        </div>
        <p className="text-[11px] text-white/40 mt-3 mb-0">These are deliberately independent. The model is never told what was injected; if it misses an injected fault, that is shown as it is.</p>
      </Panel>

      {ai.metrics && m && (
        <>
          <div className="grid grid-cols-3 gap-3">
            <Panel eyebrow="Evaluation metrics · held-out test set" title={ai.model === 'random_forest' ? 'Random Forest' : 'Decision Tree'} className="col-span-2">
              <div className="grid grid-cols-5 gap-3 mb-4">
                <Metric label="Accuracy" v={m.accuracy} />
                <Metric label="Precision (macro)" v={m.precision_macro} />
                <Metric label="Recall (macro)" v={m.recall_macro} />
                <Metric label="F1 (macro)" v={m.f1_macro} />
                <div>
                  <div className="eyebrow mb-1">5-fold CV acc.</div>
                  <div className="num text-[20px] font-semibold">
                    {(m.cv_accuracy_mean * 100).toFixed(1)}%<span className="text-[12px] text-white/45"> ±{(m.cv_accuracy_std * 100).toFixed(1)}</span>
                  </div>
                </div>
              </div>
              <Confusion labels={m.confusion_matrix.labels} matrix={m.confusion_matrix.matrix} />
            </Panel>
            <Panel eyebrow="Per-class" title="Precision / recall / F1">
              <div className="grid grid-cols-[1fr_48px_48px_48px] gap-y-2 text-[12px]">
                <span className="eyebrow">Class</span>
                <span className="eyebrow text-right">P</span>
                <span className="eyebrow text-right">R</span>
                <span className="eyebrow text-right">F1</span>
                {FAULT_CLASSES.map((c) => {
                  const pc = m.per_class[c.id]
                  return (
                    <div key={c.id} className="contents">
                      <span className="text-white/70">{c.label}</span>
                      <span className="num text-right">{pc.precision.toFixed(2)}</span>
                      <span className="num text-right">{pc.recall.toFixed(2)}</span>
                      <span className="num text-right" style={{ color: pc.f1 < 0.7 ? 'var(--c-warn)' : undefined }}>{pc.f1.toFixed(2)}</span>
                    </div>
                  )
                })}
              </div>
              <div className="eyebrow mt-5 mb-2">Feature importance</div>
              <div className="flex flex-col gap-1.5">
                {Object.entries(m.feature_importance)
                  .sort((a, b) => b[1] - a[1])
                  .slice(0, 6)
                  .map(([k, v]) => (
                    <div key={k} className="grid grid-cols-[1fr_80px_40px] items-center gap-2 text-[11.5px]">
                      <span className="text-white/60 truncate">{k}</span>
                      <div className="h-1 rounded-full bg-white/10"><div className="h-full rounded-full" style={{ width: `${(v / 0.25) * 100}%`, maxWidth: '100%', background: 'var(--c-ai)' }} /></div>
                      <span className="num text-right text-white/50">{(v * 100).toFixed(0)}%</span>
                    </div>
                  ))}
              </div>
            </Panel>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Panel eyebrow="Model information" title="Active model">
              <div className="flex flex-col gap-2 text-[13px]">
                <Row k="Primary" v={ai.info?.algorithm ?? '—'} />
                <Row k="Comparison" v={ai.info?.comparison ?? '—'} />
                <Row k="Model ID" v={ai.info?.model_id ?? '—'} />
                <Row k="Trained" v={ai.info?.trained_at.replace('T', ' ').replace('+00:00', ' UTC') ?? '—'} />
                <Row k="scikit-learn" v={ai.info?.sklearn_version ?? '—'} />
                <Row k="Classes" v={`${ai.info?.classes.length ?? 0} (all five project categories)`} />
              </div>
            </Panel>
            <Panel eyebrow="Dataset" title="Training data">
              <div className="flex flex-col gap-2 text-[13px]">
                <Row k="Source" v={ai.metrics.dataset.label} />
                <Row k="Samples" v={`${ai.metrics.dataset.samples.toLocaleString()} from ${ai.metrics.dataset.runs} simulated runs`} />
                <Row k="Train / test" v={`${ai.metrics.dataset.train_samples.toLocaleString()} / ${ai.metrics.dataset.test_samples.toLocaleString()} (${ai.metrics.dataset.train_runs} / ${ai.metrics.dataset.test_runs} runs)`} />
                <Row k="Split" v="By run — no drive appears in both sets" />
                <Row k="Excluded" v={ai.metrics.dataset.excluded} />
              </div>
              <p className="text-[11px] text-white/35 mt-3 mb-0">No real-world validation: all data comes from the EVOS motor digital twin.</p>
            </Panel>
          </div>
        </>
      )}
    </div>
  )
}

function Metric({ label, v }: { label: string; v: number }) {
  return (
    <div>
      <div className="eyebrow mb-1">{label}</div>
      <div className="num text-[20px] font-semibold">{(v * 100).toFixed(1)}%</div>
    </div>
  )
}

const SHORT: Record<FaultClass, string> = {
  normal: 'Normal',
  overheating: 'Overheat',
  excessive_vibration: 'Vibration',
  electrical_overload: 'Overload',
  bearing_deterioration: 'Bearing',
}

function Confusion({ labels, matrix }: { labels: FaultClass[]; matrix: number[][] }) {
  return (
    <div>
      <div className="eyebrow mb-2">Confusion matrix (rows = true, columns = predicted)</div>
      <div className="grid gap-1 text-[11.5px]" style={{ gridTemplateColumns: `90px repeat(${labels.length}, 1fr)` }}>
        <span />
        {labels.map((l) => (
          <span key={l} className="text-center text-white/45">{SHORT[l]}</span>
        ))}
        {matrix.map((row, i) => {
          const total = row.reduce((a, b) => a + b, 0) || 1
          return (
            <div key={i} className="contents">
              <span className="text-white/60 self-center">{SHORT[labels[i]]}</span>
              {row.map((v, j) => {
                const f = v / total
                return (
                  <span
                    key={j}
                    className="num text-center rounded-md py-1.5"
                    title={`${v} samples (${(f * 100).toFixed(1)}% of true ${labels[i]})`}
                    style={{ background: i === j ? `rgba(95,214,138,${0.1 + f * 0.55})` : `rgba(255,93,93,${f * 0.8})` }}
                  >
                    {v.toLocaleString()}
                  </span>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-white/50 shrink-0">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  )
}

function View({ title, color, empty, children }: { title: string; color: string; empty: string; children: React.ReactNode }) {
  const has = Array.isArray(children) ? children.length > 0 : !!children
  return (
    <div className="rounded-xl px-3 py-2.5" style={{ background: 'rgba(255,255,255,.035)', boxShadow: `inset 3px 0 0 ${color}` }}>
      <div className="eyebrow mb-1.5" style={{ color }}>{title}</div>
      {has ? children : <div className="text-white/40">{empty}</div>}
    </div>
  )
}
