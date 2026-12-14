import { useEffect, useRef } from "react"
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js"
import * as T from "three"
import { OrbitControls } from "three/addons/controls/OrbitControls.js"
export const hulls = [
  "Voyager",
  "Spectre",
  "Helios",
  "Oracle",
  "Leviathan",
  "Seraph",
]
export const factory = {
  id: 0,
  name: "Pioneer",
  paint: "#ced6e1",
  trim: "#ea8332",
  light: "#6fffee",
  mark: "1379",
}
export type Ship = typeof factory
export function Vessel({
  ship,
  launch = false,
}: {
  ship: Ship
  launch?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = ref.current!,
      scene = new T.Scene(),
      cam = new T.PerspectiveCamera(35, 1, 0.01, 100)
    let r: T.WebGLRenderer
    try {
      r = new T.WebGLRenderer({ alpha: true, antialias: true })
    } catch {
      root.textContent = "WebGL2 required for ship preview"
      return
    }
    root.append(r.domElement)
    r.setPixelRatio(Math.min(devicePixelRatio, 1.6))
    const controls = new OrbitControls(cam, r.domElement)
    controls.enablePan = false
    controls.minDistance = 6
    controls.maxDistance = 24
    cam.position.set(6, 4.8, 7.5)
    controls.target.set(0, 0, 0)
    controls.update()
    const fleet = new T.Group()
    scene.add(fleet)
    const { paint, trim, light, id } = ship,
      steel = "#425264",
      dark = "#182433",
      gold = "#ffbe64"
    const skin = document.createElement("canvas")
    skin.width = skin.height = 512
    const brush = skin.getContext("2d")!
    brush.fillStyle = "#eeeeee"
    brush.fillRect(0, 0, 512, 512)
    let seed = 1379
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let j = 0; j < 4; j++)
      for (let k = 0; k < 3; k++) {
        const x = j * 128,
          y = k * 171
        brush.fillStyle = "hsl(0 0% " + (76 + rand() * 21) + "%)"
        brush.fillRect(x, y, 128, 171)
        brush.strokeStyle = "#777"
        brush.lineWidth = 2
        brush.strokeRect(x, y, 128, 171)
        brush.lineWidth = 1
        brush.strokeRect(x + 7, y + 7, 114, 157)
        brush.fillStyle = "#444"
        for (let h = 0; h < 4; h++)
          brush.fillRect(x + 14 + h * 7, y + 14, 4, 17)
        for (let a = 0; a < 4; a++)
          brush.fillRect(
            x + 4 + (a % 2) * 116,
            y + 4 + Math.floor(a / 2) * 158,
            3,
            3,
          )
        if (rand() < 0.4) brush.fillRect(x + 26, y + 142, 62, 5)
      }
    for (let j = 0; j < 24000; j++) {
      brush.fillStyle = "rgba(0,0,0,0.1)"
      brush.fillRect(rand() * 512, rand() * 512, rand() * 4, 1)
    }
    const atlas = new T.CanvasTexture(skin)
    atlas.anisotropy = 4
    const parts: T.Object3D[] = []
    function piece(
      geometry: T.BufferGeometry,
      x: number,
      y: number,
      z: number,
      col: string,
      rx = 0,
      ry = 0,
      rz = 0,
      parent: T.Object3D = fleet,
    ) {
      const obj = new T.Mesh(
        geometry,
        col === light
          ? new T.MeshBasicMaterial({ color: light })
          : new T.MeshStandardMaterial({
              color: col,
              map: atlas,
              bumpMap: atlas,
              bumpScale: 0.012,
              metalness: 0.57,
              roughness: 0.46,
              side: T.DoubleSide,
            }),
      )
      obj.position.set(x, y, z)
      obj.rotation.set(rx, ry, rz)
      parent.add(obj)
      return obj
    }
    function box(
      x: number,
      y: number,
      z: number,
      a: number,
      b: number,
      c: number,
      col: string,
      ry = 0,
    ) {
      return piece(
        new RoundedBoxGeometry(a, b, c, 1, Math.min(a, b, c) * 0.092),
        x,
        y,
        z,
        col,
        0,
        ry,
      )
    }
    function tube(
      x: number,
      y: number,
      z: number,
      a: number,
      b: number,
      h: number,
      col: string,
    ) {
      return piece(
        new T.CylinderGeometry(a, b, h, 16),
        x,
        y,
        z,
        col,
        0,
        0,
        -Math.PI / 2,
      )
    }
    const flare = document.createElement("canvas")
    flare.width = flare.height = 128
    const fg = flare.getContext("2d")!,
      gradient = fg.createRadialGradient(64, 64, 0, 64, 64, 64)
    gradient.addColorStop(0, "#ffffff")
    gradient.addColorStop(0.25, "#ffffff77")
    gradient.addColorStop(1, "#ffffff00")
    fg.fillStyle = gradient
    fg.fillRect(0, 0, 128, 128)
    const plume = new T.CanvasTexture(flare)
    const size = id === 4 ? 1.38 : 1
    tube(0, 0, 0, 0.43 * size, 0.58 * size, 3.6, steel)
    for (let j = -6; j <= 6; j++)
      tube(j * 0.26, 0, 0, 0.58 * size, 0.58 * size, 0.16, j % 3 ? dark : trim)
    for (let sign of [-1, 1]) {
      for (let j = 0; j < 4; j++) {
        const x = j * 0.83 - 1.25
        box(x, 0, sign * 0.53 * size, 0.79, 0.76, 0.33, j === 1 ? trim : paint)
        for (let k = 0; k < 5; k++)
          box(
            x - 0.24 + k * 0.115,
            0.12,
            0.705 * sign * size,
            0.06,
            0.32,
            0.04,
            k === 4 ? light : dark,
          )
      }
      tube(-1.85, 0, sign * 0.52, 0.35, 0.44, 0.84, steel)
      tube(-2.28, 0, sign * 0.52, 0.32, 0.29, 0.06, light)
      const exhaust = new T.Sprite(
        new T.SpriteMaterial({
          map: plume,
          color: light,
          blending: T.AdditiveBlending,
          depthWrite: false,
        }),
      )
      exhaust.position.set(-2.52, 0, sign * 0.52)
      exhaust.scale.setScalar(launch ? 2.5 : 1.15)
      fleet.add(exhaust)
      for (let n = 0; n < 8; n++) {
        const angle = (n * Math.PI) / 4
        tube(
          -1.94,
          Math.sin(angle) * 0.4,
          sign * 0.52 + Math.cos(angle) * 0.4,
          0.036,
          0.046,
          0.48,
          n % 2 ? dark : trim,
        )
      }
      for (let j = 0; j < 9; j++) {
        box(
          -1.5 + j * 0.35,
          0.44,
          sign * 0.52,
          0.28,
          0.055,
          0.2,
          j % 4 ? steel : trim,
        )
        box(-1.5 + j * 0.35, -0.46, sign * 0.39, 0.27, 0.13, 0.22, steel)
      }
      tube(-2.32, 0, sign * 0.52, 0.19, 0.17, 0.07, paint)
      box(-0.2, 0.46, sign * 0.32, 2.8, 0.21, 0.22, paint)
      if (id === 0) {
        box(-0.35, 0, sign * 1.67, 0.11, 0.12, 2.45, gold)
        for (let j = 0; j < 4; j++)
          for (let k = 0; k < 4; k++)
            box(
              -1 + j * 0.43,
              0,
              sign * (1.1 + k * 0.46),
              0.408,
              0.055,
              0.438,
              "#345284",
            )
        for (let j = 0; j < 4; j++)
          box(-0.37, 0, sign * (0.87 + j * 0.46), 1.82, 0.09, 0.035, paint)
      } else if (id === 1) {
        for (let j = 0; j < 12; j++) {
          const f = j / 12
          box(
            0.45 - 2 * f,
            0,
            sign * (0.71 + j * 0.165),
            3 * (1 - f) + 0.52,
            0.46 - 0.3 * f,
            0.174,
            j === 9 ? trim : j % 3 ? dark : steel,
          )
        }
        tube(2, 0, 0, 0.01, 0.59, 2.2, paint)
      } else if (id === 2) {
        for (let a = 0; a < 4; a++) {
          const panel = box(0, 0, 0, 0.045, 1.05, 2.1, a % 2 ? gold : trim)
          const theta = (a * Math.PI) / 4
          panel.rotation.x = theta
          panel.position.set(
            -0.45,
            -sign * Math.sin(theta) * 1.8,
            sign * Math.cos(theta) * 1.8,
          )
        }
      } else if (id === 3) {
        const ring = piece(
          new T.TorusGeometry(1.9, 0.115, 12, 72),
          sign * 0.94,
          0,
          0,
          paint,
          0,
          1.57,
        )
        parts.push(ring)
        for (let j = 0; j < 12; j++) {
          const a = (j * Math.PI) / 6
          piece(
            new T.BoxGeometry(0.34, 0.22, 0.23),
            1.9 * Math.cos(a),
            1.9 * Math.sin(a),
            0,
            j % 3 ? trim : light,
            0,
            0,
            a,
            ring,
          )
        }
      } else if (id === 4) {
        for (let j = 0; j < 6; j++)
          for (let k = 0; k < 2; k++) {
            box(
              -1.98 + j * 0.76,
              k * 0.71 - 0.35,
              sign * 1.06,
              0.71,
              0.66,
              0.78,
              j === 3 ? trim : paint,
            )
            box(
              -1.98 + j * 0.76,
              k * 0.71 - 0.35,
              sign * 1.46,
              0.56,
              0.33,
              0.03,
              dark,
            )
            box(
              -1.98 + j * 0.76,
              k * 0.71 - 0.35,
              sign * 1.49,
              0.43,
              0.05,
              0.03,
              light,
            )
          }
        tube(-2.43, 0, sign * 1.05, 0.61, 0.51, 0.54, steel)
        tube(-2.73, 0, sign * 1.05, 0.42, 0.42, 0.07, light)
      } else {
        for (let j = 0; j < 5; j++) {
          const petal = piece(
            new T.SphereGeometry(1, 32, 16),
            0.65 - j * 0.45,
            0.16 * j,
            sign * (1 + j * 0.36),
            j === 3 ? trim : paint,
            0,
            sign * 0.35,
          )
          petal.scale.set(1.7 - j * 0.21, 0.18, 0.26)
          box(
            -0.52 - j * 0.29,
            0.16 * j,
            sign * (1 + j * 0.36),
            0.5,
            0.11,
            0.14,
            light,
          )
        }
      }
    }
    tube(1.85, 0, 0, 0.33, 0.48, 0.48, trim)
    tube(2.22, 0, 0, 0.22, 0.26, 0.44, dark)
    if (id === 0 || id === 3) {
      const dish = piece(
        new T.SphereGeometry(1.02, 40, 20, 0, Math.PI * 2, 0, 1.34),
        2.62,
        0,
        0,
        paint,
        0,
        0,
        Math.PI / 2,
      )
      dish.scale.y = 0.43
      parts.push(dish)
      tube(2.6, 0, 0, 0.03, 0.03, 0.9, gold)
      tube(3.03, 0, 0, 0.09, 0.09, 0.15, light)
    }
    const c = document.createElement("canvas")
    c.width = 512
    c.height = 144
    const g = c.getContext("2d")!
    g.fillStyle = dark
    g.fillRect(0, 0, 512, 144)
    g.fillStyle = "white"
    g.font = "bold 106px monospace"
    g.textAlign = "center"
    g.fillText(ship.mark, 256, 111, 490)
    const tex = new T.CanvasTexture(c),
      decal = new T.Mesh(
        new T.PlaneGeometry(1.48, 0.41),
        new T.MeshBasicMaterial({ map: tex }),
      )
    decal.position.set(0, 0.61, 0)
    decal.rotation.x = -Math.PI / 2
    fleet.add(decal)
    scene.add(new T.HemisphereLight(0xd6eaff, 0x566070, 1.02))
    for (const [x, y, z, color] of [
      [3, 5, 4, 0xffedd2],
      [-4, 2, -4, 0x459bff],
      [2, -3, -1, 0xff943e],
    ]) {
      const lamp = new T.DirectionalLight(
        color,
        x === -4 ? 6 : y < 0 ? 1.2 : 2.9,
      )
      lamp.position.set(x, y, z)
      scene.add(lamp)
    }
    const obs = new ResizeObserver(() => {
      cam.aspect = root.clientWidth / Math.max(root.clientHeight, 1)
      cam.zoom = Math.max(0.62, Math.min(1.25, cam.aspect))
      cam.updateProjectionMatrix()
      r.setSize(root.clientWidth, root.clientHeight)
    })
    obs.observe(root)
    const start = performance.now()
    r.setAnimationLoop(() => {
      const t = (performance.now() - start) * 0.001
      fleet.rotation.y = Math.sin(t * 0.32) * 0.44
      fleet.position.y = Math.sin(t) * 0.09
      if (launch) {
        fleet.position.x = t * t * 5
        fleet.rotation.z = t * 0.4
      }
      parts.forEach((p, i) => {
        if (id === 3 && i < 2) p.rotation.x = t * (i ? 1 : -1)
        else p.rotation.y = 0.27 * Math.sin(t)
      })
      r.render(scene, cam)
    })
    return () => {
      obs.disconnect()
      controls.dispose()
      r.setAnimationLoop(null)
      scene.traverse((p) => {
        if (p instanceof T.Mesh) {
          p.geometry.dispose()
          p.material.dispose()
        }
      })
      tex.dispose()
      plume.dispose()
      atlas.dispose()
      r.dispose()
      r.domElement.remove()
    }
  }, [ship.id, ship.paint, ship.trim, ship.light, ship.mark, launch])
  return <div className="vessel" ref={ref} />
}
