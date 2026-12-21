import type { Coverage } from "./standings"
export const flightDuration = 1150
export const rapidFlightDuration = 280
type Flight = {
  started: number
  paint: string
  engine: string
  lane: number
  duration?: number
}
export function launch(host: string, ship: Omit<Flight, "lane">) {
  const group = paths.flights.get(host) ?? []
  let lane = 0
  while (group.some((f) => f.lane === lane)) lane++
  const flight = { ...ship, lane }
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
export function arcPose(length: number, bend: number, t: number) {
  const u = Math.max(0, Math.min(t, 1))
  return {
    x: length * u,
    y: 2 * bend * u * (1 - u),
    heading: Math.atan2(2 * bend * (1 - 2 * u), length),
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
    if (length < 0.5) continue
    for (const flight of group) {
      const bend =
        [1, -1, 0.4][flight.lane] *
        (i % 2 === 0 ? -1 : 1) *
        Math.min(length * (0.36 + 0.045 * (i % 4)), Math.min(w, h) * 0.32)
      g.save()
      g.translate(x, y)
      g.rotate(Math.atan2(dy, dx))
      g.beginPath()
      g.setLineDash([1.5, 5])
      g.lineCap = "round"
      g.strokeStyle = "#ffc470"
      g.lineWidth = 2
      g.moveTo(0, 0)
      g.quadraticCurveTo(length / 2, bend, length, 0)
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
        const progress = t * (0.55 + 0.45 * t)
        const pose = arcPose(length, bend, progress)
        g.setLineDash([])
        g.fillStyle = flight.engine
        for (let j = 1; j <= 15; j++) {
          const u = progress - (j * 3 + 6) / length
          if (u < 0) break
          const dot = arcPose(length, bend, u)
          g.globalAlpha = 0.65 * (1 - j / 16)
          g.beginPath()
          g.arc(dot.x, dot.y, 2.4 - j / 9, 0, Math.PI * 2)
          g.fill()
        }
        g.globalAlpha = 1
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
