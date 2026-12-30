import "./style.css"
import { Survey, useSurvey, profile } from "./survey"
import { publicMode, storageBlocked } from "./workspace"
import React, { useEffect, useState, useRef, useMemo } from "react"
import { createRoot } from "react-dom/client"
import {
  Orbit,
  BookOpen,
  Bookmark,
  Settings2,
  Maximize,
  Minimize,
  Search,
  X,
  Plus,
  Minus,
  Scan,
  Crosshair,
  Layers,
  ArrowUpRight,
  ArrowLeft,
  Play,
  Pause,
  ChevronRight,
  Globe2,
  Check,
} from "lucide-react"
import {
  stars,
  initial,
  mount,
  map,
  changeZoom,
  ly,
  name,
  type Star,
} from "./map"
import { sun } from "./art"
import "@fontsource/space-grotesk/latin-500.css"
import "@fontsource/space-grotesk/latin-700.css"
import "@fontsource/ibm-plex-mono/latin-400.css"

import { Expedition, useResearch, pages } from "./expedition"
import { Radio, Trophy } from "lucide-react"
function read(key: string): string[] | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "[]")
    if (Array.isArray(value) && value.every((item) => typeof item === "string"))
      return value
  } catch {
    // Don't overwrite an unreadable list when a pilot tries to add to it.
  }
  return null
}
const write = (key: string, list: string[]) =>
  localStorage.setItem(key, JSON.stringify(list))
map.visited = read("visits") ?? []
function App() {
  const [s, pick] = useState<Star | null>(null),
    [panel, show] = useState(""),
    [query, filter] = useState(""),
    [bookmarks, save] = useState(() => read("saved")),
    [system, enter] = useState(false),
    [tour, play] = useState(false),
    [backend, render] = useState("Starting"),
    [full, expand] = useState(false),
    [, update] = useState(0)
  const research = useResearch()
  const field = useRef<HTMLDivElement>(null),
    drag = useRef(new Map<number, number[]>()),
    navigating = useRef(false)
  const art = useMemo(() => sun(s?.st_teff || 3500), [s])
  const saved = useMemo(() => bookmarks ?? [], [bookmarks])
  const selected = s && saved.includes(s.hostname)
  const actions = useSurvey(research, choose, saved)
  const [peakError, setPeakError] = useState(false)
  const peaks = useMemo(() => [...actions.coverage].flatMap(([host, row]) =>
    row.peak ? [{ host, ...row.peak }] : []
  ).sort((a, b) => b.snr - a.snr || a.id - b.id), [actions.coverage])
  const [saveError, setSaveError] = useState(bookmarks === null)
  const [savingStars, setSavingStars] = useState(false)
  function bookmark(target: Star) {
    try {
      const list = read("saved")
      if (!list) return setSaveError(true)
      const next = list.includes(target.hostname)
        ? list.filter((v) => v !== target.hostname)
        : [...list, target.hostname]
      write("saved", next)
      save(next)
      setSaveError(false)
    } catch {
      setSaveError(true)
    }
  }
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === "saved" || event.key === null) {
        const next = read("saved")
        save(next)
        setSaveError(next === null)
      }
    }
    window.addEventListener("storage", sync)
    return () => window.removeEventListener("storage", sync)
  }, [])
  useEffect(() => {
    map.bookmarks = new Set(saved)
  }, [saved])
  const selectStar = useRef(actions.select)
  selectStar.current = actions.select
  function choose(t: Star | null) {
    if (t && map.fitRoutes) {
      map.fitRoutes = false
      map.zoom = 1
    }
    pick(t)
    map.star = t
    show("")
    filter("")
    map.system = false
    enter(false)
  }
  function switchPanel(p: string) {
    show(panel === p ? "" : p)
    filter("")
  }
  function cinematic(on: boolean) {
    map.tour = on
    play(on)
    show("")
    if (!on) reset()
    if (on) {
      choose(map.star || initial)
      map.zoom = 1.6
    }
  }
  function visit() {
    if (!s) return
    const previous = read("visits")
    map.visited = [...new Set([...(previous ?? map.visited), s.hostname])]
    if (previous) {
      try {
        write("visits", map.visited)
      } catch {
        // Keep the visit in memory even if storage is full.
      }
    }
    map.system = true
    enter(true)
    show("")
  }
  function reset() {
    map.fitRoutes = false
    map.yaw = 4.8
    map.pitch = 0.4
    map.zoom = 1
  }
  useEffect(() => {
    mount(
      field.current!,
      (star, saveOnly) =>
        saveOnly || map.saveOnly ? bookmark(star) : selectStar.current(star),
      render,
      () => {
        choose(null)
        reset()
      },
    )
    document.onfullscreenchange = () => expand(!!document.fullscreenElement)
  }, [])
  useEffect(() => {
    document.onkeydown = (e) => {
      if (document.querySelector(".launch")) return
      if (e.key === "Escape") {
        if (map.tour) cinematic(false)
        else if (panel) show("")
        else if (map.system) choose(map.star)
        else choose(null)
      }
    }
  }, [panel])
  useEffect(() => {
    if (!tour) return
    const interval = setInterval(() => {
      choose(stars[(stars.indexOf(map.star!) + 1) % stars.length])
      map.zoom = 1.2 + Math.random() * 1.4
    }, 10500)
    return () => clearInterval(interval)
  }, [tour])
  const list = stars.filter(
    (t) =>
      (panel !== "Saved" || saved.includes(t.hostname)) &&
      (name(t) + " " + t.hostname).toLowerCase().includes(query.toLowerCase()),
  )
  const menu = ["Star cloud", "Missions", "Network", "Star catalog", "Saved"]
  function begin(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    const d = drag.current
    // Keep a short tap on its original star, even if the camera is easing.
    // A crowded map must also allow a rotation or pinch starting on a star.
    const capture = (e.target as Element).closest("button") ?? e.currentTarget
    capture.setPointerCapture(e.pointerId)
    navigating.current = d.size > 0
    d.set(e.pointerId, [e.clientX, e.clientY])
  }
  function move(e: React.PointerEvent) {
    const d = drag.current,
      a = d.get(e.pointerId)
    if (!a) return
    const b = [e.clientX, e.clientY]
    if (!navigating.current) {
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 6) return
      navigating.current = true
    }
    d.set(e.pointerId, b)
    if (d.size === 2) {
      const other = [...d.values()].find((t) => t !== b)!
      const dist = (x: number[]) => Math.hypot(x[0] - other[0], x[1] - other[1])
      if (dist(a) && dist(b)) changeZoom(dist(b) / dist(a))
    } else if (d.size === 1) {
      map.yaw += (b[0] - a[0]) * 0.005
      map.pitch = Math.max(
        -1.57,
        Math.min(1.57, map.pitch + (b[1] - a[1]) * 0.005),
      )
    }
  }
  return (
    <main className={tour ? "tour" : system ? "inside" : ""}>
      <div
        ref={field}
        id="field"
        onWheel={(e) => changeZoom(Math.exp(-e.deltaY * 0.0012))}
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={(e) => {
          const start = drag.current.get(e.pointerId)
          if (start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) >= 6)
            navigating.current = true
          drag.current.delete(e.pointerId)
        }}
        onPointerCancel={(e) => drag.current.delete(e.pointerId)}
        onLostPointerCapture={(e) => drag.current.delete(e.pointerId)}
        onClickCapture={(e) => {
          // The browser can synthesize a click after releasing capture.
          // Do not launch a scan, spend a review or bookmark after a drag.
          if (navigating.current && e.detail !== 0) {
            e.preventDefault()
            e.stopPropagation()
          }
        }}
      />
      <div className="vignette" />
      {system && s && (
        <div className="system">
          <img src={art} />
          {[...s.planets]
            .sort((a, b) => (a.pl_orbsmax || 0) - (b.pl_orbsmax || 0))
            .map((p, i) => {
              const r = 30 + (i * 64) / Math.max(1, s.planets.length - 1),
                theta = i * 2.4 + 0.3
              return (
                <div
                  className="orbit"
                  key={p.pl_name}
                  style={{ width: r + "%" }}
                >
                  <i
                    style={{
                      left: 50 + 50 * Math.cos(theta) + "%",
                      top: 50 + 50 * Math.sin(theta) + "%",
                    }}
                  >
                    {p.pl_name.slice(s.hostname.length)}
                  </i>
                </div>
              )
            })}
        </div>
      )}
      {!tour && (
        <>
          <header>
            <button
              className="brand"
              onClick={() => {
                choose(null)
                reset()
              }}
            >
              <svg viewBox="0 0 44 40" width="44">
                {[6, 14, 24, 12, 38, 26, 10, 18, 6].map((v, i) => (
                  <rect
                    key={i}
                    x={i * 5}
                    width="3"
                    y={20 - v / 2}
                    height={v}
                    fill="currentColor"
                  />
                ))}
              </svg>
              LISTENER <strong>1379</strong>
            </button>
            <nav>
              {menu.map((m, i) => {
                const Icon = [Orbit, Radio, Trophy, BookOpen, Bookmark][i]
                return (
                  <button
                    title={m}
                    key={m}
                    className={
                      (menu.includes(panel) ? panel : menu[0]) === m
                        ? "active"
                        : ""
                    }
                    onClick={() =>
                      i ? switchPanel(m) : (choose(null), reset())
                    }
                  >
                    <Icon />
                    <span>
                      {publicMode && m === "Network" ? "Public beta" : m}
                      {m === "Saved" && !!saved.length && " · " + saved.length}
                    </span>
                  </button>
                )
              })}
            </nav>
            <div className="actions">
              <button title="Mission briefing" onClick={() => show("Briefing")}>
                ?
              </button>
              <button title="Settings" onClick={() => switchPanel("Settings")}>
                <Settings2 />
              </button>
              {document.fullscreenEnabled && (
                <button
                  title="Fullscreen"
                  onClick={() =>
                    full
                      ? document.exitFullscreen()
                      : document.documentElement.requestFullscreen()
                  }
                >
                  {full ? <Minimize /> : <Maximize />}
                </button>
              )}
            </div>
          </header>
          <section className="skyHeading">
            {saveError && (
              <p role="alert">
                Could not save bookmark. Check browser storage.
              </p>
            )}
            {system ? (
              <button onClick={() => choose(s)}>
                <ArrowLeft /> Back to map
              </button>
            ) : (
              <>
                <small>
                  <span className="dash" /> MILKY WAY <ChevronRight /> ORION ARM
                </small>
                <h1>{s ? name(s) : "Search for life"}</h1>
                {savingStars ? (
                  <button
                    className="finishSaving"
                    onClick={() => {
                      map.saveOnly = false
                      setSavingStars(false)
                    }}
                  >
                    Tap stars to save or remove · {saved.length} saved · Done
                  </button>
                ) : s ? (
                  <button
                    className="returnSol"
                    onClick={() => {
                      choose(null)
                      reset()
                    }}
                  >
                    <ArrowLeft /> Return to the Sun · {ly(s)} ly
                  </button>
                ) : (
                  <p>Select a star to see why it’s worth searching.</p>
                )}
              </>
            )}
          </section>
          {!system && (
            <div className="zoom box">
              <button title="Zoom in" onClick={() => changeZoom(1.45)}>
                <Plus />
              </button>
              <button title="Zoom out" onClick={() => changeZoom(1 / 1.45)}>
                <Minus />
              </button>
              <button
                title="Fit probe routes"
                aria-label="Fit probe routes"
                onClick={() => {
                  choose(null)
                  map.fitRoutes = true
                }}
              >
                <Scan />
              </button>
              <button
                title="Return to the Sun"
                onClick={() => {
                  choose(null)
                  reset()
                }}
              >
                <Crosshair />
              </button>
              <button
                aria-label="Bookmark mode"
                aria-pressed={savingStars}
                title="Bookmark mode · Tap stars to save or remove without scanning"
                onClick={() => {
                  map.saveOnly = !savingStars
                  setSavingStars(!savingStars)
                }}
              >
                <Bookmark fill={savingStars ? "currentColor" : "none"} />
              </button>
            </div>
          )}
          {s && system && (
            <aside className="box intel">
              <div className="cap">
                <small>
                  <Scan /> SYSTEM INTEL
                </small>
                <button title="Close details" onClick={() => choose(null)}>
                  <X />
                </button>
              </div>
              <div className="hero">
                <img src={art} alt="Illustrative stellar surface" />
                <div>
                  <h2>{name(s)}</h2>
                  <p>
                    {s.st_spectype || "Unclassified"}{" "}
                    {s.st_teff &&
                      " / " +
                        Math.round(s.st_teff).toLocaleString("en-US") +
                        " K"}
                  </p>
                </div>
                <button
                  title={selected ? "Remove bookmark" : "Save target"}
                  onClick={() => bookmark(s)}
                >
                  <Bookmark
                    fill={selected ? "#ffae56" : "none"}
                    color={selected ? "#ffae56" : undefined}
                  />
                </button>
              </div>
              <div className="details">
                <div className="stats">
                  <div>
                    Distance
                    <strong>
                      {ly(s)} <em>LY</em>
                    </strong>
                  </div>
                  <div>
                    Known planets
                    <strong>{s === initial ? "—" : s.sy_pnum}</strong>
                  </div>
                </div>
                <small>PLANET / EARTH RADII / FLUX</small>
                <div className="planets">
                  {profile(s).planets.map((p) => (
                    <p key={p.planet}>
                      {p.planet}
                      <span>
                        {p.radius ? (p.estimated ? "~" : "") + p.radius : "—"} /{" "}
                        {p.flux ? p.flux + "×" : "—"} {p.match ? "✓" : ""}
                      </span>
                    </p>
                  ))}
                </div>
                <p>~ Estimated radius · ✓ Screen match</p>
                <p>Orbits are illustrative.</p>
                <button className="primary" onClick={() => choose(s)}>
                  Return to map
                  <ArrowLeft />
                </button>{" "}
              </div>
            </aside>
          )}
          {!system && (
            <footer>
              <button className="box" onClick={() => switchPanel("Layers")}>
                <Layers />
                Map layers
              </button>
              <button className="box" onClick={() => cinematic(true)}>
                <Play />
                Cinematic
              </button>
            </footer>
          )}
        </>
      )}
      <Survey
        actions={actions}
        selected={s}
        choose={choose}
        show={show}
        visit={visit}
        compact={tour || system}
      />
      <div className="scale" hidden={tour || system}>
        <div id="scale" />
        ├──────────┤
      </div>
      {!tour && (
        <a
          className="archiveCredit"
          href="https://exoplanetarchive.ipac.caltech.edu/docs/API_PS_columns.html"
          target="_blank"
          rel="noreferrer"
        >
          NASA Exoplanet Archive <ArrowUpRight />
        </a>
      )}
      {tour && (
        <div className="caption">
          <small>OBSERVATORY TOUR</small>
          <h2>
            {s && name(s)} · {s && ly(s)} LY
          </h2>
          <button className="box" onClick={() => cinematic(false)}>
            <Pause />
            Exit cinematic
          </button>
        </div>
      )}
      <Expedition
        page={panel}
        go={show}
        state={research}
        coverage={actions.coverage}
        planRepeats={actions.planRepeats}
        focusHost={(host) => {
          const target = stars.find((t) => t.hostname === host)
          if (target) choose(target)
        }}
        running={!!actions.queue.length || !!actions.auto || actions.reviewing}
      />
      {panel && !panel.startsWith("Inspect/") && !pages.includes(panel) && (
        <div className="shade" onClick={() => show("")}>
          <article className="box" onClick={(e) => e.stopPropagation()}>
            <div className="cap">
              <h2>{panel}</h2>
              <button title="Close" onClick={() => show("")}>
                <X />
              </button>
            </div>
            {panel === "Settings" ? (
              <>
                <p>
                  Renderer <span>{backend}</span>
                </p>
                <p>Render resolution</p>
                <div className="row">
                  {["Auto", "Eco", "High"].map((q) => (
                    <button
                      key={q}
                      className={map.quality === q ? "active" : ""}
                      onClick={() => {
                        map.quality = q
                        update((x) => x + 1)
                      }}
                    >
                      {q}
                    </button>
                  ))}
                </div>
                <p>
                  Drag to rotate. Scroll or pinch to zoom. You can start either
                  gesture on a star without launching. Tap a star to
                  queue research. Turn on Bookmark mode or Shift-click to toggle a bookmark without
                  scanning. Distance uses a logarithmic scale. The solar orbits
                  and dotted transmissions are illustrations.
                </p>
                <p>
                  Positions are relative to the Sun. The galaxy backdrop and
                  stellar surfaces are illustrations. Visits and bookmarks stay
                  on this device.
                </p>
              </>
            ) : panel === "Layers" ? (
              <>
                {(["labels", "coverage", "radioCoverage"] as const).map((k) => (
                  <button
                    key={k}
                    aria-pressed={map[k]}
                    onClick={() => {
                      map[k] = !map[k]
                      update((x) => x + 1)
                    }}
                  >
                    {k === "labels"
                      ? "System names"
                      : k === "coverage"
                        ? "Highlight visited systems"
                        : "Radio window coverage"}
                    {map[k] && <Check />}
                  </button>
                ))}
                <button aria-pressed={map.cadencePeaks} onClick={() => {
                  map.cadencePeaks = !map.cadencePeaks
                  update(x => x + 1)
                }}>
                  Cadence signal strength
                  {map.cadencePeaks && <Check />}
                </button>
                {map.cadencePeaks && (
                  <>
                    <p>
                      Gold bars mark the highest retained signal-to-noise ratio (S/N)
                      per star in analyzed cadence windows. Strong interference can
                      survive these checks. S/N cannot predict life.
                    </p>
                    <button aria-pressed={actions.widePeaks}
                      onClick={() => actions.setWidePeaks(!actions.widePeaks)}>
                      Exclude control matches within ±100 Hz
                      {actions.widePeaks && <Check />}
                    </button>
                    {actions.widePeaks && (
                      <p>
                        Only hits without a match in other sequences’ control pointings
                        within ±100 Hz are ranked. Wider matches can still occur.
                      </p>
                    )}
                    {!actions.ready || actions.offline ? <p>Radio coverage unavailable.</p>
                      : !peaks.length ? <p>No retained cadence hits in this selection.</p>
                      : peaks.map(({ host, id, snr }) => (
                        <button key={host} onClick={() => choose(stars.find(t => t.hostname === host)!)}>
                          Center on {host} · S/N {snr.toFixed(2)} · #{id + 1}
                        </button>
                      ))}
                    {actions.ready && !actions.offline && actions.eligiblePeaks.length > 0 && (
                      <>
                        <button disabled={!!actions.auto || !!actions.queue.length || actions.reviewing}
                          onClick={() => {
                            try {
                              setPeakError(!actions.planPeaks())
                            } catch {
                              setPeakError(true)
                            }
                          }}>
                          Plan peak repeats · {actions.eligiblePeaks.length}
                        </button>
                        <p>
                          Prepare one eligible window per displayed star. This replaces
                          the repeat plan without launching probes or enabling AI.
                          {actions.firstRepeatOnly && " First repeats only."}
                        </p>
                        {peakError && <p role="alert">Could not prepare repeats. Refresh Network and try again.</p>}
                      </>
                    )}
                  </>
                )}
                <button aria-pressed={actions.tessLayer}
                  onClick={() => actions.setTessLayer(!actions.tessLayer)}>
                  TESS transit coverage
                  {actions.tessLayer && <Check />}
                </button>
                {actions.tessLayer && (
                  <>
                    <p>
                      {actions.tessSystems.length - actions.tessRemaining} of {actions.tessSystems.length} known
                      transits measured locally. White dips mark available light curves.
                      Teal dips mark completed measurements. Catalog screens alone do not count.
                    </p>
                    {actions.tessSystems.map(t => (
                      <button key={t.hostname} onClick={() => choose(t)}>
                        Center on {name(t)} · {actions.tessTargets.includes(t) ? "Unmeasured" : "Measured"}
                      </button>
                    ))}
                  </>
                )}
                <button aria-pressed={actions.matchLayer}
                  onClick={() => actions.setMatchLayer(!actions.matchLayer)}>
                  Planet matches
                  {actions.matchLayer && <Check />}
                </button>
                {actions.matchLayer && (
                  <>
                    <p>
                      Solid diamonds mark {actions.publishedTotal} systems with published radii.
                      Dashed diamonds mark {actions.estimatedTotal} with estimates only.
                      This size and starlight screen cannot predict life.
                    </p>
                    {actions.nextMatch && (
                      <button onClick={() => choose(actions.nextMatch!)}>
                        Center on {name(actions.nextMatch)} without scanning
                      </button>
                    )}
                  </>
                )}
                <p>
                  {map.visited.length} of {stars.length} systems visited on this
                  device. Teal stars show your research. Dotted routes appear
                  only during a scan.
                </p>
                <p>
                  Blue rings mark radio targets. Teal arcs show the fraction of
                  archived windows analyzed by this network. Amber marks active
                  work. Violet marks windows you can verify. Select a target for
                  counts and evidence.
                </p>
              </>
            ) : (
              <>
                <label>
                  <Search />
                  <input
                    autoFocus
                    placeholder="Find a star system"
                    value={query}
                    onChange={(e) => filter(e.target.value)}
                  />
                </label>
                <p>
                  Use the bookmark to save a target without scanning. Choose
                  Saved planets in the star cloud to screen your list.
                </p>
                {saveError && (
                  <p role="alert">
                    Could not save bookmark. Check browser storage.
                  </p>
                )}
                <div className="list">
                  {list.map((t) => (
                    <div key={t.hostname} className="catalogTarget">
                      <button onClick={() => actions.select(t)}>
                        <Globe2 />
                        {name(t)}
                        <span>{ly(t)} LY</span>
                      </button>
                      <button
                        aria-label={"Bookmark " + name(t)}
                        aria-pressed={saved.includes(t.hostname)}
                        onClick={() => bookmark(t)}
                      >
                        <Bookmark
                          fill={
                            saved.includes(t.hostname) ? "currentColor" : "none"
                          }
                        />
                      </button>
                    </div>
                  ))}
                  {!list.length && (
                    <p>
                      {query
                        ? "No matching systems."
                        : "Open Star catalog to bookmark systems."}
                    </p>
                  )}
                </div>
              </>
            )}
          </article>
        </div>
      )}
    </main>
  )
}
function StorageHelp() {
  return (
    <section className="storageHelp" role="alert">
      <small>LISTENER 1379</small>
      <h1>Browser storage is blocked</h1>
      <p>
        Listener needs site data to open your survey log and check your daily
        token budget. Scans and AI reviews have not started.
      </p>
      <p>
        Allow cookies and site data for <strong>{location.hostname}</strong> in
        this browser, then retry. Keep existing site data to preserve your scans
        and usage history.
      </p>
      <button onClick={() => location.reload()}>Retry Listener</button>
    </section>
  )
}
createRoot(document.getElementById("root")!).render(
  storageBlocked ? <StorageHelp /> : <App />,
)
