import type { Coverage } from "./standings"
export const flightDuration = 1150
export const rapidFlightDuration = 280
type Flight = {
  started: number
  paint: string
  engine: string
  route?: number
  ring?: number
  duration?: number
}
export function launch(host: string, ship: Omit<Flight, "route" | "ring">) {
  const group = paths.flights.get(host) ?? []
  const flight = { ...ship }
  paths.flights.set(host, [...group, flight])
  paths.flightRevision++
  return () => {
    const remaining = paths.flights.get(host)?.filter((f) => f !== flight)
    if (remaining?.length) paths.flights.set(host, remaining)
    else paths.flights.delete(host)
    paths.flightRevision++
  }
}
export const paths = {
  coverage: new Map<string, Coverage>(),
  revision: 0,
  flights: new Map<string, Flight[]>(),
  flightRevision: 0,
  done: [] as string[],
  top: [] as string[],
  queued: [] as string[],
}
// Local coordinates along the Sol-to-star axis. The marker tracks the Bézier tangent.
export function arcPose(length: number, bend: number, t: number, flare = 0) {
  const u = Math.max(0, Math.min(t, 1))
  const v = u * (1 - u)
  const dx = length - 3 * flare * (1 - 6 * v)
  const dy = 2 * bend * (1 - 2 * u)
  return {
    x: length * u - 3 * flare * v * (1 - 2 * u),
    y: 2 * bend * v,
    heading: Math.atan2(dy, dx),
    speed: Math.hypot(dx, dy),
  }
}
// Equal steps in the Bézier parameter cover very different distances,
// especially where the projected route loops back near Sol. Measure the
// curve once and use the same distance scale for the probe and its wake.
export function measureArc(length: number, bend: number, flare = 0) {
  const steps = 96
  const distances = new Float64Array(steps + 1)
  let x = 0,
    y = 0
  for (let i = 1; i <= steps; i++) {
    const next = arcPose(length, bend, i / steps, flare)
    distances[i] = distances[i - 1] + Math.hypot(next.x - x, next.y - y)
    x = next.x
    y = next.y
  }
  const total = distances[steps]
  function at(distance: number) {
    if (distance <= 0) return arcPose(length, bend, 0, flare)
    if (distance >= total) return arcPose(length, bend, 1, flare)
    let lo = 0,
      hi = steps
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (distances[mid] <= distance) lo = mid
      else hi = mid
    }
    const fraction =
      (distance - distances[lo]) / (distances[hi] - distances[lo])
    return arcPose(length, bend, (lo + fraction) / steps, flare)
  }
  return { length, bend, flare, total, at }
}
const flightArcs = new WeakMap<Flight, ReturnType<typeof measureArc>>()
// Keep a flight's arc and arrival ring through camera moves. If separate
// stars converge, only move a conflicting lane. A wider buffer for new
// routes keeps small camera motions from flipping an existing arc.
const routes = new Set<number>(), rings = new Set<number>()
function routeLane(
  flight: Flight,
  index: number,
  byHost: ReadonlyMap<string, number>,
  coords: Float32Array,
) {
  routes.clear()
  rings.clear()
  let collision = false
  for (const [host, group] of paths.flights) {
    const other = byHost.get(host)
    if (other === undefined) continue
    const dx = coords[3 * other] - coords[3 * index]
    const dy = coords[3 * other + 1] - coords[3 * index + 1]
    const squared = dx * dx + dy * dy
    if (squared > 24 ** 2) continue
    for (const neighbor of group) {
      if (neighbor === flight) continue
      if (neighbor.route !== undefined) {
        routes.add(neighbor.route)
        if (squared <= 3 ** 2 && neighbor.route === flight.route) collision = true
      }
      if (neighbor.ring !== undefined && squared <= 6 ** 2)
        rings.add(neighbor.ring)
    }
  }
  // Even and odd catalog entries prefer opposite sides of the launch axis.
  if (flight.route === undefined || collision) {
    const preferred = index % 2
    let slot = 0
    while (routes.has(slot ^ preferred)) slot++
    flight.route = slot ^ preferred
  }
  if (flight.ring === undefined || rings.has(flight.ring)) {
    let ring = 0
    while (rings.has(ring)) ring++
    flight.ring = ring
  }
  return flight.route
}
// Keep the launch acceleration, then ease into the observation. The
// correction and its slope start at zero. Its final slope cancels the
// incoming speed (1.45), so a slow measurement never freezes a moving ship.
export function approach(t: number) {
  const u = Math.max(0, Math.min(t, 1))
  const final = Math.max(0, 3 * u - 2)
  return {
    distance: u * (0.55 + 0.45 * u) + 1.45 * (1 - u) * final ** 2,
    lock: final * final * (3 - 2 * final),
  }
}
export function drawNetwork(
  canvas: HTMLCanvasElement,
  w: number,
  h: number,
  x: number,
  y: number,
  zoom: number,
  yaw: number,
  pitch: number,
  byHost: ReadonlyMap<string, number>,
  coords: Float32Array,
  time: number,
) {
  const d = Math.min(devicePixelRatio, 2)
  if (
    canvas.width !== Math.round(w * d) ||
    canvas.height !== Math.round(h * d)
  ) {
    canvas.width = Math.round(w * d)
    canvas.height = Math.round(h * d)
    canvas.style.width = w + "px"
    canvas.style.height = h + "px"
  }
  const g = canvas.getContext("2d")!
  g.setTransform(d, 0, 0, d, 0, 0)
  g.clearRect(0, 0, w, h)
  g.save()
  g.translate(x, y)
  const radius =
    Math.min(w < 760 ? 43 : 77, Math.min(w, h) * 0.084) *
    Math.min(2, zoom ** 0.6)
  const tilt = 0.48 + 0.18 * Math.sin(pitch)
  g.rotate(-0.23)
  for (let i = 0; i < 8; i++) {
    const a = i * 2.4 + yaw,
      r = radius * (0.24 + i * 0.114)
    g.beginPath()
    g.ellipse(0, 0, r, r * tilt, 0, 0, Math.PI * 2)
    g.strokeStyle = "rgba(187,219,246,.31)"
    g.lineWidth = 0.75
    g.stroke()
    g.beginPath()
    g.arc(
      Math.cos(a) * r,
      Math.sin(a) * r * tilt,
      [1, 1.6, 2, 1.3, 3.7, 3, 2, 2.1][i] * Math.min(1.6, zoom ** 0.4),
      0,
      Math.PI * 2,
    )
    g.fillStyle = [
      "#afa39a",
      "#ffe199",
      "#4bcaff",
      "#ed9260",
      "#ecc5a1",
      "#ffdb8b",
      "#86ece8",
      "#82b7fc",
    ][i]
    g.fill()
  }
  g.restore()
  let animating = false
  for (const [host, group] of paths.flights) {
    const i = byHost.get(host)
    if (i === undefined) continue
    const dx = coords[3 * i] - x,
      dy = coords[3 * i + 1] - y,
      length = Math.hypot(dx, dy)
    // In overview a star can project right onto Sol. Widen the departure
    // and arrival into a loop that shrinks smoothly into the normal arc.
    const span = Math.min(54, Math.min(w, h) * 0.18)
    const near = span > 0 ? Math.max(0, 1 - length / span) ** 2 : 0
    const flare = span * near
    for (const flight of group) {
      const lane = routeLane(flight, i, byHost, coords)
      const bend =
        // Missions can share a target with the three survey probes.
        (lane % 2 ? 1 : -1) *
        (lane < 2
          ? 1
          : (0.4 + 0.2 * near) / Math.floor(lane / 2)) *
        Math.min(
          Math.max(
            length * (0.36 + 0.045 * (i % 4)),
            span * 1.7 - length * 0.65,
          ),
          Math.min(w, h) * 0.32,
        )
      g.save()
      g.translate(x, y)
      g.rotate(Math.atan2(dy, dx))
      g.beginPath()
      g.setLineDash([1.5, 5])
      g.lineCap = "round"
      g.strokeStyle = "#ffc470"
      g.lineWidth = 2
      g.moveTo(0, 0)
      if (flare)
        g.bezierCurveTo(
          length / 3 - flare,
          (2 * bend) / 3,
          (2 * length) / 3 + flare,
          (2 * bend) / 3,
          length,
          0,
        )
      else g.quadraticCurveTo(length / 2, bend, length, 0)
      g.stroke()
      {
        const t = Math.max(
          0,
          Math.min(
            1,
            (time - flight.started) / (flight.duration ?? flightDuration),
          ),
        )
        if (t < 1) animating = true
        let arc = flightArcs.get(flight)
        if (
          !arc ||
          arc.length !== length ||
          arc.bend !== bend ||
          arc.flare !== flare
        ) {
          arc = measureArc(length, bend, flare)
          flightArcs.set(flight, arc)
        }
        const { distance, lock } = approach(t)
        const progress = arc.total * distance
        const pose = arc.at(progress)
        g.setLineDash([])
        g.fillStyle = flight.engine
        for (let j = 1; j <= 15 && lock < 1; j++) {
          const distance = progress - 9 - (j - 1) * 3
          if (distance < 0) break
          const dot = arc.at(distance)
          g.globalAlpha = 0.65 * (1 - j / 16) * (1 - lock)
          g.beginPath()
          g.arc(dot.x, dot.y, 2.4 - j / 9, 0, Math.PI * 2)
          g.fill()
        }
        // Keep the star visible while waiting for a measurement or server
        // validation. Concentric rings distinguish concurrent assignments.
        if (lock > 0) {
          g.globalAlpha = lock
          g.strokeStyle = flight.engine
          g.lineWidth = 1.5
          g.beginPath()
          g.arc(length, 0, 10 + 3 * flight.ring! + 6 * (1 - lock), 0, Math.PI * 2)
          g.stroke()
        }
        g.globalAlpha = 1 - lock
        g.translate(pose.x, pose.y)
        g.rotate(pose.heading)
        g.shadowColor = flight.engine
        g.shadowBlur = 8
        g.fillStyle = flight.engine
        g.fillRect(-17, -1.2, 12, 2.4)
        g.fillStyle = flight.paint
        g.beginPath()
        g.moveTo(9, 0)
        g.lineTo(-7, 6)
        g.lineTo(-4, 0)
        g.lineTo(-7, -6)
        g.fill()
      }
      g.restore()
    }
  }
  const light = g.createRadialGradient(x, y, 0, x, y, 35)
  light.addColorStop(0, "#ffffed")
  light.addColorStop(0.18, "#ffbd54")
  light.addColorStop(0.26, "#ff9223aa")
  light.addColorStop(1, "#ff811000")
  g.fillStyle = light
  g.fillRect(x - 35, y - 35, 70, 70)
  g.font = "bold 11px monospace"
  g.fillStyle = "#ffd593"
  g.textAlign = "center"
  g.shadowBlur = 5
  g.shadowColor = "black"
  g.fillText("SOL  /  HOME", x, y + radius * 0.62 + 16)
  g.shadowBlur = 0
  return animating
}
