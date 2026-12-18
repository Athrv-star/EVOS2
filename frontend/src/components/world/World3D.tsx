/** The 3D driving environment (Phase 2). */
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Environment, Lightformer, OrbitControls, Sky } from '@react-three/drei'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { getRenderPose, useSim } from '../../store/simStore'
import { heightAt } from '../../sim/world'
import { City, Nature, Roads, Terrain } from './Environment'
import { Car, carObject } from './Car'

const WEATHER_LOOK = {
  clear: { fog: '#b9c8d6', near: 250, far: 1300, sun: 2.6, hemi: 0.75, sky: true, turbidity: 6 },
  rain: { fog: '#6c7580', near: 60, far: 520, sun: 0.7, hemi: 0.55, sky: false, turbidity: 0 },
  hot: { fog: '#e2cfa8', near: 180, far: 1000, sun: 3.1, hemi: 0.8, sky: true, turbidity: 14 },
}

export default function World3D() {
  const weather = useSim((s) => s.config.weather)
  const look = WEATHER_LOOK[weather]
  return (
    <Canvas
      shadows={{ type: THREE.PCFShadowMap }}
      dpr={[1, 1.5]}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      camera={{ fov: 62, near: 0.1, far: 2600, position: [-170, 6, -150] }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping
        gl.toneMappingExposure = 1.0
      }}
    >
      <color attach="background" args={[look.fog]} />
      <fog attach="fog" args={[look.fog, look.near, look.far]} />
      {look.sky && <Sky sunPosition={[400, 220, -300]} turbidity={look.turbidity} rayleigh={1.2} mieCoefficient={0.006} distance={4000} />}
      <hemisphereLight args={['#cfe3ff', '#3d3a2e', look.hemi]} />
      {/* Locally generated reflection environment (no HDR download) for the car paint. */}
      <Environment resolution={128} frames={1}>
        <Lightformer form="rect" intensity={3} position={[0, 8, 0]} rotation-x={Math.PI / 2} scale={[20, 6, 1]} />
        <Lightformer form="rect" intensity={1.2} color="#bcd4ff" position={[-10, 3, -6]} rotation-y={Math.PI / 3} scale={[12, 3, 1]} />
        <Lightformer form="rect" intensity={1.2} color="#ffe6c4" position={[10, 3, 6]} rotation-y={-Math.PI / 2} scale={[12, 3, 1]} />
        <Lightformer form="ring" intensity={0.6} position={[0, -6, 0]} scale={8} />
      </Environment>
      <SunFollow intensity={look.sun} />
      <Terrain />
      <Roads />
      <City />
      <Nature />
      <Car />
      <CameraRig />
      {weather === 'rain' && <Rain />}
    </Canvas>
  )
}

/** Directional sun whose shadow frustum follows the car (sharp shadows where it matters). */
function SunFollow({ intensity }: { intensity: number }) {
  const light = useRef<THREE.DirectionalLight>(null)
  const { scene } = useThree()
  useEffect(() => {
    if (light.current) scene.add(light.current.target)
  }, [scene])
  useFrame(() => {
    const p = getRenderPose()
    if (!p || !light.current) return
    light.current.position.set(p.x + 60, p.y + 90, p.z - 45)
    light.current.target.position.set(p.x, p.y, p.z)
  })
  return (
    <directionalLight
      ref={light}
      intensity={intensity}
      color="#fff4e2"
      castShadow
      shadow-mapSize={[2048, 2048]}
      shadow-camera-left={-70}
      shadow-camera-right={70}
      shadow-camera-top={70}
      shadow-camera-bottom={-70}
      shadow-camera-far={300}
      shadow-bias={-0.0004}
    />
  )
}

function CameraRig() {
  const mode = useSim((s) => s.camera)
  const { camera } = useThree()
  const orbit = useRef<OrbitControlsImpl>(null)
  const lastCar = useRef(new THREE.Vector3())
  const tmp = useMemo(() => ({ pos: new THREE.Vector3(), look: new THREE.Vector3(), m: new THREE.Matrix4(), q: new THREE.Quaternion() }), [])

  useEffect(() => {
    const p = getRenderPose()
    if (mode === 'free' && p && orbit.current) {
      orbit.current.target.set(p.x, p.y + 1, p.z)
      camera.position.set(p.x - 14 * Math.cos(p.heading), p.y + 8, p.z - 14 * Math.sin(p.heading))
      lastCar.current.set(p.x, p.y, p.z)
    }
  }, [mode, camera])

  useFrame((_, dt) => {
    const p = getRenderPose()
    if (!p) return
    const fx = Math.cos(p.heading)
    const fz = Math.sin(p.heading)
    if (mode === 'chase') {
      const back = p.gear === 'R' ? -1 : 1
      tmp.pos.set(p.x - fx * 9.5 * back, p.y + 3.6, p.z - fz * 9.5 * back)
      tmp.pos.y = Math.max(tmp.pos.y, heightAt(tmp.pos.x, tmp.pos.z) + 1.6)
      const k = 1 - Math.exp(-dt * 5)
      camera.position.lerp(tmp.pos, k)
      tmp.look.set(p.x + fx * 4 * back, p.y + 1.3, p.z + fz * 4 * back)
      camera.lookAt(tmp.look)
    } else if (mode === 'cockpit') {
      // Driver's eye in the car's own frame (follows body pitch and roll on slopes).
      const car = carObject.current
      if (car) {
        camera.position.copy(car.localToWorld(tmp.pos.set(-0.2, 1.48, -0.4)))
        camera.lookAt(car.localToWorld(tmp.look.set(30, 0.6, -0.4)))
      }
    } else if (orbit.current) {
      // Free camera: orbit around the moving car, carrying the camera with it.
      const delta = tmp.pos.set(p.x, p.y, p.z).sub(lastCar.current)
      camera.position.add(delta)
      orbit.current.target.add(delta)
      lastCar.current.set(p.x, p.y, p.z)
      orbit.current.update()
    }
  })
  return mode === 'free' ? <OrbitControls ref={orbit} enableDamping maxPolarAngle={Math.PI / 2.05} minDistance={5} maxDistance={120} /> : null
}

function Rain() {
  const N = 2200
  const ref = useRef<THREE.LineSegments>(null)
  const { camera } = useThree()
  const positions = useMemo(() => new Float32Array(N * 6), [])
  const seeds = useMemo(() => Array.from({ length: N }, (_, i) => [((i * 97) % 100) / 100, ((i * 57) % 100) / 100, ((i * 31) % 100) / 100]), [])
  useFrame((state) => {
    const t = state.clock.elapsedTime
    const c = camera.position
    for (let i = 0; i < N; i++) {
      const [a, b, s] = seeds[i]
      const x = c.x + (a - 0.5) * 70
      const z = c.z + (b - 0.5) * 70
      const y = c.y + 25 - ((t * 22 + s * 40) % 40)
      positions.set([x, y, z, x + 0.05, y - 0.9, z + 0.05], i * 6)
    }
    const g = ref.current!.geometry
    ;(g.attributes.position as THREE.BufferAttribute).needsUpdate = true
  })
  return (
    <lineSegments ref={ref} frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <lineBasicMaterial color="#c8d6e5" transparent opacity={0.35} />
    </lineSegments>
  )
}
