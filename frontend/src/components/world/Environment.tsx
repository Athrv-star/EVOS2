/**
 * Static world geometry: terrain, roads, city, street lights, trees.
 * Everything is generated from src/sim/world.ts — the same functions the
 * physics uses — so the car always sits exactly on the rendered surface.
 */
import { useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { BUILDINGS, CITY_ROADS, CITY_ROAD_W, CONNECTORS, WORLD_HALF, ZONE_LIST, heightAt, zoneAt, type Vec2 } from '../../sim/world'
import { makeRng } from '../../sim/sensors'
import { asphaltTexture, dirtTexture, facadeTexture } from './textures'

// ---------------------------------------------------------------------------
// Terrain
// ---------------------------------------------------------------------------
const ZONE_COLOR: Record<string, THREE.Color> = {
  city: new THREE.Color('#3b3d40'),
  highway: new THREE.Color('#4d6b3a'),
  mountain: new THREE.Color('#47613a'),
  gravel: new THREE.Color('#857a66'),
  sand: new THREE.Color('#d1b27a'),
  mud: new THREE.Color('#5a4630'),
}
const ROCK = new THREE.Color('#6d6a66')
const SNOW = new THREE.Color('#eef1f4')
const GRASS = new THREE.Color('#567a3e')

export function Terrain() {
  const geom = useMemo(() => {
    const size = WORLD_HALF * 2 + 200
    const seg = 300
    const g = new THREE.PlaneGeometry(size, size, seg, seg)
    g.rotateX(-Math.PI / 2)
    const pos = g.attributes.position as THREE.BufferAttribute
    const colors = new Float32Array(pos.count * 3)
    const c = new THREE.Color()
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      const h = heightAt(x, z)
      pos.setY(i, h)
      const zone = zoneAt(x, z)
      const dz = Math.hypot(x - zone.center[0], z - zone.center[1]) / zone.radius
      // Blend from zone ground colour to generic grassland outside the zone core.
      c.copy(ZONE_COLOR[zone.terrain]).lerp(GRASS, zone.terrain === 'city' ? 0 : Math.min(Math.max((dz - 0.9) * 1.5, 0), 0.85))
      if (zone.terrain === 'mountain' || h > 40) {
        c.lerp(ROCK, Math.min(Math.max((h - 40) / 35, 0), 1))
        c.lerp(SNOW, Math.min(Math.max((h - 105) / 20, 0), 1))
      }
      const n = 0.92 + 0.08 * Math.sin(x * 0.31) * Math.cos(z * 0.27)
      colors.set([c.r * n, c.g * n, c.b * n], i * 3)
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    g.computeVertexNormals()
    return g
  }, [])
  return (
    <mesh geometry={geom} receiveShadow>
      <meshStandardMaterial vertexColors roughness={0.95} metalness={0} />
    </mesh>
  )
}

// ---------------------------------------------------------------------------
// Roads (terrain-following ribbons)
// ---------------------------------------------------------------------------
function resample(pts: Vec2[], closed: boolean, step = 4): Vec2[] {
  const src = closed ? [...pts, pts[0]] : pts
  const out: Vec2[] = []
  for (let i = 0; i < src.length - 1; i++) {
    const [ax, az] = src[i]
    const [bx, bz] = src[i + 1]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step))
    for (let k = 0; k < n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n])
  }
  out.push(closed ? out[0] : src[src.length - 1])
  return out
}

function ribbon(pts: Vec2[], width: number, closed: boolean, lift = 0.18, flat = false): THREE.BufferGeometry {
  const p = resample(pts, closed)
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  let dist = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[Math.max(i - 1, 0)]
    const b = p[Math.min(i + 1, p.length - 1)]
    let tx = b[0] - a[0]
    let tz = b[1] - a[1]
    const tl = Math.hypot(tx, tz) || 1
    tx /= tl
    tz /= tl
    const nx = -tz
    const nz = tx
    if (i > 0) dist += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])
    for (const side of [-1, 1]) {
      const x = p[i][0] + nx * side * (width / 2)
      const z = p[i][1] + nz * side * (width / 2)
      pos.push(x, (flat ? 0 : heightAt(x, z)) + lift, z)
      uv.push(side < 0 ? 0 : 1, dist / 12)
    }
    if (i < p.length - 1) {
      const k = i * 2
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

const DIRT: Record<string, [string, string]> = {
  gravel: ['#8a8170', '#6a6355'],
  sand: ['#c9a66d', '#a8854f'],
  mud: ['#4a3826', '#33271a'],
}

export function Roads() {
  const items = useMemo(() => {
    const out: { geom: THREE.BufferGeometry; tex: THREE.Texture }[] = []
    const t2 = asphaltTexture(2)
    const t4 = asphaltTexture(4)
    for (const z of ZONE_LIST) {
      if (z.terrain === 'city') continue
      const tex = z.paved ? (z.terrain === 'highway' ? t4 : t2) : dirtTexture(...DIRT[z.terrain])
      out.push({ geom: ribbon(z.route, z.laneWidth, true, z.paved ? 0.22 : 0.32), tex })
    }
    for (const c of CONNECTORS) {
      const zn = zoneAt(c.to[0], c.to[1])
      out.push({ geom: ribbon([c.from, c.to], zn.paved ? 10 : 8, false, 0.25), tex: zn.paved ? t2 : dirtTexture(...DIRT[zn.terrain]) })
    }
    for (const r of CITY_ROADS) {
      out.push({ geom: ribbon([[r, -262], [r, 262]], CITY_ROAD_W, false, 0.05, true), tex: t2 })
      out.push({ geom: ribbon([[-262, r], [262, r]], CITY_ROAD_W, false, 0.06, true), tex: t2 })
    }
    return out
  }, [])
  return (
    <group>
      {items.map((it, i) => (
        <mesh key={i} geometry={it.geom} receiveShadow>
          <meshStandardMaterial map={it.tex} roughness={0.9} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
        </mesh>
      ))}
    </group>
  )
}

// ---------------------------------------------------------------------------
// City: instanced buildings + street lights
// ---------------------------------------------------------------------------
export function City() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const tex = useMemo(() => facadeTexture(), [])
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    const c = new THREE.Color()
    BUILDINGS.forEach((b, i) => {
      m.compose(new THREE.Vector3(b.x, b.h / 2, b.z), new THREE.Quaternion(), new THREE.Vector3(b.w, b.h, b.d))
      ref.current!.setMatrixAt(i, m)
      c.setHSL(0.6, 0.06, b.shade)
      ref.current!.setColorAt(i, c)
    })
    ref.current!.instanceMatrix.needsUpdate = true
    if (ref.current!.instanceColor) ref.current!.instanceColor.needsUpdate = true
  }, [])
  return (
    <group>
      <instancedMesh ref={ref} args={[undefined, undefined, BUILDINGS.length]} castShadow receiveShadow>
        <boxGeometry />
        <meshStandardMaterial map={tex.map} emissiveMap={tex.emissive} emissive="#ffcf8a" emissiveIntensity={0.35} roughness={0.6} metalness={0.2} />
      </instancedMesh>
      <StreetLights />
    </group>
  )
}

function StreetLights() {
  const poles = useRef<THREE.InstancedMesh>(null)
  const lamps = useRef<THREE.InstancedMesh>(null)
  const spots = useMemo(() => {
    const out: [number, number][] = []
    for (const r of CITY_ROADS)
      for (let s = -240; s <= 240; s += 40) {
        out.push([r + CITY_ROAD_W / 2 + 1.2, s + 20])
        out.push([s + 20, r - CITY_ROAD_W / 2 - 1.2])
      }
    return out
  }, [])
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    spots.forEach(([x, z], i) => {
      m.makeTranslation(x, 4, z)
      poles.current!.setMatrixAt(i, m)
      m.makeTranslation(x, 8.1, z)
      lamps.current!.setMatrixAt(i, m)
    })
    poles.current!.instanceMatrix.needsUpdate = true
    lamps.current!.instanceMatrix.needsUpdate = true
  }, [spots])
  return (
    <group>
      <instancedMesh ref={poles} args={[undefined, undefined, spots.length]}>
        <cylinderGeometry args={[0.09, 0.12, 8, 6]} />
        <meshStandardMaterial color="#3a3d42" metalness={0.6} roughness={0.4} />
      </instancedMesh>
      <instancedMesh ref={lamps} args={[undefined, undefined, spots.length]}>
        <boxGeometry args={[0.9, 0.18, 0.45]} />
        <meshStandardMaterial color="#fff3d6" emissive="#ffe2a8" emissiveIntensity={1.6} />
      </instancedMesh>
    </group>
  )
}

// ---------------------------------------------------------------------------
// Nature: instanced trees and boulders, kept off roads
// ---------------------------------------------------------------------------
export function Nature() {
  const trunks = useRef<THREE.InstancedMesh>(null)
  const crowns = useRef<THREE.InstancedMesh>(null)
  const trees = useMemo(() => {
    const rng = makeRng(99)
    const roadPts: Vec2[] = [
      ...ZONE_LIST.flatMap((z) => (z.terrain === 'city' ? [] : resample(z.route, true, 12))),
      ...CONNECTORS.flatMap((c) => resample([c.from, c.to], false, 12)),
    ]
    const out: [number, number, number, number][] = []
    let tries = 0
    while (out.length < 1400 && tries < 20000) {
      tries++
      const x = (rng() * 2 - 1) * (WORLD_HALF - 20)
      const z = (rng() * 2 - 1) * (WORLD_HALF - 20)
      const zn = zoneAt(x, z)
      if (zn.terrain === 'city' && Math.max(Math.abs(x), Math.abs(z)) < 300) continue
      if (zn.terrain === 'sand' && Math.hypot(x - zn.center[0], z - zn.center[1]) < zn.radius) continue
      const h = heightAt(x, z)
      if (h > 80) continue // above the tree line
      if (roadPts.some((p) => Math.abs(p[0] - x) < 14 && Math.abs(p[1] - z) < 14)) continue
      out.push([x, h, z, 0.7 + rng() * 0.8])
    }
    return out
  }, [])
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    trees.forEach(([x, y, z, s], i) => {
      m.compose(new THREE.Vector3(x, y + 1.6 * s, z), q, new THREE.Vector3(s, s, s))
      trunks.current!.setMatrixAt(i, m)
      m.compose(new THREE.Vector3(x, y + 5.2 * s, z), q, new THREE.Vector3(s, s, s))
      crowns.current!.setMatrixAt(i, m)
    })
    trunks.current!.instanceMatrix.needsUpdate = true
    crowns.current!.instanceMatrix.needsUpdate = true
  }, [trees])
  return (
    <group>
      <instancedMesh ref={trunks} args={[undefined, undefined, trees.length]} castShadow>
        <cylinderGeometry args={[0.22, 0.3, 3.2, 5]} />
        <meshStandardMaterial color="#4b3a2a" roughness={1} />
      </instancedMesh>
      <instancedMesh ref={crowns} args={[undefined, undefined, trees.length]} castShadow>
        <coneGeometry args={[2.3, 6.5, 7]} />
        <meshStandardMaterial color="#2f5a2c" roughness={0.9} flatShading />
      </instancedMesh>
    </group>
  )
}
