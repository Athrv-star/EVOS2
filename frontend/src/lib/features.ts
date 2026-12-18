/**
 * TypeScript port of backend/app/features.py — must stay numerically
 * identical (verified by features.test.ts against vectors from training).
 */
export const RAW = ['current', 'voltage', 'temperature', 'vibration', 'rpm', 'operating_time'] as const
export const DERIVED = ['current_rms_90s', 'temp_rate_30s', 'vib_mean_30s', 'vib_std_30s', 'rpm_mean_30s', 'vib_rpm_slope_60s'] as const
export const FEATURES = [...RAW, ...DERIVED]
export type RawKey = (typeof RAW)[number]
export type ModelSample = { t: number } & Record<RawKey, number | null>

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0)
const std = (v: number[]) => {
  if (v.length < 2) return 0
  const m = mean(v)
  return Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / v.length)
}
function slope(xs: number[], ys: number[], minVar: number): number {
  const n = xs.length
  if (n < 3) return 0
  const mx = mean(xs)
  const my = mean(ys)
  let vx = 0
  let cov = 0
  for (let i = 0; i < n; i++) {
    vx += (xs[i] - mx) ** 2
    cov += (xs[i] - mx) * (ys[i] - my)
  }
  vx /= n
  cov /= n
  return vx < minVar ? 0 : cov / vx
}

export function computeFeatures(history: ModelSample[]): Record<string, number> {
  const now = history[history.length - 1]
  const t = now.t
  const win = (s: number) => history.filter((x) => t - s < x.t && x.t <= t)
  const vals = (w: ModelSample[], k: RawKey) => w.map((x) => x[k]).filter((v): v is number => v !== null)
  const w30 = win(30)
  const w60 = win(60)
  const w90 = win(90)
  const f: Record<string, number> = {}
  for (const k of RAW) f[k] = now[k] as number

  const cur = vals(w90, 'current')
  f.current_rms_90s = cur.length ? Math.sqrt(mean(cur.map((c) => c * c))) : Math.abs(f.current)
  const tp = w30.filter((x) => x.temperature !== null)
  f.temp_rate_30s = slope(tp.map((x) => x.t), tp.map((x) => x.temperature as number), 1.0) * 60
  const vib = vals(w30, 'vibration')
  f.vib_mean_30s = vib.length ? mean(vib) : f.vibration
  f.vib_std_30s = std(vib)
  const rpm = vals(w30, 'rpm')
  f.rpm_mean_30s = rpm.length ? mean(rpm) : f.rpm
  const pairs = w60.filter((x) => x.rpm !== null && x.vibration !== null)
  f.vib_rpm_slope_60s = slope(pairs.map((x) => (x.rpm as number) / 1000), pairs.map((x) => x.vibration as number), 0.09)
  return f
}
