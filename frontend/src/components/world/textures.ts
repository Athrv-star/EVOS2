/** Procedural canvas textures (no external assets required). */
import * as THREE from 'three'

function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  draw(c.getContext('2d')!)
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.anisotropy = 8
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function grain(g: CanvasRenderingContext2D, w: number, h: number, n: number, alpha: number) {
  let s = 1234567
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  for (let i = 0; i < n; i++) {
    const v = Math.floor(r() * 255)
    g.fillStyle = `rgba(${v},${v},${v},${alpha})`
    g.fillRect(r() * w, r() * h, 2, 2)
  }
}

/** Asphalt with edge lines and a dashed centre line (or lane dividers). v repeats every 12 m. */
export function asphaltTexture(lanes: number): THREE.CanvasTexture {
  return canvas(256, 256, (g) => {
    g.fillStyle = '#2b2d31'
    g.fillRect(0, 0, 256, 256)
    grain(g, 256, 256, 2500, 0.06)
    g.fillStyle = '#d9d9d6'
    g.fillRect(8, 0, 5, 256)
    g.fillRect(243, 0, 5, 256)
    for (let l = 1; l < lanes; l++) {
      const x = (l / lanes) * 256 - 2.5
      g.fillStyle = lanes === 2 ? '#e2c25a' : '#d9d9d6'
      g.fillRect(x, 0, 5, 128)
    }
  })
}

export function dirtTexture(base: string, track: string): THREE.CanvasTexture {
  return canvas(256, 256, (g) => {
    g.fillStyle = base
    g.fillRect(0, 0, 256, 256)
    grain(g, 256, 256, 4000, 0.12)
    g.fillStyle = track
    g.globalAlpha = 0.5
    g.fillRect(60, 0, 26, 256)
    g.fillRect(170, 0, 26, 256)
    g.globalAlpha = 1
  })
}

/** Facade: grid of windows, some lit. Used as map and emissive map. */
export function facadeTexture(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  let s = 42
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  const lit: boolean[] = Array.from({ length: 8 * 24 }, () => r() < 0.28)
  const draw = (emissive: boolean) => (g: CanvasRenderingContext2D) => {
    g.fillStyle = emissive ? '#000' : '#8c929b'
    g.fillRect(0, 0, 128, 384)
    for (let y = 0; y < 24; y++)
      for (let x = 0; x < 8; x++) {
        const on = lit[y * 8 + x]
        g.fillStyle = emissive ? (on ? '#ffd9a0' : '#000') : on ? '#d8c9a8' : '#3a4553'
        g.fillRect(x * 16 + 3, y * 16 + 4, 10, 9)
      }
  }
  return { map: canvas(128, 384, draw(false)), emissive: canvas(128, 384, draw(true)) }
}
