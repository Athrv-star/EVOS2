/**
 * AI service: validation → inference → recommendation.
 *
 * Inference source, in order of preference:
 *   1. FastAPI backend (POST /api/predict) — Random Forest or Decision Tree.
 *   2. In-browser evaluation of the SAME trained Random Forest, exported to
 *      /model/rf_forest.json by training/train.py (static preview / offline).
 * Sensor failures are caught BEFORE inference by validation rules on the
 * readings, and reported as sensor faults — never as motor faults.
 * Evaluation metrics are loaded from the training output; they are never
 * computed or estimated in the UI.
 */
import { FEATURES, computeFeatures, type ModelSample } from './features'
import { Forest, type ForestJson } from './forest'

export const API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'
const STATIC_BASE = `${import.meta.env.BASE_URL}model/`

export type FaultClass = 'normal' | 'overheating' | 'excessive_vibration' | 'electrical_overload' | 'bearing_deterioration'
export type Condition = FaultClass | 'sensor_fault'
export type ModelName = 'random_forest' | 'decision_tree'
export type InferenceSource = 'backend' | 'browser'

export interface Prediction {
  t: number
  timestamp: string
  condition: Condition
  probabilities: Partial<Record<FaultClass, number>>
  model: ModelName
  modelId: string
  source: InferenceSource | 'validation'
  recommendation: string
  severity: string
  issues: string[]
  /** The feature vector the model received (absent for validation results). */
  features?: Record<string, number>
}

export interface ModelInfo {
  model_id: string
  algorithm: string
  comparison: string
  classes: FaultClass[]
  features: string[]
  trained_at: string
  training_data: string
  sklearn_version: string
}

export interface ClassMetrics {
  precision: number
  recall: number
  f1: number
  support: number
}
export interface ModelMetrics {
  accuracy: number
  precision_macro: number
  recall_macro: number
  f1_macro: number
  cv_accuracy_mean: number
  cv_accuracy_std: number
  per_class: Record<FaultClass, ClassMetrics>
  confusion_matrix: { labels: FaultClass[]; matrix: number[][] }
  feature_importance: Record<string, number>
}
export interface MetricsFile {
  dataset: {
    label: string
    samples: number
    runs: number
    train_samples: number
    test_samples: number
    train_runs: number
    test_runs: number
    split: string
    excluded: string
    class_counts: Record<FaultClass, number>
  }
  trained_at: string
  models: Record<ModelName, ModelMetrics>
}

export const FAULT_CLASSES: { id: FaultClass; label: string }[] = [
  { id: 'normal', label: 'Normal operation' },
  { id: 'overheating', label: 'Overheating' },
  { id: 'excessive_vibration', label: 'Excessive vibration' },
  { id: 'electrical_overload', label: 'Electrical overload' },
  { id: 'bearing_deterioration', label: 'Bearing deterioration' },
]
export const CONDITION_LABEL: Record<Condition, string> = {
  ...(Object.fromEntries(FAULT_CLASSES.map((c) => [c.id, c.label])) as Record<FaultClass, string>),
  sensor_fault: 'Sensor fault (not a motor fault)',
}

/** Mirrors backend/app/recommendations.py (used only for in-browser inference). */
const RECOMMENDATIONS: Record<Condition, string> = {
  normal: 'No action required. Continue routine monitoring.',
  overheating: 'Reduce load and allow the motor to cool. Inspect coolant flow, pump and heat exchanger; verify the winding temperature sensor.',
  excessive_vibration: 'Reduce speed. Check rotor balance, coupling alignment and motor mounts; schedule a vibration spectrum analysis.',
  electrical_overload: 'Reduce torque demand. Inspect inverter, phase connections and insulation resistance for imbalance or leakage.',
  bearing_deterioration: 'Plan a bearing inspection: check lubrication, play and noise. Replace bearings if wear is confirmed.',
  sensor_fault: 'Sensor reading invalid. Check sensor wiring, connector and supply before trusting this channel. Not a motor fault.',
}
export const SEVERITY: Record<Condition, string> = {
  normal: 'none',
  overheating: 'high',
  excessive_vibration: 'medium',
  electrical_overload: 'high',
  bearing_deterioration: 'medium',
  sensor_fault: 'medium',
}
function recommend(c: Condition, conf: number | null): string {
  let t = RECOMMENDATIONS[c]
  if (c !== 'normal' && conf !== null && conf < 0.5) t += ' (Low-confidence prediction — confirm with further readings.)'
  return t
}

const PLAUSIBLE: Record<string, [number, number]> = {
  current: [-600, 900],
  voltage: [250, 450],
  temperature: [-40, 250],
  vibration: [0, 50],
  rpm: [-100, 13000],
  operating_time: [0, 1e6],
}

/**
 * Sensor validation from the readings only (mirrors backend validate(), plus a
 * frozen-channel check that needs noise to be meaningful).
 */
export function validateWindow(w: ModelSample[], noiseOn: boolean): string[] {
  const issues: string[] = []
  const now = w[w.length - 1]
  for (const k of Object.keys(PLAUSIBLE) as (keyof typeof PLAUSIBLE)[]) {
    const v = now[k as keyof ModelSample] as number | null
    if (v === null || Number.isNaN(v)) {
      issues.push(`${k}: missing reading`)
      continue
    }
    const [lo, hi] = PLAUSIBLE[k]
    if (v < lo || v > hi) issues.push(`${k}: implausible value ${v.toFixed(1)}`)
  }
  if (w.length >= 2) {
    const a = w[w.length - 2]
    const dt = now.t - a.t
    if (dt > 0 && a.temperature !== null && now.temperature !== null && Math.abs(now.temperature - a.temperature) / dt > 8)
      issues.push('temperature: physically impossible rate of change')
  }
  // Frozen: a noisy channel that repeats the exact same value for ≥ 5 samples.
  if (noiseOn && w.length >= 5) {
    for (const k of ['current', 'voltage', 'temperature', 'vibration', 'rpm'] as const) {
      const last = w.slice(-5).map((x) => x[k])
      if (last.every((v) => v !== null && v === last[0])) issues.push(`${k}: reading frozen`)
    }
  }
  return issues
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------
let forest: Forest | null = null
let forestPromise: Promise<Forest> | null = null
function loadForest(): Promise<Forest> {
  if (forest) return Promise.resolve(forest)
  forestPromise ??= fetch(`${STATIC_BASE}rf_forest.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`Model file missing (HTTP ${r.status})`)
      return r.json() as Promise<ForestJson>
    })
    .then((j) => (forest = new Forest(j)))
  return forestPromise
}

export async function backendOnline(): Promise<boolean> {
  try {
    const r = await fetch(`${API_URL}/api/health`, { signal: AbortSignal.timeout(1200) })
    return r.ok
  } catch {
    return false
  }
}

export async function loadModelInfo(source: InferenceSource): Promise<{ info: ModelInfo; metrics: MetricsFile }> {
  const base = source === 'backend' ? `${API_URL}/api/model/` : STATIC_BASE
  const [info, metrics] = await Promise.all([
    fetch(source === 'backend' ? `${base}info` : `${base}model_info.json`).then((r) => r.json()),
    fetch(source === 'backend' ? `${base}metrics` : `${base}metrics.json`).then((r) => r.json()),
  ])
  return { info, metrics }
}

export async function runInference(
  window: ModelSample[],
  opts: { source: InferenceSource; model: ModelName; noiseOn: boolean; runId: string; modelId: string },
): Promise<Prediction> {
  const now = window[window.length - 1]
  const base = { t: now.t, timestamp: new Date().toISOString(), model: opts.model, modelId: opts.modelId }
  const issues = validateWindow(window, opts.noiseOn)
  if (issues.length) {
    return { ...base, condition: 'sensor_fault', probabilities: {}, source: 'validation', recommendation: recommend('sensor_fault', null), severity: SEVERITY.sensor_fault, issues }
  }
  if (opts.source === 'backend') {
    const r = await fetch(`${API_URL}/api/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ samples: window, model: opts.model, run_id: opts.runId }),
    })
    if (!r.ok) throw new Error(`Prediction failed: HTTP ${r.status}`)
    const p = await r.json()
    return {
      ...base,
      condition: p.condition,
      probabilities: p.probabilities,
      modelId: p.model_id,
      source: p.source === 'validation' ? 'validation' : 'backend',
      recommendation: p.recommendation,
      severity: p.severity,
      issues: p.validation_issues ?? [],
      features: p.features,
    }
  }
  const f = await loadForest()
  const clean = window.filter((s) => FEATURES.slice(0, 6).every((k) => s[k as keyof ModelSample] !== null))
  const feats = computeFeatures(clean)
  const proba = f.predictProba(f.features.map((k) => feats[k]))
  const probabilities = Object.fromEntries(f.classes.map((c, i) => [c, proba[i]])) as Record<FaultClass, number>
  let best = f.classes[0] as FaultClass
  f.classes.forEach((c, i) => {
    if (proba[i] > (probabilities[best] ?? 0)) best = c as FaultClass
  })
  return {
    ...base,
    model: 'random_forest',
    condition: best,
    probabilities,
    source: 'browser',
    recommendation: recommend(best, probabilities[best]),
    severity: SEVERITY[best],
    issues: [],
    features: feats,
  }
}

/** Fire-and-forget event logging to the backend (no-op when offline). */
export function logToBackend(path: string, body: unknown): void {
  fetch(`${API_URL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {})
}
