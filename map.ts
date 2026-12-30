import radioStars from "./radio-stars.json"
import { fleetSummary } from "./standings"
import { targets } from "./cadence.mjs"
import { paths, drawNetwork } from "./routes"
import data from "./stars.json"
import { sky } from "./art"
export type Star = (typeof data)[number] & {
  planets: typeof data
  xyz: number[]
}
export const stars: Star[] = []
for (const s of data) {
  const existing = stars.find((t) => t.hostname === s.hostname)
  if (existing) {
    existing.planets.push(s)
    continue
  }
  const a = (s.ra * Math.PI) / 180,
    b = (s.dec * Math.PI) / 180,
    r = s.sy_dist * 3.26156
  stars.push({
    ...s,
    planets: [s],
    xyz: [
      Math.cos(b) * Math.cos(a) * r,
      Math.cos(b) * Math.sin(a) * r,
      Math.sin(b) * r,
    ],
  })
}
const a = (108.9588 * Math.PI) / 180,
  b = (47.2404 * Math.PI) / 180,
  r = 16.89 * 3.26156
export const initial: Star = {
  hostname: "HIP 35136",
  ra: 108.9588,
  dec: 47.2404,
  sy_dist: 16.89,
  st_teff: null,
  st_spectype: "G0 V",
  sy_pnum: 0,
  pl_name: "",
  pl_orbsmax: 0,
  planets: [],
  xyz: [
    r * Math.cos(a) * Math.cos(b),
    r * Math.sin(a) * Math.cos(b),
    r * Math.sin(b),
  ],
}
stars.unshift(initial)
for (const { hostname, ra, dec, plx } of radioStars) {
  const a = (ra * Math.PI) / 180,
    b = (dec * Math.PI) / 180,
    sy_dist = 1000 / plx,
    r = sy_dist * 3.26156
  stars.push({
    ...initial,
    hostname,
    ra,
    dec,
    sy_dist,
    st_spectype: "",
    planets: [],
    xyz: [
      r * Math.cos(b) * Math.cos(a),
      r * Math.cos(b) * Math.sin(a),
      r * Math.sin(b),
    ],
  })
}
export const ly = (s: Star) => (s.sy_dist * 3.26156).toFixed(1)
export const name = (s: Star) =>
  ({
    "Proxima Cen": "Proxima Centauri",
    "tau Cet": "Tau Ceti",
    "eps Eri": "Epsilon Eridani",
    "55 Cnc": "55 Cancri",
  })[s.hostname] || s.hostname
export const map = {
  star: null as Star | null,
  system: false,
  labels: true,
  coverage: false,
  radioCoverage: true,
  cadencePeaks: false,
  planetMatches: new Map<string, "published" | "estimated">(),
  transits: new Map<string, boolean>(),
  tour: false,
  quality: "Auto",
  zoom: 1,
  fitRoutes: false,
  yaw: 4.8,
  pitch: 0.4,
  visited: [] as string[],
  bookmarks: new Set<string>(),
  saveOnly: false,
}
export function changeZoom(f: number) {
  map.fitRoutes = false
  const minimum = Math.min(0.38, map.zoom)
  map.zoom = Math.min(7, Math.max(minimum, map.zoom * f))
}
export async function mount(
  el: HTMLElement,
  select: (s: Star, saveOnly: boolean) => void,
  backend: (s: string) => void,
  home: () => void,
) {
  const bg = sky()
  bg.className = "sky"
  el.append(bg)
  const sol = document.createElement("button")
  sol.title = "Sol · Recenter"
  sol.setAttribute("aria-label", "Recenter on Sol")
  sol.className = "solHome"
  sol.onclick = home
  el.append(sol)
  const layer = document.createElement("div")
  layer.className = "markers"
  el.append(layer)
  const overlay = document.createElement("canvas")
  overlay.className = "paths"
  el.insertBefore(overlay, layer)
  const hosts = stars.map((s) => s.hostname)
  const byHost = new Map(hosts.map((host, i) => [host, i]))
  const scales = stars.map((s) => {
    const distance = s.sy_dist * 3.26156
    return Math.log1p(distance / 3) / Math.log1p(82 / 3) / distance
  })
  // Bound all potential destinations before rotation. The arcs' control
  // points lie inside this radius too, so changing probes needs no reframing.
  const extent = Math.max(
    ...stars.map((s, i) => Math.hypot(...s.xyz) * scales[i]),
  )
  const radio = new Set(targets)
  const markers = stars.map((s) => {
    const b = document.createElement("button")
    b.title = "Research " + name(s)
    b.setAttribute("aria-label", name(s))
    b.textContent = name(s)
    layer.append(b)
    b.onclick = (event) => select(s, event.shiftKey)
    return b
  })
  const scale = document.querySelector<HTMLElement>("#scale")!
  function updateAction(i: number) {
    const b = markers[i]
    const label = name(stars[i])
    const detail = b.getAttribute("aria-description")
    const saved = map.bookmarks.has(stars[i].hostname)
    const action = map.saveOnly ? (saved ? "Remove bookmark for " : "Bookmark ") : detail ? "" : "Research "
    b.title = action + label + (detail ? " · " + detail : "")
    if (map.saveOnly) b.setAttribute("aria-pressed", String(saved))
    else b.removeAttribute("aria-pressed")
  }
  let lastSaveOnly = false
  let lastRadio: typeof paths.coverage | undefined
  let lastCoverage = false, lastPeaks = false
  function updateRadioLabels() {
    if (lastRadio === paths.coverage && lastCoverage === map.radioCoverage &&
        lastPeaks === map.cadencePeaks) return
    lastCoverage = map.radioCoverage
    lastPeaks = map.cadencePeaks
    const hosts = new Set([...(lastRadio?.keys() ?? []), ...paths.coverage.keys()])
    lastRadio = paths.coverage
    for (const host of hosts) {
      const i = byHost.get(host)
      if (i === undefined) continue
      const b = markers[i]
      const row = paths.coverage.get(host)
      const peak = map.cadencePeaks && row?.peak
      const details: string[] = []
      if (map.radioCoverage && row) {
        details.push(
          row.measured + "/" + row.windows + " windows analyzed",
          row.probes ? fleetSummary(row) : "No active probes",
          row.eligible + " available to verify",
        )
        b.style.setProperty("--measured", (100 * row.measured) / row.windows + "%")
      }
      if (peak) {
        const value = "S/N " + peak.snr.toFixed(2)
        details.push("Retained " + value, "#" + (peak.id + 1))
        if (peak.frequencyMHz !== undefined)
          details.push(peak.frequencyMHz.toFixed(6) + " MHz · no control within ±100 Hz")
        const badge = b.querySelector<HTMLElement>(".peakBadge") ?? document.createElement("span")
        if (badge.dataset.value !== value) badge.dataset.value = value
        if (!badge.parentNode) {
          badge.className = "peakBadge"
          badge.setAttribute("aria-hidden", "true")
          b.append(badge)
        }
      } else b.querySelector(".peakBadge")?.remove()
      const detail = details.join(" · ")
      if (detail && b.dataset.coverage !== detail) {
        b.dataset.coverage = detail
        b.setAttribute("aria-description", detail)
        updateAction(i)
      } else if (!detail && b.dataset.coverage) {
        delete b.dataset.coverage
        b.removeAttribute("aria-description")
        updateAction(i)
      }
    }
  }
  let yaw = map.yaw,
    pitch = map.pitch,
    zoom = 1,
    tx = 0,
    ty = 0,
    t0 = 0,
    frame = 0,
    slow = 0
  let offsetX = 0,
    offsetY = 0,
    fitted = false,
    labelWidth = 0,
    labelHeight = 0,
    focus: Star | null = null
  let wasMoving = false
  let previous = "",
    frozen = new Set<number>()
  let done = new Set<string>(),
    priorityHosts = new Set<string>(),
    visited = new Set<string>(),
    order = new Set<number>()
  let lastDone: string[] | undefined,
    lastTop: string[] | undefined,
    lastQueued: string[] | undefined,
    lastVisited: string[] | undefined,
    lastBookmarks: Set<string> | undefined,
    lastMatches: typeof map.planetMatches | undefined,
    lastTransits: typeof map.transits | undefined,
    lastFlights = -1
  let animating = false
  let gpu: ((w: number, h: number, q: number) => void) | undefined
  const coords = new Float32Array(stars.length * 3)
  const dots = document.createElement("canvas")
  el.insertBefore(dots, layer)
  const ctx = dots.getContext("2d")!
  const tick = (time: number) => {
    requestAnimationFrame(tick)
    if (map.system || document.hidden) return
    const dt = Math.min(80, time - t0)
    if (dt < 15) return
    t0 = time
    if (map.tour) map.yaw += dt * 0.000052
    const k = 1 - Math.exp(-dt / 170),
      w = el.clientWidth,
      h = el.clientHeight,
      mobile = w < 760
    const baseScale = Math.min(w * 0.66, h * 0.68)
    // Leave space for the normal survey panel on the right or below.
    const fit = map.fitRoutes && !map.star && !map.tour
    const left = mobile ? 14 : 80
    const right = mobile ? w - 14 : w * 0.974 - 306
    const top = mobile ? Math.min(154, h * 0.25) : Math.min(94, h * 0.22)
    const bottom = mobile ? h * 0.67 - 60 : h - 92
    if (fit && baseScale > 0) {
      const radius = Math.max(32, Math.min(right - left, bottom - top) / 2 - 14)
      map.zoom = Math.min(7, radius / (extent * baseScale))
    }
    const delta =
      Math.abs(yaw - map.yaw) +
      Math.abs(pitch - map.pitch) +
      Math.abs(zoom - map.zoom)
    const ease = delta < 0.0001 ? 1 : k
    zoom += (map.zoom - zoom) * ease
    yaw += (map.yaw - yaw) * ease
    pitch += (map.pitch - pitch) * ease
    const active = el.matches(":active")
    const changed =
      lastDone !== paths.done ||
      lastTop !== paths.top ||
      lastQueued !== paths.queued ||
      lastVisited !== map.visited ||
      lastBookmarks !== map.bookmarks ||
      lastSaveOnly !== map.saveOnly ||
      lastMatches !== map.planetMatches ||
      lastTransits !== map.transits ||
      lastFlights !== paths.flightRevision
    const state = [
      w,
      h,
      devicePixelRatio,
      map.labels,
      map.coverage,
      map.radioCoverage,
      map.cadencePeaks,
      paths.revision,
      map.star?.hostname,
      fit,
      map.quality,
      !!gpu,
      map.tour,
    ].join()
    // Coordinates remain in screen space after projection. While the camera
    // is settled, animate just the probe canvas above the cached star field.
    if (
      !changed &&
      !wasMoving &&
      !active &&
      !map.tour &&
      !offsetX &&
      !offsetY &&
      state === previous &&
      delta === 0
    ) {
      if (animating)
        animating = drawNetwork(
          overlay,
          w,
          h,
          tx,
          ty,
          zoom,
          yaw,
          pitch,
          byHost,
          coords,
          time,
        )
      return
    }
    previous = state
    updateRadioLabels()
    if (changed) {
      if (lastMatches !== map.planetMatches || lastTransits !== map.transits) {
        const affected = new Set([
          ...(lastMatches?.keys() ?? []), ...map.planetMatches.keys(),
          ...(lastTransits?.keys() ?? []), ...map.transits.keys(),
        ])
        for (const host of affected) {
          const i = byHost.get(host)!
          const marker = markers[i]
          const tier = map.planetMatches.get(host)
          const transit = map.transits.get(host)
          const details: string[] = []
          function symbol(kind: string, state?: string) {
            const existing = marker.querySelector("." + kind)
            if (!state) return existing?.remove()
            const node = existing ?? document.createElement("span")
            node.className = kind + " " + state
            if (!existing) {
              node.setAttribute("aria-hidden", "true")
              marker.append(node)
            }
          }
          symbol("matchDiamond", tier)
          symbol("transitDip", transit === undefined ? undefined : transit ? "complete" : "available")
          if (tier) details.push("Size and starlight match · " +
            (tier === "published" ? "published radius" : "estimated radius only"))
          if (transit !== undefined) details.push(transit
            ? "TESS transit measured locally" : "TESS light curve available")
          const detail = details.join(" · ")
          if (detail) marker.setAttribute("aria-description", detail)
          else marker.removeAttribute("aria-description")
          updateAction(i)
        }
        lastMatches = map.planetMatches
        lastTransits = map.transits
      }
      lastDone = paths.done
      lastTop = paths.top
      lastQueued = paths.queued
      lastVisited = map.visited
      if (lastSaveOnly !== map.saveOnly || (map.saveOnly && lastBookmarks !== map.bookmarks))
        markers.forEach((_, i) => updateAction(i))
      lastSaveOnly = map.saveOnly
      lastBookmarks = map.bookmarks
      lastFlights = paths.flightRevision
      done = new Set(lastDone)
      priorityHosts = new Set(lastTop)
      visited = new Set(lastVisited)
      order = new Set()
      for (const host of [
        ...paths.flights.keys(),
        ...map.transits.keys(),
        ...map.planetMatches.keys(),
        hosts[0],
        ...lastTop,
        ...lastQueued,
        ...lastDone,
      ]) {
        const i = byHost.get(host)
        if (i !== undefined) order.add(i)
      }
      for (let i = 0; i < hosts.length; i++) order.add(i)
    }
    const sc = baseScale * zoom
    const c = Math.cos(yaw),
      u = Math.sin(yaw),
      v = Math.cos(pitch),
      j = Math.sin(pitch)
    for (let i = 0; i < stars.length; i++) {
      const [x, y, z] = stars[i].xyz,
        d = x * u + y * c,
        factor = sc * scales[i]
      coords[i * 3] = (x * c - y * u) * factor
      coords[i * 3 + 1] = (d * j - z * v) * factor
      coords[i * 3 + 2] = d * v + z * j
    }
    const si = stars.indexOf(map.star!),
      x0 = si < 0 ? 0 : coords[si * 3],
      y0 = si < 0 ? 0 : coords[si * 3 + 1]
    // Ease pivot changes separately so zoom and rotation keep the target fixed.
    const targetX = fit ? (left + right) / 2 : w * 0.5 - x0,
      targetY = fit ? (top + bottom) / 2 : h * (mobile ? 0.42 : 0.5) - y0
    // Rotation keeps names stable, but a new layout invalidates their spacing.
    if (fitted !== fit || labelWidth !== w || labelHeight !== h) {
      frozen.clear()
      labelWidth = w
      labelHeight = h
    }
    if (focus !== map.star || fitted !== fit) {
      focus = map.star
      fitted = fit
      offsetX = frame ? tx - targetX : 0
      offsetY = frame ? ty - targetY : 0
    }
    offsetX *= 1 - k
    offsetY *= 1 - k
    if (Math.abs(offsetX) + Math.abs(offsetY) < 0.05) offsetX = offsetY = 0
    tx = targetX + offsetX
    ty = targetY + offsetY
    if (frame++ > 50 && dt > 44) slow++
    const q =
      map.quality === "High"
        ? 2
        : map.quality === "Eco" || (slow > 25 && map.quality === "Auto")
          ? 1
          : Math.min(devicePixelRatio, 1.5)
    bg.style.transform =
      "translate(-50%,-50%) translate(" +
      (-Math.sin(yaw - 4.8) * 2 - 6) +
      "%," +
      (pitch * 3 + 3) +
      "%) scale(" +
      (1.15 + Math.log(zoom) * 0.065) +
      ")"
    const moving =
      delta > 0.0002 ||
      Math.abs(tx - targetX) + Math.abs(ty - targetY) > 0.08 ||
      active
    wasMoving = moving
    const next = new Set<number>()
    const rects: number[][] = []
    if (!gpu) {
      dots.width = w
      dots.height = h
      ctx.fillStyle = "#ddf1ff"
    }
    for (const i of order) {
      const p = i * 3,
        x = (coords[p] += tx),
        y = (coords[p + 1] += ty),
        b = markers[i],
        s = stars[i]
      const on = i === si,
        seen = visited.has(s.hostname)
      if (!gpu) {
        ctx.beginPath()
        ctx.arc(x, y, 1.4, 0, 7)
        ctx.fill()
      }
      const priority = priorityHosts.has(s.hostname)
      const label =
        map.labels &&
        !map.tour &&
        (moving && frame > 1
          ? frozen.has(i)
          : s.hostname.length < 16 &&
            x > 32 &&
            x < w - 100 &&
            y > 106 &&
            Math.hypot(x - tx, y - ty) > 80 &&
            (x > 300 || y > 215) &&
            y < h - 95 &&
            (mobile || x < w - 415 || y < 145) &&
            (!mobile || y < h * 0.65) &&
            (si < 0 || Math.hypot(x - (tx + x0), y - (ty + y0)) > 115) &&
            rects.length < (mobile ? 4 : 11) &&
            rects.every(
              ([a, b]) => Math.abs(x - a) > 154 || Math.abs(y - b) > 72,
            ))
      if (label) {
        rects.push([x, y])
        next.add(i)
      }
      const coverage = map.radioCoverage && paths.coverage.get(s.hostname)
      const cls =
        (on ? "selected " : label ? "label " : "") +
        (map.coverage && seen ? "visited " : "") +
        (map.bookmarks.has(s.hostname) ? "bookmarked " : "") +
        (paths.flights.has(s.hostname)
          ? "scanning "
          : done.has(s.hostname)
            ? "screened "
            : priority
              ? "promising "
              : "") +
        (i === 0 || radio.has(s.hostname) ? "radioNode " : "") +
        (coverage && coverage.measured ? "measured " : "") +
        (coverage && coverage.eligible ? "checkable " : "") +
        (coverage && coverage.active ? "occupied " : "") +
        (on && x > w - (mobile ? 150 : 465) ? "edge" : "")
      if (b.className !== cls) b.className = cls

      b.style.transform =
        "translate3d(" + x.toFixed(1) + "px," + y.toFixed(1) + "px,0)"
    }
    if (!moving || frame === 1) frozen = next
    sol.style.transform = "translate(" + tx + "px," + ty + "px)"
    sol.hidden = map.tour
    if (!map.tour)
      animating = drawNetwork(
        overlay,
        w,
        h,
        tx,
        ty,
        zoom,
        yaw,
        pitch,
        byHost,
        coords,
        time,
      )
    scale.style.width = "100px"
    const unit = zoom.toFixed(1) + (fit ? "× · ROUTES" : "× · LOG SCALE")
    if (scale.textContent !== unit) scale.textContent = unit
    gpu?.(w, h, q)
  }
  requestAnimationFrame(tick)
  try {
    const T = await import("three/webgpu")
    const renderer = new T.WebGPURenderer({ alpha: true, antialias: true })
    await renderer.init()
    const camera = new T.OrthographicCamera(0, 1, 0, -1, 0.1, 500)
    camera.position.z = 200
    const scene = new T.Scene()
    const sprite = document.createElement("canvas")
    sprite.width = sprite.height = 64
    const g = sprite.getContext("2d")!,
      grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    ;["#ffffff", "#cceaffdd", "#7abfff45", "#6699ff00"].forEach((col, i) =>
      grad.addColorStop([0, 0.1, 0.24, 1][i], col),
    )
    g.fillStyle = grad
    g.fillRect(0, 0, 64, 64)
    const mat = new T.MeshBasicMaterial({
      map: new T.CanvasTexture(sprite),
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    })
    const matrix = new T.Matrix4()
    const points = new T.InstancedMesh(
      new T.PlaneGeometry(18, 18),
      mat,
      stars.length,
    )
    points.frustumCulled = false
    scene.add(points)
    el.insertBefore(renderer.domElement, overlay)
    let last = ""
    gpu = (w, h, q) => {
      const key = [w, h, q].join()
      if (key !== last) {
        renderer.setPixelRatio(q)
        renderer.setSize(w, h)
        camera.right = w
        camera.bottom = -h
        camera.updateProjectionMatrix()
        last = key
      }
      for (let i = 0; i < coords.length; i += 3)
        points.setMatrixAt(
          i / 3,
          matrix.makeTranslation(coords[i], -coords[i + 1], coords[i + 2]),
        )
      points.instanceMatrix.needsUpdate = true
      renderer.render(scene, camera)
    }
    dots.remove()
    backend("isWebGPUBackend" in renderer.backend ? "WebGPU" : "WebGL2")
  } catch {
    backend("Canvas")
  }
}
