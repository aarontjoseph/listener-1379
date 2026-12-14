// Seeded value noise shared by the dust field and illustrative stellar surfaces.
let seed = 1379
function rand() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}
const lut = Float32Array.from({ length: 65536 }, rand)
function noise(x: number, y: number) {
  const a = Math.floor(x),
    b = Math.floor(y),
    p = a + b * 256
  x -= a
  y -= b
  x *= x * (3 - 2 * x)
  y *= y * (3 - 2 * y)
  return (
    ((1 - x) * lut[p & 65535] + x * lut[(p + 1) & 65535]) * (1 - y) +
    ((1 - x) * lut[(p + 256) & 65535] + x * lut[(p + 257) & 65535]) * y
  )
}
function cloud(x: number, y: number) {
  let r = 0
  for (let i = 0, w = 0.5; i < 7; i++, w *= 0.61) {
    r += (noise(x, y) - 0.5) * w
    const t = x
    x = x * 1.73 + y * 1.13 + 4
    y = y * 1.73 - t * 1.13
  }
  return r
}
function surface(
  w: number,
  h: number,
  shade: (x: number, y: number, d: Uint8ClampedArray, i: number) => void,
) {
  const c = document.createElement("canvas")
  c.width = w
  c.height = h
  const g = c.getContext("2d")!,
    im = g.createImageData(w, h)
  for (let j = 0, i = 0; j < h; j++)
    for (let k = 0; k < w; k++, i += 4) {
      shade((2 * k - w) / h, (2 * j - h) / h, im.data, i)
      im.data[i + 3] = 255
    }
  g.putImageData(im, 0, 0)
  return g
}
export function sky() {
  seed = 793
  const g = surface(2100, 1260, (x, y, d, i) => {
    const a = x * 0.93 - y * 0.37 + 0.14,
      b = (x * 0.37 + y * 0.93 + 0.04) * 3.35
    const r = Math.hypot(a, b),
      theta = Math.atan2(b, a),
      f = cloud(x * 4, y * 6),
      n = cloud(x * 23, y * 27),
      grain = rand()
    const arm = Math.sin(2 * theta - 5 * Math.log(0.14 + r) + f * 3 + n * 0.55)
    const haze = Math.exp(-r * 2.1),
      core = Math.exp(-r * 6.3),
      fire = Math.exp(-r * 16)
    const light = Math.max(0, 0.72 + f + n * 0.72 + arm * 0.43)
    const dust = Math.exp(-Math.max(0, n + f * 0.65 + arm * 0.17 - 0.04) * 5)
    const glow =
      (light * 117 * haze + core * 155) * dust * (0.72 + 0.62 * grain)
    const mist = Math.max(0, 1 + f * 2 + n) * Math.exp(-Math.abs(b) * 0.85) * 16
    const hot = core * 70 + fire * 285
    const blue = Math.max(0, 1 - core * 3)
    d[i] = 3 + mist * 0.5 + glow * (1.45 - blue * 0.94) + hot * 1.4 + grain * 3
    d[i + 1] = 7 + mist * 0.87 + glow * (1.07 - blue * 0.31) + hot + grain * 3
    d[i + 2] =
      13 + mist * 1.22 + glow * (0.79 + blue * 0.31) + hot * 0.77 + grain * 4
  })
  g.globalCompositeOperation = "lighter"
  for (let i = 0; i < 115000; i++) {
    let x = rand() * 2100,
      y = rand() * 1260
    if (i > 28000) {
      const r = rand() ** 1.65 * 1.62,
        t =
          2.5 * Math.log(0.14 + r) +
          0.78 +
          (rand() < 0.5 ? Math.PI : 0) +
          (rand() + rand() + rand() - 1.5) * 1.1
      const a = r * Math.cos(t) - 0.14,
        b = (r * Math.sin(t)) / 3.35 - 0.04 + (rand() - 0.5) * 0.045
      x = 1050 + 630 * (a * 0.93 + b * 0.37)
      y = 630 * (b * 0.93 - a * 0.37)
    }
    const s = rand() ** 8,
      l = i < 28000 ? 1 : 0.55
    g.fillStyle = rand() < 0.25 ? "#ffd2a1" : "#b2d6ff"
    g.globalAlpha = (0.08 + s * 0.86) * l
    const w = (0.55 + s * 1.2) * l
    g.fillRect(x, y, w, w)
    if (s > 0.94 && i < 28000) {
      const r = rand() ** 5 * 13 + 2,
        gr = g.createRadialGradient(x, y, 0, x, y, r)
      gr.addColorStop(0, "#acd5ff80")
      gr.addColorStop(1, "#669eff00")
      g.fillStyle = gr
      g.fillRect(x - r, y - r, 2 * r, 2 * r)
      if (r > 12) {
        g.fillStyle = "#effaff"
        g.fillRect(x - 5, y, 11, 0.55)
        g.fillRect(x, y - 5, 0.55, 11)
      }
    }
  }
  return g.canvas
}
export function sun(temp: number) {
  const cool = temp < 4100
  return surface(500, 500, (x, y, d, i) => {
    const r = Math.hypot(x, y) * 1.49,
      z = Math.sqrt(Math.max(0, 1 - r * r))
    const m = cloud(x * 7, y * 7),
      n = cloud(x * 63 + m * 2, y * 63)
    const v =
      r < 1
        ? 0.83 +
          0.32 * z +
          m * 0.8 +
          n * 0.9 +
          rand() * 0.21 +
          0.28 * (1 - z) ** 6
        : Math.exp((1 - r) * 10) * (0.68 + m + n * 0.55) +
          Math.exp((1 - r) * 3) * 0.17
    d[i] = v * 258
    d[i + 1] = v ** 2 * (cool ? 93 : 148)
    d[i + 2] = v ** 3 * (cool ? 23 : 80)
  }).canvas.toDataURL()
}
