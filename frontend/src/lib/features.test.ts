import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FEATURES, computeFeatures, type ModelSample } from './features'
import { Forest, type ForestJson } from './forest'

const parity = JSON.parse(readFileSync(new URL('../../public/model/parity.json', import.meta.url), 'utf8')) as {
  windows: { window: ModelSample[]; features: Record<string, number> }[]
  proba: number[][]
  classes: string[]
}
const forest = new Forest(JSON.parse(readFileSync(new URL('../../public/model/rf_forest.json', import.meta.url), 'utf8')) as ForestJson)

describe('Python ↔ TypeScript parity', () => {
  it('feature engineering matches backend/app/features.py', () => {
    for (const w of parity.windows) {
      const f = computeFeatures(w.window)
      for (const k of FEATURES) expect(f[k]).toBeCloseTo(w.features[k], 6)
    }
  })
  it('exported forest reproduces sklearn predict_proba', () => {
    expect(forest.classes).toEqual(parity.classes)
    parity.windows.forEach((w, i) => {
      const x = FEATURES.map((k) => w.features[k])
      const p = forest.predictProba(x)
      p.forEach((v, j) => expect(v).toBeCloseTo(parity.proba[i][j], 3))
    })
  })
})
