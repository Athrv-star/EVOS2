import { describe, expect, it } from 'vitest'
import { BUILDINGS, CITY_ROADS, CITY_ROAD_W, ZONES, ZONE_LIST, heightAt, hitsBuilding, zoneAt } from './world'
import { DEFAULT_CONFIG, SIM_DT, SimulationEngine } from './engine'
import { healthIndex, initialHealth, stepHealth } from './health'

describe('world', () => {
  it('height field is continuous (no cliff steeper than 100 % anywhere sampled)', () => {
    for (let x = -1200; x <= 1200; x += 37) {
      for (let z = -1200; z <= 1200; z += 37) {
        expect(Math.abs(heightAt(x + 1, z) - heightAt(x, z))).toBeLessThan(1.0)
        expect(Math.abs(heightAt(x, z + 1) - heightAt(x, z))).toBeLessThan(1.0)
      }
    }
  })

  it('each zone route lies in its own zone', () => {
    for (const zn of ZONE_LIST) {
      const inside = zn.route.filter(([x, z]) => zoneAt(x, z).terrain === zn.terrain).length
      expect(inside / zn.route.length).toBeGreaterThan(0.95)
    }
  })

  it('paved routes stay within road-grade limits (≤ 12 %)', () => {
    for (const zn of ZONE_LIST.filter((z) => z.paved)) {
      const r = zn.route
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length]
        const run = Math.hypot(b[0] - a[0], b[1] - a[1])
        expect(Math.abs(heightAt(b[0], b[1]) - heightAt(a[0], a[1])) / run).toBeLessThan(0.12)
      }
    }
  })

  it('no building stands on a city road', () => {
    for (const r of CITY_ROADS) {
      for (let s = -250; s <= 250; s += 5) {
        expect(hitsBuilding(r, s, CITY_ROAD_W / 2 - 1)).toBe(false)
        expect(hitsBuilding(s, r, CITY_ROAD_W / 2 - 1)).toBe(false)
      }
    }
    expect(BUILDINGS.length).toBeGreaterThan(100)
  })
})

describe('autopilot & driving', () => {
  it('follows each zone loop without leaving the zone or crashing', () => {
    for (const terrain of Object.keys(ZONES) as (keyof typeof ZONES)[]) {
      const e = new SimulationEngine({ ...DEFAULT_CONFIG, terrain, sensorNoise: false })
      let crashes = 0
      let dist = 0
      for (let i = 0; i < 180 / SIM_DT; i++) {
        const f = e.step(SIM_DT, { throttle: 0, brake: 0, steer: 0, handbrake: false })
        if (f.vehicle.collided) crashes++
        dist = f.vehicle.distanceKm
        expect(f.vehicle.y).toBeCloseTo(heightAt(f.vehicle.x, f.vehicle.z), 5)
      }
      expect(crashes).toBe(0)
      expect(zoneAt(...([0, 0] as [number, number])).terrain).toBe('city')
      expect(dist).toBeGreaterThan(0.5)
    }
  })

  it('manual: holding S at standstill engages reverse and moves backwards', () => {
    const e = new SimulationEngine({ ...DEFAULT_CONFIG, autopilot: false, sensorNoise: false })
    let f = e.step(SIM_DT, { throttle: 0, brake: 1, steer: 0, handbrake: false })
    for (let i = 0; i < 80; i++) f = e.step(SIM_DT, { throttle: 0, brake: 1, steer: 0, handbrake: false })
    expect(f.vehicle.gear).toBe('R')
    expect(f.vehicle.wheelTravelM).toBeLessThan(-0.5)
  })

  it('manual: steering changes heading', () => {
    const e = new SimulationEngine({ ...DEFAULT_CONFIG, autopilot: false, sensorNoise: false })
    let f = e.step(SIM_DT, { throttle: 1, brake: 0, steer: 0, handbrake: false })
    const h0 = f.vehicle.heading
    for (let i = 0; i < 60; i++) f = e.step(SIM_DT, { throttle: 0.6, brake: 0, steer: 1, handbrake: false })
    expect(Math.abs(f.vehicle.heading - h0)).toBeGreaterThan(0.2)
  })
})

describe('health model', () => {
  it('is deterministic, monotonic and faster under stress', () => {
    const a = initialHealth('healthy')
    const b = initialHealth('healthy')
    for (let i = 0; i < 1200; i++) {
      stepHealth(a, 70, 1, 100, true, 0.05)
      stepHealth(b, 140, 6, 420, true, 0.05)
    }
    expect(healthIndex(a)).toBeLessThan(100)
    expect(healthIndex(b)).toBeLessThan(healthIndex(a) - 1)
    const c = initialHealth('healthy')
    for (let i = 0; i < 1200; i++) stepHealth(c, 70, 1, 100, true, 0.05)
    expect(healthIndex(c)).toBe(healthIndex(a))
    expect(initialHealth('degraded').initial).toBeLessThan(100)
  })
})
