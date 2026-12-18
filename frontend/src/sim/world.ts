/**
 * The EVOS open world, defined analytically.
 *
 * One deterministic height function h(x, z) is the single source of truth
 * for BOTH the rendered terrain mesh and the vehicle physics (road gradient,
 * body pitch). This guarantees that what you see is what the motor feels.
 *
 * Coordinates: metres, x = east, z = south (Three.js convention), y = up.
 */
import { makeRng } from './sensors'
import type { Terrain } from '../types/telemetry'

export type Vec2 = [number, number]

export interface Zone {
  terrain: Terrain
  label: string
  center: Vec2
  /** Characteristic radius (m) used for zone membership. */
  radius: number
  /** Closed autopilot loop (waypoints). */
  route: Vec2[]
  /** Paved (true) or dirt track (false) — affects road rendering only. */
  paved: boolean
  laneWidth: number
}

export const WORLD_HALF = 1500

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1)
  return t * t * (3 - 2 * t)
}
const dist = (x: number, z: number, c: Vec2) => Math.hypot(x - c[0], z - c[1])

function circleRoute(c: Vec2, r: number, n = 96, wobble = 0): Vec2[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2
    const rr = r + wobble * Math.sin(3 * a)
    return [c[0] + rr * Math.cos(a), c[1] + rr * Math.sin(a)] as Vec2
  })
}

function rectRoute(cx: number, cz: number, hw: number, hh: number, step = 10): Vec2[] {
  const pts: Vec2[] = []
  for (let x = -hw; x < hw; x += step) pts.push([cx + x, cz - hh])
  for (let z = -hh; z < hh; z += step) pts.push([cx + hw, cz + z])
  for (let x = hw; x > -hw; x -= step) pts.push([cx + x, cz + hh])
  for (let z = hh; z > -hh; z -= step) pts.push([cx - hw, cz + z])
  return pts
}

function ovalRoute(c: Vec2, halfLen: number, r: number): Vec2[] {
  const pts: Vec2[] = []
  for (let x = -halfLen; x < halfLen; x += 20) pts.push([c[0] + x, c[1] - r])
  for (let i = 0; i <= 24; i++) {
    const a = -Math.PI / 2 + (i / 24) * Math.PI
    pts.push([c[0] + halfLen + r * Math.cos(a), c[1] + r * Math.sin(a)])
  }
  for (let x = halfLen; x > -halfLen; x -= 20) pts.push([c[0] + x, c[1] + r])
  for (let i = 0; i <= 24; i++) {
    const a = Math.PI / 2 + (i / 24) * Math.PI
    pts.push([c[0] - halfLen + r * Math.cos(a), c[1] + r * Math.sin(a)])
  }
  return pts
}

// ---------------------------------------------------------------------------
// Zones
// ---------------------------------------------------------------------------
const MOUNTAIN_C: Vec2 = [0, -1000]
const MOUNTAIN_R = 320

/** Remove consecutive near-duplicate waypoints (e.g. where straights meet arcs). */
function dedupe(r: Vec2[]): Vec2[] {
  return r.filter((p, i) => {
    const q = r[(i + 1) % r.length]
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1
  })
}

const RAW_ZONES: Record<Terrain, Zone> = {
  city: { terrain: 'city', label: 'City', center: [0, 0], radius: 260, route: rectRoute(0, 0, 160, 160), paved: true, laneWidth: 14 },
  highway: { terrain: 'highway', label: 'Highway', center: [900, 0], radius: 560, route: ovalRoute([900, 0], 380, 125), paved: true, laneWidth: 18 },
  mountain: { terrain: 'mountain', label: 'Mountain', center: MOUNTAIN_C, radius: 460, route: circleRoute(MOUNTAIN_C, MOUNTAIN_R, 140), paved: true, laneWidth: 11 },
  gravel: { terrain: 'gravel', label: 'Gravel', center: [-850, -330], radius: 260, route: circleRoute([-850, -330], 170, 72, 25), paved: false, laneWidth: 9 },
  sand: { terrain: 'sand', label: 'Sand', center: [-860, 380], radius: 260, route: circleRoute([-860, 380], 160, 72, 20), paved: false, laneWidth: 10 },
  mud: { terrain: 'mud', label: 'Mud', center: [-200, 900], radius: 240, route: circleRoute([-200, 900], 140, 64, 18), paved: false, laneWidth: 9 },
}
export const ZONES = Object.fromEntries(
  Object.entries(RAW_ZONES).map(([k, z]) => [k, { ...z, route: dedupe(z.route) }]),
) as Record<Terrain, Zone>
export const ZONE_LIST = Object.values(ZONES)

/** Zone the point belongs to (nearest by radius-normalised distance). */
export function zoneAt(x: number, z: number): Zone {
  let best = ZONES.city
  let bestD = Infinity
  for (const zn of ZONE_LIST) {
    const d =
      zn.terrain === 'city'
        ? Math.max(Math.abs(x - zn.center[0]), Math.abs(z - zn.center[1])) / zn.radius
        : dist(x, z, zn.center) / zn.radius
    if (d < bestD) {
      bestD = d
      best = zn
    }
  }
  return best
}

/** Straight connector roads from the city ring to each zone's loop. */
export const CONNECTORS: { from: Vec2; to: Vec2; paved: boolean }[] = ZONE_LIST.filter((z) => z.terrain !== 'city').map((zn) => {
  const [cx, cz] = zn.center
  const d = Math.hypot(cx, cz)
  const ux = cx / d
  const uz = cz / d
  // Start on the city ring road, end on the nearest route point.
  const from: Vec2 = [Math.abs(ux) > Math.abs(uz) ? Math.sign(ux) * 160 : 0, Math.abs(ux) > Math.abs(uz) ? 0 : Math.sign(uz) * 160]
  let to = zn.route[0]
  let bd = Infinity
  for (const p of zn.route) {
    const dd = Math.hypot(p[0] - from[0], p[1] - from[1])
    if (dd < bd) {
      bd = dd
      to = p
    }
  }
  return { from, to, paved: zn.paved }
})

// ---------------------------------------------------------------------------
// Height field h(x, z)
// ---------------------------------------------------------------------------
/**
 * Terrain elevation in metres. Composed of masked contributions so each zone
 * has its own character while the whole world stays continuous.
 */
export function heightAt(x: number, z: number): number {
  // City: flat.
  const cityD = Math.max(Math.abs(x), Math.abs(z))
  const notCity = smoothstep(230, 330, cityD)

  // Gentle rolling countryside everywhere outside the city.
  let h = notCity * (3 * Math.sin(x / 150) * Math.cos(z / 130) + 2 * Math.sin((x + z) / 260))

  // Highway: long, gentle undulation (≤ ~3 % grade).
  const hw = ZONES.highway
  const hwMask = 1 - smoothstep(560, 760, Math.max(Math.abs(x - hw.center[0]) * 1.1, Math.abs(z - hw.center[1]) * 2.4))
  h += hwMask * 7 * Math.sin((x - 400) / 210)

  // Mountain: road elevation profile around the loop + ridges away from the road.
  const mD = dist(x, z, MOUNTAIN_C)
  // Mask ends ~720 m from the centre so nothing reaches the city (≈ 750 m away).
  const mMask = 1 - smoothstep(520, 725, mD)
  if (mMask > 0) {
    const th = Math.atan2(z - MOUNTAIN_C[1], x - MOUNTAIN_C[0])
    // Road elevation around the loop: max grade ≈ (2·10 + 3·4) / 320 ≈ 10 %.
    // Angular terms fade out near the centre, where θ is singular.
    const ang = smoothstep(40, 220, mD)
    const roadProfile = 28 + ang * (10 * Math.sin(2 * th) + 4 * Math.sin(3 * th + 1))
    const off = Math.max(Math.abs(mD - MOUNTAIN_R) - 22, 0)
    // Carve a pass where the connector road leaves towards the city (x ≈ 0, north side).
    const pass = 1 - Math.exp(-((x / 100) ** 2)) * smoothstep(MOUNTAIN_C[1] + 240, MOUNTAIN_C[1] + 330, z)
    const ridge = 0.075 * Math.pow(Math.min(off, 190), 1.32) * pass * (0.75 + 0.25 * ang * Math.sin(th * 5 + mD / 60))
    h += mMask * (roadProfile + ridge)
  }

  // Off-road zones: bumps (gravel, mud) and dunes (sand).
  const g = ZONES.gravel
  const gMask = 1 - smoothstep(g.radius - 40, g.radius + 60, dist(x, z, g.center))
  h += gMask * (1.6 * Math.sin(x / 17) * Math.cos(z / 21) + 0.7 * Math.sin(x / 7.3 + z / 9.1))

  const s = ZONES.sand
  const sMask = 1 - smoothstep(s.radius - 40, s.radius + 60, dist(x, z, s.center))
  h += sMask * (4.5 * Math.sin(x / 38 + Math.sin(z / 50)) * Math.cos(z / 45) + 1.2 * Math.sin(x / 13))

  const m = ZONES.mud
  const mudMask = 1 - smoothstep(m.radius - 40, m.radius + 60, dist(x, z, m.center))
  h += mudMask * (-2 + 1.0 * Math.sin(x / 11) * Math.sin(z / 13) + 0.5 * Math.sin(x / 4.7 + z / 5.3))

  return h
}

/** Slope (rise/run) along a horizontal direction at (x, z). Central difference over ±1.5 m. */
export function slopeAlong(x: number, z: number, dx: number, dz: number): number {
  const e = 1.5
  return (heightAt(x + dx * e, z + dz * e) - heightAt(x - dx * e, z - dz * e)) / (2 * e)
}

// ---------------------------------------------------------------------------
// City buildings (deterministic) — used for rendering AND collisions
// ---------------------------------------------------------------------------
export interface Building {
  x: number
  z: number
  w: number
  d: number
  h: number
  shade: number
}

export const CITY_ROADS = [-240, -160, -80, 0, 80, 160, 240]
export const CITY_ROAD_W = 14

export const BUILDINGS: Building[] = (() => {
  const rng = makeRng(1234)
  const out: Building[] = []
  for (let i = 0; i < CITY_ROADS.length - 1; i++) {
    for (let j = 0; j < CITY_ROADS.length - 1; j++) {
      const x0 = CITY_ROADS[i] + CITY_ROAD_W / 2 + 4
      const x1 = CITY_ROADS[i + 1] - CITY_ROAD_W / 2 - 4
      const z0 = CITY_ROADS[j] + CITY_ROAD_W / 2 + 4
      const z1 = CITY_ROADS[j + 1] - CITY_ROAD_W / 2 - 4
      const cx = (x0 + x1) / 2
      const cz = (z0 + z1) / 2
      const central = Math.max(Math.abs(cx), Math.abs(cz)) < 130
      const half = (x1 - x0) / 2
      // 2×2 buildings per block.
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const w = half - 3 - rng() * 6
          const d = half - 3 - rng() * 6
          out.push({
            x: cx + (sx * half) / 2,
            z: cz + (sz * half) / 2,
            w,
            d,
            h: (central ? 30 : 12) + rng() * (central ? 90 : 30),
            shade: 0.35 + rng() * 0.25,
          })
        }
      }
    }
  }
  return out
})()

/** True when a circle of radius r at (x, z) overlaps any building footprint. */
export function hitsBuilding(x: number, z: number, r: number): boolean {
  if (Math.abs(x) > 270 || Math.abs(z) > 270) return false
  for (const b of BUILDINGS) {
    if (Math.abs(x - b.x) < b.w / 2 + r && Math.abs(z - b.z) < b.d / 2 + r) return true
  }
  return false
}
