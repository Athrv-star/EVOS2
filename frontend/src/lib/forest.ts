/**
 * In-browser evaluation of the TRAINED Random Forest exported by
 * backend/training/train.py (same trees, same thresholds). Used only when the
 * FastAPI backend is unreachable (e.g. the static preview). Probabilities are
 * the mean of per-tree leaf class distributions — exactly sklearn's predict_proba.
 */
export interface ForestJson {
  classes: string[]
  features: string[]
  trees: { f: number[]; th: number[]; l: number[]; r: number[]; v: (number[] | null)[] }[]
}

export class Forest {
  constructor(private json: ForestJson) {}
  get classes() {
    return this.json.classes
  }
  get features() {
    return this.json.features
  }
  predictProba(x: number[]): number[] {
    const k = this.json.classes.length
    const acc = new Array<number>(k).fill(0)
    for (const tr of this.json.trees) {
      let n = 0
      while (tr.l[n] !== -1) n = x[tr.f[n]] <= tr.th[n] ? tr.l[n] : tr.r[n]
      const v = tr.v[n]!
      for (let i = 0; i < k; i++) acc[i] += v[i]
    }
    return acc.map((a) => a / this.json.trees.length)
  }
}
