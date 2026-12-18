/**
 * EVOS Aurora — procedural electric SUV (no external asset required).
 * If /models/evos_suv.glb exists it is used instead (optional, see README).
 * Pose comes from the physics (interpolated), orientation from the terrain
 * normal under the car, wheel spin from distance rolled, steering from the
 * front-wheel angle.
 */
import { RoundedBox, useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { Component, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { getRenderPose, useSim } from '../../store/simStore'
import { slopeAlong } from '../../sim/world'
import { VEHICLE } from '../../sim/params'

const R = VEHICLE.wheelRadiusM
const WHEELS: [number, number, boolean][] = [
  [1.45, 0.86, true],
  [1.45, -0.86, true],
  [-1.45, 0.86, false],
  [-1.45, -0.86, false],
]
const GLB_URL = `${import.meta.env.BASE_URL}models/evos_suv.glb`

export const carObject = { current: null as THREE.Group | null }

export function Car() {
  const root = useRef<THREE.Group>(null)
  const body = useRef<THREE.Group>(null)
  const wheels = useRef<(THREE.Group | null)[]>([])
  const brake = useRef<THREE.MeshStandardMaterial>(null)
  const camera = useSim((s) => s.camera)
  const [glb, setGlb] = useState(false)

  useEffect(() => {
    fetch(GLB_URL, { method: 'HEAD' })
      .then((r) => setGlb(r.ok && (r.headers.get('content-type') ?? '').includes('model')))
      .catch(() => setGlb(false))
  }, [])

  useEffect(() => {
    carObject.current = root.current
  })

  const euler = useRef(new THREE.Euler(0, 0, 0, 'YZX'))
  useFrame(() => {
    const p = getRenderPose()
    if (!p || !root.current) return
    const h = p.heading
    const pitch = Math.atan(slopeAlong(p.x, p.z, Math.cos(h), Math.sin(h)))
    const roll = -Math.atan(slopeAlong(p.x, p.z, -Math.sin(h), Math.cos(h)))
    root.current.position.set(p.x, p.y, p.z)
    euler.current.set(roll, -h, pitch)
    root.current.quaternion.setFromEuler(euler.current)
    // Body squat/dive and lean (cosmetic, from longitudinal accel and steering).
    if (body.current) {
      body.current.rotation.z = THREE.MathUtils.lerp(body.current.rotation.z, -p.accelMs2 * 0.006, 0.1)
      body.current.rotation.x = THREE.MathUtils.lerp(body.current.rotation.x, p.steer * Math.min(p.speedKmh / 60, 1) * 0.05, 0.1)
    }
    const spin = -p.wheelTravelM / R
    wheels.current.forEach((w, i) => {
      if (!w) return
      w.rotation.set(0, WHEELS[i][2] ? -p.steer : 0, 0)
      ;(w.children[0] as THREE.Object3D).rotation.z = spin
    })
    if (brake.current) brake.current.emissiveIntensity = p.accelMs2 < -1.5 ? 4 : 1.2
  })

  return (
    <group ref={root}>
      <group ref={body} visible={camera !== 'cockpit'}>
        {glb ? (
          <GlbBoundary fallback={<Procedural brakeRef={brake} />}>
            <Suspense fallback={<Procedural brakeRef={brake} />}>
              <GlbCar />
            </Suspense>
          </GlbBoundary>
        ) : (
          <Procedural brakeRef={brake} />
        )}
      </group>
      {camera === 'cockpit' && <Dashboard />}
      {WHEELS.map(([x, z], i) => (
        <group key={i} position={[x, R, z]} ref={(el) => (wheels.current[i] = el)}>
          <group>
            <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
              <cylinderGeometry args={[R, R, 0.3, 24]} />
              <meshStandardMaterial color="#111214" roughness={0.9} />
            </mesh>
            <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, z > 0 ? 0.155 : -0.155]}>
              <cylinderGeometry args={[R * 0.62, R * 0.62, 0.02, 10]} />
              <meshStandardMaterial color="#9aa1aa" metalness={0.85} roughness={0.25} />
            </mesh>
            <mesh position={[0, 0, z > 0 ? 0.16 : -0.16]}>
              <boxGeometry args={[R * 1.1, 0.06, 0.02]} />
              <meshStandardMaterial color="#5c636c" metalness={0.8} />
            </mesh>
          </group>
        </group>
      ))}
    </group>
  )
}

function Procedural({ brakeRef }: { brakeRef: React.RefObject<THREE.MeshStandardMaterial> }) {
  const paint = <meshPhysicalMaterial color="#d6dce3" metalness={0.55} roughness={0.32} clearcoat={1} clearcoatRoughness={0.12} envMapIntensity={1.4} />
  return (
    <group>
      {/* lower body */}
      <RoundedBox args={[4.75, 0.82, 1.96]} radius={0.22} smoothness={3} position={[0, 0.78, 0]} castShadow>
        {paint}
      </RoundedBox>
      {/* glasshouse (dark tinted glass) with a body-colour roof on top */}
      <RoundedBox args={[2.9, 0.56, 1.72]} radius={0.22} smoothness={3} position={[-0.35, 1.42, 0]} castShadow>
        <meshPhysicalMaterial color="#0b0f14" metalness={0.3} roughness={0.06} envMapIntensity={2} />
      </RoundedBox>
      <RoundedBox args={[2.7, 0.1, 1.66]} radius={0.05} smoothness={2} position={[-0.45, 1.74, 0]} castShadow>
        {paint}
      </RoundedBox>
      {/* hood slope */}
      <mesh position={[1.62, 1.14, 0]} rotation={[0, 0, -0.12]}>
        <boxGeometry args={[1.4, 0.08, 1.86]} />
        {paint}
      </mesh>
      {/* black cladding */}
      <mesh position={[0, 0.42, 0]}>
        <boxGeometry args={[4.6, 0.18, 2.0]} />
        <meshStandardMaterial color="#17191c" roughness={0.8} />
      </mesh>
      {/* front light bar */}
      <mesh position={[2.385, 0.98, 0]}>
        <boxGeometry args={[0.02, 0.05, 1.7]} />
        <meshStandardMaterial color="#e8f6ff" emissive="#d9f2ff" emissiveIntensity={3} />
      </mesh>
      {/* rear light bar */}
      <mesh position={[-2.385, 1.0, 0]}>
        <boxGeometry args={[0.02, 0.07, 1.75]} />
        <meshStandardMaterial ref={brakeRef} color="#ff3030" emissive="#ff2020" emissiveIntensity={1.2} />
      </mesh>
      {/* roof rails */}
      {[-0.78, 0.78].map((z) => (
        <mesh key={z} position={[-0.4, 1.86, z]}>
          <boxGeometry args={[2.3, 0.05, 0.06]} />
          <meshStandardMaterial color="#2a2d31" metalness={0.6} />
        </mesh>
      ))}
    </group>
  )
}

/** Interior seen from the driver's seat: hood, dash, display, wheel, pillars. */
function Dashboard() {
  const dark = <meshStandardMaterial color="#0e0f11" roughness={0.8} />
  return (
    <group>
      <mesh position={[1.75, 1.08, 0]} rotation={[0, 0, -0.1]}>
        <boxGeometry args={[1.5, 0.06, 1.86]} />
        <meshPhysicalMaterial color="#d6dce3" metalness={0.55} roughness={0.3} clearcoat={1} />
      </mesh>
      <mesh position={[0.78, 1.12, 0]}>
        <boxGeometry args={[0.42, 0.1, 1.76]} />
        {dark}
      </mesh>
      <mesh position={[0.62, 1.2, 0.05]} rotation={[0, 0, 0.25]}>
        <boxGeometry args={[0.015, 0.11, 0.42]} />
        <meshStandardMaterial color="#123038" emissive="#5ee1f2" emissiveIntensity={0.45} />
      </mesh>
      <mesh position={[0.36, 1.2, -0.4]} rotation={[0, Math.PI / 2, 0.3]}>
        <torusGeometry args={[0.16, 0.022, 8, 28]} />
        {dark}
      </mesh>
      {[-0.86, 0.86].map((z) => (
        <mesh key={z} position={[1.0, 1.5, z]} rotation={[0, 0, 0.8]}>
          <boxGeometry args={[0.8, 0.035, 0.035]} />
          {dark}
        </mesh>
      ))}
      <mesh position={[0.25, 1.88, 0]}>
        <boxGeometry args={[0.3, 0.04, 1.8]} />
        {dark}
      </mesh>
    </group>
  )
}

function GlbCar() {
  const { scene } = useGLTF(GLB_URL)
  return <primitive object={scene} />
}

class GlbBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}
