import { targets, hostFor, describe, radioPlan, parseRadioPlan, fleetFlags } from "./cadence.mjs"
import { campaigns, contains, scope, identity } from "./campaigns.mjs"
const radio = (star: Star) =>
  star === initial || targets.includes(star.hostname)
import { factory, hulls, type Ship } from "./Fleet"
import { measure } from "./probe"
import { archiveMatch, controlReason, matchesRepeat, prioritizeControls, widePeak } from "./radio-review"
import { mergeRegistries, registry, registryFlags } from "./registry.mjs"
import { inspectFleet } from "./fleet-summary.mjs"
import { checkedPoints, same } from "./replay.mjs"
import { claimWindow, submitMeasurement, RequestRefused } from "./submission"
import { RadioChecks, radioContext, gridContext } from "./RadioChecks"
import { describeTiming, timingContext, count as powerCount, rows as powerRows, width as powerWidth } from "./science.mjs"
import { useState, useRef, useEffect, useMemo } from "react"
import { Radio, ChevronRight, X, Sparkles } from "lucide-react"
import { initial, stars, name, ly, map, type Star } from "./map"
import planets from "./planets.json"
import { flightDuration, rapidFlightDuration, launch, paths } from "./routes"
import { api, chatSetup, ClaimDeferred, SignInWait, useResearch } from "./expedition"

import "./survey.css"
import {
  campaignCoverage,
  pilotProgress,
  systemPlan,
  fleetSummary,
  verificationWindows,
  teamFirstPasses,
} from "./standings"
import {
  planetPlan,
  parsePlan,
  planLimit,
  assignment,
  criteria,
  compareCuts,
  radiusCuts,
  fluxCuts,
  planetRun,
  parseSurvey,
  partReport,
  combineReports,
  reportLimit,
} from "./planet-plan"
const presetModes = [
  "Planets",
  "Saved",
  "Nearby",
  "Matches",
  "TESS",
  "Radio",
  "Verify",
  "Priority",
  "Watch",
] as const
type AutoMode = (typeof presetModes)[number] | "Team" | "Registry"
const radii = [5, 10, 15, 20, 30, 50, 80]
const nearbyOrders = {
  distance: "Nearest first",
  priority: "Catalog priority",
  sweep: "Priority by 10 ly band",
  coverage: "Most screenable planets",
}
type NearbyOrder = keyof typeof nearbyOrders
const nearbyFilters = {
  all: "All planet systems",
  published: "Published matches",
  matches: "All matches",
}
type NearbyFilter = keyof typeof nearbyFilters
const centers = [...stars].sort((a, b) => name(a).localeCompare(name(b)))
// Use the original Cartesian catalog positions in light-years, before
// compression, projection or camera rotation.
function separation(target: Star, center: Star | null) {
  const [x, y, z] = target.xyz
  const [cx, cy, cz] = center?.xyz ?? [0, 0, 0]
  return Math.hypot(x - cx, y - cy, z - cz)
}
type SavedMode = "radio" | "published" | "estimated" | "tess"
type SavedTarget = { kind: Exclude<SavedMode, "radio">; host: string }
const radioScopes = {
  all: "All windows",
  flags: "Flags only",
  unmatched: "Flags without close matches",
  wide: "No control within ±100 Hz",
  run: "This run only",
  runUnmatched: "This run · No close match",
  runWide: "This run · No control within ±100 Hz",
  returned: "Selected before sign-in",
}
type RadioScope = keyof typeof radioScopes
type ScanTask = {
  target: Star
  automatic?: AutoMode
  manualPilot?: string
  waitForSlot?: boolean
  verify: boolean
  repeatId?: number
  exclusiveFirst?: boolean
  probe?: string
}
const widerCheck =
  "Cadence only. At least one retained hit must have no control match within ±100 Hz in the other sequences. Wider matches and interference remain possible."
const repeatFilters = {
  all: "All eligible flags",
  unmatched: "No close match",
  "no-control-100": "No control within ±100 Hz",
  matched: "Close match",
  unknown: "Comparison unavailable",
}
type RepeatFilter = keyof typeof repeatFilters
const scanMinutes = [0, 1, 5, 15, 30, 60, 120]
const scanLimits = [0, 1, 2, 3, 5, 10, 25, 50, 100, 200, 400]
const matchGoals = [1, 2, 3]
const reviewLimits = [0, 1, 2, 3, 5, 10, 25, 50, 100]
const maxReviewCount = reviewLimits[reviewLimits.length - 1]
function validReviewLimit(n: number) {
  return Number.isSafeInteger(n) && n >= 0 && n <= maxReviewCount
}
const runTokenLimits = [0, 1000, 5000, 10000, 25000, 50000, 100000]
const reviewFilters = {
  all: "All eligible results",
  flags: "Radio flags only",
  fresh: "New radio flags only",
  unmatched: "Flags without close matches",
  "no-control-100": "No control within ±100 Hz",
  published: "Published matches",
  matches: "All planet matches",
}
type ReviewFilter = keyof typeof reviewFilters
function reviewOptions(mode: AutoMode): ReviewFilter[] {
  if (mode === "Priority")
    return ["all", "flags", "fresh", "unmatched", "no-control-100"]
  if (mode === "Radio")
    return ["all", "flags", "unmatched", "no-control-100"]
  if (usesRadio(mode)) return ["all", "unmatched", "no-control-100"]
  if (mode === "TESS") return ["all"]
  return ["all", "published", "matches"]
}
const usesRepeats = (mode: AutoMode) =>
  mode === "Verify" ||
  mode === "Registry" ||
  mode === "Priority" ||
  mode === "Watch"
const usesRadio = (mode: AutoMode) => mode === "Radio" || usesRepeats(mode)
import { analyzeLight, Eclipse, verifiedRun, transitMetrics, transitGuidance, type Transit } from "./Eclipse"
import { hasLightCurve } from "./dimming"

const props = new Map(planets.map((p) => [p.pl_name, p]))
export function profile(s: Star) {
  const planets = s.planets
    .map((row) => {
      const p = props.get(row.pl_name)
      const flux = p?.pl_insollim === 0 ? p.pl_insol : null
      const radius = p?.pl_radelim === 0 ? p.pl_rade : null
      const estimated = p?.pl_rade_reflink?.includes("Calculated Value") ?? true
      const match = !!(
        flux &&
        flux >= criteria.minFluxEarth &&
        flux <= criteria.maxFluxEarth &&
        radius &&
        radius <= criteria.maxRadiusEarth
      )
      const rank =
        (match ? 5 : 0) +
        (flux ? 1 / (1 + Math.abs(Math.log(flux))) : 0) +
        (radius ? 1 / (1 + Math.abs(Math.log(radius))) : 0) +
        (radius && !estimated ? 0.6 : 0)
      return {
        planet: row.pl_name,
        radius,
        estimated,
        flux,
        period: p?.pl_orbper,
        match,
        rank,
      }
    })
    .sort((a, b) => b.rank - a.rank)
  const matches = planets.filter((p) => p.match).length
  const complete = planets.filter((p) => p.radius && p.flux).length
  return {
    tier: planets.some((p) => p.match && !p.estimated)
      ? 3
      : matches
        ? 2
        : complete
          ? 1
          : 0,
    complete,
    planets,
    matches,
    score: (planets[0]?.rank || 0) + 0.35 * matches + 1 / (1 + s.sy_dist / 5),
  }
}
const ranked = stars
  .filter((s) => s.planets.length > 0)
  .sort((a, b) => {
    const left = profile(a),
      right = profile(b)
    return right.tier - left.tier || right.score - left.score
  })
const matchingSystems = ranked.filter(
  (s) => !radio(s) && profile(s).matches > 0,
)
const published = new Set(matchingSystems.filter((s) => profile(s).tier === 3))
const matching = new Set(matchingSystems)
const matchMarkers = new Map(matchingSystems.map(star =>
  [star.hostname, published.has(star) ? "published" : "estimated"] as const,
))
const planetCatalog = ranked.filter((t) => !radio(t)).map((t) => t.hostname)
const coverageByStar = new Map(ranked.map(target => {
  const { complete, planets } = profile(target)
  const matches = planets.filter(p => p.match)
  const measured = matches.filter(p => !p.estimated).length
  return [target, { complete, missing: planets.length - complete, measured, estimated: matches.length - measured }] as const
}))
function planetCoverage(targets: Star[]) {
  let complete = 0, missing = 0, measured = 0, estimated = 0
  for (const target of targets) {
    const counts = coverageByStar.get(target)!
    complete += counts.complete
    missing += counts.missing
    measured += counts.measured
    estimated += counts.estimated
  }
  return { count: targets.length, complete, missing, measured, estimated }
}
type Coverage = ReturnType<typeof planetCoverage>

function RunCoverage({ systems, plan }: { systems: Star[], plan?: Coverage }) {
  const result = planetCoverage(systems)
  return (
    <div role="group" aria-label="Completed planet screens">
      <p>
        {result.complete} screened · {result.missing} incomplete · {result.count}{" "}
        {result.count === 1 ? "system" : "systems"} finished
        <br />
        Matches by radius · {result.measured} published · {result.estimated} estimated
      </p>
      {plan && (
        <p>
          Planned at launch · {plan.complete} screenable {plan.complete === 1 ? "planet" : "planets"} across{" "}
          {plan.count} {plan.count === 1 ? "system" : "systems"}
        </p>
      )}
    </div>
  )
}
const tessSystems = ranked.filter(t => !radio(t) && hasLightCurve(t.hostname))
function downloadJSON(data: unknown, filename: string) {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  )
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
function downloadPlan(hosts: string[]) {
  downloadJSON(planetPlan(planetCatalog, hosts), "listener-planet-plan.json")
}

// Build the export from public catalog fields. Never serialize the pilot log.
function downloadMatches(systems: Star[]) {
  const matches = systems.flatMap((s) =>
    profile(s)
      .planets.filter((p) => p.match)
      .map((p) => ({
        host: s.hostname,
        planet: p.planet,
        distancePc: s.sy_dist,
        radiusEarth: p.radius,
        estimatedRadius: p.estimated,
        fluxEarth: p.flux,
        periodDays: p.period,
        radiusReference:
          props.get(p.planet)?.pl_rade_reflink?.match(/>([^<>]+)<\/a>/)?.[1] ??
          null,
      })),
  )
  const report = {
    method: "catalog-screen-1",
    source: "NASA Exoplanet Archive · bundled stars.json and planets.json",
    criteria,
    limitations:
      "Catalog screening only. Estimated radii need confirmation. No atmospheric measurements or probabilities of life.",
    matches,
  }
  downloadJSON(report, "listener-planet-matches.json")
}
const planetStars = new Map(ranked.map((t) => [t.hostname, t]))
const forecastKey = "listener:catalog-forecast:1"
function readForecast() {
  try {
    const raw = sessionStorage.getItem(forecastKey)
    return raw === null ? [] : parsePlan(raw, planetCatalog)
  } catch {
    // A blocked store or a plan from another release must never widen scope.
    return null
  }
}
function catalogScreen(host: string) {
  return profile(planetStars.get(host)!).planets.map((p) => ({
    planet: p.planet,
    radiusEarth: p.radius,
    estimatedRadius: p.estimated,
    fluxEarth: p.flux,
    match: p.match,
  }))
}
function TransitResults({
  reports,
  choose,
}: {
  reports: [Star, Transit][]
  choose: (s: Star) => void
}) {
  const [message, status] = useState("")
  return (
    <details className="autoScan">
      <summary>
        TESS run · {reports.length} {reports.length === 1 ? "system" : "systems"}
      </summary>
      <p>
        Known transits only. Counts show how often the reference dip was
        deeper than the control half an orbit later across all three sectors.
      </p>
      {reports.map(([star, report]) => {
        const visits = report.observations!.map((o) => o.visits)
        const pairs = visits.reduce((n, v) => n + v.pairs.length, 0)
        const deeper = visits.reduce((n, v) => n + v.deeper, 0)
        return (
          <button key={star.hostname} onClick={() => choose(star)}>
            Inspect {report.planet} · {deeper} of {pairs} paired visits
          </button>
        )
      })}
      <p>
        Share the measured sectors without private notes or AI reviews.
        Verify the file in Research lab → Eclipse.
      </p>
      <button
        disabled={message === "Checking…"}
        onClick={async () => {
          status("Checking…")
          try {
            const data = await verifiedRun(reports.map(([, report]) => report))
            downloadJSON(data, "listener-tess-run.json")
            status("")
          } catch {
            status("Could not reproduce the TESS run. No report exported.")
          }
        }}
      >
        Download TESS run
      </button>
      {message && <p role="status">{message}</p>}
    </details>
  )
}
function MatchSensitivity({ systems, choose }: {
  systems: Star[]
  choose: (s: Star) => void
}) {
  const [radius, setRadius] = useState(1.5)
  const [band, setBand] = useState(1)
  const [publishedOnly, setPublishedOnly] = useState(false)
  const { matches, kept, hosts } = compareCuts(
    planetCatalog, systems.map(s => s.hostname), catalogScreen, radius, band, publishedOnly,
  )
  const estimates = kept.filter(p => p.estimated).length
  return (
    <details className="autoScan">
      <summary>Compare planet cutoffs</summary>
      <p>
        Try narrower limits on the original matches. These choices leave the
        scan and Log unchanged. They do not predict life.
      </p>
      <label>
        Maximum radius
        <select value={radius} onChange={e => setRadius(Number(e.target.value))}>
          {radiusCuts.map(r => <option key={r} value={r}>{r} × Earth</option>)}
        </select>
      </label>
      <label>
        Starlight range
        <select value={band} onChange={e => setBand(Number(e.target.value))}>
          {fluxCuts.map(([lo, hi], i) =>
            <option key={i} value={i}>{lo}–{hi} × Earth</option>)}
        </select>
      </label>
      <label>
        <input type="checkbox" checked={publishedOnly}
          onChange={e => setPublishedOnly(e.target.checked)} />
        Require published radii
      </label>
      <p role="status">
        {kept.length} of {matches.length} matches retained · {hosts.length}{" "}
        {hosts.length === 1 ? "system" : "systems"} · {estimates} estimated
      </p>
      <p>
        Select a planet to center its star. The team plan includes only retained
        system names. Team scans use the original catalog criteria.
      </p>
      <button disabled={!hosts.length} onClick={() => downloadPlan(hosts)}>
        Download filtered planet plan
      </button>
      {[...kept, ...matches.filter(p => !p.kept)].map(p => (
        <button className="systemPlan" key={p.planet} onClick={() => choose(planetStars.get(p.host)!)}>
          {p.planet} · {p.kept ? "Kept" : "Excluded by " + [
            !p.radius && "radius", !p.flux && "starlight", !p.source && "source",
          ].filter(Boolean).join(", ")}
          <span>{p.estimated ? "Estimated" : "Published"} radius</span>
        </button>
      ))}
    </details>
  )
}
function CatalogResults({
  systems,
  choose,
  plan,
  team = false,
}: {
  systems: Star[]
  choose: (s: Star) => void
  plan?: Coverage
  team?: boolean
}) {
  const [open, expand] = useState(false)
  const [selected, select] = useState("")
  const hosts = systems.map((s) => s.hostname)
  const planets = systems.flatMap((star) =>
    catalogScreen(star.hostname).map((p) => ({ ...p, star })),
  )
  const groups = [
    {
      title: "Published radius matches",
      rows: planets.filter((p) => p.match && !p.estimatedRadius),
    },
    {
      title: "Estimated radius matches",
      rows: planets.filter((p) => p.match && p.estimatedRadius),
    },
    {
      title: "Outside the screen",
      rows: planets.filter((p) => !p.match && p.radiusEarth && p.fluxEarth),
    },
    {
      title: "Incomplete measurements",
      rows: planets.filter((p) => !p.radiusEarth || !p.fluxEarth),
    },
  ]
  const matches = groups[0].rows.length + groups[1].rows.length
  const current =
    planets.find((p) => p.planet === selected) ??
    groups.find((group) => group.rows.length)?.rows[0]
  const { maxRadiusEarth, minFluxEarth, maxFluxEarth } = criteria
  return (
    <details
      className="autoScan"
      onToggle={(e) => expand(e.currentTarget.open)}
    >
      <summary>
        {team ? "Combined team screens" : "Full catalog run"} · {planets.length}{" "}
        {planets.length === 1 ? "planet" : "planets"}
      </summary>
      <RunCoverage systems={systems} plan={plan} />
      <p>
        {matches} matched · {groups[2].rows.length} outside the screen ·{" "}
        {groups[3].rows.length} missing a usable radius or flux. These are size
        and starlight checks only.
      </p>
      {open && current && (
        <>
          <label>
            Planet
            <select
              aria-label={team ? "Inspect a team planet" : "Inspect a planet from this run"}
              style={{ flex: 1, minWidth: 0 }}
              value={current.planet}
              onChange={(e) => select(e.target.value)}
            >
              {groups.map(
                ({ title, rows }) =>
                  rows.length > 0 && (
                    <optgroup key={title} label={title + " · " + rows.length}>
                      {rows.map(({ planet }) => (
                        <option key={planet} value={planet}>
                          {planet}
                        </option>
                      ))}
                    </optgroup>
                  ),
              )}
            </select>
          </label>
          <div role="status" aria-label={team ? "Team planet details" : "Planet screen details"}>
            <p>
              {current.radiusEarth
                ? (current.estimatedRadius ? "Estimated" : "Published") +
                  " radius · " +
                  current.radiusEarth +
                  " × Earth" +
                  (current.radiusEarth > maxRadiusEarth
                    ? " · above "
                    : " · within ") +
                  maxRadiusEarth +
                  " × cutoff"
                : "No usable radius. Missing values and limits are excluded."}
            </p>
            <p>
              {current.fluxEarth
                ? "Starlight · " +
                  current.fluxEarth +
                  " × Earth · " +
                  (current.fluxEarth < minFluxEarth
                    ? "below"
                    : current.fluxEarth > maxFluxEarth
                      ? "above"
                      : "within") +
                  " " +
                  minFluxEarth +
                  "–" +
                  maxFluxEarth +
                  " × range"
                : "No usable starlight value. Missing values and limits are excluded."}
            </p>
          </div>
          <button onClick={() => choose(current.star)}>
            Center on {name(current.star)}
          </button>
          {matches > 0 && <MatchSensitivity systems={systems} choose={choose} />}
        </>
      )}
      <p>
        {team
          ? "Shares each reproduced system once, including planets outside the screen. Unfinished targets stay out."
          : "Shares all completed targets and catalog values from this run."} Private
        notes and AI reviews stay out. Open in Team survey to check the values
        and reuse the targets.
      </p>
      <button
        onClick={() =>
          downloadJSON(
            planetRun(planetCatalog, hosts, catalogScreen),
            team ? "listener-team-run.json" : "listener-planet-run.json",
          )
        }
      >
        {team ? "Download combined team run" : "Download full catalog run"}
      </button>
    </details>
  )
}
function TeamReports({
  plan,
  size,
  part,
  records,
  choose,
}: {
  plan: string[]
  size: number
  part: number
  records: Records
  choose: (s: Star) => void
}) {
  const [summary, setSummary] = useState<ReturnType<
    typeof combineReports
  > | null>(null)
  const [status, notify] = useState("")
  const [busy, setBusy] = useState(false)
  const complete = new Set(
    assignment(plan, size, part).filter((host) => records[host]),
  )
  const reproduced = useMemo(
    () => summary ? ranked.filter((star) => summary.checked.has(star.hostname)) : [],
    [summary],
  )
  const matchedHosts = reproduced.filter((star) => profile(star).matches > 0)
  async function check(files: File[]) {
    setSummary(null)
    setBusy(true)
    notify("Checking catalog measurements…")
    try {
      if (
        files.length > 512 ||
        files.some((f) => f.size > reportLimit) ||
        files.reduce((sum, f) => sum + f.size, 0) > 4 * 1024 * 1024
      )
        throw Error()
      const inputs = await Promise.all(files.map((file) => file.text()))
      setSummary(combineReports(plan, size, inputs, catalogScreen))
      notify("")
    } catch {
      notify(
        "Could not combine reports. Check the plan, team size, release and file limits.",
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <details>
      <summary>Share and check results</summary>
      <p>
        Export {complete.size} screened{" "}
        {complete.size === 1 ? "system" : "systems"} in part {part}, including
        previous scans. The report contains the full target list and public
        catalog measurements. It excludes private reviews and pilot details.
      </p>
      <button
        disabled={!complete.size}
        onClick={() =>
          downloadJSON(
            partReport(plan, size, part, complete, catalogScreen),
            "listener-planets-" + part + "-of-" + size + ".json",
          )
        }
      >
        Download part report
      </button>
      <p>
        Select all part reports together, including yours. Each selection
        replaces the previous check. Up to 512 files, 256 KiB each and 4 MiB
        total.
      </p>
      <input
        aria-label="Team part reports"
        type="file"
        multiple
        accept=".json"
        disabled={busy}
        style={{ maxWidth: "100%" }}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ""
          if (files.length) void check(files)
        }}
      />
      {status && <p role="status">{status}</p>}
      {summary && (
        <>
          <p role="status">
            {summary.checked.size} of {plan.length} catalog screens reproduced ·{" "}
            {summary.matches} matching{" "}
            {summary.matches === 1 ? "planet" : "planets"} ·{" "}
            {summary.duplicates} duplicate{" "}
            {summary.duplicates === 1 ? "entry" : "entries"}
          </p>
          {summary.matches > 0 && (
            <p>
              Matching planets by radius source ·{" "}
              {summary.matches - summary.estimated} published ·{" "}
              {summary.estimated} estimated
            </p>
          )}
          <details>
            <summary>Coverage by part</summary>
            {summary.parts.map((row) => (
              <div key={row.part}>
                <p>
                  Part {row.part} · {row.completed} of{" "}
                  {row.completed + row.remaining.length} reproduced
                </p>
                {row.remaining.length > 0 && (
                  <button
                    onClick={() =>
                      downloadJSON(
                        planetPlan(planetCatalog, row.remaining),
                        "listener-part-" + row.part + "-remaining.json",
                      )
                    }
                  >
                    Download unfinished systems for part {row.part}
                  </button>
                )}
              </div>
            ))}
            {!!summary.remaining.length && (
              <p>
                Each download starts a separate plan. To report back to this
                team, screen the missing systems, then reopen the original plan
                on that device and export the original part.
              </p>
            )}
          </details>
          <p>
            These calculations match this catalog. They cannot confirm who ran
            them or establish the presence of life. Your Log stays unchanged.
          </p>
          {reproduced.length > 0 && (
            <CatalogResults systems={reproduced} choose={choose} team />
          )}
          {!!summary.matches && (
            <>
              <button onClick={() => downloadMatches(matchedHosts)}>
                Download team matches
              </button>
              <button onClick={() => downloadPlan(matchedHosts.map((s) => s.hostname))}>
                Download team follow-up plan · {matchedHosts.length}{" "}
                {matchedHosts.length === 1 ? "system" : "systems"}
              </button>
              <p>
                The follow-up plan lists only hosts with a matching planet.
                Open it in Team survey to divide the targets again.
              </p>
            </>
          )}
          {!!summary.remaining.length && (
            <button
              onClick={() =>
                downloadJSON(
                  planetPlan(planetCatalog, summary.remaining),
                  "listener-remaining-plan.json",
                )
              }
            >
              Download remaining plan · {summary.remaining.length}
            </button>
          )}
        </>
      )}
    </details>
  )
}
function priority(t: Star) {
  const { matches, complete, planets } = profile(t)
  if (!complete) return "Insufficient data"
  if (!matches)
    return complete === planets.length ? "Low priority" : "Partial data"
  return planets.some((p) => p.match && !p.estimated)
    ? "High priority"
    : "Provisional"
}
function LifeSearch({ target }: { target: Star }) {
  if (!target.planets.length)
    return (
      <div className="life">
        <small>TECHNOLOGY SEARCH</small>
        <p>
          Radio observations available. No planet data here to assess conditions
          for life.
        </p>
      </div>
    )
  const { matches, complete, planets } = profile(target)
  const best =
    planets.find((p) => p.match && !p.estimated) ??
    planets.find((p) => p.radius && p.flux)
  const missing = planets.length - complete
  return (
    <div className="life">
      <small>LIFE SEARCH PRIORITY</small>
      <div className="tier">
        <strong>{priority(target)}</strong>
        {complete > 0 && (
          <span>
            #{ranked.indexOf(target) + 1} of {ranked.length}
          </span>
        )}
      </div>
      {best && (
        <>
          <p>
            {matches
              ? matches + " of " + planets.length + " planets match our screen."
              : "No match among " + complete + " assessed."}{" "}
            {missing > 0 && missing + " incomplete."}
          </p>
          <div className="metrics">
            <div>{best.planet}</div>
            <div>
              {best.estimated ? "≈ " : ""}
              {best.radius}× Earth radius
            </div>
            <div>{best.flux}× Earth’s starlight</div>
          </div>
          <p>
            {best.match
              ? best.estimated
                ? "Estimated size needs confirmation."
                : "Size and starlight make this a candidate for atmospheric follow-up."
              : best.radius! > 1.8
                ? "Larger than our small-planet cutoff."
                : best.flux! < 0.25
                  ? "Receives less starlight than our screen allows."
                  : "Receives more starlight than our screen allows."}
          </p>
        </>
      )}
      {!best && (
        <p>
          We need both planet radius and incident starlight to assess this
          system.
        </p>
      )}
      <p className="unknown">Life likelihood unknown · No biosignature data</p>
    </div>
  )
}
import { AllocationPanel, DailyEstimate, ProviderBudgets, useModelWait, useReviewWait, useRetryUntil } from "./AllocationPanel"
import { OllamaModels } from "./OllamaModels"
import {
  approve,
  dailyRequirement,
  dayKey,
  stopProviderReviews,
  reviewProviders,
  budgetUnsaved,
  available,
  reportedTokens,
  fittingReviews,
  reserveSize,
  withAllocation,
  reviewLock,
  watchSessionExpiry,
  readProviderReview,
  ChatReviewError,
  IncompleteReview,
  RunBudgetError,
  type Approval,
} from "./allocation"
type Report = {
  previous?: Omit<Report, "previous">[]
  transit?: Transit
  windowId?: number
  summary: string
  ai?: string
  model?: string
  tokens?: number
  review?: { input: string; completedAt: string; reserve: number }
}
function ReviewInput({ review }: Pick<Report, "review">) {
  if (
    !review ||
    typeof review.input !== "string" ||
    typeof review.completedAt !== "string" ||
    !Number.isFinite(Date.parse(review.completedAt)) ||
    !Number.isSafeInteger(review.reserve)
  )
    return null
  return (
    <details>
      <summary>View original AI prompt</summary>
      <p>
        Completed {new Date(review.completedAt).toLocaleString()} ·{" "}
        {review.reserve.toLocaleString()} tokens reserved before sending
      </p>
      <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
        {review.input}
      </pre>
    </details>
  )
}
type Records = Record<string, Report>
const logKey = workspaceKey("survey1")
type RunReceipt = { probe: string; points: number; result: unknown }
function matchesReceipt(row: RunReceipt, receipt?: RunReceipt) {
  return !!receipt && row.probe === receipt.probe &&
    row.points === receipt.points && same(row.result, receipt.result)
}
const returnKey = workspaceKey("review-return")
function takeSignInReturn() {
  const outcome = new URLSearchParams(location.search).get("discovery")
  const invalid = outcome === "connected" || outcome === "registration"
    ? { issue: "Listener could not read the targets or limits saved before sign-in." }
    : undefined
  try {
    const raw = sessionStorage.getItem(returnKey)
    sessionStorage.removeItem(returnKey)
    if (!outcome) return
    const expected = new URLSearchParams(location.hash.slice(1)).get("selection")
    if (raw === null) return expected === null ? undefined : invalid
    const { at, plan, windows, preset, target, limits, repeats, team, radio, selectionId } = JSON.parse(raw)
    if (expected !== (selectionId ?? null)) return invalid
    const age = Date.now() - at
    if (!Number.isSafeInteger(at) || age < 0) return invalid
    if (age > 10 * 60000)
      return invalid && { issue: "The 10-minute window to restore your pre-sign-in selection expired." }
    // An unsuccessful return can still restore the numerical scan controls.
    // Keep the selection narrow across a rejected registration so a fresh
    // sign-in cannot unexpectedly default to reviewing the entire history.
    // A cancelled grant still discards the saved selection.
    if (preset && typeof preset === "object") {
      if (preset.mode === "Team" && outcome !== "connected" && outcome !== "registration")
        return
      return {
        preset, limits, repeats, team,
        radio: outcome === "connected" && preset.fileRadio ? radio : undefined,
      }
    }
    if (outcome !== "connected" && outcome !== "registration") return
    if (target !== undefined) {
      const { kind, host } = target
      if (
        !["published", "estimated", "tess"].includes(kind) ||
        !planetCatalog.includes(host)
      )
        return invalid
      return { target: { kind, host } as SavedTarget }
    }
    if (windows !== undefined) {
      const range = scope(undefined)!
      if (
        !Array.isArray(windows) ||
        windows.length > range.end ||
        !windows.every((id) => contains(range, id))
      )
        return invalid
      return { windows: new Set<number>(windows) }
    }
    return {
      hosts: new Set(
        plan === null ? [] : parsePlan(JSON.stringify(plan), planetCatalog),
      ),
    }
  } catch {
    return invalid
  }
}
function readLog(): Records {
  const data = JSON.parse(localStorage.getItem(logKey) ?? "{}")
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw Error("Invalid survey log")
  return data
}
type LogUpdate = { host: string; report: Report; supplement: boolean }
function mergeReport(log: Records, { host, report, supplement }: LogUpdate) {
  const last = log[host]
  if (!last) return report
  // Catalog screens and TESS measurements both lack a radio window ID.
  // Keep their evidence and any model reviews attached to the right method.
  const sameObservation = (item: Report) =>
    item.windowId === report.windowId && !!item.transit === !!report.transit
  // A late review belongs to its original window. Keep both the measured
  // summary and the position of that window in the pilot's history.
  function update(item: Report) {
    if (item.ai) return item
    if (!supplement) return { ...item, ...report }
    return {
      ...item,
      ai: report.ai,
      model: report.model,
      tokens: report.tokens,
      review: report.review,
    }
  }
  if (sameObservation(last)) return update(last)
  const { previous = [], ...latest } = last
  if (previous.some(sameObservation))
    return {
      ...latest,
      previous: previous.map((item) =>
        sameObservation(item) ? update(item) : item,
      ),
    }
  if (supplement) return { ...latest, previous: [...previous, report] }
  return { ...report, previous: [latest, ...previous] }
}
function reviewedWindow(records: Records, id: number) {
  const entry = records[hostFor(id)]
  return (
    !!entry &&
    [entry, ...(entry.previous ?? [])].some(
      (item) => item.windowId === id && item.ai,
    )
  )
}
function downloadLog(records: Records) {
  const data = JSON.stringify(
    {
      schema: "listener-private-log-1",
      network: localOnly ? "local" : "public",
      exportedAt: new Date().toISOString(),
      systems: records,
    },
    null,
    2,
  )
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob([data], { type: "application/json" }))
  a.download = "listener-private-log.json"
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
type Config = {
  provider: string
  key: string
  model: string
  connectionId?: string
  modelRetryAt?: number
  reviewRetryAt?: number
  expiresAt?: number
}
import {
  chatChanges,
  listenerRequest,
  loopback,
  onPilotChange,
  providerOptions,
  publicMode,
  workspaceKey,
} from "./workspace"
const localOnly = loopback && !publicMode

// Check the browser destination independently of the local cookie handshake.
// A malformed start response must never send the participant away from setup.
function authorizationPage(value: unknown) {
  if (typeof value !== "string" || !URL.canParse(value)) return
  const url = new URL(value)
  if (
    url.origin !== "https://auth.openai.com" ||
    url.pathname !== "/api/accounts/authorize" ||
    url.username || url.password || url.hash
  ) return
  const params = url.searchParams
  for (const key of ["state", "client_id", "nonce", "code_challenge",
    "code_challenge_method", "redirect_uri", "response_type", "resource"]) {
    if (params.getAll(key).length !== 1 || !params.get(key)?.trim()) return
  }
  if (
    params.get("redirect_uri") !== location.origin + "/auth/callback" ||
    params.get("response_type") !== "code" ||
    params.get("code_challenge_method") !== "S256" ||
    params.get("resource") !== "https://api.openai.com/v1"
  ) return
  return url
}
const defaults: Config = { provider: "ChatGPT", model: "", key: "" }
// Compare the entire measurement locally. A changed sample or visit can
// leave the aggregate counts, median and sensitivity range unchanged.
function transitEvidence({ summary, url, observations, ...values }: Transit) {
  return {
    ...values,
    observations: observations?.map(({ url, ...sector }) => sector),
  }
}
async function replayTransit(s: Star, saved?: Transit) {
  if (!hasLightCurve(s.hostname)) throw Error("No TESS data for this star.")
  const transit = await analyzeLight(s.hostname)
  let matches = false
  try {
    matches =
      saved?.host === s.hostname &&
      same(transitEvidence(saved), transitEvidence(transit))
  } catch {
    // Older one-sector records do not contain the paired controls.
  }
  if (!matches)
    throw Error(
      "Saved TESS measurements differ from this release. Check the star in Research lab → Eclipse. This result cannot be sent.",
    )
  return transit
}
const reviewInstructions =
  "Review the supplied data as a skeptical SETI researcher in 65 words. Name the best follow-up measurement and explain one important uncertainty. Flux and radius are in Earth units, period in days. Estimated radii are model-derived. No life probabilities. "
// Every survey review must reserve at least the instructions and output.
// The full measurement-dependent reserve is checked again under the ledger lock.
const minimumReserve = (provider: string) =>
  reserveSize(provider, reviewInstructions)
function reviewPrompt(
  s: Star,
  report?: Pick<Report, "windowId" | "transit">,
  radioMeasurement?: Awaited<ReturnType<typeof measure>>,
) {
  const catalog = profile(s)
  const guidance = radioMeasurement
    ? "HIP 35136 is a single GBT pointing, 2861 Hz bins without controls. When a measurement includes repeated hits, it compares three target pointings with three interleaved controls. "
    : report?.transit
      ? transitGuidance
      : "This planet screen contains no radio or biosignature evidence. Explain what measurements could change the priority for follow-up. "
  return (
    reviewInstructions +
    guidance +
    JSON.stringify({
      system: s.hostname,
      distancePc: s.sy_dist,
      classification: s.st_spectype,
      planets: catalog.planets.map(({ rank, ...fields }) => fields),
      measurement: radioMeasurement
        ? {
            key: identity(report!.windowId!).key,
            ...radioMeasurement.result,
            ...("timing" in radioMeasurement
              ? timingContext(radioMeasurement.timing)
              : {}),
          }
        : report?.transit
          ? transitMetrics(report.transit)
          : {
              method: "catalog-screen-1",
              criteria,
              matches: catalog.matches,
              complete: catalog.complete,
            },
      archiveChecks:
        radioMeasurement && "timing" in radioMeasurement
          ? gridContext(radioMeasurement.result.channel)
          : radioContext(report?.windowId),
    })
  )
}
// Catalog prompts are immutable. Cache their sizes, never provider credentials
// or results. A transit prompt requires a local measurement first.
const catalogReserves = new WeakMap<Star, Map<string, number>>()
function catalogReserve(target: Star, provider: string) {
  if (hasLightCurve(target.hostname)) return undefined
  const sizes = catalogReserves.get(target) ?? new Map<string, number>()
  const known = sizes.get(provider)
  if (known !== undefined) return known
  const size = reserveSize(provider, reviewPrompt(target))
  sizes.set(provider, size)
  catalogReserves.set(target, sizes)
  return size
}
type SavedRun = ReturnType<typeof useResearch>["network"]["runs"][number]
async function replayRadio(item: SavedRun, signal: AbortSignal) {
  const measurement = await measure(item.id, signal)
  try {
    checkedPoints(item, measurement.result)
  } catch {
    throw Error("Archived measurement differs from your validated result.")
  }
  return measurement
}
async function interpret(
  approval: Approval,
  config: Config,
  s: Star,
  report: Report,
  signal: AbortSignal,
  radioMeasurement?: Awaited<ReturnType<typeof measure>>,
) {
  const { provider, model, key } = config
  const base =
    provider === "OpenAI"
      ? "https://api.openai.com/v1"
      : provider === "OpenRouter"
        ? "https://openrouter.ai/api/v1"
        : "http://localhost:11434/v1"
  const body = {
    model,
    ...(provider === "OpenAI"
      ? { max_completion_tokens: 320 }
      : { max_tokens: 320 }),
    messages: [
      {
        role: "user",
        content: reviewPrompt(s, report, radioMeasurement),
      },
    ],
  }
  const reviewed = await withAllocation(
    { ...approval, sessionExpiresAt: config.expiresAt },
    body.messages[0].content,
    signal,
    async (signal) => {
      if (provider === "ChatGPT") {
        const response = await listenerRequest("/api/chat/review", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({
            model,
            input: body.messages[0].content,
            connectionId: config.connectionId,
          }),
        })
        const result = await readProviderReview(response, true)
        return {
          ...report,
          ai: result.ai,
          model: "ChatGPT / " + model,
          tokens: reportedTokens(result.tokens) ? result.tokens : undefined,
        }
      }
      const response = await fetch(base + "/chat/completions", {
        method: "POST",
        ...providerOptions,
        signal,
        headers: {
          "Content-Type": "application/json",
          ...(provider === "Ollama" ? {} : { Authorization: "Bearer " + key }),
        },
        body: JSON.stringify(body),
      })
      const { ai, tokens } = await readProviderReview(response)
      return {
        ...report,
        ai,
        model: provider + " / " + model,
        tokens,
      }
    },
  )
  // Keep the actual message, even if future releases change the catalog or
  // instructions. Never copy request headers, connection IDs or provider keys.
  const input = body.messages[0].content
  return {
    ...reviewed,
    review: {
      input,
      completedAt: new Date().toISOString(),
      reserve: reserveSize(provider, input),
    },
  }
}
export function useSurvey(
  network: ReturnType<typeof useResearch>,
  choose: (s: Star | null) => void,
  bookmarks: string[],
) {
  const [records, set] = useState<Records>(() => {
    try {
      return readLog()
    } catch {
      return {}
    }
  })
  const current = useRef(records)
  const [matchLayer, setMatchLayer] = useState(false)
  useEffect(() => {
    map.planetMatches = matchLayer ? matchMarkers : new Map()
  }, [matchLayer])
  const [tessLayer, setTessLayer] = useState(false)
  useEffect(() => {
    const next = new Map<string, boolean>()
    if (tessLayer) {
      for (const t of tessSystems) next.set(t.hostname, !!records[t.hostname]?.transit)
    }
    if (next.size !== map.transits.size ||
        [...next].some(([host, measured]) => map.transits.get(host) !== measured))
      map.transits = next
  }, [tessLayer, records])
  const unsaved = useRef<LogUpdate[]>([])
  const [queue, list] = useState<Star[]>([]),
    waiting = useRef<ScanTask[]>([])
  const manualGeneration = useRef(0)
  const [reviewing, busy] = useState(false)
  const [batchStatus, showBatch] = useState("")
  const savedBatch = useRef<AbortController | null>(null)
  const [error, warn] = useState("")
  const [auto, automate] = useState<AutoMode | null>(null)
  const [scanMode, scanType] = useState<AutoMode>("Planets")
  const [plan, setPlan] = useState<string[]>([])
  const [kept, setKept] = useState(readForecast)
  const [forecastError, setForecastError] = useState("")
  function keepForecast(targets: Star[]) {
    try {
      if (targets.length) {
        const packet = planetPlan(planetCatalog, targets.map(t => t.hostname))
        sessionStorage.setItem(forecastKey, JSON.stringify(packet))
        setKept(packet.hosts)
      } else {
        sessionStorage.removeItem(forecastKey)
        setKept([])
      }
      setForecastError("")
    } catch {
      setForecastError(targets.length
        ? "Could not save the forecast in this tab. Download the targets instead."
        : "Could not remove the forecast. Check browser storage permissions.")
    }
  }
  const keptRemaining = (kept ?? []).filter(host => !records[host])
  const [planStatus, reportPlan] = useState("")
  const [size, setSize] = useState(1)
  const [part, setPart] = useState(1)
  const reading = useRef(0)
  async function loadPlan(file?: File) {
    const attempt = ++reading.current
    setPlan([])
    setSize(1)
    setPart(1)
    reportPlan(file ? "Checking survey plan…" : "")
    if (!file) return
    try {
      if (file.size > reportLimit) throw Error()
      const { hosts, verified } = parseSurvey(
        await file.text(),
        planetCatalog,
        catalogScreen,
      )
      if (attempt !== reading.current) return
      setPlan(hosts)
      reportPlan(
        verified
          ? `Catalog values reproduced for ${hosts.length} ${hosts.length === 1 ? "system" : "systems"}. Only targets were loaded. Your Log is unchanged.`
          : "",
      )
    } catch {
      if (attempt === reading.current)
        reportPlan(
          "Invalid planet plan or run. Use an unchanged plan (64 KiB) or run (256 KiB) from this release.",
        )
    }
  }
  const teamPool = useMemo(() => {
    if (!plan.length) return []
    const assigned = new Set(assignment(plan, size, part))
    return ranked.filter((t) => assigned.has(t.hostname))
  }, [plan, size, part])
  const teamTargets = teamPool.filter(
    (t) => !records[t.hostname] && !queue.includes(t),
  )
  const savedRun = useRef<Star[]>([])
  const savedPlanets = useMemo(() => {
    const names = new Set(bookmarks)
    return ranked.filter((t) => !radio(t) && names.has(t.hostname))
  }, [bookmarks])
  // Never expand a running set of approved targets when another tab saves stars.
  const savedPool = auto === "Saved" ? savedRun.current : savedPlanets
  const savedTargets = savedPool.filter(
    (t) => !records[t.hostname] && !queue.includes(t),
  )
  const [center, setCenter] = useState<Star | null>(null)
  const [radius, setRadius] = useState(10)
  const [nearbyFilter, setNearbyFilter] = useState<NearbyFilter>("all")
  const [nearbyOrder, setNearbyOrder] = useState<NearbyOrder>("distance")
  const regionCandidates = useMemo(() => {
    const pool = nearbyFilter === "all" ? ranked : matchingSystems
    return pool
      .filter(
        (t) => !radio(t) && (nearbyFilter !== "published" || published.has(t)),
      )
      .map((target) => ({ target, distance: separation(target, center) }))
      .sort((a, b) => a.distance - b.distance)
  }, [center, nearbyFilter])
  const nearbyLists = useMemo(() => {
    // Keep the expansion search distance-ordered even in priority mode.
    const local = regionCandidates
      .filter((row) => row.distance <= radius)
      .map((row) => row.target)
    const bands = new Map<Star, number>()
    for (const { target, distance } of regionCandidates) {
      if (distance > radius) break
      bands.set(target, Math.max(1, Math.ceil(distance / 10)))
    }
    const ordered = ranked.filter((target) => bands.has(target))
    // Both stable sorts preserve catalog priority for ties.
    return {
      distance: local,
      priority: ordered,
      sweep: [...ordered].sort((a, b) => bands.get(a)! - bands.get(b)!),
      coverage: [...ordered].sort((a, b) =>
        coverageByStar.get(b)!.complete - coverageByStar.get(a)!.complete),
    }
  }, [regionCandidates, radius])
  const vicinity = nearbyLists[nearbyOrder]
  const [campaign, setCampaign] = useState("")
  const [radioFocus, setRadioFocus] = useState<Star | null>(null)
  const [radioList, setRadioList] = useState<"saved" | "file" | null>(null)
  const [fileHosts, setFileHosts] = useState(new Set<string>())
  const [fileMessage, setFileMessage] = useState("")
  const targetRead = useRef(0)
  async function loadRadioTargets(file?: File) {
    const request = ++targetRead.current
    setFileHosts(new Set())
    setFileMessage(file ? "Checking radio targets…" : "")
    if (!file) return
    try {
      if (file.size > 4096) throw Error()
      const hosts = parseRadioPlan(await file.text())
      if (request !== targetRead.current) return
      setFileHosts(hosts)
      setFileMessage("")
    } catch {
      if (request === targetRead.current)
        setFileMessage("Invalid radio targets. Choose an unchanged radio targets file up to 4 KiB.")
    }
  }
  const radioRunHosts = useRef(new Set<string>())
  const [repeatFilter, setRepeatFilter] = useState<RepeatFilter>("all")
  const [controlPriority, setControlPriority] = useState(false)
  const [firstRepeatOnly, setFirstRepeatOnly] = useState(false)
  const supportsFirstRepeat = network.network.firstRepeatClaims === true
  const strictUnavailable = (mode: AutoMode) =>
    usesRepeats(mode) && firstRepeatOnly && !supportsFirstRepeat
  const [selection, setSelection] = useState<ReturnType<typeof repeatSelection>>()
  const shortlist = selection?.flags
  const [registrySource, setRegistrySource] = useState<"Investigations" | "alerts" | "Leaderboard" | "signal map" | "before sign-in" | "fleet summary">()
  const [registryStatus, reportRegistry] = useState("")
  const [combinedFleet, setCombinedFleet] = useState<ReturnType<typeof inspectFleet>>()
  const readingRegistry = useRef(0)
  async function loadRegistry(files: File[] = []) {
    const attempt = ++readingRegistry.current
    setRegistrySource(undefined)
    setSelection(undefined)
    setCombinedFleet(undefined)
    const [file] = files
    const logs = files.some(f => /\.jsonl$/i.test(f.name))
    reportRegistry(file ? "Checking radio registry…" : "")
    if (!file) return
    try {
      if (logs ? files.length > 256 ||
          files.some(f => !/\.jsonl$/i.test(f.name) || f.size > 1024 * 1024) ||
          files.reduce((sum, f) => sum + f.size, 0) > 8 * 1024 * 1024
        : files.length !== 1 || file.size > 2 * 1024 * 1024) throw Error()
      const streams: string[] = []
      for (const input of files) {
        const bytes = new Uint8Array(await input.arrayBuffer())
        if (attempt !== readingRegistry.current) return
        const encoding = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : "utf-8"
        streams.push(new TextDecoder(encoding, { fatal: true }).decode(bytes))
      }
      const audit = logs ? inspectFleet(streams, network.latestNetwork().runs) : undefined
      if (audit) {
        setCombinedFleet(audit)
        if (audit.issues.length)
          return reportRegistry("Worker logs differ from this network snapshot. Refresh Network and reopen the logs before scanning.")
      }
      const packet = audit?.summary ?? JSON.parse(streams[0])
      if (packet?.schema === "listener-fleet-summary-1") {
        if (file.size > 1024 * 1024) throw Error()
        const listed = fleetFlags(packet)
        if (!listed.size) return reportRegistry("No flags need a repeat in these fleet logs.")
        const current = network.latestNetwork()
        const rows = current.runs.filter(row => listed.has(row.id))
        if (new Set(rows.map(row => row.id)).size !== listed.size ||
            rows.some(row => row.result.hits !== listed.get(row.id)))
          return reportRegistry("Fleet summary differs from network history. Check Network and reopen the file.")
        // Freeze full measurements, never the original file or its metadata.
        const selected = repeatSelection(registry(rows))
        if (selected.flags.size !== listed.size) throw Error()
        setSelection(selected)
        setFirstRepeatOnly(true)
        setRegistrySource("fleet summary")
      } else setSelection(repeatSelection(packet))
      reportRegistry("")
    } catch {
      if (attempt === readingRegistry.current)
        reportRegistry(
          logs
            ? "Invalid worker logs. Select only .jsonl files with consistent results. Up to 256 files, 1 MiB each and 8 MiB combined."
            : "Invalid radio registry or fleet summary. Use one registry up to 2 MiB or one fleet summary up to 1 MiB.",
        )
    }
  }
  // The child can restore a sign-in selection before the parent's first
  // effect. Only clear files when leaving Registry, never on initial mount.
  const previousScanMode = useRef(scanMode)
  useEffect(() => {
    if (previousScanMode.current === "Registry" && scanMode !== "Registry")
      void loadRegistry()
    previousScanMode.current = scanMode
  }, [scanMode])
  const range = scope(campaign || undefined)!
  const allCampaignHosts = useMemo(
    () =>
      new Set(
        Array.from({ length: range.end - range.start }, (_, i) =>
          hostFor(i + range.start),
        ),
      ),
    [range.start, range.end],
  )
  // Keep a running fleet inside the selection it launched with, even when
  // another tab edits bookmarks between network polls.
  const savedRadio = useMemo(
    () => new Set(bookmarks.filter(host => allCampaignHosts.has(host))),
    [bookmarks, allCampaignHosts],
  )
  const importedRadio = useMemo(
    () => new Set([...fileHosts].filter(host => allCampaignHosts.has(host))),
    [fileHosts, allCampaignHosts],
  )
  const selectedRadio = radioList === "file" ? importedRadio : savedRadio
  const campaignHosts = !radioList ? allCampaignHosts
    : auto && usesRadio(auto) ? radioRunHosts.current : selectedRadio
  const [scanned, tally] = useState(0),
    [outcome, finish] = useState("")
  const [scanLimit, setScanLimit] = useState(0)
  const [stopOnFlag, setStopOnFlag] = useState(false)
  const [requireUnmatched, setRequireUnmatched] = useState(false)
  const [wideStop, setWideStop] = useState(false)
  const [stopOnPublished, setStopOnPublished] = useState(false)
  const [matchGoal, setMatchGoal] = useState(1)
  const [rapid, setRapid] = useState(false)
  const [stopWhenHidden, setStopWhenHidden] = useState(false)
  const runMatches = useRef(new Set<Star>())
  const publishedCount = () =>
    Array.from(runMatches.current).filter((star) => published.has(star)).length
  const runScreens = useRef(new Set<Star>())
  const launchCoverage = useRef<Coverage | undefined>(undefined)
  const launchTargets = useRef<Star[]>([])
  const runTransits = useRef(new Map<Star, Transit>())
  const radioReceipts = useRef(new Map<number, RunReceipt>())
  const publishedStop = useRef(false)
  // A sibling can finish and request a refill before React renders a receipt.
  const flaggedWindow = useRef<number | null>(null)
  const [runMinutes, setRunMinutes] = useState(0)
  const [watchMinutes, setWatchMinutes] = useState(15)
  const [newFlagsOnly, setNewFlagsOnly] = useState(false)
  const [watchTeam, setWatchTeam] = useState("")
  const watchTeams = useMemo(() => {
    if (scanMode !== "Watch") return []
    const codes = new Set<string>()
    for (const team of [watchTeam, network.network.team, ...network.network.runs.map(r => r.team)])
      if (team && /^[A-Za-z0-9_-]{3,20}$/.test(team)) codes.add(team)
    return [...codes].sort()
  }, [scanMode, watchTeam, network.network])
  const [watchBaseline, setWatchBaseline] = useState<Set<number> | null>(null)
  const minutes = scanMode === "Watch" ? watchMinutes : runMinutes
  const runPilot = useRef("")
  const awaitingGuest = useRef(false)
  const [endTime, setEndTime] = useState(0)
  const deadline = useRef({ wall: Infinity, monotonic: Infinity })
  const expired = () =>
    Date.now() >= deadline.current.wall ||
    performance.now() >= deadline.current.monotonic
  const [includeEstimates, setIncludeEstimates] = useState(false)
  const [matchRadius, setMatchRadius] = useState(criteria.maxRadiusEarth)
  const [matchBand, setMatchBand] = useState(0)
  // Reserve capacity on dispatch, before several probes can finish together.
  const remainingScans = useRef(Infinity)
  const claimedElsewhere = useRef(new Set<Star>())
  const autoConsent = useRef(false)
  const [reviewLimit, setReviewLimit] = useState(0)
  const [runTokenLimit, setRunTokenLimit] = useState(0)
  const autoReviews = useRef<{
    tokenLimit: number
    tokenStop?: string
    filter: ReviewFilter
    skipped: number
    excluded: Record<"quiet" | "matched" | "unknown", number>
    limit: number
    completed: number
    tokens: number
    held: number
    unmetered: boolean
    incompleteTokens?: number
  } | null>(null)
  const activeAuto = useRef(false)
  const [paused, setPaused] = useState(false)
  const pauseRequested = useRef(false)
  function pauseLaunches(value: boolean) {
    pauseRequested.current = value
    setPaused(value)
  }
  const misses = useRef(0)
  function stopAuto(note = "Stopped") {
    activeAuto.current = false
    pauseLaunches(false)
    automate(null)
    finish(note)
    autoConsent.current = false
  }
  function stopOffline(mode: AutoMode) {
    if (!activeAuto.current) return
    stopAuto(
      mode === "Watch"
        ? "Watch stopped while offline"
        : "Radio scan stopped while offline",
    )
    // We cannot verify the pilot again until the next successful poll.
    stopAI()
  }
  function pilotChanged(mode: AutoMode, player: string) {
    if (runPilot.current === player) return false
    if (activeAuto.current) {
      stopAuto(
        (mode === "Watch" ? "Watch" : "Radio scan") +
          " stopped after a pilot change",
      )
      stopAI()
    }
    return true
  }
  const [config, configure] = useState(defaults),
    [credits, arm] = useState(0)
  const controller = useRef<AbortController | null>(null)
  function checkTime() {
    if (!activeAuto.current || !expired()) return false
    const reviewingAuto = autoConsent.current && controller.current
    stopAuto("Time limit reached")
    if (reviewingAuto) stopAI()
    return true
  }
  useEffect(() => {
    if (!auto || !endTime) return
    const tick = () => {
      checkTime()
    }
    const timer = setInterval(tick, 1000)
    document.addEventListener("visibilitychange", tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", tick)
    }
  }, [auto, endTime])
  const budget = useRef<Approval | null>(null),
    settings = useRef(defaults)
  const suggestions = ranked.filter(
    (s) => !records[s.hostname] && !queue.includes(s),
  )
  const nearby = vicinity.filter(
    (t) => !records[t.hostname] && !queue.includes(t),
  )
  const screenedNearby = vicinity.filter((t) => records[t.hostname]).length
  const orderPreview = useMemo(() => {
    if (scanMode !== "Nearby" || auto) return []
    return (Object.keys(nearbyOrders) as NearbyOrder[]).map(order => {
      const targets = nearbyLists[order]
        .filter(t => !records[t.hostname] && !queue.includes(t))
        .slice(0, scanLimit || undefined)
      return { order, first: targets[0], ...planetCoverage(targets) }
    })
  }, [scanMode, auto, nearbyLists, records, queue, scanLimit])
  // regionCandidates is distance ordered even for priority and sweep runs.
  // Count each unscreened target outside this tab's queue once as the sphere grows.
  const radiusPlan = useMemo(() => {
    if (scanMode !== "Nearby" || auto) return []
    let cursor = 0, remaining = 0, measured = 0, estimated = 0
    return radii.map(distance => {
      while (cursor < regionCandidates.length && regionCandidates[cursor].distance <= distance) {
        const { target } = regionCandidates[cursor++]
        if (records[target.hostname] || queue.includes(target)) continue
        remaining++
        if (published.has(target)) measured++
        else if (matching.has(target)) estimated++
      }
      return { distance, remaining, measured, estimated }
    })
  }, [scanMode, auto, regionCandidates, records, queue])
  const nextOutside =
    scanMode === "Nearby" && !auto && !queue.length && !nearby.length
      ? regionCandidates.find(
          (row) => row.distance > radius && !records[row.target.hostname],
        )
      : undefined
  const widerRadius =
    nextOutside && radii.find((r) => r >= nextOutside.distance)
  const tessTargets = tessSystems.filter(s => !records[s.hostname]?.transit)
  // Narrow the launch list before skipping local work. Every pilot can
  // still export the same team assignment, regardless of their Log.
  const matchSelection = useMemo(() => {
    const result = compareCuts(
      planetCatalog, matchingSystems.map(s => s.hostname), catalogScreen,
      matchRadius, matchBand, !includeEstimates,
    )
    return {
      systems: result.hosts.map(host => planetStars.get(host)!),
      planets: result.kept.map(row => ({ ...row, target: planetStars.get(row.host)! })),
    }
  }, [matchRadius, matchBand, includeEstimates])
  const matchPool = matchSelection.systems
  const matchTargets = matchPool.filter(
    (t) => !records[t.hostname] && !queue.includes(t),
  )
  function displayLog(next: Records) {
    current.current = next
    set(next)
  }
  useEffect(() => {
    function syncLog(event: StorageEvent) {
      if (
        event.storageArea !== localStorage ||
        event.key !== logKey ||
        unsaved.current.length
      )
        return
      // Events may arrive after our own write. Read the latest snapshot.
      try {
        displayLog(readLog())
      } catch {
        warn(
          "Cannot read the saved log. Download your private log before closing this tab.",
        )
      }
    }
    window.addEventListener("storage", syncLog)
    return () => window.removeEventListener("storage", syncLog)
  }, [])
  async function register(s: Star, report: Report, supplement = false) {
    const change = { host: s.hostname, report, supplement }
    function commit() {
      const next = readLog()
      for (const entry of [...unsaved.current, change])
        next[entry.host] = mergeReport(next, entry)
      localStorage.setItem(logKey, JSON.stringify(next))
      unsaved.current = []
      displayLog(next)
    }
    try {
      // Hold the lock only during read/merge/write, never for scans or AI.
      if (navigator.locks) await navigator.locks.request(logKey, commit)
      else commit()
    } catch {
      unsaved.current.push(change)
      displayLog({
        ...current.current,
        [s.hostname]: mergeReport(current.current, change),
      })
      if (activeAuto.current) stopAuto("Paused because storage is unavailable")
      stopAI()
      warn(
        "Could not save to this browser. Download your private log before closing this tab.",
      )
    }
  }
  // Hold a separate lock for the same result across tabs through the save.
  // A waiting tab checks again before reserving any of its daily allocation.
  async function reviewOnce(
    approval: Approval,
    config: Config,
    s: Star,
    report: Report,
    signal: AbortSignal,
    measurement?: Awaited<ReturnType<typeof measure>>,
  ) {
    if (!navigator.locks)
      throw Error("Budget tracking needs a secure browser with Web Locks.")
    const id = report.windowId
    const key = logKey + ":review:" + (id ?? s.hostname)
    return reviewLock(key, { ...approval, sessionExpiresAt: config.expiresAt }, signal, async () => {
      signal.throwIfAborted()
      const log = readLog()
      if (id === undefined ? log[s.hostname]?.ai : reviewedWindow(log, id))
        return
      let reviewed: Report
      try {
        reviewed = await interpret(
          approval,
          config,
          s,
          report,
          signal,
          measurement,
        )
      } catch (error) {
        if (error instanceof ChatReviewError && error.reviewRetryAt)
          configure((current) =>
            current.connectionId === config.connectionId
              ? { ...current, reviewRetryAt: error.reviewRetryAt }
              : current,
          )
        if (
          error instanceof ChatReviewError &&
          [401, 403, 404, 409].includes(error.status)
        )
          configure((current) =>
            current.provider === "ChatGPT" &&
            current.connectionId === config.connectionId
              ? error.status === 403 || error.status === 404
                ? { ...current, model: "" }
                : defaults
              : current,
          )
        throw error
      }
      signal.throwIfAborted()
      await register(s, reviewed, true)
      return reviewed
    })
  }
  function stopAI() {
    if (savedBatch.current) {
      savedBatch.current.abort()
      showBatch("Stopped. Completed reviews are in Log.")
    }
    autoConsent.current = false
    budget.current = null
    arm(0)
    controller.current?.abort()
    controller.current = null
    settings.current = defaults
    configure((c) => ({ ...c, key: "" }))
  }
  function clearQueue(note = "Stopped") {
    manualGeneration.current++
    if (activeAuto.current) stopAuto(note)
    waiting.current = waiting.current.filter((t) => running.current.has(t))
    sync()
    stopAI()
  }
  useEffect(
    () =>
      onPilotChange(() => {
        // Revoke permission before a sibling tab's identity refresh finishes.
        manualGeneration.current++
        const kept = waiting.current.filter((task) =>
          task.automatic || !radio(task.target) || running.current.has(task),
        )
        if (kept.length !== waiting.current.length) {
          waiting.current = kept
          sync()
          warn("Pilot changed. Cleared waiting radio targets.")
        }
        if (auto && usesRadio(auto) && activeAuto.current)
          stopAuto(
            auto === "Watch"
              ? "Watch stopped after a pilot change"
              : "Radio scan stopped after a pilot change",
          )
        stopAI()
      }),
    [auto],
  )
  useEffect(() => {
    // Browser history can freeze this document instead of unmounting it.
    // Revoke consent synchronously before any queued work can resume.
    const freeze = (event: PageTransitionEvent) => {
      if (event.persisted) clearQueue("Paused after navigation")
    }
    const hidden = () => {
      if (!stopWhenHidden || !document.hidden) return
      if (activeAuto.current) clearQueue("Stopped when the tab was hidden")
      else if (budget.current || savedBatch.current) {
        // Manual probes can finish their local checks without AI permission.
        stopAI()
        warn("AI reviews stopped when the tab was hidden.")
      }
    }
    hidden()
    window.addEventListener("pagehide", freeze)
    document.addEventListener("visibilitychange", hidden)
    return () => {
      window.removeEventListener("pagehide", freeze)
      document.removeEventListener("visibilitychange", hidden)
    }
  }, [stopWhenHidden])
  const [radioScope, setRadioScope] = useState<RadioScope>("all")
  const [returnedWindows, setReturnedWindows] = useState<Set<number>>()
  const [runReview, setRunReview] = useState(false)
  // Freeze the selection before previewing prompts. Bookmark edits in
  // another tab must never broaden the batch a participant is approving.
  const [bookmarkReview, setBookmarkReview] = useState<Set<string>>()
  const [returnedHosts, setReturnedHosts] = useState<Set<string>>()
  const [returnedTarget, setReturnedTarget] = useState<SavedTarget>()
  const pendingRadio = useMemo(() => {
    const { player, runs } = network.network
    if (!player || network.offline) return []
    return runs
      .filter((r) => r.player === player && !reviewedWindow(records, r.id))
      .sort(
        (a, b) =>
          Number(!!b.result.hits) - Number(!!a.result.hits) || b.at - a.at,
      )
  }, [network.network, network.offline, records])
  const pendingMatches = matchingSystems.filter((s) => {
    const saved = records[s.hostname]
    return saved && !saved.ai && saved.windowId === undefined && !saved.transit
  })
  // Scope both the prompt preview and the actual batch, including when
  // the last match is reviewed or a replacement file is still being read.
  const teamReview = scanMode === "Team"
  const currentRun =
    runPilot.current === network.network.player ? radioReceipts.current : null
  const scopedRadio = pendingRadio.filter((r) => {
    if (radioScope === "returned") return returnedWindows?.has(r.id)
    if (radioScope === "all") return true
    if (radioScope === "flags") return r.result.hits > 0
    if (radioScope.startsWith("run")) {
      if (!matchesReceipt(r, currentRun?.get(r.id))) return false
      if (radioScope === "run") return true
    }
    return matchesRepeat(
      radioScope === "wide" || radioScope === "runWide"
        ? "no-control-100"
        : "unmatched",
      r.id,
      r.result,
    )
  })
  const selectedMatches = bookmarkReview ?? returnedHosts
  const reviewMatches = pendingMatches.filter(
    (s) =>
      (!teamReview || teamPool.includes(s)) &&
      (!runReview ||
        (selectedMatches
          ? selectedMatches.has(s.hostname)
          : runMatches.current.has(s))),
  )
  const catalogOnly = teamReview || runReview
  const inSelection = (s: Star, kind: SavedTarget["kind"]) =>
    !returnedTarget ||
    (returnedTarget.kind === kind && returnedTarget.host === s.hostname)
  const savedQueues = {
    radio: catalogOnly || returnedTarget ? [] : scopedRadio,
    tess: useMemo(
      () =>
        catalogOnly
          ? []
          : ranked.filter((s) => {
              const saved = records[s.hostname]
              return (
                inSelection(s, "tess") &&
                hasLightCurve(s.hostname) &&
                saved?.transit &&
                !saved.ai &&
                saved.windowId === undefined
              )
            }),
      [records, catalogOnly, returnedTarget],
    ),
    published: reviewMatches.filter(
      (s) => published.has(s) && inSelection(s, "published"),
    ),
    estimated: reviewMatches.filter(
      (s) => !published.has(s) && inSelection(s, "estimated"),
    ),
  }
  const stopSaved = () => savedBatch.current?.abort()
  useEffect(() => stopSaved, [network.network.player])
  async function reviewSaved(
    mode: SavedMode,
    limit: number,
    tokenLimit: number,
    selectedHost: string,
    radioId?: number,
  ) {
    const pending =
      mode === "radio" && radioId !== undefined
        ? savedQueues.radio.filter((r) => r.id === radioId)
        : mode !== "radio" && selectedHost
          ? savedQueues[mode].filter((s) => s.hostname === selectedHost)
          : savedQueues[mode]
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > pending.length ||
      !runTokenLimits.includes(tokenLimit) ||
      (stopWhenHidden && document.hidden) ||
      waiting.current.length ||
      activeAuto.current ||
      savedBatch.current ||
      controller.current ||
      budget.current
    )
      return
    const { provider } = config
    const approval = approve(provider)
    if (!available(approval)) {
      warn("Enter a daily budget with tokens left for research.")
      return
    }
    const ctl = new AbortController()
    savedBatch.current = ctl
    busy(true)
    warn("")
    let done = 0
    const batchUsage = { tokens: 0, held: 0 }
    const usage = () =>
      (batchUsage.tokens
        ? ` Provider reported ${batchUsage.tokens.toLocaleString()} tokens.`
        : "") +
      (batchUsage.held
        ? ` ${batchUsage.held.toLocaleString()} tokens reserved for this batch.`
        : "")
    try {
      for (const item of pending.slice(0, limit)) {
        ctl.signal.throwIfAborted()
        const runRemaining = tokenLimit ? tokenLimit - batchUsage.tokens : undefined
        if (
          runRemaining !== undefined &&
          runRemaining < minimumReserve(provider)
        )
          throw new RunBudgetError(
            "The batch budget cannot cover another review.",
          )
        let s: Star, report: Report
        let measurement: Awaited<ReturnType<typeof measure>> | undefined
        if ("hostname" in item) {
          s = item
          const saved = current.current[s.hostname]
          if (
            !saved ||
            saved.ai ||
            Boolean(saved.transit) !== (mode === "tess") ||
            saved.windowId !== undefined
          )
            continue
          showBatch(`Reviewing ${done + 1} of ${limit} · ${s.hostname}`)
          if (mode === "tess") {
            const transit = await replayTransit(s, saved.transit)
            ctl.signal.throwIfAborted()
            report = { transit, summary: transit.summary }
          } else report = saved
        } else {
          const { id } = item
          const target = stars.find((t) => t.hostname === hostFor(id))
          if (!target || reviewedWindow(current.current, id)) continue
          s = target
          showBatch(
            `Reviewing ${done + 1} of ${limit} · ${s.hostname} · #${id + 1}`,
          )
          measurement = await replayRadio(item, ctl.signal)
          report = {
            windowId: id,
            summary:
              identity(id).key +
              " · " +
              ("timing" in measurement
                ? JSON.stringify({
                    ...measurement.result,
                    ...timingContext(measurement.timing),
                  })
                : describe(id, measurement.result)) +
              " · Interference remains possible.",
          }
        }
        const reviewed = await reviewOnce(
          { ...approval, runRemaining, runUsage: batchUsage },
          config,
          s,
          report,
          AbortSignal.any([ctl.signal, AbortSignal.timeout(60000)]),
          measurement,
        )
        ctl.signal.throwIfAborted()
        if (!reviewed) continue
        done++
        if (!reportedTokens(reviewed.tokens))
          throw Error("Usage unavailable. Reserve retained.")
        if (tokenLimit && batchUsage.tokens > tokenLimit)
          throw new RunBudgetError("Reported usage exceeded the batch budget.")
      }
      ctl.signal.throwIfAborted()
      showBatch(
        `Saved ${done} private ${done === 1 ? "review" : "reviews"} in Log. Automatic reviews are off.` +
          usage(),
      )
    } catch (e) {
      showBatch(`Stopped after ${done} of ${limit} saved reviews.` + usage())
      if (!ctl.signal.aborted) warn(String(e))
    } finally {
      savedBatch.current = null
      busy(false)
      stopAI()
    }
  }
  function enable() {
    if (stopWhenHidden && document.hidden) return false
    showBatch("")
    const provider = config.provider
    const approval = approve(provider)
    const remaining = available(approval)
    if (remaining < minimumReserve(provider)) {
      warn("Too few tokens left to reserve an automatic review.")
      return false
    }
    settings.current = config
    budget.current = approval
    arm(remaining)
    warn("")
    return true
  }
  function endPreviousDay() {
    if (!budget.current || budget.current.day === dayKey()) return false
    stopAI()
    warn("The local date changed. Enable AI reviews again for today. Numerical scans can continue.")
    return true
  }
  useEffect(() => {
    if (!credits) return
    function refreshBudget() {
      // An already sent review can still supply yesterday's receipt.
      // Dispatch checks the approval date again inside the budget lock.
      if (!budget.current || controller.current) return
      if (endPreviousDay()) return
      const left = available(budget.current)
      if (left < minimumReserve(budget.current.provider)) stopAI()
      else arm(left)
    }
    window.addEventListener("storage", refreshBudget)
    window.addEventListener("listener-budget", refreshBudget)
    window.addEventListener("focus", refreshBudget)
    document.addEventListener("visibilitychange", refreshBudget)
    const now = new Date()
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const boundary = setTimeout(refreshBudget, midnight.getTime() - now.getTime())
    const timer = setInterval(refreshBudget, 15000)
    return () => {
      clearTimeout(boundary)
      clearInterval(timer)
      window.removeEventListener("focus", refreshBudget)
      document.removeEventListener("visibilitychange", refreshBudget)
      window.removeEventListener("storage", refreshBudget)
      window.removeEventListener("listener-budget", refreshBudget)
    }
  }, [credits])
  const capacity = Math.min(
    3,
    Math.max(1, (navigator.hardwareConcurrency || 2) - 1),
  )
  const [slots, setSlots] = useState(() =>
    Math.max(
      1,
      Math.min(capacity, Number(localStorage.getItem("probes")) || capacity),
    ),
  )
  const running = useRef(new Set<ScanTask>())
  const reviewChain = useRef(Promise.resolve())
  const joining = useRef<Promise<{ player: string }> | null>(null)
  function dispatch() {
    // Manual batches can outlive a network poll or a sign-in change.
    // Keep claimed work intact, but never transfer pending work to another pilot.
    const state = network.latestNetwork()
    const pending = waiting.current.filter((task) =>
      !task.manualPilot || task.manualPilot === state.player || running.current.has(task),
    )
    if (pending.length !== waiting.current.length) {
      waiting.current = pending
      warn("Pilot changed. Cleared waiting radio targets.")
    }
    // Count local launches before their claims return, without counting a
    // confirmed lease again when it appears in the shared network snapshot.
    const localRadio = [...running.current].filter((task) => radio(task.target))
    const elsewhere = state.active.filter((lease) =>
      lease.player === state.player &&
      !localRadio.some((task) => task.probe && task.probe === lease.probe),
    )
    let freeRadio = 3 - elsewhere.length - localRadio.length
    for (const target of waiting.current) {
      if (running.current.size >= slots) break
      if (running.current.has(target)) continue
      if (!target.automatic && radio(target.target)) {
        if (freeRadio <= 0) continue
        freeRadio--
      }
      running.current.add(target)
      void run(target)
    }
    sync()
  }
  useEffect(() => {
    if (network.ready && !network.offline && waiting.current.some((task) =>
      !task.automatic && radio(task.target) && !running.current.has(task),
    )) dispatch()
  }, [network.network, network.offline])
  function sync() {
    list(waiting.current.map((t) => t.target))
    paths.queued = waiting.current.map((t) => t.target.hostname)
  }
  function needsManualWork(target: Star, saved?: Report) {
    return (
      !saved ||
      (hasLightCurve(target.hostname) && !saved.transit) ||
      (!!budget.current && !saved.ai)
    )
  }
  async function run(task: ScanTask) {
    const { target, automatic } = task
    const generation = manualGeneration.current
    task.waitForSlot = false
    try {
      if (radio(target) || !navigator.locks) return await scan(task)
      // Planet work is private to the browser. Don't queue behind a
      // sibling tab when a different system could be screened instead.
      await navigator.locks.request(
        logKey + ":planet:" + target.hostname,
        { ifAvailable: true },
        async (lock) => {
          if (automatic) {
            if (!activeAuto.current || checkTime()) return
            const saved = readLog()[target.hostname]
            if (!lock || (automatic === "TESS" ? saved?.transit : saved)) {
              claimedElsewhere.current.add(target)
              remainingScans.current++
              return
            }
          } else {
            if (!lock) {
              warn(
                target.hostname + " is already being scanned in another tab.",
              )
              return
            }
            // A manual launch can wait behind other probes. Recheck the log
            // after acquiring the claim, before sending a probe or using AI.
            const latest = readLog()
            if (!needsManualWork(target, latest[target.hostname])) {
              if (!unsaved.current.length) displayLog(latest)
              return
            }
          }
          await scan(task)
        },
      )
    } catch (error) {
      if (automatic && activeAuto.current) stopAuto("Paused after an error")
      warn(target.hostname + " · " + String(error))
    } finally {
      if (!task.waitForSlot || generation !== manualGeneration.current)
        waiting.current = waiting.current.filter((t) => t !== task)
      running.current.delete(task)
      dispatch()
    }
  }
  async function scan(task: ScanTask) {
    const { target: s, automatic, verify } = task
    // One-off alert repeats never authorize a review. Automatic repeats
    // still require the run's explicit review opt-in.
    const approval =
      automatic || task.repeatId === undefined ? budget.current : null
    const ship: Ship =
      JSON.parse(localStorage.getItem(workspaceKey("ship")) || "null") ||
      factory
    const vessel = hulls[ship.id] + " / " + ship.name
    // Only shorten the visual delay for local catalog work. Archive reads,
    // network leases and measured transits retain their ordinary pacing.
    const isRadio = radio(s)
    const duration =
      automatic && rapid && !isRadio && !hasLightCurve(s.hostname)
        ? rapidFlightDuration
        : flightDuration
    let started = 0
    let land: (() => void) | undefined
    function depart() {
      started = performance.now()
      land = launch(s.hostname, {
        started,
        duration,
        paint: ship.paint,
        engine: ship.light,
      })
    }
    try {
      let report: Report
      let newRadioFlag = false
      let radioMeasurement: Awaited<ReturnType<typeof measure>> | undefined
      // Only a confirmed radio lease represents a flight. Guest registration,
      // retries and competing pilots must not draw routes or use flight time.
      if (!isRadio) depart()
      if (isRadio) {
        // Parallel first claims must all use the same guest cookie.
        let player = network.latestPlayer()
        if (automatic && awaitingGuest.current && !player)
          player = runPilot.current
        if (automatic && runPilot.current && pilotChanged(automatic, player))
          return
        if (!player) {
          joining.current ??= api("pilot", {}).finally(() => {
            joining.current = null
          })
          player = (await joining.current).player
          // Bind the remaining anonymous batch to the guest that actually
          // joined, before any later network snapshot can change ownership.
          if (!automatic && player) {
            for (const pending of waiting.current)
              if (pending.manualPilot === "") pending.manualPilot = player
          }
        }
        if (automatic && (checkTime() || !activeAuto.current)) return
        if (automatic) {
          if (!runPilot.current && awaitingGuest.current)
            runPilot.current = player
          if (pilotChanged(automatic, player)) return
        }
        const held = () =>
          pauseRequested.current || (automatic === "Watch" && document.hidden)
        if (automatic && held()) {
          // Registration can finish after Pause. No lease exists yet, so
          // return this slot and verify the new guest before the queue drains.
          remainingScans.current++
          if (awaitingGuest.current && !(await network.refresh()))
            stopOffline(automatic)
          return
        }
        let refreshedConflict = false
        const strictRepeat = verify && (automatic ? firstRepeatOnly : task.exclusiveFirst)
        const reservation = await claimWindow(
          automatic
            ? (action, body) =>
                api(
                  action,
                  body,
                  undefined,
                  () => activeAuto.current && !checkTime() && !held(),
                )
            : api,
          player,
          vessel,
          task.repeatId !== undefined
            ? strictRepeat
              ? { firstRepeatId: task.repeatId, verify: true }
              : { id: task.repeatId, verify: true }
            : {
                host: s.hostname,
                campaign: automatic && campaign ? campaign : undefined,
                ...(automatic || verify ? { next: true, verify } : {}),
              },
        ).catch(async (error) => {
          if (error instanceof ClaimDeferred) return undefined
          // Only an explicit capacity refusal can return a manual target
          // to the queue. Never replay a lost claim or a one-off alert.
          if (
            !automatic && task.repeatId === undefined &&
            error instanceof RequestRefused &&
            (error.message === "All three probes are busy." ||
              error.message === "All three probe slots are busy. Finish a window first.") &&
            await network.refresh()
          ) {
            const latest = network.latestNetwork()
            if (latest.player === player &&
              latest.active.filter((lease) => lease.player === player).length >= 3) {
              task.waitForSlot = true
              return undefined
            }
          }
          // A sibling tab can fill the last slot after our previous poll.
          // Never retry an ambiguous write or take over its reservation.
          if (
            automatic &&
            error instanceof RequestRefused &&
            (await network.refresh())
          ) {
            const latest = network.latestNetwork()
            if (
              latest.player === player &&
              latest.active.filter((lease) => lease.player === player).length >= 3
            ) {
              refreshedConflict = true
              return undefined
            }
            if (
              latest.player === player &&
              task.repeatId !== undefined &&
              !verificationWindows(latest, strictRepeat).includes(task.repeatId)
            ) {
              refreshedConflict = true
              return null
            }
          }
          throw error
        })
        if (reservation === undefined) {
          if (automatic && activeAuto.current) {
            remainingScans.current++
            if (!refreshedConflict && !(await network.refresh()))
              stopOffline(automatic)
          }
          return
        }
        if (!reservation) {
          if (automatic) remainingScans.current++
          if (!refreshedConflict && !(await network.refresh()))
            throw Error("Could not refresh assignments.")
          if (!automatic)
            throw Error(
              "Another pilot took the last check. Coverage refreshed.",
            )
          if (++misses.current > 3)
            throw Error("Assignments are changing quickly. Try again shortly.")
          // Another pilot took the last slot. Refill from the updated map.
          return
        }
        const { id, expires, probe } = reservation
        task.probe = probe
        try {
          depart()
          misses.current = 0
          const measurement = await measure(id)
          const registryMismatch =
            automatic === "Registry" &&
            !shortlist?.get(id)?.(measurement.result)
          const filterMismatch =
            automatic &&
            verify &&
            repeatFilter !== "all" &&
            !matchesRepeat(repeatFilter, id, measurement.result)
          if (registryMismatch || filterMismatch) {
            // Stop refills before releasing the lease. A sibling may finish
            // while the server is still processing the release.
            if (activeAuto.current) stopAuto("Repeat selection changed")
            throw Error(
              registryMismatch
                ? "Measurement differs from the radio registry. No result submitted."
                : "Recomputed flag does not match the repeat filter. No result submitted.",
            )
          }
          radioMeasurement = measurement
          const points = await submitMeasurement(
            api,
            reservation,
            measurement.result,
          )
          if (automatic)
            radioReceipts.current.set(id, { probe, points, result: measurement.result })
          newRadioFlag = !verify && points === 10 && measurement.result.hits > 0
          if (
            stopOnFlag &&
            activeAuto.current &&
            (automatic === "Radio" || automatic === "Priority") &&
            newRadioFlag &&
            (!requireUnmatched ||
              matchesRepeat(
                wideStop ? "no-control-100" : "unmatched",
                id,
                measurement.result,
              ))
          ) {
            flaggedWindow.current ??= id
          }
          if ("timing" in measurement) {
            const { result, timing } = measurement
            report = {
              summary:
                "GBT window " +
                (id + 1) +
                " · " +
                result.hits +
                (result.hits === 1
                  ? " qualifying channel. Peak "
                  : " qualifying channels. Peak ") +
                result.frequency.toFixed(5) +
                " MHz. +" +
                points +
                " pts. Interference possible. Peak above threshold per third (91 samples each) · " +
                timing.thirds.join(" / ") +
                ". " +
                describeTiming(timing),
            }
          } else {
            report = {
              summary:
                describe(id, measurement.result) +
                " +" +
                points +
                " pts. Interference remains possible.",
            }
          }
          report.windowId = id
          const refreshed = await network.refresh()
          if (automatic && activeAuto.current) {
            if (!refreshed) stopOffline(automatic)
            else {
              awaitingGuest.current = false
              pilotChanged(automatic, network.latestPlayer())
            }
          }
        } catch (e) {
          await api("stop", { id, expires, probe }).catch(() => {})
          throw e
        }
      } else if (hasLightCurve(s.hostname)) {
        const transit = await analyzeLight(s.hostname)
        report = { transit, summary: transit.summary }
      } else {
        const { matches, planets } = profile(s),
          p = planets[0]
        report = current.current[s.hostname] || {
          summary:
            (matches
              ? matches +
                " of " +
                planets.length +
                " meet the size and flux screen. "
              : "No matches with available values. ") +
            p.planet +
            " · " +
            (p.radius
              ? p.radius + " R⊕" + (p.estimated ? " (estimated)" : "")
              : "radius unavailable") +
            " · " +
            (p.flux ? p.flux + "× Earth flux" : "flux unavailable"),
        }
      }
      const remaining = duration - (performance.now() - started)
      if (remaining > 0)
        await new Promise((resolve) => setTimeout(resolve, remaining))
      await register(s, report)
      if (automatic) {
        if (report.transit) runTransits.current.set(s, report.transit)
        if (!usesRadio(automatic) && automatic !== "TESS")
          runScreens.current.add(s)
        if (matchingSystems.includes(s)) {
          runMatches.current.add(s)
          if (
            activeAuto.current &&
            stopOnPublished &&
            !usesRadio(automatic) &&
            automatic !== "TESS" &&
            published.has(s) &&
            publishedCount() >= matchGoal
          )
            publishedStop.current = true
        }
        tally((n) => n + 1)
      }
      // Filter the measurement before it can enter the provider queue.
      // A skipped result still counts toward numerical survey coverage.
      const runStats = automatic && autoReviews.current
      if (runStats && runStats.filter === "fresh") {
        if (!newRadioFlag) {
          runStats.skipped++
          return
        }
      } else if (runStats && runStats.filter === "unmatched") {
        const match =
          radioMeasurement && report.windowId !== undefined
            ? archiveMatch(report.windowId, radioMeasurement.result)
            : "unknown"
        if (match !== "unmatched") {
          runStats.excluded[match]++
          runStats.skipped++
          return
        }
      } else if (runStats && runStats.filter !== "all") {
        const eligible =
          runStats.filter === "no-control-100"
            ? radioMeasurement && report.windowId !== undefined &&
              matchesRepeat("no-control-100", report.windowId, radioMeasurement.result)
            : runStats.filter === "flags"
              ? !!radioMeasurement && radioMeasurement.result.hits > 0
              : runStats.filter === "published"
                ? published.has(s)
                : matchingSystems.includes(s)
        if (!eligible) {
          runStats.skipped++
          return
        }
      }
      if (
        approval &&
        approval === budget.current &&
        !report.ai &&
        (!automatic || (autoConsent.current && !checkTime()))
      ) {
        reviewChain.current = reviewChain.current.then(async () => {
          if (
            budget.current !== approval ||
            (automatic && (!autoConsent.current || checkTime()))
          )
            return
          busy(true)
          const ctl = new AbortController()
          controller.current = ctl
          const timer = setTimeout(() => ctl.abort(), 60000)
          try {
            const reviewed = await reviewOnce(
              automatic
                ? {
                    ...approval,
                    expired,
                    runUsage: runStats || undefined,
                    // Read the balance inside the serialized review chain.
                    runRemaining:
                      runStats && runStats.tokenLimit
                        ? runStats.tokenLimit - runStats.tokens
                        : undefined,
                  }
                : approval,
              settings.current,
              s,
              report,
              ctl.signal,
              radioMeasurement,
            )
            if (!reviewed || approval !== budget.current) return
            // Reviews run serially even when probes finish together. Close
            // consent before the next queued review can start.
            const stats = autoReviews.current
            if (automatic && stats) {
              stats.completed++
              if (!reportedTokens(reviewed.tokens)) stats.unmetered = true
              if (stats.limit && stats.completed >= stats.limit)
                autoConsent.current = false
              if (
                stats.tokenLimit &&
                stats.tokenLimit - stats.tokens <
                  minimumReserve(approval.provider)
              ) {
                stats.tokenStop = "Too few tokens for another review this run."
                autoConsent.current = false
              }
            }
            if (!reportedTokens(reviewed.tokens))
              throw Error("Provider did not report usage. Reserve retained.")
            if (budget.current && !endPreviousDay()) {
              const remaining = available(budget.current)
              if (remaining >= minimumReserve(approval.provider)) arm(remaining)
              else {
                warn(
                  "AI reviews stopped. Too few tokens remain for another review. Numerical scans can continue.",
                )
                stopAI()
              }
            }
          } catch (e) {
            if (runStats && e instanceof RunBudgetError) {
              runStats.tokenStop = e.message
              autoConsent.current = false
              return
            }
            if (
              runStats &&
              (e instanceof ChatReviewError || e instanceof IncompleteReview) &&
              reportedTokens(e.tokens)
            ) {
              runStats.incompleteTokens = e.tokens
            }
            if (automatic && checkTime()) return
            if (controller.current === ctl)
              warn("AI review stopped. " + String(e) + " Local analysis saved.")
            if (budget.current === approval) stopAI()
          } finally {
            busy(false)
            clearTimeout(timer)
            controller.current = null
          }
        })
        await reviewChain.current
      }
    } catch (e) {
      if (task.repeatId !== undefined) await network.refresh()
      if (automatic && activeAuto.current) stopAuto("Paused after an error")
      warn(s.hostname + " · " + String(e))
    } finally {
      land?.()
    }
  }
  function add(targets: Star[], verify = false) {
    warn("")
    for (const t of targets) {
      if (waiting.current.some((q) => q.target === t)) continue
      if (radio(t)) {
        if (!network.ready || network.offline) {
          warn("Waiting for radio assignments. Try again once connected.")
          continue
        }
        if (verify) {
          if (!coverage.get(t.hostname)?.eligible) continue
        } else if (!openHosts.has(t.hostname)) continue
      }
      if (!radio(t) && !needsManualWork(t, current.current[t.hostname]))
        continue
      waiting.current.push({
        target: t,
        verify,
        manualPilot: radio(t) ? network.latestPlayer() : undefined,
      })
    }
    dispatch()
  }
  function select(s: Star) {
    choose(s)
    add([s])
  }
  const [widePeaks, setWidePeaks] = useState(false)
  const { rows: allCoverage, checks: verificationIds } = useMemo(
    () => campaignCoverage(network.network),
    [network.network],
  )
  const coverage = useMemo(() => {
    if (!widePeaks) return allCoverage
    const rows = new Map(allCoverage)
    for (const [host, row] of rows) {
      rows.set(host, { ...row, peak: undefined })
    }
    for (const { id, result } of network.network.runs) {
      if (!("snr" in result) || result.method !== "cadence-1") continue
      const peak = widePeak(id, result)
      const row = rows.get(hostFor(id))
      if (peak && row && (!row.peak || peak.snr > row.peak.snr ||
          (peak.snr === row.peak.snr && id < row.peak.id))) row.peak = peak
    }
    return rows
  }, [widePeaks, allCoverage, network.network])
  const firstChecks = useMemo(
    () => supportsFirstRepeat ? verificationWindows(network.network, true) : [],
    [network.network, supportsFirstRepeat],
  )
  const eligiblePeaks = useMemo(
    () => (firstRepeatOnly ? firstChecks : verificationIds).filter(
      id => coverage.get(hostFor(id))?.peak?.id === id,
    ),
    [coverage, firstRepeatOnly, firstChecks, verificationIds],
  )
  const openHosts = new Set(
    [...coverage].filter(([, row]) => row.free).map(([host]) => host),
  )
  const assigned = (star: Star) => {
    const row = coverage.get(star.hostname)!
    return row.windows - row.free
  }
  const radioPool = stars
    .filter((t) => openHosts.has(t.hostname))
    .sort(
      (a, b) =>
        assigned(a) - assigned(b) ||
        Number(!!records[a.hostname]) - Number(!!records[b.hostname]) ||
        a.sy_dist - b.sy_dist,
    )
  const radioChoices = radioPool.filter((t) => !queue.includes(t))
  const pilotLeases = network.network.active.filter(
    (lease) => lease.player === network.network.player,
  )
  useEffect(() => {
    paths.coverage = network.ready && !network.offline ? coverage : new Map()
    paths.revision++
  }, [coverage, network.ready, network.offline])
  const seen = useRef<Set<number> | null>(null)
  const [alerts, setAlerts] = useState<number[]>([])
  const wideAlerts = useMemo(() => {
    if (!alerts.length) return []
    const results = new Map(network.network.runs.map((r) => [r.id, r.result]))
    return alerts.filter((id) => {
      const result = results.get(id)
      return result && verificationIds.includes(id) &&
        matchesRepeat("no-control-100", id, result)
    })
  }, [alerts, network.network, verificationIds])
  useEffect(() => {
    if (!network.ready) return
    const flagged = new Set(
      network.network.runs.filter((r) => r.result.hits).map((r) => r.id),
    )
    const previous = seen.current
    seen.current = flagged
    if (previous)
      setAlerts((old) =>
        [
          ...new Set([
            ...old,
            ...verificationIds.filter((id) => !previous.has(id)),
          ]),
        ].filter((id) => verificationIds.includes(id)),
      )
  }, [network.network, network.ready])
  const registryConflict = useMemo(
    () =>
      scanMode === "Registry" &&
      !!shortlist &&
      network.network.runs.some((row) => {
        const matches = shortlist.get(row.id)
        return (
          matches &&
          contains(range, row.id) &&
          campaignHosts.has(hostFor(row.id)) &&
          (!radioFocus || hostFor(row.id) === radioFocus.hostname) &&
          !matches(row.result)
        )
      }),
    [network.network, scanMode, shortlist, range.start, range.end, radioFocus, campaignHosts],
  )
  const scopedChecks = useMemo(() => {
    const fresh = scanMode === "Watch" && newFlagsOnly
    if (fresh && (auto !== "Watch" || !watchBaseline)) return []
    const teamWindows = scanMode === "Watch" && watchTeam
      ? teamFirstPasses(network.network.runs, watchTeam) : null
    const eligible = usesRepeats(scanMode) && firstRepeatOnly
      ? verificationWindows(network.network, true)
      : verificationIds
    const inCampaign = eligible.filter(
      (id) =>
        contains(range, id) &&
        campaignHosts.has(hostFor(id)) &&
        (!fresh || !watchBaseline?.has(id)) &&
        (!teamWindows || teamWindows.has(id)) &&
        (scanMode !== "Registry" ||
          (!registryConflict && shortlist?.has(id))) &&
        (!radioFocus || hostFor(id) === radioFocus.hostname),
    )
    if (repeatFilter === "all" && !controlPriority) return inCampaign
    const measurements = new Map(
      network.network.runs.map((r) => [r.id, r.result]),
    )
    const checks = repeatFilter === "all" ? inCampaign : inCampaign.filter((id) => {
      const result = measurements.get(id)
      return result && matchesRepeat(repeatFilter, id, result)
    })
    return controlPriority ? prioritizeControls(checks, measurements) : checks
  }, [
    verificationIds,
    auto,
    watchBaseline,
    watchTeam,
    newFlagsOnly,
    firstRepeatOnly,
    scanMode,
    shortlist,
    registryConflict,
    network.network,
    campaignHosts,
    range.start,
    range.end,
    repeatFilter,
    controlPriority,
    radioFocus,
  ])
  const verifyHosts = [...new Set(scopedChecks.map(hostFor))]
  const verifyChoices = verifyHosts
    .map((host) => stars.find((s) => s.hostname === host))
    .filter((s): s is Star => !!s)
  const firstPassPool = radioPool.filter(
    (s) => campaignHosts.has(s.hostname) && (!radioFocus || s === radioFocus),
  )
  const freeWindows = firstPassPool.reduce(
    (sum, star) => sum + coverage.get(star.hostname)!.free,
    0,
  )
  function catalogPool(mode: AutoMode) {
    switch (mode) {
      case "Matches": return matchTargets
      case "Planets": return suggestions.filter(t => !radio(t))
      case "Nearby": return nearby
      case "Saved": return savedTargets
      case "Team": return teamTargets
      default: return []
    }
  }
  const catalogTargets = catalogPool(scanMode)
  const plannedCatalog = catalogTargets.slice(0, scanLimit || undefined)
  // A stopped survey belongs to the scope and limit at launch, even after
  // a preset change. Exclude later work in this tab or another local tab.
  const unfinished = auto || queue.length ? [] : launchTargets.current.filter(
    star => !runScreens.current.has(star) && !records[star.hostname],
  )
  function planLaunches(
    mode: AutoMode,
    room: number,
    pending: ScanTask[],
    skipped: Set<Star>,
  ) {
    const next: ScanTask[] = []
    // Prefer different hosts within each tier, then fill idle probes with
    // distinct windows. The server grants the actual window leases.
    function fill(pool: Star[], verify = false) {
      for (let round = 0; round < slots && next.length < room; round++) {
        for (const target of pool) {
          if (next.length >= room) return
          const radioTarget = radio(target)
          if (!radioTarget && skipped.has(target)) continue
          const row = coverage.get(target.hostname)
          const available = radioTarget
            ? verify
              ? row?.eligible
              : row?.free
            : 1
          const reserved = [...pending, ...next].filter(
            (q) => q.target === target && q.verify === verify,
          ).length
          if (reserved !== round || reserved >= (available ?? 0)) continue
          if (
            verify &&
            (repeatFilter !== "all" || controlPriority ||
              firstRepeatOnly ||
              mode === "Registry" ||
              (mode === "Watch" && (newFlagsOnly || watchTeam)))
          ) {
            // A host can have several flags in different categories. Reserve
            // the exact window so a new claim cannot silently change scope.
            const repeatId = scopedChecks.find(
              (id) =>
                hostFor(id) === target.hostname &&
                ![...pending, ...next].some((q) => q.repeatId === id),
            )
            if (repeatId === undefined) continue
            next.push({ target, automatic: mode, verify, repeatId })
          } else next.push({ target, automatic: mode, verify })
        }
        if (!usesRadio(mode)) break
      }
    }
    if (usesRepeats(mode)) fill(verifyChoices, true)
    if (mode === "Radio" || mode === "Priority") fill(firstPassPool)
    if (!usesRadio(mode)) fill(mode === "TESS" ? tessTargets : catalogPool(mode))
    return next
  }
  const firstWave =
    usesRadio(scanMode) &&
    !strictUnavailable(scanMode) &&
    !auto &&
    !queue.length &&
    network.ready &&
    !network.offline
      ? planLaunches(
          scanMode,
          Math.min(slots, 3 - pilotLeases.length, scanLimit || Infinity),
          [],
          new Set(),
        )
      : []
  useEffect(() => {
    if (!auto || !activeAuto.current || checkTime()) return
    if (usesRadio(auto)) {
      if (strictUnavailable(auto)) {
        stopAuto("Network no longer supports first repeats only")
        return
      }
      if (
        auto === "Registry" &&
        (registryConflict || !shortlist || scanMode !== "Registry")
      ) {
        stopAuto(
          registryConflict
            ? "Registry differs from network history"
            : "Registry selection changed",
        )
        return
      }
      // Only a new guest's first claim can precede a named network snapshot.
      const player = network.latestPlayer()
      const joiningGuest =
        awaitingGuest.current && !player && waiting.current.length > 0
      if (!joiningGuest && pilotChanged(auto, player)) return
      if (player) awaitingGuest.current = false
      if (network.offline) {
        stopOffline(auto)
        return
      }
    }
    if (auto === "Watch") {
      // On resume wait for the normal poll, including a successful 304,
      // before trusting an old list of flags and the active pilot identity.
      if (!network.foreground || document.hidden) return
    }
    // Sibling probes can both finish between a render and its effect.
    // Wait for the latest reports before refilling from the target list.
    if (records !== current.current) return
    if (publishedStop.current) {
      if (!waiting.current.some((t) => t.automatic))
        stopAuto(matchGoal === 1
          ? "Stopped on a published radius match"
          : "Reached goal of " + matchGoal + " published radius matches")
      return
    }
    if (flaggedWindow.current !== null) {
      if (!waiting.current.some((t) => t.automatic))
        stopAuto("Stopped on a new radio flag")
      return
    }
    if (remainingScans.current === 0) {
      if (!waiting.current.some((t) => t.automatic))
        stopAuto("Scan limit reached")
      return
    }
    // Keep the original deadline, pilot and stop conditions active. Assigned
    // probes finish normally, but even a pending effect must not refill slots.
    if (pauseRequested.current) return
    // Our queued probes already consume local slots. Count a reservation
    // twice only until its claim reply identifies the launch.
    const elsewhere = usesRadio(auto)
      ? pilotLeases.filter(
          (lease) => !waiting.current.some((t) => t.probe && t.probe === lease.probe),
        ).length
      : 0
    const room = Math.min(
      slots - waiting.current.length,
      3 - elsewhere - waiting.current.length,
      remainingScans.current,
    )
    if (room < 1) return
    const next = planLaunches(
      auto,
      room,
      waiting.current,
      claimedElsewhere.current,
    )
    if (!next.length) {
      // Watch uses the existing network poll. An empty queue must not
      // register a guest, send a claim or schedule its own retry timer.
      if (auto !== "Watch" && !waiting.current.length)
        stopAuto(
          claimedElsewhere.current.size
            ? "No available targets left · skipped systems claimed in another tab"
            : "No available targets left",
        )
      return
    }
    remainingScans.current -= next.length
    waiting.current.push(...next)
    dispatch()
  }, [
    auto,
    paused,
    slots,
    queue,
    records,
    network.network,
    network.offline,
    network.foreground,
    campaignHosts,
    scanMode,
    shortlist,
    registryConflict,
    radioFocus,
    repeatFilter,
    controlPriority,
    firstRepeatOnly,
    matchPool,
    vicinity,
  ])
  useEffect(() => {
    paths.done = [
      ...new Set([
        ...Object.keys(records),
        ...network.network.runs
          .filter((r) => r.player === network.network.player)
          .map((r) => hostFor(r.id)),
      ]),
    ]
    const radioHighlights =
      scanMode === "Radio"
        ? firstPassPool
        : scanMode === "Priority"
          ? [...new Set([...verifyChoices, ...firstPassPool])]
          : verifyChoices
    const highlighted = usesRadio(scanMode)
      ? network.ready && !network.offline
        ? radioHighlights.slice(0, 5)
        : []
      : scanMode === "Team"
        ? teamTargets.slice(0, 5)
        : scanMode === "Saved"
          ? savedTargets.slice(0, 5)
          : scanMode === "Nearby"
            ? nearby.slice(0, 5)
            : scanMode === "Matches"
              ? matchTargets.slice(0, 5)
              : scanMode === "TESS"
                ? tessTargets.filter((s) => !queue.includes(s))
                : [initial, ...suggestions.slice(0, 5)]
    paths.top = highlighted.map((s) => s.hostname)
  }, [
    records,
    queue,
    network.network,
    scanMode,
    radioFocus,
    campaignHosts,
    network.ready,
    network.offline,
    scopedChecks,
    matchPool,
    vicinity,
    savedPool,
    teamPool,
  ])
  function planRepeats(
    packet: ReturnType<typeof registry>,
    source: "Investigations" | "alerts" | "Leaderboard" | "signal map" = "Investigations",
  ) {
    if (waiting.current.length || activeAuto.current || reviewing) return
    const selected = repeatSelection(packet)
    const { flags } = selected
    const first = verificationIds.find((id) => flags.has(id))
    if (first === undefined) throw Error("No open flags")
    // A file still being read must not replace this explicit selection.
    readingRegistry.current++
    setCombinedFleet(undefined)
    setSelection(selected)
    setRegistrySource(source)
    setRadioList(null)
    void loadRadioTargets()
    if (source === "Leaderboard") setFirstRepeatOnly(true)
    reportRegistry("")
    setCampaign("")
    setRadioFocus(null)
    setRepeatFilter(source === "signal map" && widePeaks ? "no-control-100" : "all")
    scanType("Registry")
    choose(stars.find((star) => star.hostname === hostFor(first)) ?? null)
    return flags
  }
  return {
    records,
    radioReceipts: currentRun,
    radioScope,
    returnedWindows,
    setReturnedWindows,
    setRadioScope,
    hasPendingRadio: pendingRadio.length > 0,
    networkRuns: network.network.runs,
    networkLeases: network.network.active,
    runPlayer: runPilot.current,
    savedTargets,
    savedPlanets,
    teamTargets,
    teamPool,
    plan,
    planStatus,
    loadPlan,
    restoreTeam(hosts: string[], size: number, part: number) {
      assignment(hosts, size, part)
      reading.current++
      setPlan(hosts)
      setSize(size)
      setPart(part)
      reportPlan("Team assignment restored from before sign-in. Your Log is unchanged.")
    },
    matchPoolSize: matchPool.length,
    qualifyingPlanets: matchSelection.planets,
    matchRadius,
    setMatchRadius,
    matchBand,
    setMatchBand,
    kept,
    keptRemaining,
    keepForecast,
    forecastError,
    planSelection(source: "Nearby" | "Matches" | "Follow-up" | "Unfinished" | "Kept", imported?: string[]) {
      const pool = source === "Kept" ? keptRemaining.map(host => planetStars.get(host)!)
        : source === "Unfinished" ? unfinished : source === "Follow-up"
        ? matchingSystems.filter(t => imported?.includes(t.hostname))
        : source === "Nearby" ? vicinity : matchPool
      if (queue.length || auto || !pool.length) return
      // Keep completed hosts so assignments are stable across pilot histories.
      // Ignore any file read that was still pending when this plan was made.
      reading.current++
      const { hosts } = planetPlan(
        planetCatalog,
        pool.map((t) => t.hostname),
      )
      setPlan(hosts)
      setSize(1)
      setPart(1)
      const selection = source === "Kept" ? "Saved forecast targets"
        : source === "Unfinished" ? "Unfinished forecast targets"
        : source === "Follow-up" ? "Local follow-up"
        : source === "Nearby"
        ? `${nearbyFilters[nearbyFilter]} within ${radius} ly of ${center ? name(center) : "Sol"}`
        : includeEstimates ? "Matches including estimated radii" : "Published radius matches"
      reportPlan(
        `${selection} · ${hosts.length} ${hosts.length === 1 ? "system" : "systems"} in catalog priority order.`,
      )
      scanType("Team")
    },
    size,
    part,
    setPart,
    resizeTeam: (n: number) => {
      setPart(1)
      setSize(n)
    },
    savedTotal: savedPool.length,
    nearby,
    center,
    setCenter,
    radius,
    setRadius,
    nearbyFilter,
    setNearbyFilter,
    nearbyOrder,
    setNearbyOrder,
    nextOutside,
    widerRadius,
    screenedNearby,
    radiusPlan,
    orderPreview,
    catalogTargets,
    plannedCatalog,
    unfinished,
    regionSize: vicinity.length,
    tessRemaining: tessTargets.length,
    tessLayer,
    setTessLayer,
    tessSystems,
    matchLayer,
    setMatchLayer,
    publishedTotal: published.size,
    estimatedTotal: matchingSystems.length - published.size,
    nextMatch: matchingSystems.find(t => !records[t.hostname] && !queue.includes(t)),
    matchTargets,
    scanMode,
    scanType,
    tessTargets,
    includeEstimates,
    setIncludeEstimates,
    coverage,
    network: network.network,
    ready: network.ready,
    offline: network.offline,
    retryNetwork: network.retryNetwork,
    retrying: network.retrying,
    queue,
    suggestions,
    auto,
    scanLimit,
    setScanLimit,
    stopWhenHidden,
    setStopWhenHidden,
    stopOnFlag,
    requireUnmatched,
    setRequireUnmatched,
    wideStop,
    setWideStop,
    stopOnPublished,
    matchGoal,
    setMatchGoal,
    publishedCount: publishedCount(),
    rapid,
    setRapid,
    setStopOnPublished,
    runMatches: matchingSystems.filter((t) => runMatches.current.has(t)),
    runScreens: Array.from(runScreens.current),
    launchCoverage: launchCoverage.current,
    runTransits: Array.from(runTransits.current),
    publishedStop: publishedStop.current,
    setStopOnFlag,
    flaggedWindow: flaggedWindow.current,
    reviewLimit,
    setReviewLimit,
    runTokenLimit,
    setRunTokenLimit,
    autoReviews: autoReviews.current,
    autoAIEnabled: autoConsent.current,
    paused,
    togglePause() {
      if (!activeAuto.current || checkTime()) return
      const pause = !pauseRequested.current
      pauseLaunches(pause)
      if (pause && budget.current) stopAI()
    },
    minutes,
    setMinutes: scanMode === "Watch" ? setWatchMinutes : setRunMinutes,
    setPresetTime: (mode: AutoMode, minutes: number) =>
      mode === "Watch" ? setWatchMinutes(minutes) : setRunMinutes(minutes),
    endTime,
    scanned,
    outcome,
    radioChoices,
    firstWave,
    freeWindows,
    openHosts,
    checks: scopedChecks.length,
    shortlist,
    loadRegistry,
    repeatPacket: selection?.packet,
    restoreRepeats(selected: ReturnType<typeof repeatSelection>) {
      readingRegistry.current++
      setCombinedFleet(undefined)
      setSelection(selected)
      setRegistrySource("before sign-in")
      reportRegistry("")
    },
    registrySource,
    plannedChecks: scopedChecks,
    planRepeats,
    widePeaks,
    setWidePeaks,
    eligiblePeaks,
    planPeaks() {
      if (!network.ready || network.offline || !eligiblePeaks.length) return
      const selected = new Set(eligiblePeaks)
      const rows = network.network.runs.filter(r => selected.has(r.id))
      return planRepeats(registry(rows), "signal map")
    },
    downloadPlannedChecks(limited = false) {
      if (
        !usesRepeats(scanMode) ||
        !network.ready ||
        network.offline ||
        !scopedChecks.length ||
        registryConflict
      )
        return
      try {
        const ids = new Set(limited && scanLimit ? scopedChecks.slice(0, scanLimit) : scopedChecks)
        const rows = network.network.runs.filter((r) => ids.has(r.id))
        const packet = registry(rows)
        if (registryFlags(packet).size !== ids.size) throw Error()
        downloadJSON(packet, limited ? "listener-repeat-shortlist.json" : "listener-repeat-plan.json")
      } catch {
        warn("Could not export this repeat plan. Check Network and try again.")
      }
    },
    wideAlerts,
    planAlertRepeats(wideOnly = false) {
      if (!network.ready || network.offline) return
      // Capture only alerts visible and eligible at the time of selection.
      // Later polls can remove eligibility but cannot add targets to this run.
      const selected = new Set((wideOnly ? wideAlerts : alerts)
        .filter((id) => verificationIds.includes(id)))
      try {
        const packet = registry(network.network.runs.filter((r) => selected.has(r.id)))
        const flags = planRepeats(packet, "alerts")
        if (!flags) return
        warn("")
        setAlerts((old) => old.filter((id) => !flags.has(id)))
      } catch {
        warn("Could not prepare these alerts. Refresh Network and try again.")
      }
    },
    registryStatus,
    combinedFleet: combinedFleet?.summary,
    fleetReceipts: combinedFleet?.receipts,
    fleetImport: readingRegistry.current,
    fleetIssues: combinedFleet?.issues ?? [],
    registryConflict,
    repeatFilter,
    setRepeatFilter,
    controlPriority,
    setControlPriority,
    firstRepeatOnly,
    setFirstRepeatOnly,
    supportsFirstRepeat,
    strictUnavailable: strictUnavailable(scanMode),
    newFlagsOnly,
    setNewFlagsOnly,
    watchTeam,
    watchTeams,
    setWatchTeam,
    campaign,
    campaignHosts,
    allCampaignHosts,
    radioList,
    fileMessage,
    fileCount: fileHosts.size,
    fileHosts,
    restoreRadio(input: unknown) {
      // Keep the empty file filter in place on invalid input. Never fall
      // back to the entire campaign or a previously loaded selection.
      try {
        setFileHosts(parseRadioPlan(JSON.stringify(input)))
      } catch {
        setFileMessage("Could not restore radio targets. Reopen the file before starting.")
      }
    },
    loadRadioTargets,
    selectedRadio,
    savedRadio,
    radioFocus,
    setRadioFocus(target: Star | null, list: "saved" | "file" | null = null) {
      setRadioFocus(target)
      setRadioList(target ? null : list)
      void loadRadioTargets()
    },
    setCampaign: (next: string) => {
      setCampaign(next)
      setRadioFocus(null)
    },
    alerts,
    nextAlert: () =>
      setAlerts((old) => (old.length > 1 ? [...old.slice(1), old[0]] : old)),
    firstChecks,
    repeatWindow: (id: number, source: "alert" | "first") => {
      if (
        !network.ready ||
        network.offline ||
        pilotLeases.length >= 3 ||
        activeAuto.current ||
        waiting.current.length ||
        reviewing ||
        !(source === "first" ? firstChecks : alerts).includes(id) ||
        !verificationIds.includes(id)
      )
        return
      const target = stars.find((t) => t.hostname === hostFor(id))
      if (!target) return
      warn("")
      choose(target)
      waiting.current.push({
        target, verify: true, repeatId: id, exclusiveFirst: source === "first",
        manualPilot: network.latestPlayer(),
      })
      dispatch()
    },
    dismissAlerts: () => setAlerts([]),
    startAuto: (mode: AutoMode, includeAI: boolean, filter: ReviewFilter) => {
      if (
        activeAuto.current ||
        (stopWhenHidden && document.hidden) ||
        waiting.current.length ||
        !scanMinutes.includes(minutes) ||
        strictUnavailable(mode) ||
        (mode === "Matches" && !matchTargets.length) ||
        (usesRadio(mode) && radioList && !selectedRadio.size) ||
        (mode === "Registry" &&
          (!scopedChecks.length || !network.ready || !!network.offline)) ||
        (mode === "Watch" &&
          (!minutes || !network.ready || !!network.offline)) ||
        !validReviewLimit(reviewLimit) ||
        !runTokenLimits.includes(runTokenLimit) ||
        !reviewOptions(mode).includes(filter) ||
        !Number.isSafeInteger(scanLimit) ||
        scanLimit < 0 ||
        scanLimit > 400
      )
        return
      // Include measured windows temporarily unavailable due to other pilots.
      setWatchBaseline(
        mode === "Watch" && newFlagsOnly
          ? new Set(network.network.runs.map((row) => row.id))
          : null,
      )
      remainingScans.current = scanLimit || Infinity
      claimedElsewhere.current.clear()
      flaggedWindow.current = null
      runMatches.current.clear()
      runScreens.current.clear()
      launchTargets.current = catalogPool(mode).slice(0, scanLimit || undefined)
      launchCoverage.current = usesRadio(mode) || mode === "TESS"
        ? undefined
        : planetCoverage(launchTargets.current)
      runTransits.current.clear()
      setReturnedWindows(undefined)
      if (radioScope === "returned") setRadioScope("all")
      setReturnedHosts(undefined)
      setBookmarkReview(undefined)
      setReturnedTarget(undefined)
      setRunReview(false)
      radioReceipts.current.clear()
      publishedStop.current = false
      if (mode === "Saved") savedRun.current = savedTargets
      if (usesRadio(mode) && radioList) radioRunHosts.current = selectedRadio
      runPilot.current = network.network.player
      awaitingGuest.current = !runPilot.current
      const duration = minutes ? minutes * 60000 : Infinity
      deadline.current = {
        wall: Date.now() + duration,
        monotonic: performance.now() + duration,
      }
      setEndTime(minutes ? deadline.current.wall : 0)
      warn("")
      tally(0)
      misses.current = 0
      finish("")
      activeAuto.current = true
      autoConsent.current = includeAI && !!budget.current
      autoReviews.current = autoConsent.current
        ? {
            filter,
            skipped: 0,
            excluded: { quiet: 0, matched: 0, unknown: 0 },
            limit: reviewLimit,
            tokenLimit: runTokenLimit,
            completed: 0,
            tokens: 0,
            held: 0,
            unmetered: false,
          }
        : null
      automate(mode)
      choose(
        map.fitRoutes
          ? null
          : mode === "Nearby"
            ? center
            : usesRadio(mode)
              ? radioFocus
              : null,
      )
    },
    stopAuto: () => {
      stopAuto()
      if (controller.current) stopAI()
    },
    slots,
    capacity,
    pilotBusy: pilotLeases.length >= 3,
    manualRadioWaiting: waiting.current.some((task) =>
      !task.automatic && radio(task.target) && !running.current.has(task),
    ),
    active: running.current.size,
    resize: (n: number) => {
      if (!waiting.current.length) {
        setSlots(n)
        localStorage.setItem("probes", String(n))
      }
    },
    reviewing,
    savedQueues,
    runReview,
    bookmarkReview,
    setBookmarkReview,
    returnedHosts,
    setReturnedHosts,
    returnedTarget,
    setReturnedTarget,
    setRunReview,
    reviewMatches,
    teamReview,
    pendingMatches,
    reviewSaved,
    stopSaved,
    batchStatus,
    select,
    add,
    error,
    credits,
    config,
    configure,
    enable,
    stopAI,
    clear: () => clearQueue(),
  }
}
type Controls = ReturnType<typeof useSurvey>

function FleetReplay({ receipts }: { receipts: ReturnType<typeof inspectFleet>["receipts"] }) {
  const active = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, report] = useState("")
  const [differences, show] = useState<string[]>([])
  useEffect(() => () => {
    active.current?.abort()
    active.current = null
  }, [receipts])
  async function replay() {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    show([])
    let done = 0, mismatches = 0
    try {
      for (const row of receipts) {
        report(`Checking window #${row.window} · ${done} of ${receipts.length} checked`)
        const { result } = await measure(row.window - 1, controller.signal)
        controller.signal.throwIfAborted()
        if (result.hits !== row.hits) {
          mismatches++
          show(old => [...old, `${hostFor(row.window - 1)} · #${row.window} · ${row.hits} logged · ${result.hits} recalculated`])
        }
        done++
      }
      report(`Replay complete · ${done - mismatches} of ${done} hit counts matched.`)
    } catch {
      if (active.current === controller) {
        const reason = controller.signal.aborted
          ? "Replay stopped"
          : "Could not verify window #" + receipts[done].window
        report(`${reason} · ${done} of ${receipts.length} checked. Replay incomplete.`)
      }
    } finally {
      if (active.current === controller) {
        active.current = null
        setBusy(false)
      }
    }
  }
  const hip = receipts.filter(row => row.window <= powerCount).length
  return (
    <details onToggle={e => { if (!e.currentTarget.open) active.current?.abort() }}>
      <summary>Check logs against observations</summary>
      <p>
        Fetch {hip} HIP and {receipts.length - hip} cadence windows from Listener.
        This device checks each input and recalculates hit counts. No claims, credits or AI requests.
        {hip > 0 && loopback && " The local app may need to download the 72 MB HIP recording."}
      </p>
      {busy
        ? <button onClick={() => active.current?.abort()}>Stop fleet replay</button>
        : <button onClick={replay}>Replay logged windows</button>}
      {differences.map(line => <p key={line}>{line}</p>)}
      <p role="status">{status}</p>
    </details>
  )
}

function EligibleWindows({ actions: a }: { actions: Controls }) {
  const [open, expand] = useState(false)
  const measurements = useMemo(() => open
    ? new Map(a.networkRuns.map(r => [r.id, r.result]))
    : null, [open, a.networkRuns])
  const descriptions = {
    "no-control-100": "A hit has no control match within ±100 Hz",
    unmatched: "No close archive match",
    matched: "Close archive match",
    unknown: "No usable comparison",
  }
  return (
    <details onToggle={e => expand(e.currentTarget.open)}>
      <summary>Eligible windows · {a.checks}</summary>
      {measurements && (
        <>
          <p>
            Current repeat order. Parallel probes can spread across stars.
            Availability changes as pilots claim work.
          </p>
          {a.plannedChecks.map(id => (
            <p key={id}>
              <strong>{hostFor(id)} · #{id + 1}</strong>
              <br />
              {descriptions[controlReason(id, measurements.get(id))]}
            </p>
          ))}
          {a.scanLimit > 0 && a.scanLimit < a.checks && (
            <button onClick={() => a.downloadPlannedChecks(true)}>
              Download first {a.scanLimit} {a.scanLimit === 1 ? "window" : "windows"}
            </button>
          )}
          <button onClick={() => a.downloadPlannedChecks()}>Download repeat plan</button>
          <p>
            The full plan includes all listed windows before the scan limit.
            Files keep measurements in window number order without pilot names or AI reviews.
            Use Verify registry or VERIFY_REGISTRY on a CPU worker. No reservations are made.
          </p>
        </>
      )}
    </details>
  )
}

// Estimate repeat reserves from the public snapshot only. The actual
// review always uses the locally recomputed measurement under the budget lock.
type HipPrompts = Map<number, { result: SavedRun["result"]; prompt: string }>
function HipPreview({ windows, done }: {
  windows: SavedRun[]
  done: (prompts: HipPrompts) => void
}) {
  const active = useRef<AbortController | null>(null)
  const [progress, report] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => () => active.current?.abort(), [])
  async function preview() {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    const prompts: HipPrompts = new Map()
    let number = 0
    try {
      for (const item of windows) {
        number = item.id + 1
        report("Checking HIP window #" + number + " · " + (prompts.size + 1) + " of " + windows.length)
        const measurement = await replayRadio(item, controller.signal)
        controller.signal.throwIfAborted()
        if (!("timing" in measurement)) throw Error()
        const prompt = reviewPrompt(initial, { windowId: item.id }, measurement)
        prompts.set(item.id, { result: measurement.result, prompt })
      }
      done(prompts)
    } catch {
      if (!controller.signal.aborted)
        report("Could not verify HIP window #" + number + ". No new estimates saved.")
    } finally {
      if (active.current === controller) {
        active.current = null
        setBusy(false)
      }
    }
  }
  return (
    <>
      <p>
        {windows.length} HIP repeat {windows.length === 1 ? "check needs" : "checks need"}{" "}
        local timing data before we can estimate tokens. Replay downloads about{" "}
        {Math.ceil(windows.length * powerRows * powerWidth * 4 / 1024).toLocaleString()} KiB.
        No claims, saved scans or AI requests.
      </p>
      {progress && <p role="status">{progress}</p>}
      {busy ? (
        <button onClick={() => {
          active.current?.abort()
          active.current = null
          setBusy(false)
          report("HIP estimate cancelled.")
        }}>Cancel HIP estimate</button>
      ) : <button onClick={preview}>Estimate HIP repeats</button>}
    </>
  )
}
function AutomaticPrompt({ prompt, reserve }: { prompt: string; reserve: number }) {
  return (
    <>
      <p>{reserve.toLocaleString()} tokens estimated including the output reserve.</p>
      <pre aria-label="Automatic review prompt" style={{
        whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "30vh",
        overflowY: "auto", fontSize: 12,
      }} tabIndex={0}>{prompt}</pre>
    </>
  )
}
function PlanetPromptPreview({ candidates, transits, provider }: {
  candidates: Star[]
  transits: Map<Star, string>
  provider: string
}) {
  const [expanded, expand] = useState(false)
  const [host, choose] = useState("")
  const target = candidates.find(t => t.hostname === host) ?? candidates[0]
  const prompt = expanded && target
    ? hasLightCurve(target.hostname) ? transits.get(target) : reviewPrompt(target)
    : undefined
  return (
    <details onToggle={event => expand(event.currentTarget.open)}>
      <summary>Preview automatic review prompts</summary>
      {expanded && target && (
        <>
          <p>
            Inspect an eligible system before review limits apply. This changes
            only the preview. Probe completion order and available tokens determine
            which reviews run.
          </p>
          <label>
            System
            <select aria-label="Automatic prompt system" style={{ flex: 1, minWidth: 0 }}
              value={target.hostname} onChange={event => choose(event.target.value)}>
              {candidates.map(t => <option key={t.hostname} value={t.hostname}>{name(t)}</option>)}
            </select>
          </label>
          {prompt ? (
            <AutomaticPrompt prompt={prompt} reserve={reserveSize(provider, prompt)} />
          ) : (
            <p>Choose Estimate TESS reviews to calculate this prompt locally.</p>
          )}
        </>
      )}
    </details>
  )
}

function FitReviewLimit({ a, fits, total }: {
  a: Controls
  fits: number
  total: number
}) {
  // Zero means unlimited. A budget that cannot fit even the largest
  // reserve must never turn into an unlimited review count.
  if (!fits || fits >= total || a.auto || a.queue.length) return null
  const count = Math.min(fits, maxReviewCount)
  return (
    <button onClick={() => a.setReviewLimit(count)}>
      Limit AI to {count} {count === 1 ? "review" : "reviews"} · Keep scan limit
    </button>
  )
}
// Use the preview's existing order, including the largest-first bound for
// parallel probes. The daily and run limits apply to the same tokens.
function ReviewShortfall({ provider, plan, fits, daily, limit, batch = false }: {
  provider: string
  plan: readonly { reserve: number }[]
  fits: number
  daily: number
  limit: number
  batch?: boolean
}) {
  if (fits >= plan.length) return null
  const needed = plan.slice(0, fits + 1).reduce((sum, row) => sum + row.reserve, 0)
  const estimate = needed > daily ? dailyRequirement(provider, needed) : null
  const dailyGap = Math.max(needed - daily, estimate?.gap ?? 0)
  const limitGap = limit ? needed - limit : 0
  if (dailyGap <= 0 && limitGap <= 0) return null
  const tokens = (n: number) => n.toLocaleString() + (n === 1 ? " token" : " tokens")
  return (
    <p role="status" aria-label="Review budget shortfall">
      {fits === 0 ? (batch ? "The next review needs " : "The first estimate needs ") : "Estimates 1–" + (fits + 1) + " need "}
      {tokens(needed)} in total.{" "}
      {dailyGap > 0 && <>Daily allocation is short by {tokens(dailyGap)}. </>}
      {limitGap > 0 && <>{batch ? "Batch" : "Run"} budget is short by {tokens(limitGap)}. </>}
      {dailyGap > 0 && limitGap > 0 && "Both limits apply to the same tokens."}
      <DailyEstimate estimate={estimate} />
    </p>
  )
}
function RadioReviewEstimate({
  a,
  filter,
  daily,
  hipPrompts,
  savePrompts,
}: {
  a: Controls
  filter: ReviewFilter
  daily: number
  hipPrompts: HipPrompts
  savePrompts: (prompts: HipPrompts) => void
}) {
  const provider = a.config.provider
  const { pending, estimates } = useMemo(() => {
    const estimates: { id: number; reserve: number; prompt: string }[] = []
    const pending: SavedRun[] = []
    if (a.scanMode === "Radio" || filter === "fresh") return { pending, estimates }
    const results = new Map(a.networkRuns.map((r) => [r.id, r]))
    for (const id of a.plannedChecks) {
      const row = results.get(id)
      if (!row || reviewedWindow(a.records, id)) continue
      const result = row.result
      if (
        (filter === "unmatched" || filter === "no-control-100") &&
        !matchesRepeat(filter, id, result)
      )
        continue
      // HIP timing is measured locally and is absent from public records.
      if (!("input" in result) || result.method !== "cadence-1") {
        const known = hipPrompts.get(id)
        if (known && same(result, known.result))
          estimates.push({ id, reserve: reserveSize(provider, known.prompt), prompt: known.prompt })
        else pending.push(row)
        continue
      }
      const star = stars.find((s) => s.hostname === hostFor(id))
      if (!star) continue
      const prompt = reviewPrompt(star, { windowId: id }, { result })
      estimates.push({ id, reserve: reserveSize(provider, prompt), prompt })
    }
    estimates.sort((x, y) => y.reserve - x.reserve)
    return { pending, estimates }
  }, [a.scanMode, a.networkRuns, a.plannedChecks, a.records, provider, filter, hipPrompts])
  const kind = estimates.some(row => hipPrompts.has(row.id)) ? "radio" : "cadence"
  const [expanded, expand] = useState(false)
  const [windowId, selectWindow] = useState<number>()
  const selected = estimates.find(row => row.id === windowId) ?? estimates[0]
  const capped = estimates.slice(
    0,
    Math.min(a.scanLimit || Infinity, a.reviewLimit || Infinity),
  )
  const total = capped.reduce((sum, row) => sum + row.reserve, 0)
  const balance = Math.min(daily, a.runTokenLimit || Infinity)
  const fits = fittingReviews(capped, balance, 0)
  const firstPass = a.scanMode === "Radio" || a.scanMode === "Priority"
  return (
    <div role="group" aria-label="Radio review estimate">
      {capped.length > 0 && (
        <>
          <p role="status">
            Up to {capped.length} {kind} repeat{" "}
            {capped.length === 1 ? "review" : "reviews"} ·{" "}
            {total.toLocaleString()} tokens estimated, largest prompts first.
            {fits < capped.length && " Only " + fits + " fit in that order."}
          </p>
          <ReviewShortfall provider={provider} plan={capped} fits={fits} daily={daily} limit={a.runTokenLimit} />
          {!firstPass && !pending.length && a.scanMode !== "Watch" && (
            <FitReviewLimit a={a} fits={fits} total={capped.length} />
          )}
          <details>
            <summary>Eligible {kind} reserves · {estimates.length}</summary>
            {estimates.map(({ id, reserve }) => (
              <p key={id}>
                {hostFor(id)} #{id + 1} · {reserve.toLocaleString()} tokens
                {reserve > balance && " · Exceeds available budget"}
              </p>
            ))}
            <p>
              All current candidates before scan and review limits. Launch order
              and availability can change. No tokens reserved yet.
            </p>
          </details>
          <details onToggle={event => expand(event.currentTarget.open)}>
            <summary>Preview repeat review prompts</summary>
            {expanded && selected && (
              <>
                <p>
                  Cadence previews use the current network measurements. HIP 35136
                  previews require local timing checks. Probes measure again at launch.
                  Selecting a window here makes no claim and changes no scan settings.
                </p>
                <label>
                  Window
                  <select aria-label="Repeat prompt window" style={{ flex: 1, minWidth: 0 }}
                    value={selected.id} onChange={e => selectWindow(Number(e.target.value))}>
                    {estimates.map(({ id }) => (
                      <option key={id} value={id}>{hostFor(id)} #{id + 1}</option>
                    ))}
                  </select>
                </label>
                <AutomaticPrompt key={selected.id} prompt={selected.prompt} reserve={selected.reserve} />
              </>
            )}
          </details>
        </>
      )}
      {pending.length > 0 && (
        <HipPreview key={pending.map(row => row.id).join(",")} windows={pending} done={savePrompts} />
      )}
      {firstPass && (
        <p>First-pass estimates depend on measurements made during the scan.</p>
      )}
      {!firstPass && !pending.length && !capped.length && (
        <p>No current repeat checks qualify for AI review.</p>
      )}
      {(firstPass || pending.length > 0 || a.scanMode === "Watch") && (
        <p>Reviews without estimates share the same review and token limits.</p>
      )}
    </div>
  )
}
const presetKey = workspaceKey("scan-preset-1")
// Only save visible scan options. A plan, log, pilot, key or AI grant must
// never enter the preset, even when a new field is added to Controls.
function scanPreset(a: Controls) {
  const mode = a.scanMode
  const radioMode = usesRadio(mode)
  const catalog = !radioMode && mode !== "TESS"
  const flag = (mode === "Radio" || mode === "Priority") && a.stopOnFlag
  return {
    mode,
    minutes: a.minutes,
    limit: a.scanLimit,
    hidden: a.stopWhenHidden,
    rapid: catalog && a.rapid,
    published: catalog && a.stopOnPublished,
    matchGoal: catalog && a.stopOnPublished ? a.matchGoal : 1,
    estimates: mode === "Matches" && a.includeEstimates,
    matchRadius: mode === "Matches" ? a.matchRadius : undefined,
    matchBand: mode === "Matches" ? a.matchBand : undefined,
    center: mode === "Nearby" ? (a.center?.hostname ?? "") : "",
    radius: mode === "Nearby" ? a.radius : 10,
    nearby: mode === "Nearby" ? a.nearbyFilter : "all",
    priorityFirst: mode === "Nearby" && a.nearbyOrder === "priority",
    sweep: mode === "Nearby" && a.nearbyOrder === "sweep",
    coverageFirst: mode === "Nearby" && a.nearbyOrder === "coverage",
    campaign: radioMode ? a.campaign : "",
    focus: radioMode ? (a.radioFocus?.hostname ?? "") : "",
    savedRadio: radioMode && a.radioList === "saved",
    fileRadio: radioMode && a.radioList === "file",
    repeat: radioMode && mode !== "Radio" ? a.repeatFilter : "all",
    controlPriority: usesRepeats(mode) && a.controlPriority,
    newFlagsOnly: mode === "Watch" && a.newFlagsOnly,
    watchTeam: mode === "Watch" ? a.watchTeam : "",
    firstRepeatOnly: usesRepeats(mode) && a.firstRepeatOnly,
    flag,
    unmatched: flag && a.requireUnmatched,
    wideStop: flag && a.requireUnmatched && a.wideStop,
  } as const
}
function repeatSelection(input: ReturnType<typeof registry>) {
  // Rebuild release fields and keep only flagged measurements in this tab.
  const { packet } = mergeRegistries([input])
  const flags = registryFlags(packet)
  packet.results = packet.results.filter((row) => flags.has((row as { id: number }).id))
  return { packet, flags }
}
function applyScanPreset(
  a: Controls,
  raw: string,
  repeats?: ReturnType<typeof registry>,
  team?: { plan: ReturnType<typeof planetPlan>; size: number; part: number },
) {
  const p: ReturnType<typeof scanPreset> = JSON.parse(raw)
  const center = centers.find((s) => s.hostname === p.center)
  const focus = centers.find((s) => s.hostname === p.focus)
  const range = scope(p.campaign === "" ? undefined : p.campaign)
  if (
    (p.mode === "Team"
      ? !team
      : p.mode === "Registry" ? !repeats : !presetModes.includes(p.mode)) ||
    !scanLimits.includes(p.limit) ||
    (p.matchGoal !== undefined && !matchGoals.includes(p.matchGoal)) ||
    (p.matchRadius !== undefined && !radiusCuts.includes(p.matchRadius)) ||
    (p.matchBand !== undefined && (!Number.isInteger(p.matchBand) || !fluxCuts[p.matchBand])) ||
    ((p.matchRadius === undefined) !== (p.matchBand === undefined)) ||
    !scanMinutes.includes(p.minutes) ||
    (p.mode === "Watch" && !p.minutes) ||
    !radii.includes(p.radius) ||
    !Object.hasOwn(nearbyFilters, p.nearby) ||
    !Object.hasOwn(repeatFilters, p.repeat) ||
    typeof p.nearby !== "string" ||
    (p.newFlagsOnly !== undefined && typeof p.newFlagsOnly !== "boolean") ||
    (p.controlPriority !== undefined && typeof p.controlPriority !== "boolean") ||
    (p.watchTeam !== undefined && (typeof p.watchTeam !== "string" ||
      (p.watchTeam !== "" && (p.mode !== "Watch" || !/^[A-Za-z0-9_-]{3,20}$/.test(p.watchTeam))))) ||
    (p.firstRepeatOnly !== undefined && typeof p.firstRepeatOnly !== "boolean") ||
    (p.priorityFirst !== undefined && typeof p.priorityFirst !== "boolean") ||
    (p.sweep !== undefined && typeof p.sweep !== "boolean") ||
    (p.coverageFirst !== undefined && typeof p.coverageFirst !== "boolean") ||
    [p.sweep, p.priorityFirst, p.coverageFirst].filter(Boolean).length > 1 ||
    (p.wideStop !== undefined && typeof p.wideStop !== "boolean") ||
    typeof p.repeat !== "string" ||
    [p.hidden, p.rapid, p.published, p.estimates, p.flag, p.unmatched].some(
      (v) => typeof v !== "boolean",
    ) ||
    (p.center !== "" && !center) ||
    typeof p.campaign !== "string" ||
    (p.savedRadio !== undefined && typeof p.savedRadio !== "boolean") ||
    (p.fileRadio !== undefined && typeof p.fileRadio !== "boolean") ||
    (p.savedRadio && p.fileRadio) ||
    ((p.savedRadio || p.fileRadio) && (!usesRadio(p.mode) || p.focus !== "")) ||
    !range ||
    (p.focus !== "" &&
      (!focus ||
        !Array.from({ length: range.end - range.start }, (_, i) =>
          hostFor(range.start + i),
        ).includes(focus.hostname)))
  )
    throw Error()
  if (p.mode === "Team" && team)
    a.restoreTeam(parsePlan(JSON.stringify(team.plan), planetCatalog), team.size, team.part)
  if (p.mode === "Registry" && repeats) a.restoreRepeats(repeatSelection(repeats))
  if (a.credits) a.stopAI()
  a.scanType(p.mode)
  a.setPresetTime(p.mode, p.minutes)
  a.setScanLimit(p.limit)
  a.setStopWhenHidden(p.hidden)
  if (usesRadio(p.mode)) {
    a.setCampaign(p.campaign)
    a.setRadioFocus(focus ?? null, p.fileRadio ? "file" : p.savedRadio ? "saved" : null)
    a.setRepeatFilter(p.repeat)
    a.setControlPriority(usesRepeats(p.mode) && !!p.controlPriority)
    a.setNewFlagsOnly(p.mode === "Watch" && !!p.newFlagsOnly)
    a.setWatchTeam(p.mode === "Watch" ? p.watchTeam ?? "" : "")
    a.setFirstRepeatOnly(usesRepeats(p.mode) && !!p.firstRepeatOnly)
    a.setStopOnFlag(p.flag)
    a.setRequireUnmatched(p.unmatched)
    a.setWideStop(p.flag && p.unmatched && !!p.wideStop)
  } else if (p.mode !== "TESS") {
    a.setRapid(p.rapid)
    a.setStopOnPublished(p.published)
    a.setMatchGoal(p.matchGoal ?? 1)
    if (p.mode === "Matches") {
      a.setIncludeEstimates(p.estimates)
      a.setMatchRadius(p.matchRadius ?? criteria.maxRadiusEarth)
      a.setMatchBand(p.matchBand ?? 0)
    }
    if (p.mode === "Nearby") {
      a.setCenter(center ?? null)
      a.setRadius(p.radius)
      a.setNearbyFilter(p.nearby)
      a.setNearbyOrder(p.coverageFirst ? "coverage" : p.sweep ? "sweep" : p.priorityFirst ? "priority" : "distance")
    }
  }
  return usesRadio(p.mode)
    ? (focus ?? null)
    : p.mode === "Nearby"
      ? (center ?? null)
      : null
}
function ScanPreset({
  a,
  onLoad,
}: {
  a: Controls
  onLoad: (target: Star | null) => void
}) {
  const [notice, report] = useState("")
  function save() {
    try {
      localStorage.setItem(presetKey, JSON.stringify(scanPreset(a)))
      report("Saved scan settings on this browser.")
    } catch {
      report("Could not save scan settings. Check browser storage.")
    }
  }
  function load() {
    try {
      const raw = localStorage.getItem(presetKey)
      if (!raw) return report("No saved scan settings on this network.")
      onLoad(applyScanPreset(a, raw))
      report(JSON.parse(raw).fileRadio
        ? "Settings loaded. AI is off. Reopen your radio targets file to start."
        : "Settings loaded. AI is off. Select Auto scan to start.")
    } catch {
      report("Could not load these settings. Save a new preset.")
    }
  }
  return (
    <details>
      <summary>Scan preset</summary>
      <p>
        Save one setup per network in this browser. Loading turns off AI reviews
        in this tab. The Saved planets option uses your current bookmarks.
      </p>
      {a.scanMode === "Team" && <p>Team assignments are excluded from saved scan settings.</p>}
      {usesRadio(a.scanMode) && a.radioList === "file" && (
        <p>Reopen the radio targets file after loading a preset. The preset excludes target names.</p>
      )}
      {a.scanMode === "Registry" && (
        <p>Registry selections stay out of saved scan settings.</p>
      )}
      <button
        disabled={
          !!a.queue.length || a.scanMode === "Team" || a.scanMode === "Registry"
        }
        onClick={save}
      >
        Save scan settings
      </button>
      <button disabled={!!a.queue.length || a.reviewing} onClick={load}>
        Load scan settings
      </button>
      <button
        onClick={() => {
          try {
            localStorage.removeItem(presetKey)
            report("Saved scan settings removed.")
          } catch {
            report("Could not remove settings. Check browser storage.")
          }
        }}
      >
        Forget scan settings
      </button>
      {notice && <p role="status">{notice}</p>}
    </details>
  )
}
function FirstRepeatPlan({
  actions: a,
  history,
}: {
  actions: Controls
  history: Controls["networkRuns"]
}) {
  const [filter, setFilter] = useState<RepeatFilter>("all")
  // The original pilot cannot claim their own flags. Share only windows
  // without a completed repeat or a probe already assigned to check them.
  const occupied = new Set([
    ...a.networkLeases.map((row) => row.id),
    ...history.filter((row) => row.points === 25).map((row) => row.id),
  ])
  const first = history.filter((row) =>
    row.player === a.runPlayer && row.points === 10 && row.result.hits > 0,
  )
  if (!first.length) return null
  const selected = first.filter((row) =>
    !occupied.has(row.id) &&
    (filter === "all" || matchesRepeat(filter, row.id, row.result)),
  )
  return (
    <details>
      <summary>First repeat plan · {selected.length} of {first.length} flags</summary>
      <p>
        Give another pilot the flagged first passes from this run that have
        no repeat or active probe in the latest update. The file contains
        measurements and window numbers without pilot names or AI reviews.
      </p>
      <label>
        Include
        <select
          aria-label="First repeat plan filter"
          style={{ flex: 1, minWidth: 0 }}
          value={filter}
          onChange={(event) => setFilter(event.target.value as RepeatFilter)}
        >
          {Object.entries(repeatFilters).map(([key, label]) => (
            <option key={key} value={key}>{label}</option>
          ))}
        </select>
      </label>
      {filter === "no-control-100" && <p>{widerCheck}</p>}
      {selected.map(({ id }) => (
        <p key={id}>{hostFor(id)} · #{id + 1}</p>
      ))}
      <button
        disabled={!selected.length || !!a.offline}
        onClick={() => downloadJSON(registry(selected), "listener-first-repeats.json")}
      >
        Download first repeat plan
      </button>
      <p>
        {a.offline ? "Reconnect to update availability. " : ""}
        Open in Verify registry on the same network and select First repeats only.
        The plan reserves no work. Rechecking the same
        observation cannot identify the signal source.
      </p>
    </details>
  )
}
function RadioResults({
  actions: a,
  show,
}: {
  actions: Controls
  show: (page: string) => void
}) {
  const ids = a.radioReceipts
  if (!ids?.size) return null
  const history = a.networkRuns.filter((r) => ids.has(r.id))
  const mine = history.filter(
    (r) => r.player === a.runPlayer && matchesReceipt(r, ids.get(r.id)),
  )
  const checks = mine.filter((r) => r.points === 25).length
  const flags = mine
    .filter((r) => r.result.hits > 0)
    .map((r) => ({
      id: r.id,
      repeat: r.points === 25,
      match: archiveMatch(r.id, r.result),
    }))
    .sort(
      (x, y) =>
        Number(y.match === "unmatched") - Number(x.match === "unmatched") ||
        x.id - y.id,
    )
  const complete =
    mine.length === ids.size &&
    new Set(mine.map((r) => r.id)).size === ids.size &&
    new Set(history.filter((r) => r.points === 10).map((r) => r.id)).size === ids.size
  const progress = complete ? pilotProgress(a.networkRuns, a.runPlayer) : null
  const patches = progress?.patches.flatMap(({ name, id }) =>
    id !== undefined && ids.has(id) ? [{ name, id }] : [],
  )
  return (
    <div className="autoScan">
      <strong>
        This run · {mine.length - checks} first{" "}
        {mine.length - checks === 1 ? "pass" : "passes"} · {checks} repeat{" "}
        {checks === 1 ? "check" : "checks"}
      </strong>
      {progress && (
        <>
          <p>
            +{mine.reduce((sum, row) => sum + row.points, 0)} points this run ·{" "}
            {progress.title} · {progress.points.toLocaleString()} lifetime points
            <br />
            {progress.next
              ? (progress.next[0] - progress.points).toLocaleString() +
                " points to " + progress.next[1]
              : "Highest game rank"}
          </p>
          {!!patches?.length && (
            <details>
              <summary>Mission patches from this run · {patches.length}</summary>
              <p>Open the credited window to inspect the evidence. Patches are cosmetic.</p>
              {patches.map(({ name, id }) => (
                <button
                  key={name}
                  disabled={!!a.queue.length || !!a.offline || !!a.auto}
                  onClick={() => show("Inspect/" + id)}
                >
                  {name} · {hostFor(id)} · #{id + 1}
                </button>
              ))}
            </details>
          )}
        </>
      )}
      {!complete && (
        <p>
          Waiting for the network history to include all {ids.size} accepted
          windows with matching probes, points and measurements.
        </p>
      )}
      {flags.length > 0 && (
        <details>
          <summary>Flagged windows · {flags.length}</summary>
          <p>
            Windows without close archive matches appear first. Interference is
            still possible. Repeat checks use the same data.
          </p>
          {flags.map((row) => (
            <button
              key={row.id}
              disabled={!!a.queue.length || !!a.offline || !!a.auto}
              onClick={() => show("Inspect/" + row.id)}
            >
              {hostFor(row.id)} · #{row.id + 1} ·{" "}
              {row.match === "quiet"
                ? "Below threshold"
                : repeatFilters[row.match]}{" "}
              · {row.repeat ? "Repeat" : "First pass"}
            </button>
          ))}
        </details>
      )}
      {!a.auto && !a.queue.length && complete && (
        <>
          <FirstRepeatPlan actions={a} history={history} />
          <button
            onClick={() =>
              downloadJSON(registry(history), "listener-run-registry.json")
            }
          >
            Download this run’s radio registry
          </button>
          <p>
            Includes quiet windows and the network’s repeat counts. No pilot
            names or AI reviews.
          </p>
        </>
      )}
    </div>
  )
}
function SignInCheck() {
  const [message, show] = useState("")
  const [checking, wait] = useState<"browser" | "keys" | null>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  async function check(kind: "browser" | "keys") {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    wait(kind)
    show("")
    try {
      if (kind === "browser") {
        const issues: string[] = []
        try {
          const key = "listener-check-" + crypto.randomUUID()
          for (const store of [sessionStorage, localStorage]) {
            try {
              store.setItem(key, "ok")
              if (store.getItem(key) !== "ok") throw Error()
            } finally {
              store.removeItem(key)
            }
          }
        } catch {
          issues.push(
            "Cannot save site data. Check browser permissions and available storage before reviewing.",
          )
        }
        if (!navigator.locks)
          issues.push(
            "Web Locks unavailable. Use a browser with Web Locks for AI reviews.",
          )
        const action = "chat/check-cookie"
        const { challenge } = await chatSetup(action, {}, controller.signal)
        if (typeof challenge !== "string" || challenge.length !== 43)
          throw Error()
        const { accepted } = await chatSetup(
          action,
          { challenge },
          controller.signal,
        )
        if (typeof accepted !== "boolean") throw Error()
        if (!accepted)
          issues.push(
            "Test cookie missing. Allow cookies for 127.0.0.1 and retry in one tab.",
          )
        if (!controller.signal.aborted)
          show(
            issues.join(" ") ||
              "Local cookies, storage and Web Locks are available. Plan access still requires sign-in.",
          )
        return
      }
      const result = await chatSetup("chat/check-issuer", {}, controller.signal)
      if (typeof result?.reachable !== "boolean") throw Error()
      if (!controller.signal.aborted)
        show(
          result.reachable
            ? "Public sign-in keys reached. This checks connectivity only. Account and model access still require sign-in."
            : "Public sign-in keys unavailable. " +
                (typeof result.hint === "string"
                  ? result.hint
                  : "Check your computer’s clock and HTTPS access to auth.openai.com, then retry."),
        )
    } catch {
      if (!controller.signal.aborted)
        show(
          "The local check did not finish. Confirm Listener is running, wait a minute and try again.",
        )
    } finally {
      request.current = null
      if (!controller.signal.aborted) wait(null)
    }
  }
  return (
    <details>
      <summary>Trouble signing in?</summary>
      <p>
        Test a temporary cookie and storage on this computer without starting
        sign-in or contacting OpenAI.
      </p>
      <button
        type="button"
        disabled={!!checking}
        onClick={() => check("browser")}
      >
        {checking === "browser" ? "Checking browser…" : "Check this browser"}
      </button>
      <p>
        Check whether this computer can load public keys from auth.openai.com.
        This uses no model tokens and sends no account details to OpenAI.
      </p>
      <button type="button" disabled={!!checking} onClick={() => check("keys")}>
        {checking === "keys" ? "Checking sign-in keys…" : "Check sign-in keys"}
      </button>
      {message && <p role="status">{message}</p>}
    </details>
  )
}
function FollowUpImport({ records, replace, apply }: {
  records: Records
  replace: boolean
  apply: (hosts: string[]) => void
}) {
  const [hosts, preview] = useState<string[]>([])
  const [message, report] = useState("")
  const reading = useRef(0)
  async function check(file: File) {
    const request = ++reading.current
    preview([])
    report("Checking follow-up plan…")
    try {
      if (file.size > planLimit) throw Error()
      const names = parsePlan(await file.text(), planetCatalog)
      if (request !== reading.current) return
      if (!names.every(host => matchMarkers.has(host))) throw Error()
      preview(names)
      report("")
    } catch {
      if (request === reading.current)
        report("Use an unchanged follow-up plan from this release. The current selection is unchanged.")
    }
  }
  const remaining = hosts.filter(host => !records[host]).length
  return (
    <details>
      <summary>Import a follow-up plan</summary>
      <p>Choose the JSON file from the hosted beta. Only matching system names are read.
        No file upload, sign-in or review starts here.</p>
      <input type="file" accept=".json" aria-label="Follow-up plan file"
        style={{ maxWidth: "100%" }}
        onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void check(file)
        }} />
      {message && <p role="status">{message}</p>}
      {!!hosts.length && (
        <>
          <p>{hosts.join(", ")}</p>
          <p role="status">{remaining} of {hosts.length} still need a local scan.
            Existing Log entries stay in place. This selects Team survey with one part.</p>
          <button onClick={() => apply(hosts)}>
            {replace ? "Replace team plan with follow-up" : "Use follow-up plan"}
          </button>
        </>
      )}
    </details>
  )
}

export function Survey({
  actions: a,
  selected: s,
  choose,
  show,
  visit,
  compact,
}: {
  actions: Controls
  selected: Star | null
  choose: (s: Star | null) => void
  show: (p: string) => void
  visit: () => void
  compact: boolean
}) {
  const [mode, open] = useState(
      location.search.includes("discovery=") ||
        history.state?.listenerSignIn ||
        new URLSearchParams(location.search).get("setup") === "ai"
        ? "AI"
        : "",
    ),
    [expanded, toggle] = useState(false)
  const count = Object.keys(a.records).length
  const report = s && a.records[s.hostname],
    c = a.config
  const coverage = s && a.coverage.get(s.hostname)
  const firstCheck = s ? a.firstChecks.find(id => hostFor(id) === s.hostname) : undefined
  const [batchSize, changeBatch] = useState(1)
  const [stopNotice, setStopNotice] = useState("")
  useEffect(() => setStopNotice(""), [mode, c.provider])
  const [batchBudget, setBatchBudget] = useState(0)
  const [savedChoice, chooseSaved] = useState<SavedMode>("radio")
  useEffect(() => {
    if (mode === "AI") return a.stopSaved
  }, [mode])
  const [catalog, setModels] = useState<string[]>([]),
    [retryFresh, setRetryFresh] = useState(false),
    [registered, remember] = useState(false),
    [forgotten, showForgotten] = useState(false),
    [sessionUnknown, setSessionUnknown] = useState(false),
    [retry, reloadModels] = useState(0),
    [labels, setLabels] = useState<Record<string, string>>({}),
    [authError, notify] = useState(""),
    [recovery, setRecovery] = useState<"status" | "signin" | "fresh">("status"),
    [loading, wait] = useState(false)
  const models = c.connectionId && c.model ? catalog : []
  const reviewWait = useReviewWait(c.reviewRetryAt, c.expiresAt)
  const modelWait = useModelWait(c.modelRetryAt, c.expiresAt)
  const [signInRetryAt, setSignInRetryAt] = useState<number>()
  const signInWait = useRetryUntil(signInRetryAt)
  const refreshFor = useRef<string | undefined>(undefined)
  const pendingSignIn = useRef<AbortController | null>(null)
  const restoringFocus = useRef<Star | null>(null)
  const [limitsRestored, setLimitsRestored] = useState(false)
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("all")
  const options = reviewOptions(a.scanMode)
  const selectedFilter = options.includes(reviewFilter) ? reviewFilter : "all"
  const [, refreshSettings] = useState(0)
  useEffect(() => {
    const update = () => refreshSettings((n) => n + 1)
    window.addEventListener("listener-budget", update)
    window.addEventListener("storage", update)
    const timer = mode === "AI" ? setInterval(update, 30000) : undefined
    return () => {
      window.removeEventListener("listener-budget", update)
      window.removeEventListener("storage", update)
      clearInterval(timer)
    }
  }, [mode])
  const [selectionIssue, setSelectionIssue] = useState("")
  const unavailable =
    !!selectionIssue ||
    !navigator.locks ||
    budgetUnsaved(c.provider) ||
    !!a.auto ||
    !!a.queue.length ||
    !c.model ||
    (c.provider === "ChatGPT"
      ? loading || !!reviewWait || !c.connectionId || !models.includes(c.model)
      : c.provider !== "Ollama" && !c.key)
  const savedModes = (
    ["radio", "published", "estimated", "tess"] as const
  ).filter((key) => a.savedQueues[key].length)
  const savedMode =
    !a.teamReview && !a.runReview && a.radioScope !== "all"
      ? "radio"
      : savedModes.includes(savedChoice)
        ? savedChoice
        : savedModes[0]
  const [hostChoice, chooseHost] = useState("")
  const [radioChoice, chooseRadio] = useState<number>()
  const selectedRun =
    savedMode === "radio"
      ? a.savedQueues.radio.find((r) => r.id === radioChoice)
      : undefined
  const savedHosts =
    savedMode && savedMode !== "radio" ? a.savedQueues[savedMode] : []
  const selectedHost = savedHosts.some((t) => t.hostname === hostChoice)
    ? hostChoice
    : ""
  useEffect(() => changeBatch(1), [savedMode, selectedHost, selectedRun?.id])
  const batch = selectedRun
    ? [selectedRun]
    : selectedHost
      ? savedHosts.filter((s) => s.hostname === selectedHost)
      : savedMode
        ? a.savedQueues[savedMode]
        : []
  const nextSaved = batch[0]
  const radioRun =
    mode === "AI" && nextSaved && "id" in nextSaved ? nextSaved : undefined
  const replayQueue =
    radioRun &&
    Number.isSafeInteger(batchSize) &&
    batchSize > 0 &&
    batchSize <= batch.length
      ? selectedRun
        ? [selectedRun]
        : a.savedQueues.radio.slice(0, batchSize)
      : []
  // Polls replace run objects. Match every selected window in order so a
  // changed second observation cannot inherit the previous batch estimate.
  const radioKey = replayQueue.length
    ? JSON.stringify([
        c.provider,
        replayQueue.map((r) => [r.player, r.id, r.points, r.result]),
      ])
    : undefined
  const [radioPreview, setRadioPreview] = useState<{
    key: string
    prompt?: string
    plan?: { host: string; reserve: number }[]
    progress?: string
    error?: string
  }>()
  const previewRequest = useRef<AbortController | null>(null)
  function cancelPreview() {
    previewRequest.current?.abort()
    previewRequest.current = null
    setRadioPreview(undefined)
  }
  useEffect(() => {
    cancelPreview()
    return () => previewRequest.current?.abort()
  }, [radioKey, a.auto, a.reviewing])
  async function previewRadio() {
    if (!radioRun || !radioKey || a.reviewing || a.auto) return
    cancelPreview()
    const ctl = new AbortController()
    previewRequest.current = ctl
    const plan = []
    let prompt: string | undefined
    let windowNumber = radioRun.id + 1
    try {
      for (const run of replayQueue) {
        windowNumber = run.id + 1
        const host = hostFor(run.id)
        const target = stars.find((s) => s.hostname === host)
        if (!target) throw Error("Unknown radio target.")
        setRadioPreview({
          key: radioKey,
          progress: `Replaying ${plan.length + 1} of ${replayQueue.length} · #${run.id + 1}`,
        })
        const measurement = await replayRadio(run, ctl.signal)
        ctl.signal.throwIfAborted()
        const input = reviewPrompt(target, { windowId: run.id }, measurement)
        prompt ??= input
        plan.push({
          host: host + " #" + (run.id + 1),
          reserve: reserveSize(c.provider, input),
        })
      }
      setRadioPreview({ key: radioKey, prompt, plan })
    } catch (error) {
      if (!ctl.signal.aborted)
        setRadioPreview({
          key: radioKey,
          error:
            "Window #" +
            windowNumber +
            " · " +
            String(error).replace(/^(Error: )+/, ""),
        })
    }
  }
  const radioCheck = radioPreview?.key === radioKey ? radioPreview : undefined
  // Bind the preview to the entire selection, including the saved measurements.
  // A log update in a sibling tab must invalidate even the last item.
  const tessQueue = useMemo(() => {
    if (
      mode !== "AI" ||
      savedMode !== "tess" ||
      a.reviewing ||
      a.auto ||
      !Number.isSafeInteger(batchSize) ||
      batchSize < 1 ||
      batchSize > batch.length
    )
      return
    return a.savedQueues.tess
      .filter((s) => !selectedHost || s.hostname === selectedHost)
      .slice(0, batchSize)
      .map((star) => ({ star, saved: a.records[star.hostname]?.transit }))
  }, [
    mode,
    savedMode,
    a.reviewing,
    a.auto,
    batchSize,
    batch.length,
    a.savedQueues.tess,
    selectedHost,
    a.records,
  ])
  const [preview, setPreview] = useState<{
    source?: typeof tessQueue
    prompts?: { host: string; input: string }[]
    error?: string
  }>({})
  useEffect(() => {
    if (!tessQueue) return
    let active = true
    async function checkTransits(queue: NonNullable<typeof tessQueue>) {
      const prompts = []
      for (const { star, saved } of queue) {
        try {
          const transit = await replayTransit(star, saved)
          if (!active) return
          prompts.push({
            host: star.hostname,
            input: reviewPrompt(star, { transit }),
          })
        } catch (error) {
          if (active)
            setPreview({
              source: tessQueue,
              error:
                star.hostname + " · " + String(error).replace(/^Error: /, ""),
            })
          return
        }
      }
      setPreview({ source: tessQueue, prompts })
    }
    void checkTransits(tessQueue)
    return () => {
      active = false
    }
  }, [tessQueue])
  const transitCheck =
    tessQueue && preview.source === tessQueue ? preview : undefined
  const nextPrompt = radioRun
    ? radioCheck?.prompt
    : savedMode === "tess"
      ? transitCheck?.prompts?.[0]?.input
      : mode === "AI" && nextSaved && "hostname" in nextSaved
        ? reviewPrompt(nextSaved)
        : ""
  const nextReserve = nextPrompt ? reserveSize(c.provider, nextPrompt) : 0
  const remaining = mode === "AI" ? available(approve(c.provider)) : 0
  const missing = nextReserve - Math.min(remaining, batchBudget || Infinity)
  const planned =
    transitCheck?.prompts && transitCheck.prompts.length > 1
      ? transitCheck.prompts.map(({ host, input }) => ({
          host,
          reserve: reserveSize(c.provider, input),
        }))
      : radioCheck?.plan && radioCheck.plan.length > 1
        ? radioCheck.plan
        : mode === "AI" &&
            (savedMode === "published" || savedMode === "estimated") &&
            !selectedHost &&
            Number.isSafeInteger(batchSize) &&
            batchSize > 1 &&
            batchSize <= savedHosts.length
          ? savedHosts.slice(0, batchSize).map((host) => ({
              host: host.hostname,
              reserve: reserveSize(c.provider, reviewPrompt(host)),
            }))
          : []
  const plannedTotal = planned.reduce((sum, item) => sum + item.reserve, 0)
  const fits = fittingReviews(planned, remaining, batchBudget)
  const minimum = minimumReserve(c.provider)
  const savedTitles = {
    radio: "Radio windows",
    tess: "TESS transits",
    published: "Published radii",
    estimated: "Estimated radii",
  }
  useEffect(() => {
    function resetReturn() {
      if (!history.state?.listenerSignIn) return
      const state = { ...history.state }
      delete state.listenerSignIn
      history.replaceState(state, "")
    }
    resetReturn()
    window.addEventListener("pageshow", resetReturn)
    return () => window.removeEventListener("pageshow", resetReturn)
  }, [])
  const [keepTeam, setKeepTeam] = useState(false)
  const canKeepTeam = a.teamReview && a.plan.length > 0 && !a.runReview &&
    !selectedHost && !a.returnedTarget && !a.auto
  useEffect(() => setKeepTeam(false), [canKeepTeam, a.plan, a.size, a.part, mode, c.provider])
  const [keepRadio, setKeepRadio] = useState(false)
  const canKeepRadio = usesRadio(a.scanMode) && a.radioList === "file" &&
    a.fileCount > 0 && !a.auto && !a.runReview && !a.teamReview &&
    !selectedHost && !a.returnedTarget && !selectedRun && a.radioScope === "all"
  useEffect(() => setKeepRadio(false), [canKeepRadio, a.fileHosts, mode, c.provider])
  async function connect(newAccount = false) {
    if (pendingSignIn.current || signInWait) return
    const request = new AbortController()
    pendingSignIn.current = request
    const { signal } = request
    setRecovery(newAccount ? "fresh" : "signin")
    showForgotten(false)
    notify("")
    wait(true)
    try {
      const { url, checkCookie } = await chatSetup(
        "chat/start",
        { newAccount },
        signal,
      )
      if (signal.aborted) return
      setModels([])
      a.configure(defaults)
      chatChanges?.postMessage(null)
      const destination = authorizationPage(url)
      if (checkCookie !== true || !destination)
        throw Error(
          "Incomplete sign-in setup. Restart the latest local Listener app and try again.",
        )
      const state = destination.searchParams.get("state")
      const confirmation = await chatSetup("chat/ready", { state, bindSelection: true }, signal)
      if (signal.aborted) return
      if (confirmation?.ready !== true)
        throw Error(
          "Listener could not confirm the sign-in cookie. Allow cookies for 127.0.0.1 and try again.",
        )
      // Back from an unfinished sign-in should reopen setup even when the
      // browser reloads this history entry. Never persist the authorization URL.
      history.replaceState({ ...history.state, listenerSignIn: true }, "")
      try {
        const selectionId = confirmation.selectionId
        sessionStorage.removeItem(returnKey)
        const team = canKeepTeam && keepTeam
          ? { plan: planetPlan(planetCatalog, a.plan), size: a.size, part: a.part }
          : undefined
        if (!team && !a.returnedTarget && (a.runReview || a.teamReview)) {
          const names = selectedHost
            ? [selectedHost]
            : a.reviewMatches.map((t) => t.hostname)
          const plan = names.length ? planetPlan(planetCatalog, names) : null
          sessionStorage.setItem(
            returnKey,
            JSON.stringify({ at: Date.now(), selectionId, plan }),
          )
        } else if (a.returnedTarget || (selectedHost && savedMode !== "radio")) {
          const target = a.returnedTarget ?? { kind: savedMode, host: selectedHost }
          sessionStorage.setItem(
            returnKey,
            JSON.stringify({ at: Date.now(), selectionId, target }),
          )
        } else if (!team && (selectedRun || a.radioScope !== "all")) {
          const windows = selectedRun
            ? [selectedRun.id]
            : a.savedQueues.radio.map((r) => r.id)
          sessionStorage.setItem(
            returnKey,
            JSON.stringify({ at: Date.now(), selectionId, windows }),
          )
        } else if (team || a.scanMode !== "Team") {
          sessionStorage.setItem(
            returnKey,
            JSON.stringify({
              at: Date.now(),
              selectionId,
              preset: scanPreset(a),
              team,
              radio: canKeepRadio && keepRadio ? radioPlan(a.fileHosts) : undefined,
              repeats: a.scanMode === "Registry" ? a.repeatPacket : undefined,
              // Temporary constraints only. Never carry approval, keys,
              // model choice or the daily allowance through the redirect.
              limits: {
                count: a.reviewLimit,
                tokens: a.runTokenLimit,
                filter: selectedFilter,
              },
            }),
          )
        }
      } catch {
        // A storage restriction must not interrupt sign-in.
      }
      location.assign(destination.href)
    } catch (e) {
      if (signal.aborted) return
      if (e instanceof SignInWait) {
        // No authorization started. Don't turn a blocked account switch
        // into an implicit fresh registration on the next normal login.
        setRecovery(recovery)
        setSignInRetryAt(e.until)
      } else {
        if (recovery !== "fresh" && !newAccount) setRecovery("status")
        notify(String(e))
      }
      wait(false)
    } finally {
      if (pendingSignIn.current === request) pendingSignIn.current = null
    }
  }
  async function disconnect(forget = false) {
    wait(true)
    a.stopAI()
    // A lost response may mean the local server already ended the session.
    // Never leave an old model selectable while its status is uncertain.
    setModels([])
    a.configure(defaults)
    try {
      const result = await chatSetup(
        forget ? "chat/forget" : "chat/disconnect",
        {},
      )
      remember(!!result.registered)
      if (forget) setRetryFresh(false)
      showForgotten(forget)
      setSessionUnknown(false)
      notify("")
    } catch (e) {
      setSessionUnknown(true)
      setRecovery("status")
      notify(
        (forget
          ? "Could not confirm removal of the local registration. "
          : "Could not confirm disconnection. ") + String(e),
      )
    } finally {
      chatChanges?.postMessage(null)
      wait(false)
    }
  }
  useEffect(() => {
    if (!loopback || c.provider !== "ChatGPT") return
    const changed = () => {
      showForgotten(false)
      remember(false)
      a.stopAI()
      a.configure(defaults)
      setModels([])
      reloadModels((n) => n + 1)
    }
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      wait(false)
      changed()
    }
    window.addEventListener("pageshow", restored)
    chatChanges?.addEventListener("message", changed)
    return () => {
      window.removeEventListener("pageshow", restored)
      chatChanges?.removeEventListener("message", changed)
    }
  }, [c.provider])
  useEffect(() => {
    const callback = new URLSearchParams(location.search).get("discovery")
    const restored = loopback ? takeSignInReturn() : undefined
    if (restored && "issue" in restored) {
      setSelectionIssue(restored.issue)
    } else if (restored?.preset) {
      try {
        const target = applyScanPreset(a, JSON.stringify(restored.preset), restored.repeats, restored.team)
        if (restored.radio !== undefined) a.restoreRadio(restored.radio)
        if (target) {
          restoringFocus.current = target
          choose(target)
        }
        const limits = restored.limits
        if (
          limits &&
          validReviewLimit(limits.count) &&
          runTokenLimits.includes(limits.tokens) &&
          reviewOptions(restored.preset.mode).includes(limits.filter)
        ) {
          a.setReviewLimit(limits.count)
          a.setRunTokenLimit(limits.tokens)
          setReviewFilter(limits.filter)
          setLimitsRestored(
            !!(limits.count || limits.tokens || limits.filter !== "all"),
          )
        } else if (limits !== undefined) {
          setSelectionIssue("Listener could not restore your review limits.")
        }
      } catch {
        setSelectionIssue("Listener could not restore your scan plan.")
      }
    } else if (restored?.target) {
      a.setReturnedTarget(restored.target)
      chooseSaved(restored.target.kind)
    } else if (restored?.hosts) {
      a.setReturnedHosts(restored.hosts)
      a.setRunReview(true)
    } else if (restored?.windows) {
      a.setReturnedWindows(restored.windows)
      a.setRadioScope("returned")
    }
    if (callback) {
      setRetryFresh(callback === "registration")
      setRecovery(
        callback === "registration"
          ? "fresh"
          : callback === "connected"
            ? "status"
            : "signin",
      )
      if (callback === "connected") chatChanges?.postMessage(null)
      history.replaceState(null, "", location.pathname)
      const failures: Record<string, string> = {
        denied: "Authorization cancelled. Continue with ChatGPT to try again.",
        registration:
          "ChatGPT rejected the saved registration. Continue with ChatGPT starts a fresh registration. Check your selection before retrying. Your saved scans and daily usage stay on this device.",
        grant:
          "The sign-in code was rejected. Start again in this tab and use the newest sign-in page.",
        scope:
          "ChatGPT rejected the requested permissions. Check plan and workspace access before trying again.",
        limited:
          "ChatGPT is limiting sign-in requests. Wait before starting another sign-in.",
        temporary:
          "ChatGPT sign-in is temporarily unavailable. Try again later.",
        storage:
          "Listener could not save the registration. Check that the local app folder is writable and has space available.",
        expired:
          "Sign-in expired. Restart from this browser and finish within ten minutes.",
        browser:
          "The sign-in cookie did not match. Allow cookies for 127.0.0.1 and start again in the same browser profile. Use only the newest sign-in tab.",
        exchange:
          "Could not exchange the sign-in code. Check this computer's network and reconnect.",
        "exchange-dns":
          "Could not resolve auth.openai.com to finish sign-in. Check DNS and your internet connection, then start a new sign-in.",
        "exchange-timeout":
          "The sign-in code exchange timed out. Check connectivity to auth.openai.com and start a new sign-in.",
        "exchange-clock":
          "The certificate date check failed during sign-in. Verify your device clock and time zone, then start a new sign-in.",
        "exchange-trust":
          "Could not verify the HTTPS certificate during sign-in. Check trusted certificates with your network administrator. Keep certificate checks enabled.",
        "exchange-connection":
          "The connection closed or failed during sign-in. Check firewall and proxy access to auth.openai.com, then start a new sign-in.",
        identity:
          "Could not verify the ChatGPT identity. Check this computer's clock and connection.",
        signingkeys:
          "Listener could not get the signing key for this return. Run node listener.mjs --check-auth in the local app folder to check access to the public keys, then start a new sign-in.",
        "signingkeys-missing":
          "No public key matched this sign-in. Open Trouble signing in? and choose Check sign-in keys to refresh them, then start a new sign-in.",
        "signingkeys-invalid":
          "The signing key response was invalid. Check whether a network filter replaced the response from auth.openai.com.",
        "signingkeys-dns":
          "DNS lookup failed while fetching signing keys. Check that this computer can resolve auth.openai.com.",
        "signingkeys-timeout":
          "The signing key request timed out. Check connectivity to auth.openai.com and try signing in again.",
        "signingkeys-clock":
          "The certificate date check failed while fetching signing keys. Check this computer’s date and time before retrying.",
        "signingkeys-trust":
          "HTTPS verification failed while fetching signing keys. Check trusted certificates with your network administrator. Keep certificate checks enabled.",
        "signingkeys-connection":
          "The connection failed while fetching signing keys. Check firewall and proxy access to auth.openai.com.",
        identityexpired:
          "The signed ChatGPT identity expired. Check this computer’s date and time, then start a new sign-in.",
        "access-expired":
          "ChatGPT access ran out during sign-in. Check your connection and clock, then start a fresh sign-in. Your saved registration is unchanged.",
        "identity-ahead":
          "This computer appears more than two minutes ahead of the ChatGPT sign-in server. The signed identity expired. Sync your system clock, then start a new sign-in.",
        "identity-behind":
          "This computer appears more than two minutes behind the ChatGPT sign-in server. The signed identity is not valid yet. Sync your system clock, then start a new sign-in.",
        "identity-early":
          "The signed ChatGPT identity is not valid yet. Check this computer’s date and time, then start a new sign-in.",
        invalid:
          "Account mismatch or incomplete registration. Try Use another account.",
        authorization:
          "ChatGPT could not authorize this session. Check workspace permissions.",
      }
      if (callback !== "connected")
        notify(
          callback === "permission"
            ? "ChatGPT plan usage wasn't granted."
            : Object.hasOwn(failures, callback)
              ? failures[callback]
              : "ChatGPT sign-in did not finish. Try again.",
        )
    }
    if (loopback && c.provider === "ChatGPT" && mode === "AI") {
      let live = true
      if (!callback) {
        notify("")
        setRecovery("status")
      }
      wait(true)
      const requested = refreshFor.current
      refreshFor.current = undefined
      const lookup = new AbortController()
      chatSetup(
        "chat/status",
        requested ? { refreshFor: requested } : {},
        lookup.signal,
      )
        .then((data) => {
          if (!live) return
          setSessionUnknown(false)
          setSignInRetryAt(data.signInRetryAt)
          if (callback === "limited" && Number.isSafeInteger(data.signInRetryAt)) {
            notify("")
            chatChanges?.postMessage(null)
          }
          setRetryFresh(
            !data.connected && (data.retryFresh === true || callback === "registration"),
          )
          remember(!!(data.registered || data.expiresAt || data.connected))
          setModels(data.models || [])
          setLabels(data.labels || {})
          if (data.modelError) {
            setRecovery("status")
            a.stopAI()
            a.configure({ ...defaults, expiresAt: data.expiresAt, modelRetryAt: data.modelRetryAt })
            notify(data.modelRetryAt
              ? "The model lookup wait has ended. Retry the connection to load your models."
              : data.modelError)
            return
          }
          if (callback === "connected" && !data.connected)
            notify(
              "Returned from sign-in without a local session. Allow cookies and reconnect in this browser.",
            )
          if (
            a.credits &&
            (!data.connected || c.connectionId !== data.connectionId)
          ) {
            a.stopAI()
            notify(
              "ChatGPT connection changed. Enable reviews again to continue.",
            )
          } else if (a.credits && data.reviewRetryAt > Date.now()) {
            a.stopAI()
          } else if (a.credits && !data.models?.includes(c.model)) {
            a.stopAI()
            setStopNotice(
              "Your selected ChatGPT model is no longer available. Automatic reviews stopped. Check the new selection before enabling reviews again.",
            )
          }
          if (data.connected && data.models?.length)
            a.configure({
              ...defaults,
              connectionId: data.connectionId,
              reviewRetryAt: data.reviewRetryAt,
              expiresAt: data.expiresAt,
              model: data.models.includes(c.model) ? c.model : data.models[0],
            })
          else a.configure(defaults)
        })
        .catch((e) => {
          if (live) {
            setSessionUnknown(true)
            setRecovery("status")
            a.stopAI()
            a.configure(defaults)
            setModels([])
            notify(String(e))
          }
        })
        .finally(() => {
          if (live) wait(false)
        })
      return () => {
        live = false
        lookup.abort()
        pendingSignIn.current?.abort()
        pendingSignIn.current = null
        wait(false)
      }
    }
  }, [mode, c.provider, retry])
  useEffect(() => {
    if (c.provider !== "ChatGPT" || !c.expiresAt) return
    return watchSessionExpiry(c.expiresAt, () => {
      a.stopAI()
      a.configure(defaults)
      setModels([])
      setRecovery("signin")
      notify("ChatGPT session expired. Sign in again to enable reviews.")
    })
  }, [c.provider, c.connectionId, c.expiresAt])
  const availableHosts = a.openHosts,
    nextRadio = a.radioChoices.slice(0, 3)
  const { scanMode, scanType } = a
  const focusedRadio = a.radioFocus && a.coverage.get(a.radioFocus.hostname)
  const focusedChecks = scanMode === "Radio" ? focusedRadio?.eligible : a.checks
  const systemChoices = useMemo(() => {
    if (!usesRadio(scanMode) || a.radioFocus || !a.ready || a.offline) return []
    return systemPlan(
      a.coverage,
      scanMode === "Radio" ? [] : a.plannedChecks,
      scanMode === "Radio" || scanMode === "Priority",
    )
      .filter((r) => a.campaignHosts.has(r.host))
      .sort(
        (x, y) =>
          y.repeatChecks - x.repeatChecks ||
          Number(!!y.firstPasses) - Number(!!x.firstPasses) ||
          x.measured + x.activeFirstPasses - y.measured - y.activeFirstPasses ||
          x.host.localeCompare(y.host),
      )
  }, [
    scanMode,
    a.radioFocus,
    a.ready,
    a.offline,
    a.coverage,
    a.plannedChecks,
    a.campaignHosts,
  ])
  function focusSystem(host: string) {
    const target = stars.find((t) => t.hostname === host) ?? null
    setAutoAI(false)
    a.setRadioFocus(target, host === "@saved" ? "saved" : host === "@file" ? "file" : null)
    choose(target)
  }
  const region = a.radius + " ly from " + (a.center ? name(a.center) : "Sol")
  const fitRadius = a.scanLimit && a.radiusPlan.find(row => row.remaining >= a.scanLimit)
  // Bind opt-in to the exact selected set. Bookmark edits and file imports
  // must disarm the changed list before a launch can be clicked.
  const selection = usesRadio(scanMode) && a.radioList ? a.selectedRadio
    : scanMode === "Saved" ? a.savedPlanets : true
  const [approvedSelection, approveSelection] = useState<boolean | Set<string> | Star[]>(false)
  const includeAI = approvedSelection === selection
  function setAutoAI(enabled: boolean) {
    approveSelection(enabled ? selection : false)
  }
  const [planning, setPlanning] = useState(false)
  const [transitPrompts, setTransitPrompts] = useState(new Map<Star, string>())
  const [hipPrompts, setHipPrompts] = useState<HipPrompts>(new Map())
  const [estimating, setEstimating] = useState(false)
  const [estimateFailed, setEstimateFailed] = useState(false)
  useEffect(() => {
    if (mode !== "AI") {
      setPlanning(false)
      setLimitsRestored(false)
    }
  }, [mode])
  useEffect(() => {
    if (!a.registrySource || a.registrySource === "before sign-in" || !a.shortlist) return
    setAutoAI(false)
    open("")
    document.querySelector(".survey")?.scrollTo(0, 0)
  }, [a.shortlist, a.registrySource])
  const now = new Date()
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime()
  const sessionEnd = c.provider === "ChatGPT" && c.expiresAt && c.expiresAt < midnight
    ? c.expiresAt : undefined
  const cutoff = sessionEnd ?? midnight
  const scanEnd = a.auto ? a.endTime : a.minutes ? now.getTime() + a.minutes * 60000 : 0
  const reviewCutoff = (!scanEnd || scanEnd > cutoff) && (
    <p role="status" aria-label="AI review deadline">
      {sessionEnd
        ? "ChatGPT access ends at " + new Date(sessionEnd).toLocaleTimeString() + " local time."
        : "AI approval ends at local midnight."}
      {" "}Numerical scans can continue after that. Reviews require fresh approval.
    </p>
  )
  const stats = a.autoReviews
  const reviewSummary = stats && (
    <p role="status">
      {stats.completed} AI {stats.completed === 1 ? "review" : "reviews"}
      {stats.limit > 0 && " of " + stats.limit} ·{" "}
      {stats.tokens.toLocaleString()} reported tokens
      {stats.incompleteTokens &&
        " · Includes " +
          stats.incompleteTokens.toLocaleString() +
          " from an incomplete review"}
      {stats.filter !== "all" &&
        " · " +
          reviewFilters[stats.filter] +
          " · " +
          stats.skipped +
          " outside filter"}
      {stats.filter === "unmatched" && stats.skipped > 0 && (
        <>
          {" "}
          ({stats.excluded.quiet} unflagged, {stats.excluded.matched} matched,{" "}
          {stats.excluded.unknown} without comparison)
        </>
      )}
      {stats.unmetered && " · Last review unmetered, reserve retained"}
      {stats.held > 0 &&
        " · " + stats.held.toLocaleString() + " tokens reserved for this run"}
      {stats.tokenLimit > 0 && (
        <>
          {" · "}
          {stats.tokenLimit.toLocaleString()} token run budget
          {stats.tokens > stats.tokenLimit
            ? " · Over budget by " +
              (stats.tokens - stats.tokenLimit).toLocaleString() +
              " tokens."
            : stats.tokenStop && " · " + stats.tokenStop}
        </>
      )}
      {a.auto &&
        !a.paused &&
        !a.autoAIEnabled &&
        " · Continuing scans without AI"}
    </p>
  )
  useEffect(() => {
    if (!a.credits) setAutoAI(false)
  }, [a.credits])
  function launch(targets: Star[]) {
    if (!targets.length) return
    choose(targets[0])
    a.add(targets)
    open("")
    toggle(false)
  }
  useEffect(() => {
    if (s || compact) {
      // Recentring after a redirect is not a new user selection. Closing
      // setup here would cancel the status request and hide callback errors.
      const restored = s === restoringFocus.current
      restoringFocus.current = null
      if (restored && !compact) return
      open("")
      document.querySelector(".survey")?.scrollTo(0, 0)
    }
  }, [s, compact])
  // Keep the session expiry timer and cross-tab sign-out listener alive
  // while looking at a planetary system or taking the observatory tour.
  if (compact) {
    if (!a.auto && !a.queue.length && !a.credits && !a.reviewing) return null
    return (
      <div className="flightControls box" role="group" aria-label="Scan controls">
        <span>
          {a.auto
            ? (a.paused ? "Paused" : "Auto") + " · " + a.scanned + " scanned"
            : a.queue.length
              ? a.active + " active"
              : "AI enabled"}
        </span>
        {(!!a.credits || a.reviewing) && (
          <button onClick={a.stopAI}>Stop AI</button>
        )}
        {a.auto && <button onClick={a.stopAuto}>Stop auto</button>}
        {!a.auto && a.queue.length > a.active && (
          <button onClick={a.clear}>Clear next</button>
        )}
      </div>
    )
  }
  const completedMatches = matchingSystems.filter((s) => a.records[s.hostname])
  const followUpTargets = mode === "AI" ? a.reviewMatches : a.pendingMatches
  const followUp = followUpTargets.length > 0 && (
    <>
      <p>
        Take {followUpTargets.filter((s) => published.has(s)).length}{" "}
        published-radius and{" "}
        {followUpTargets.filter((s) => !published.has(s)).length}{" "}
        estimated-radius systems awaiting AI review to another device. The file
        reveals only system names and the plan version.
      </p>
      <button
        onClick={() => downloadPlan(followUpTargets.map((s) => s.hostname))}
      >
        Download follow-up plan
      </button>
      <p>
        Open the file under AI setup → Import a follow-up plan or Team survey in the local app. Leave team size at 1
        and choose Auto scan to repeat the catalog screen. For optional AI
        review, use AI setup → Review completed scans afterward.
      </p>
    </>
  )
  const targets = scanMode === "TESS"
    ? a.tessTargets.filter((t) => !a.queue.includes(t))
    : scanMode === "Planets" || usesRadio(scanMode) ? a.suggestions : a.catalogTargets
  const goalTargets = a.stopOnPublished && !a.auto
    ? a.catalogTargets.filter(t => published.has(t))
    : []
  const goalPosition = a.catalogTargets.indexOf(goalTargets[a.matchGoal - 1]) + 1
  const fitGoal = a.scanLimit && goalPosition > a.scanLimit
    ? scanLimits.find(limit => limit >= goalPosition)
    : undefined
  const forecast = !a.auto && a.plannedCatalog.length ? planetCoverage(a.plannedCatalog) : null
  const planBeforeApproval =
    mode === "AI" &&
    !a.credits &&
    !a.reviewing &&
    !a.auto &&
    !a.queue.length &&
    !a.runReview &&
    !a.returnedTarget &&
    a.radioScope !== "returned"
  const showPlan = includeAI || (planBeforeApproval && planning)
  const previewPlanets = showPlan && !a.auto && !usesRadio(scanMode)
  const reviewCandidates = previewPlanets
    ? (scanMode === "TESS" ? targets.slice(0, a.scanLimit || undefined) : a.plannedCatalog)
        .filter((t) =>
          selectedFilter === "published"
            ? published.has(t)
            : selectedFilter === "matches"
              ? matchingSystems.includes(t)
              : true,
        )
    : []
  const dailyBalance = planBeforeApproval ? remaining : a.credits
  const runBalance = Math.min(dailyBalance, a.runTokenLimit || Infinity)
  // Parallel probes can finish in any order. Budget for the largest eligible
  // prompts up to the review cap, not just the first probes to launch.
  function plannedReserve(target: Star) {
    const prompt = transitPrompts.get(target)
    return prompt === undefined
      ? catalogReserve(target, c.provider)
      : reserveSize(c.provider, prompt)
  }
  async function estimateTransits() {
    setEstimating(true)
    setEstimateFailed(false)
    try {
      // Cache only the public benchmark prompts in memory. A real
      // launch measures again and performs its own budget check.
      const prompts = new Map(transitPrompts)
      for (const target of reviewCandidates) {
        if (!hasLightCurve(target.hostname) || prompts.has(target)) continue
        const transit = await analyzeLight(target.hostname)
        prompts.set(target, reviewPrompt(target, { transit }))
      }
      setTransitPrompts(prompts)
    } catch {
      setEstimateFailed(true)
    } finally {
      setEstimating(false)
    }
  }
  const measuredTransits = reviewCandidates.filter(target => transitPrompts.has(target)).length
  const reserves = reviewCandidates
    .flatMap((target) => {
      const reserve = plannedReserve(target)
      return reserve === undefined ? [] : [{ reserve, target }]
    })
    .sort((a, b) => b.reserve - a.reserve)
  const unknownReserves = reviewCandidates.length - reserves.length
  const reviewKind = !measuredTransits
    ? "catalog"
    : measuredTransits === reserves.length ? "TESS" : "catalog and TESS"
  const estimatedRun = reserves.slice(0, a.reviewLimit || undefined)
  const runTotal = estimatedRun.reduce((sum, item) => sum + item.reserve, 0)
  const runFits = fittingReviews(estimatedRun, runBalance, 0)
  const reviewPlan = showPlan && (
    <>
      {options.length > 1 && (
        <label>
          Review
          <select
            aria-label="AI review targets"
            style={{ flex: 1, minWidth: 0 }}
            value={selectedFilter}
            onChange={(e) => setReviewFilter(e.target.value as ReviewFilter)}
          >
            {options.map((key) => (
              <option key={key} value={key}>
                {reviewFilters[key]}
              </option>
            ))}
          </select>
        </label>
      )}
      {selectedFilter !== "all" && (
        <p>
          {selectedFilter === "fresh"
            ? "Review only threshold crossings from validated first passes in this run. Probes still check other pilots’ flags without sending those repeats to AI."
            : selectedFilter === "no-control-100"
            ? widerCheck
            : selectedFilter === "unmatched"
              ? "Review flagged HIP peaks only when neither HIP 28267 pointing passed at that frequency. For cadence, require at least one hit with no other control within ±10 Hz. Skip missing comparisons. Interference remains possible."
              : selectedFilter === "flags"
                ? "Only validated radio windows with threshold crossings go to the model, including repeat checks."
                : "Only systems matching the size and starlight screen go to the model. " +
                  (selectedFilter === "published"
                    ? "Requires a published radius."
                    : "Includes estimated radii.")}{" "}
          Other results stay out of the AI queue and use no tokens.
        </p>
      )}
      <label>
        AI review limit
        <select
          aria-label="AI review limit"
          style={{ flex: 1 }}
          value={a.reviewLimit}
          onChange={(e) => a.setReviewLimit(Number(e.target.value))}
        >
          {(reviewLimits.includes(a.reviewLimit) ? reviewLimits :
            [...reviewLimits, a.reviewLimit].sort((x, y) => x - y)).map((n) => (
            <option key={n} value={n}>
              {n ? n + (n === 1 ? " review" : " reviews") : "No count limit"}
            </option>
          ))}
        </select>
      </label>
      <label>
        Run token budget
        <select
          aria-label="Run token budget"
          style={{ flex: 1, minWidth: 0 }}
          value={a.runTokenLimit}
          onChange={(e) => a.setRunTokenLimit(Number(e.target.value))}
        >
          {runTokenLimits.map((n) => (
            <option key={n} value={n}>
              {n ? n.toLocaleString() + " tokens" : "Daily allocation only"}
            </option>
          ))}
        </select>
      </label>
      <p>
        All auto probes share these limits. Numerical scans continue after
        reviews stop.
        {a.runTokenLimit > 0 && (
          <>
            {" "}
            Up to {runBalance.toLocaleString()} tokens available from today's
            allocation. Reviews stop if the next reserve won't fit. Actual usage
            can exceed the estimate.
          </>
        )}
      </p>
      {usesRadio(scanMode) && (!a.ready || a.offline) && (
        <p>Waiting for network data to estimate radio reviews.</p>
      )}
      {usesRadio(scanMode) && a.ready && !a.offline && (
        <RadioReviewEstimate
          a={a}
          hipPrompts={hipPrompts}
          savePrompts={next => setHipPrompts(previous => new Map([...previous, ...next]))}
          filter={selectedFilter}
          daily={dailyBalance}
        />
      )}
      {previewPlanets &&
        (reviewCandidates.length ? (
          <div>
            <p>
              Upcoming AI review estimates in launch order. Parallel probes may
              finish in a different order.
            </p>
            {unknownReserves > 0 && (
              <>
                <p role="status">
                  {unknownReserves} TESS{" "}
                  {unknownReserves === 1 ? "target needs" : "targets need"}{" "}
                  measurements before estimating tokens.
                  {reserves.length > 0 && " Totals exclude these pending reviews."}
                  {" "}Preview measures the light curves locally without saving
                  results, launching probes or sending data to AI.
                </p>
                <button disabled={estimating} onClick={estimateTransits}>
                  {estimating ? "Measuring light curves…" : "Estimate TESS reviews"}
                </button>
                {estimateFailed && (
                  <p role="alert">
                    Could not measure the selected light curves. Check your
                    connection and reload before retrying the estimate.
                  </p>
                )}
              </>
            )}
            <PlanetPromptPreview candidates={reviewCandidates} transits={transitPrompts} provider={c.provider} />
            {estimatedRun.length > 0 && (
              <p role="status">
                Up to {estimatedRun.length} {reviewKind}{" "}
                {estimatedRun.length === 1 ? "review" : "reviews"} ·{" "}
                {runTotal.toLocaleString()} tokens estimated using the largest
                prompts first.
                {runFits < estimatedRun.length && (
                  <>
                    {" "}
                    Only {runFits} fit in that order. Actual usage and
                    completion order can change the count.
                  </>
                )}
              </p>
            )}
            <ReviewShortfall provider={c.provider} plan={estimatedRun} fits={runFits} daily={dailyBalance} limit={a.runTokenLimit} />
            {!unknownReserves && (
              <FitReviewLimit a={a} fits={runFits} total={estimatedRun.length} />
            )}
            {reserves.length > a.slots && (
              <details>
                <summary>Largest prompts first · {reserves.length} estimates</summary>
                <p>These are the measured estimates before the review count limit.
                  Faster probes can finish first.</p>
                {reserves.map(({ target, reserve }) => (
                  <p key={target.hostname}>
                    {target.hostname} · {reserve.toLocaleString()} tokens
                  </p>
                ))}
              </details>
            )}
            {reviewCandidates.slice(0, a.slots).map((target) => {
              const reserve = plannedReserve(target)
              if (reserve === undefined)
                return (
                  <p key={target.hostname}>
                    {target.hostname} · Pending TESS analysis
                  </p>
                )
              return (
                <p key={target.hostname}>
                  {target.hostname} · {reserve.toLocaleString()} tokens to
                  reserve
                  {reserve > runBalance && " · Exceeds available budget"}
                </p>
              )
            })}
          </div>
        ) : (
          <p role="status">
            No systems in this scan match the AI review filter.
          </p>
        ))}
    </>
  )
  const list =
    mode === "Log"
      ? Object.keys(a.records)
          .reverse()
          .map((key) => stars.find((t) => t.hostname === key)!)
          .filter(Boolean)
      : targets.slice(0, 3)
  return (
    <div className={"survey box " + (mode || expanded ? "expanded" : "")}>
      <div className="bar">
        <small>
          {count} / {stars.length} SYSTEMS
        </small>
        <button onClick={() => open(mode === "Log" ? "" : "Log")}>
          {mode === "Log" ? "Back" : "Log"}
        </button>
        <button onClick={() => open(mode === "AI" ? "" : "AI")}>
          <Sparkles />
          {a.credits
            ? "AI · " + a.credits.toLocaleString() + " tokens"
            : "AI setup"}
        </button>
      </div>
      {a.error && <p role="alert">{a.error}</p>}
      {a.flaggedWindow !== null && (
        <div className="autoScan" role="status">
          <strong>{hostFor(a.flaggedWindow)} · New radio flag</strong>
          <p>
            {a.auto && "Finishing assigned work. No new launches. "}A threshold
            crossing can be interference. Independent checks are needed.
          </p>
          <button
            disabled={!!a.queue.length || !!a.offline}
            onClick={() => show("Inspect/" + a.flaggedWindow)}
          >
            Inspect flagged window #{a.flaggedWindow + 1}
          </button>
        </div>
      )}
      {!!a.alerts.length && (
        <div className="autoScan" role="status">
          <p>
            {hostFor(a.alerts[0])} · {a.alerts.length} new flagged{" "}
            {a.alerts.length === 1 ? "window" : "windows"} available for repeat
            analysis. Interference is possible.
            {!a.auto &&
              " Repeat checks this window’s archived data without AI."}
            {!localOnly && " Results are public."}
          </p>
          {a.wideAlerts.length > 0 && (
            <p>
              {a.wideAlerts.length} of {a.alerts.length}{" "}
              {a.alerts.length === 1 ? "alert" : "alerts"}{" "}
              {a.wideAlerts.length === 1 ? "has" : "have"} a cadence hit with
              no control match within ±100 Hz in other sequences.
              Wider matches remain possible.
            </p>
          )}
          {!a.auto && a.pilotBusy && (
            <p>All three pilot probes are busy. You can still inspect or plan repeats.</p>
          )}
          <div className="alertActions">
            <button onClick={() => show("Inspect/" + a.alerts[0])}>
              Inspect #{a.alerts[0] + 1}
            </button>
            {!a.auto && (
              <button
                disabled={
                  !a.ready || !!a.offline || !!a.queue.length || a.reviewing || a.pilotBusy
                }
                onClick={() => a.repeatWindow(a.alerts[0], "alert")}
              >
                Repeat #{a.alerts[0] + 1}
              </button>
            )}
            {a.alerts.length > 1 && (
              <button onClick={a.nextAlert}>Next flag</button>
            )}
            {!a.auto && (
              <button
                disabled={!a.ready || !!a.offline || !!a.queue.length || a.reviewing}
                onClick={() => a.planAlertRepeats()}
              >
                Plan these alerts
              </button>
            )}
            {!a.auto && a.wideAlerts.length > 0 && a.wideAlerts.length < a.alerts.length && (
              <button
                disabled={!a.ready || !!a.offline || !!a.queue.length || a.reviewing}
                onClick={() => a.planAlertRepeats(true)}
              >
                Plan ±100 Hz subset · {a.wideAlerts.length}
              </button>
            )}
            {!a.auto && (
              <button
                disabled={!a.ready || !!a.offline || !!a.queue.length || a.reviewing}
                onClick={() => {
                  scanType("Verify")
                  a.setCampaign("")
                  a.setRadioFocus(null)
                  a.setRepeatFilter("all")
                  setAutoAI(false)
                  open("")
                  a.dismissAlerts()
                }}
              >
                Select Verify for all campaigns
              </button>
            )}
            <button onClick={a.dismissAlerts}>Dismiss alerts</button>
          </div>
        </div>
      )}
      {!mode && !a.auto && (
        <div className="autoScan">
          <div className="bar">
            <select
              aria-label="Autonomous scan targets"
              disabled={!!a.queue.length}
              value={scanMode}
              onChange={(e) => {
                setAutoAI(false)
                scanType(e.target.value as AutoMode)
              }}
            >
              <option>Planets</option>
              <option value="Team">Team survey</option>
              <option value="Saved">
                Saved planets · {a.savedTargets.length}
              </option>
              <option value="Nearby">Nearby · {a.nearby.length}</option>
              <option value="Matches">Matches · {a.matchTargets.length}</option>
              <option value="TESS">TESS · {a.tessRemaining}</option>
              <option>Radio</option>
              <option value="Verify">
                Verify{scanMode !== "Registry" && " · " + a.checks}
              </option>
              <option value="Registry">Verify registry</option>
              <option value="Watch">Watch flags</option>
              <option value="Priority">Verify + radio</option>
            </select>
            <button
              disabled={
                !!a.queue.length ||
                a.strictUnavailable ||
                (usesRadio(scanMode) && a.radioList && !a.selectedRadio.size) ||
                ((scanMode === "Verify" || scanMode === "Registry") &&
                  !a.checks) ||
                (!a.freeWindows &&
                  (scanMode === "Radio" ||
                    (scanMode === "Priority" && !a.checks))) ||
                (scanMode === "Nearby" && !a.nearby.length) ||
                (scanMode === "Saved" && !a.savedTargets.length) ||
                (scanMode === "Team" && !a.teamTargets.length) ||
                (scanMode === "TESS" && !a.tessRemaining) ||
                (scanMode === "Matches" && !a.matchTargets.length) ||
                (usesRadio(scanMode) && (!a.ready || !!a.offline))
              }
              onClick={() => {
                a.startAuto(scanMode, includeAI, selectedFilter)
                setAutoAI(false)
                document.querySelector(".survey")?.scrollTo(0, 0)
              }}
            >
              Auto scan
            </button>
          </div>
          {usesRadio(scanMode) && a.offline && (
            <button disabled={a.retrying} onClick={a.retryNetwork}>
              {a.retrying ? "Checking research network…" : "Retry research network"}
            </button>
          )}
          {scanMode === "Saved" && (
            <>
              <p>
                {a.savedTargets.length} of {a.savedTotal} saved planet systems
                left. Shift-click a star or bookmark it in the catalog without
                launching a probe.
              </p>
              <button onClick={() => show("Star catalog")}>
                Choose saved targets
              </button>
              {!!a.savedPlanets.length && (
                <>
                  <button
                    onClick={() =>
                      downloadPlan(a.savedPlanets.map((t) => t.hostname))
                    }
                  >
                    Download planet plan
                  </button>
                  <p>
                    Includes all {a.savedPlanets.length} bookmarked planet
                    systems, even completed ones. Only system names and format
                    version are exported. Open in Team survey.
                  </p>
                </>
              )}
            </>
          )}
          {scanMode === "Team" && (
            <>
              <p>
                Open a planet plan or a full catalog run here. Listener checks
                run measurements before loading the targets. Give each pilot the
                same file and team size, then choose distinct parts. The file
                stays in this tab.
              </p>
              <input
                aria-label="Planet survey plan"
                type="file"
                accept=".json"
                style={{ maxWidth: "100%" }}
                disabled={!!a.queue.length}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ""
                  if (file) {
                    setAutoAI(false)
                    void a.loadPlan(file)
                  }
                }}
              />
              {a.planStatus && <p role="status">{a.planStatus}</p>}
              {!!a.plan.length && (
                <>
                  <button onClick={() => downloadPlan(a.plan)}>
                    Download team plan
                  </button>
                  <p>
                    Includes every system in the plan, even completed ones. Only
                    system names and the format version are shared.
                  </p>
                  <label>
                    Team size
                    <select
                      value={a.size}
                      disabled={!!a.queue.length}
                      onChange={(e) => {
                        setAutoAI(false)
                        a.resizeTeam(Number(e.target.value))
                      }}
                    >
                      {a.plan.map((host, i) => (
                        <option key={host} value={i + 1}>
                          {i + 1}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    My part
                    <select
                      value={a.part}
                      disabled={!!a.queue.length}
                      onChange={(e) => {
                        setAutoAI(false)
                        a.setPart(Number(e.target.value))
                      }}
                    >
                      {Array.from({ length: a.size }, (_, i) => (
                        <option key={i} value={i + 1}>
                          {i + 1}
                        </option>
                      ))}
                    </select>
                  </label>
                  <details>
                    <summary>
                      {a.teamTargets.length} left in part {a.part} of {a.size} ·{" "}
                      {a.plan.length} total systems
                    </summary>
                    {a.teamPool.map((t) => (
                      <p key={t.hostname}>
                        {name(t)} ·{" "}
                        {a.records[t.hostname] ? "Screened" : priority(t)}
                      </p>
                    ))}
                  </details>
                  <TeamReports
                    key={JSON.stringify([a.size, a.plan])}
                    plan={a.plan}
                    size={a.size}
                    part={a.part}
                    records={a.records}
                    choose={choose}
                  />
                  <button
                    disabled={!!a.queue.length}
                    onClick={() => void a.loadPlan()}
                  >
                    Close plan
                  </button>
                </>
              )}
            </>
          )}
          {scanMode === "Nearby" && (
            <>
              <label>
                Center
                <select
                  aria-label="Search center"
                  style={{ flex: 1, minWidth: 0 }}
                  disabled={!!a.queue.length}
                  value={a.center?.hostname ?? ""}
                  onChange={(e) => {
                    const target =
                      centers.find((t) => t.hostname === e.target.value) ?? null
                    a.setCenter(target)
                    setAutoAI(false)
                    choose(target)
                  }}
                >
                  <option value="">Sol</option>
                  {centers.map((t) => (
                    <option key={t.hostname} value={t.hostname}>
                      {name(t)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Radius
                <select
                  aria-label="Search radius"
                  style={{ flex: 1 }}
                  disabled={!!a.queue.length}
                  value={a.radius}
                  onChange={(e) => {
                    setAutoAI(false)
                    a.setRadius(Number(e.target.value))
                  }}
                >
                  {radii.map((n) => (
                    <option value={n} key={n}>
                      {n} light-years
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Targets
                <select
                  aria-label="Nearby targets"
                  style={{ flex: 1, minWidth: 0 }}
                  disabled={!!a.queue.length}
                  value={a.nearbyFilter}
                  onChange={(e) => {
                    setAutoAI(false)
                    a.setNearbyFilter(e.target.value as NearbyFilter)
                  }}
                >
                  {Object.entries(nearbyFilters).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Order
                <select
                  aria-label="Nearby scan order"
                  style={{ flex: 1, minWidth: 0 }}
                  disabled={!!a.queue.length || !!a.auto}
                  value={a.nearbyOrder}
                  onChange={(e) => {
                    setAutoAI(false)
                    a.setNearbyOrder(e.target.value as NearbyOrder)
                  }}
                >
                  {Object.entries(nearbyOrders).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
              {a.nearbyFilter !== "all" && (
                <p>
                  Up to 1.8 Earth radii and 0.25–1.75× Earth’s starlight.{" "}
                  {a.nearbyFilter === "published"
                    ? "Requires a published radius."
                    : "Includes estimated radii."}{" "}
                  The chance of life is unknown.
                </p>
              )}
              <p role="status">
                {a.regionSize
                  ? a.screenedNearby +
                    " of " +
                    a.regionSize +
                    (a.nearbyFilter === "all"
                      ? " catalog systems screened. "
                      : " matching systems screened. ") +
                    (a.screenedNearby === a.regionSize
                      ? "Search complete for this selection."
                      : a.nearbyOrder === "sweep"
                        ? "Probes launch outward in 10 ly bands up to your radius. Each band starts with its highest catalog priorities."
                      : a.nearbyOrder === "priority"
                        ? "Matches with published radii come first. This sets follow-up priority. The chance of life is unknown."
                      : a.nearbyOrder === "coverage"
                        ? "Systems with more planets having both radius and starlight values come first. Catalog priority breaks ties."
                        : "Nearest first, including the center if eligible.")
                  : "No eligible planet systems in range."}
              </p>
              {a.nearby.length > 0 && (
                <details>
                  <summary>Compare scan orders</summary>
                  <p>
                    Counts cover planets with radius and starlight values, including estimates.
                    Matches are split by radius source. The chance of life is unknown.
                    A timer, stop goal or competing scan can shorten this plan.
                  </p>
                  {a.orderPreview.map(row => (
                    <button key={row.order} type="button" className="systemPlan"
                      aria-pressed={row.order === a.nearbyOrder}
                      disabled={!!a.queue.length}
                      onClick={() => {
                        if (row.order === a.nearbyOrder) return
                        setAutoAI(false)
                        a.setNearbyOrder(row.order)
                      }}>
                      <strong>{nearbyOrders[row.order]}</strong>
                      <span>{row.complete} {row.complete === 1 ? "planet" : "planets"} across {row.count} {row.count === 1 ? "system" : "systems"}</span>
                      <span>Matches · {row.measured} published · {row.estimated} estimated</span>
                      <span>First · {name(row.first)}</span>
                    </button>
                  ))}
                </details>
              )}
              <details>
                <summary>Compare search radii</summary>
                <p>
                  Unscreened systems from {a.center ? name(a.center) : "Sol"} with the current
                  target filter. Counts include smaller radii. Systems with a published
                  radius match count once, even if they also have estimated matches.
                </p>
                <p role="status">
                  {fitRadius
                    ? `${fitRadius.distance} ly is the smallest available radius that can fill your scan limit of ${a.scanLimit}.`
                    : a.scanLimit
                      ? "Too few eligible systems within 80 ly to fill your scan limit."
                      : "Set a scan limit to find the smallest radius with enough targets."}
                </p>
                {a.radiusPlan.map(row => (
                  <button key={row.distance} className="systemPlan"
                    aria-pressed={row.distance === a.radius}
                    disabled={!!a.queue.length || row.distance === a.radius}
                    onClick={() => {
                      setAutoAI(false)
                      a.setRadius(row.distance)
                    }}>
                    {row.distance} ly · {row.remaining} left{row.distance === a.radius && " · Selected"}
                    <span>{row.measured} published · {row.estimated} estimated</span>
                  </button>
                ))}
              </details>
              {a.regionSize > 0 && (
                <button
                  disabled={!!a.queue.length}
                  onClick={() => {
                    setAutoAI(false)
                    a.planSelection("Nearby")
                  }}
                >
                  {a.plan.length ? "Replace team plan" : "Create team plan"} ·{" "}
                  {a.regionSize} {a.regionSize === 1 ? "system" : "systems"}
                </button>
              )}
              {a.nextOutside && a.widerRadius ? (
                <>
                  <p>
                    Next unscreened system · {name(a.nextOutside.target)} ·{" "}
                    {a.nextOutside.distance.toFixed(1)} ly from{" "}
                    {a.center ? name(a.center) : "Sol"}
                  </p>
                  <button
                    onClick={() => {
                      setAutoAI(false)
                      a.setRadius(a.widerRadius!)
                    }}
                  >
                    Expand to {a.widerRadius} ly
                  </button>
                </>
              ) : (
                !a.queue.length &&
                !a.nearby.length && (
                  <p>
                    No more eligible systems within 80 ly. Change the center or
                    target filter.
                  </p>
                )
              )}
            </>
          )}
          {scanMode === "TESS" && (
            <label>
              <input type="checkbox" checked={a.tessLayer}
                onChange={e => a.setTessLayer(e.target.checked)} />
              Show TESS coverage on map
            </label>
          )}
          {scanMode === "Matches" && (
            <>
              <label>
                <input type="checkbox" checked={a.matchLayer}
                  onChange={e => a.setMatchLayer(e.target.checked)} />
                Show planet matches on map
              </label>
              {a.matchLayer && (
                <p>
                  Solid diamonds mark published radii ({a.publishedTotal}).
                  Dashed diamonds mark estimates only ({a.estimatedTotal}).
                  This layer includes screened systems and leaves scan filters unchanged.
                </p>
              )}
              <label>
                <input
                  type="checkbox"
                  disabled={!!a.queue.length}
                  checked={a.includeEstimates}
                  onChange={(e) => {
                    setAutoAI(false)
                    a.setIncludeEstimates(e.target.checked)
                  }}
                />
                Include estimated radii
              </label>
              <label>
                Scan radius cutoff
                <select aria-label="Maximum planet radius for scans"
                  value={a.matchRadius} disabled={!!a.queue.length}
                  onChange={e => {
                    setAutoAI(false)
                    a.setMatchRadius(Number(e.target.value))
                  }}>
                  {radiusCuts.map(r => <option key={r} value={r}>{r} × Earth</option>)}
                </select>
              </label>
              <label>
                Scan starlight
                <select aria-label="Starlight for scans"
                  value={a.matchBand} disabled={!!a.queue.length}
                  onChange={e => {
                    setAutoAI(false)
                    a.setMatchBand(Number(e.target.value))
                  }}>
                  {fluxCuts.map(([lo, hi], i) =>
                    <option key={i} value={i}>{lo}–{hi} × Earth</option>)}
                </select>
              </label>
              <p role="status">
                {a.qualifyingPlanets.length} qualifying {a.qualifyingPlanets.length === 1 ? "planet" : "planets"}
                {" · "}{a.matchTargets.length} of {a.matchPoolSize}{" "}
                {a.matchPoolSize === 1 ? "system" : "systems"} left.
                {" "}These limits select stars. Reports still screen every planet
                at each star with the original catalog criteria.
              </p>
              {a.qualifyingPlanets.length > 0 && (
                <details>
                  <summary>Inspect qualifying planets</summary>
                  <p>Select a planet to center its star without launching. Each system needs one screen.</p>
                  {a.qualifyingPlanets.map(p => (
                    <button key={p.planet} className="systemPlan" onClick={() => choose(p.target)}>
                      {p.planet} · {a.records[p.target.hostname] ? "Screened" :
                        a.queue.includes(p.target) ? "In flight" : ly(p.target) + " ly"}
                      <span>
                        {p.estimated ? "Estimated" : "Published"} radius · {p.radiusEarth} × Earth
                        {" · "}Starlight {p.fluxEarth} × Earth
                      </span>
                    </button>
                  ))}
                </details>
              )}
              <button
                disabled={!!a.queue.length || !a.matchPoolSize}
                onClick={() => {
                  setAutoAI(false)
                  a.planSelection("Matches")
                }}
              >
                {a.plan.length ? "Replace team plan" : "Create team plan"} ·{" "}
                {a.matchPoolSize} {a.matchPoolSize === 1 ? "system" : "systems"}
              </button>
              <p>Team plans include previously screened matches so assignments stay consistent across pilots.</p>
            </>
          )}
          {scanMode === "Registry" && (
            <>
              <label>
                Registry or fleet logs
                <input
                  type="file"
                  aria-label="Registry for automatic repeats"
                  multiple
                  accept=".json,.jsonl,application/json"
                  style={{ minWidth: 0, flex: 1 }}
                  disabled={!!a.queue.length}
                  onChange={(e) => {
                    setAutoAI(false)
                    void a.loadRegistry(Array.from(e.target.files ?? []))
                    e.target.value = ""
                  }}
                />
              </label>
              <p role="status">
                {a.registryStatus ||
                  (a.registryConflict
                    ? "Registry differs from network history. Check the release and measurements."
                    : a.shortlist
                      ? a.shortlist.size +
                        (a.shortlist.size === 1 ? " flag" : " flags") +
                        (a.registrySource
                          ? " from " + a.registrySource + " · "
                          : " in file · ") +
                        a.checks +
                        " eligible with current filters."
                      : "Choose a radio registry, a fleet summary or several .jsonl worker logs. Files stay in this tab.")}
              </p>
              {a.combinedFleet && (
                <>
                  <p>
                    {a.combinedFleet.uniqueWindows} distinct windows ·{" "}
                    {a.combinedFleet.repeatedWindows} with logged repeats.
                    {" "}Counts cover only the selected logs.
                  </p>
                  {a.fleetIssues.length ? (
                    <details>
                      <summary>Windows to check · {a.fleetIssues.length}</summary>
                      {a.fleetIssues.map(row => (
                        <p key={row.window}>{row.host} · #{row.window} · {row.reason}</p>
                      ))}
                      <p>The download summarizes the original logs. It excludes these network checks.</p>
                    </details>
                  ) : a.combinedFleet.uniqueWindows > 0 && (
                    <p>All logged hit counts and pass types matched network history at import. Anonymous logs cannot verify individual credit.</p>
                  )}
                  {!!(a.combinedFleet.streams.failed + a.combinedFleet.streams.cancelled +
                      a.combinedFleet.streams.incomplete) && (
                    <p role="alert">Some runs failed, stopped early or have no final report. Check network history for missing results.</p>
                  )}
                  {!!a.fleetReceipts?.length && (
                    <FleetReplay key={a.fleetImport} receipts={a.fleetReceipts} />
                  )}
                  <button onClick={() => downloadJSON(a.combinedFleet, "listener-fleet-summary.json")}>
                    Download fleet summary
                  </button>
                </>
              )}
              {(a.shortlist || a.combinedFleet) && (
                <button
                  disabled={!!a.queue.length}
                  onClick={() => {
                    setAutoAI(false)
                    void a.loadRegistry()
                  }}
                >
                  Clear registry selection
                </button>
              )}
            </>
          )}
          {usesRadio(scanMode) && (
            <label>
              Campaign
              <select
                aria-label="Radio campaign"
                style={{ flex: 1 }}
                disabled={!!a.queue.length}
                value={a.campaign}
                onChange={(e) => {
                  setAutoAI(false)
                  a.setCampaign(e.target.value)
                  if (a.radioFocus) choose(null)
                }}
              >
                <option value="">All radio data</option>
                {campaigns.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.method} · {c.end - c.start} windows
                  </option>
                ))}
              </select>
            </label>
          )}
          {usesRadio(scanMode) && (
            <>
              <label>
                Radio system
                <select
                  aria-label="Radio system"
                  style={{ flex: 1, minWidth: 0 }}
                  disabled={!!a.queue.length}
                  value={a.radioList ? "@" + a.radioList : a.radioFocus?.hostname ?? ""}
                  onChange={(e) => focusSystem(e.target.value)}
                >
                  <option value="">All campaign systems</option>
                  <option value="@saved">Bookmarked systems · {a.savedRadio.size}</option>
                  <option value="@file">Radio targets file</option>
                  {centers
                    .filter((t) => a.allCampaignHosts.has(t.hostname))
                    .map((t) => (
                      <option key={t.hostname} value={t.hostname}>
                        {name(t)}
                      </option>
                    ))}
                </select>
              </label>
              {a.radioList === "file" && (
                <>
                  <p>Open a shared radio targets file. Only listed stars in this campaign
                    qualify. Your bookmarks and Log stay unchanged.</p>
                  <input type="file" aria-label="Radio targets file" accept=".json"
                    style={{ maxWidth: "100%" }} disabled={!!a.queue.length}
                    onChange={event => {
                      const file = event.target.files?.[0]
                      event.target.value = ""
                      if (file) {
                        setAutoAI(false)
                        void a.loadRadioTargets(file)
                      }
                    }} />
                  <p role="status">{a.fileMessage || (a.fileCount
                    ? a.selectedRadio.size + " of " + a.fileCount + " in this campaign" +
                      (a.selectedRadio.size ? " · " + [...a.selectedRadio].join(", ") : ". Change campaign or file.")
                    : "Choose a file before starting. Loading a preset clears the file.")}</p>
                </>
              )}
              {a.radioList === "saved" && (
                <>
                  <p>
                    {a.savedRadio.size
                      ? "Bookmarked in this campaign · " + [...a.savedRadio].join(", ")
                      : "Bookmark radio stars in this campaign to start."}
                    {" "}The list stays fixed during a run.
                  </p>
                  <button onClick={() => show("Star catalog")}>Choose radio bookmarks</button>
                  {a.savedRadio.size > 0 && (
                    <details>
                      <summary>Send targets to a CPU worker</summary>
                      <p>
                        This file lists bookmarked radio stars in this campaign.
                        It excludes pilot details, AI settings, scan limits and repeat filters.
                        Set TARGET_PLAN to the file path and preview with node worker.mjs --plan.
                      </p>
                      <button onClick={() => downloadJSON(
                        radioPlan(a.savedRadio), "listener-radio-targets.json",
                      )}>Download radio targets</button>
                    </details>
                  )}
                </>
              )}
              {a.radioFocus && focusedRadio && a.ready && !a.offline && (
                <p>
                  Only {name(a.radioFocus)} · {focusedRadio.free} unassigned{" "}
                  {focusedRadio.free === 1 ? "window" : "windows"} ·{" "}
                  {focusedChecks} eligible{" "}
                  {focusedChecks === 1 ? "check" : "checks"}.
                </p>
              )}
              {a.ready && !a.offline && !a.queue.length && (
                <div aria-label="Radio launch preview" role="group">
                  {!a.radioFocus &&
                    (scanMode === "Radio" || scanMode === "Priority") && (
                      <p>
                        {a.freeWindows} unassigned{" "}
                        {a.freeWindows === 1 ? "window" : "windows"}
                        {scanMode === "Priority" &&
                          " · " + a.checks + " eligible repeat checks"}
                      </p>
                    )}
                  {a.firstWave.length ? (
                    <details>
                      <summary>First launches · {a.firstWave.length}</summary>
                      {a.firstWave.map(({ target, verify, repeatId }, i) => (
                        <p key={i}>
                          {i + 1}. {name(target)} ·{" "}
                          {verify ? "Repeat check" : "First pass"}
                          {repeatId !== undefined && " #" + (repeatId + 1)}
                        </p>
                      ))}
                      <p>Availability can change. No windows reserved yet.</p>
                    </details>
                  ) : a.pilotBusy ? (
                    <p>All three pilot slots are busy. New probes will wait.</p>
                  ) : scanMode === "Watch" ? (
                    <p>Watching will wait for a matching flag.</p>
                  ) : (
                    <p>No available launches in this selection.</p>
                  )}
                  {systemChoices.length > 0 && (
                    <details>
                      <summary>
                        Compare systems · {systemChoices.length}
                      </summary>
                      <p>
                        Select a system to center the map and narrow the scan.
                        Counts reflect current filters before the scan limit.
                      </p>
                      {systemChoices.map((r) => (
                        <button
                          className="systemPlan"
                          key={r.host}
                          onClick={() => focusSystem(r.host)}
                        >
                          <b>
                            {r.host} · {r.measured}/{r.windows} measured
                          </b>
                          <span>
                            {r.firstPasses} first{" "}
                            {r.firstPasses === 1 ? "pass" : "passes"} ·{" "}
                            {r.repeatChecks} repeat{" "}
                            {r.repeatChecks === 1 ? "check" : "checks"}
                          </span>
                          <span>
                            {r.flagged} flagged · {r.repeated} repeated ·{" "}
                            {r.activeFirstPasses + r.activeRepeatProbes} active{" "}
                            {r.activeFirstPasses + r.activeRepeatProbes === 1
                              ? "probe"
                              : "probes"}
                          </span>
                        </button>
                      ))}
                    </details>
                  )}
                </div>
              )}
            </>
          )}
          {usesRepeats(scanMode) && (
            <>
              <label>
                Repeat checks
                <select
                  aria-label="Repeat checks"
                  style={{ flex: 1, minWidth: 0 }}
                  disabled={!!a.queue.length}
                  value={a.repeatFilter}
                  onChange={(e) => {
                    setAutoAI(false)
                    a.setRepeatFilter(e.target.value as RepeatFilter)
                  }}
                >
                  {Object.entries(repeatFilters).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  disabled={!!a.queue.length || (!a.firstRepeatOnly && !a.supportsFirstRepeat)}
                  checked={a.firstRepeatOnly}
                  onChange={(e) => {
                    setAutoAI(false)
                    a.setFirstRepeatOnly(e.target.checked)
                  }}
                />
                First repeats only
              </label>
              {a.ready && !a.supportsFirstRepeat ? (
                <p role="status">
                  This network does not support exclusive first repeats.
                  {a.firstRepeatOnly && " Auto scan is off. Uncheck to allow ordinary repeats."}
                </p>
              ) : a.firstRepeatOnly && (
                <p>
                  Skip flags with an active or completed repeat. The server
                  checks again when each probe requests a window.
                  {scanMode === "Priority" && " Free probes still make first passes."}
                </p>
              )}
              {(a.repeatFilter === "all" || a.repeatFilter === "unmatched" || a.controlPriority) && (
                <>
                  <label>
                    <input type="checkbox" checked={a.controlPriority} disabled={!!a.queue.length}
                      onChange={e => {
                        setAutoAI(false)
                        a.setControlPriority(e.target.checked)
                      }} />
                    Prioritize flags without close matches
                  </label>
                  {a.controlPriority && (
                    <p>
                      Start with cadence hits lacking control matches within ±100 Hz,
                      then other flags without close matches. All eligible flags stay
                      in the queue. Interference remains possible.
                    </p>
                  )}
                </>
              )}
              {scanMode === "Watch" && (
                <>
                  {a.watchTeams.length > 0 && (
                    <label>
                      First-pass team
                      <select aria-label="First-pass team" value={a.watchTeam}
                        disabled={!!a.queue.length}
                        style={{ flex: 1, minWidth: 0 }}
                        onChange={e => {
                          setAutoAI(false)
                          a.setWatchTeam(e.target.value)
                        }}>
                        <option value="">All flags</option>
                        {a.watchTeams.map(code => <option key={code}>{code}</option>)}
                      </select>
                    </label>
                  )}
                  {a.watchTeam && <p>Only flags first measured by {a.watchTeam}. Your team stays unchanged.</p>}
                  <label>
                    <input
                      type="checkbox"
                      disabled={!!a.queue.length}
                      checked={a.newFlagsOnly}
                      onChange={(e) => {
                        setAutoAI(false)
                        a.setNewFlagsOnly(e.target.checked)
                      }}
                    />
                    New flags only
                  </label>
                  {a.newFlagsOnly && (
                    <p>
                      Skip all windows already measured in the latest network
                      update when you start. Wait for new flags to arrive.
                    </p>
                  )}
                </>
              )}
              {a.checks > 0 && a.ready && !a.offline && <EligibleWindows actions={a} />}
              {a.repeatFilter !== "all" && (
                <p>
                  {a.checks} eligible for repeat.{" "}
                  {a.repeatFilter === "no-control-100"
                    ? widerCheck
                    : "Compares HIP peaks with earlier HIP 28267 pointings and cadence hits with other controls within ±10 Hz. Interference remains possible."}{" "}
                  {scanMode === "Priority" &&
                    "The repeat filter does not affect first passes."}
                </p>
              )}
            </>
          )}
          {!usesRadio(scanMode) && scanMode !== "TESS" && (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={a.rapid}
                  disabled={!!a.queue.length}
                  onChange={(e) => {
                    setAutoAI(false)
                    a.setRapid(e.target.checked)
                  }}
                />
                Rapid catalog scans
              </label>
              {a.rapid && (
                <p>
                  Shorter probe flights, same catalog checks. If enabled, AI
                  reviews may use your allocation sooner.
                </p>
              )}
              <label title="Already assigned probes finish their scans.">
                <input
                  type="checkbox"
                  checked={a.stopOnPublished}
                  disabled={!!a.queue.length}
                  onChange={(e) => {
                    setAutoAI(false)
                    a.setStopOnPublished(e.target.checked)
                    if (!e.target.checked) a.setMatchGoal(1)
                  }}
                />
                {a.matchGoal === 1
                  ? "Stop on first match with a published radius"
                  : "Stop at the published radius match goal"}
              </label>
              {a.stopOnPublished && (
                <>
                  <label>
                    Matching systems to find
                    <select
                      disabled={!!a.queue.length}
                      value={a.matchGoal}
                      onChange={(e) => {
                        setAutoAI(false)
                        a.setMatchGoal(Number(e.target.value))
                      }}
                    >
                      {matchGoals.map(n => <option key={n}>{n}</option>)}
                    </select>
                  </label>
                  <p>
                    Each system counts once. Estimated radii alone do not count.
                    Assigned probes finish even after the goal is reached.
                    {goalTargets.length < a.matchGoal &&
                      " Goal exceeds the remaining published matches in this selection (" +
                      goalTargets.length + ")."}
                    {a.scanLimit > 0 && a.scanLimit < a.matchGoal &&
                      " Your scan limit is lower than this goal."}
                  </p>
                  {goalPosition > 0 && (
                    <p>
                      In the current order, system {goalPosition} would reach the goal.
                      {fitGoal && (
                        <button disabled={!!a.queue.length} onClick={() => {
                          setAutoAI(false)
                          a.setScanLimit(fitGoal)
                        }}>Raise scan limit to {fitGoal}</button>
                      )}
                    </p>
                  )}
                </>
              )}
            </>
          )}
          {(scanMode === "Radio" || scanMode === "Priority") && (
            <label>
              <input
                type="checkbox"
                checked={a.stopOnFlag}
                disabled={!!a.queue.length}
                onChange={(e) => {
                  a.setStopOnFlag(e.target.checked)
                  if (!e.target.checked) {
                    a.setRequireUnmatched(false)
                    a.setWideStop(false)
                  }
                }}
              />
              Stop on first new radio flag
            </label>
          )}
          {(scanMode === "Radio" || scanMode === "Priority") &&
            a.stopOnFlag && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={a.requireUnmatched}
                    disabled={!!a.queue.length}
                    onChange={(e) => {
                      a.setRequireUnmatched(e.target.checked)
                      if (!e.target.checked) a.setWideStop(false)
                    }}
                  />
                  Only stop on flags without close matches
                </label>
                {a.requireUnmatched && (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={a.wideStop}
                        disabled={!!a.queue.length}
                        onChange={(e) => a.setWideStop(e.target.checked)}
                      />
                      Only stop on cadence hits clear within ±100 Hz
                    </label>
                    <p>
                      {a.wideStop
                        ? widerCheck + " HIP windows cannot stop this run."
                        : "Continue past missing comparisons and HIP peaks seen in either HIP 28267 pointing. For cadence, stop when at least one hit has no other control within ±10 Hz."}{" "}
                      All flags are recorded. AI review settings are separate.
                    </p>
                  </>
                )}
              </>
            )}
          <label>
            Scan limit
            <select
              aria-label="Scan limit"
              style={{ flex: 1 }}
              disabled={!!a.queue.length}
              value={a.scanLimit}
              onChange={(e) => a.setScanLimit(Number(e.target.value))}
            >
              <option value={0}>All available</option>
              {scanLimits.slice(1).map((n) => (
                <option value={n} key={n}>
                  {n}{" "}
                  {usesRadio(scanMode)
                    ? n === 1
                      ? "window"
                      : "windows"
                    : n === 1
                      ? "system"
                      : "systems"}
                </option>
              ))}
            </select>
          </label>
          {forecast && (
            <details>
              <summary>Catalog forecast · {forecast.count} {forecast.count === 1 ? "system" : "systems"}</summary>
              <p>
                {forecast.complete} screenable · {forecast.missing} incomplete planets
                <br />
                Matching planets by radius · {forecast.measured} published · {forecast.estimated} estimated
              </p>
              <p>
                Based on the current scan limit. Time limits, match goals or work in other tabs can shorten the run.
                Catalog matches alone cannot establish the presence of life.
              </p>
              <button onClick={() => downloadPlan(a.plannedCatalog.map(t => t.hostname))}>
                Download forecast targets
              </button>
              <p>Shares only system names and the plan version. Team survey uses catalog priority order.</p>
              <button onClick={() => a.keepForecast(a.plannedCatalog)}>
                {a.kept?.length ? "Replace saved forecast" : "Keep forecast through reload"}
              </button>
              <p>Stores only the target list and format version in this tab. No automatic restart.</p>
            </details>
          )}
          <label>
            Time limit
            <select
              aria-label="Time limit"
              style={{ flex: 1 }}
              disabled={!!a.queue.length}
              value={a.minutes}
              onChange={(e) => a.setMinutes(Number(e.target.value))}
            >
              {scanMinutes
                .filter((m) => m || scanMode !== "Watch")
                .map((m) => (
                  <option key={m} value={m}>
                    {m ? m + (m === 1 ? " minute" : " minutes") : "No timer"}
                  </option>
                ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={a.stopWhenHidden}
              onChange={(e) => a.setStopWhenHidden(e.target.checked)}
            />
            Stop auto and AI when tab is hidden
          </label>
          <ScanPreset
            a={a}
            onLoad={(target) => {
              setAutoAI(false)
              choose(target)
            }}
          />
          {a.credits > 0 && (
            <label>
              <input
                type="checkbox"
                checked={includeAI}
                onChange={(e) => setAutoAI(e.target.checked)}
              />
              Include enabled AI reviews
            </label>
          )}
          {a.credits > 0 && includeAI && <>{reviewCutoff}{reviewPlan}</>}
          {a.outcome && reviewSummary}
          <p>
            {a.outcome && a.outcome + " · " + a.scanned + " scanned. "}
            {scanMode === "Team"
              ? "Only your assigned systems are screened. Results stay in Log. No shared claims or points."
              : scanMode === "Saved"
                ? "Screens your saved planet systems in priority order. Skips radio targets and completed screens. Bookmark edits apply to the next run."
                : scanMode === "Watch"
                  ? "Checks other pilots’ flagged radio windows as they become available. Keep this tab visible. No first passes."
                  : scanMode === "Nearby"
                    ? "Screens planets within " +
                      region +
                      ". Probes launch from Sol."
                    : scanMode === "Matches"
                      ? "Only unvisited systems meeting both limits on the same planet. The chance of life is unknown."
                      : scanMode === "TESS"
                        ? "Checks three TESS sectors for each system missing a transit measurement. Earlier catalog reports stay in Log."
                        : scanMode === "Planets"
                          ? "Screens unvisited catalog targets in priority order."
                          : scanMode === "Registry"
                            ? "Only repeats eligible flags in this file. Checks each measurement before submission. No first passes."
                            : scanMode === "Verify"
                              ? "Repeats other pilots’ flagged windows. Checks the calculation only."
                              : scanMode === "Priority"
                                ? "Checks flagged windows first. Free probes scan new radio windows between checks."
                                : "Claims unsearched radio windows."}{" "}
            {usesRadio(scanMode) &&
              (a.offline
                ? "Network unavailable. "
                : localOnly
                  ? "Local network only. "
                  : "Results are public. ")}
            {a.minutes
              ? "When time runs out, probes finish assigned work and automatic AI reviews stop."
              : a.scanLimit
                ? "Stops at the limit or when work runs out."
                : "Runs until stopped or complete."}
          </p>
        </div>
      )}
      {a.auto && (
        <div className="autoScan">
          <div className="bar">
            <strong>
              Auto · {a.auto === "Priority" ? "Verify + radio" : a.auto} ·{" "}
              {a.scanned}
              {a.scanLimit > 0 && " / " + a.scanLimit}
              {a.rapid && !usesRadio(a.auto) && a.auto !== "TESS" && " · Rapid"}
              {usesRadio(a.auto) && a.campaign && " · " + a.campaign}
              {usesRadio(a.auto) && a.radioFocus && " · " + name(a.radioFocus)}
              {usesRadio(a.auto) && a.radioList &&
                (a.radioList === "file" ? " · Radio targets · " : " · Bookmarked at launch · ") +
                [...a.campaignHosts].join(", ")}
            </strong>
          </div>
          <div className="bar">
            <button onClick={a.togglePause}>
              {a.paused
                ? "Resume auto"
                : a.credits
                  ? "Pause auto + stop AI"
                  : "Pause auto"}
            </button>
            <button onClick={a.stopAuto}>Stop auto</button>
          </div>
          {a.paused && (
            <p role="status">
              Auto paused. Assigned probes finish. Resume continues without AI.
              {!!a.endTime && " The timer keeps running."}
            </p>
          )}
          {reviewSummary}
          {a.autoAIEnabled && reviewCutoff}
          {!usesRadio(a.auto) && a.auto !== "TESS" && (
            <RunCoverage systems={a.runScreens} plan={a.launchCoverage} />
          )}
          {a.stopOnPublished && !usesRadio(a.auto) && a.auto !== "TESS" && (
            <p role="status">
              Published radius matches · {a.publishedCount} of {a.matchGoal} systems
            </p>
          )}
          {usesRepeats(a.auto) && a.firstRepeatOnly && <p>First repeats only</p>}
          {usesRepeats(a.auto) && a.controlPriority && <p>Control comparisons prioritized</p>}
          {a.auto === "Watch" && a.watchTeam && <p>Watching first passes by {a.watchTeam}</p>}
          {usesRepeats(a.auto) &&
            a.repeatFilter !== "all" && (
              <p>Repeat checks · {repeatFilters[a.repeatFilter]}</p>
            )}
          {a.auto === "Team" && (
            <p>
              Part {a.part} of {a.size} · {a.teamPool.length} systems assigned
            </p>
          )}
          {a.auto === "Saved" && (
            <p>
              Saved planet systems only. Bookmark edits apply to the next run.
            </p>
          )}
          {a.auto === "Nearby" && (
            <p>
              {nearbyFilters[a.nearbyFilter]} within {region} ·{" "}
              {nearbyOrders[a.nearbyOrder]} ·{" "}
              {a.screenedNearby} of {a.regionSize} systems screened.
            </p>
          )}
          {a.autoAIEnabled && (
            <button onClick={a.stopAI}>Stop AI and keep scanning</button>
          )}
          {!!a.endTime && (
            <p>
              Launches end by {new Date(a.endTime).toLocaleTimeString()} local
              time.
            </p>
          )}
          <p>
            {[...new Set(a.queue)]
              .map((t) => {
                const n = a.queue.filter((q) => q === t).length
                return name(t) + (n > 1 ? " × " + n : "")
              })
              .join(" · ") ||
              (a.paused
                ? ""
                : usesRadio(a.auto) && a.pilotBusy
                  ? "All three pilot probes are busy. Waiting for a free slot on the next network check."
                  : a.auto === "Watch"
                    ? a.newFlagsOnly
                      ? "Watching for new flags · checks about every 18 seconds while visible."
                      : "Watching for eligible flags · checks about every 18 seconds while visible."
                    : "Finding targets…")}
          </p>
        </div>
      )}
      {!mode && <RadioResults actions={a} show={show} />}
      {!mode && !a.auto && !a.queue.length && a.runTransits.length > 0 && (
        <TransitResults reports={a.runTransits} choose={choose} />
      )}
      {!mode && a.runMatches.length > 0 && (
        <div className="autoScan">
          <strong>
            This run · {a.runMatches.length} matching{" "}
            {a.runMatches.length === 1 ? "system" : "systems"}
          </strong>
          <p>
            {a.publishedStop && a.auto && "Finishing assigned probes. "}
            Size and starlight screen only. Published radii rank first.
          </p>
          <select
            style={{ width: "100%", margin: "6px 0" }}
            aria-label="Inspect a match from this run"
            value={s && a.runMatches.includes(s) ? s.hostname : ""}
            onChange={(e) =>
              choose(
                a.runMatches.find((t) => t.hostname === e.target.value) ?? null,
              )
            }
          >
            <option value="">Inspect a system</option>
            {a.runMatches.map((t) => (
              <option key={t.hostname} value={t.hostname}>
                {t.hostname} ·{" "}
                {published.has(t) ? "Published" : "Estimated only"}
              </option>
            ))}
          </select>
          {!a.auto && !a.queue.length && (
            <button onClick={() => downloadMatches(a.runMatches)}>
              Download this run’s matches
            </button>
          )}
        </div>
      )}
      {!mode && !a.auto && !a.queue.length && a.runScreens.length > 0 && (
        <CatalogResults systems={a.runScreens} choose={choose} plan={a.launchCoverage} />
      )}
      {!mode && a.unfinished.length > 0 && (
        <details className="autoScan">
          <summary>Unfinished forecast targets · {a.unfinished.length}</summary>
          <p>
            These systems were in the last launch forecast and still have no screen in your Log.
            Save them before your next run or reload. The file contains only system names and the plan version.
          </p>
          <button onClick={() => downloadPlan(a.unfinished.map(t => t.hostname))}>
            Download unfinished targets
          </button>
          <button onClick={() => a.keepForecast(a.unfinished)}>
            {a.kept?.length ? "Replace saved forecast with unfinished targets" : "Keep unfinished targets through reload"}
          </button>
          <button onClick={() => {
            setAutoAI(false)
            a.planSelection("Unfinished")
          }}>
            {a.plan.length ? "Replace team plan with unfinished targets" : "Plan unfinished targets"}
          </button>
          <p>Team survey uses catalog priority order. Check your current limits and stop goal before starting.</p>
        </details>
      )}
      {a.forecastError && <p role="alert">{a.forecastError}</p>}
      {!a.auto && !a.queue.length && (a.kept === null || a.kept.length > 0) && (
        <details className="autoScan">
          <summary>{a.kept ? `Saved forecast · ${a.keptRemaining.length} of ${a.kept.length} left`
            : "Saved forecast unavailable"}</summary>
          {a.kept === null ? (
            <p>Check tab storage or replace the selection with a forecast from this release.</p>
          ) : a.keptRemaining.length ? (
            <>
              <p>Skips systems in your Log. Team survey uses catalog priority order and your current scan settings.</p>
              <button onClick={() => {
                setAutoAI(false)
                a.planSelection("Kept")
              }}>
                {a.plan.length ? "Replace team plan with saved targets" : "Plan remaining saved targets"}
              </button>
              <button onClick={() => downloadPlan(a.keptRemaining)}>Download remaining saved targets</button>
            </>
          ) : <p>Every saved system has a screen in your Log.</p>}
          <button onClick={() => a.keepForecast([])}>Forget saved forecast</button>
        </details>
      )}
      {a.manualRadioWaiting && a.pilotBusy && (
        <p role="status">
          Radio targets queued. Waiting for a free pilot slot. Clear next cancels waiting targets.
        </p>
      )}
      {!a.auto && a.queue.length > 0 && (
        <div className="sending">
          <span>
            {a.reviewing ? "AI review" : a.active + " active"} ·{" "}
            {a.queue.length - a.active} waiting
          </span>
          <button onClick={a.reviewing ? a.stopAI : a.clear}>
            {a.reviewing ? "Stop AI" : "Clear next"}
          </button>
        </div>
      )}
      {mode === "AI" ? (
        <>
          <h2>AI discovery</h2>
          <ProviderBudgets stop={a.stopAI} />
          {a.returnedTarget && !a.auto && (
            <>
              <p role="status">
                Selected before sign-in · {a.returnedTarget.host} ·{" "}
                {savedTitles[a.returnedTarget.kind]}.{" "}
                {!nextSaved && "No pending review for this target."}
              </p>
              <button
                disabled={a.reviewing}
                onClick={() => {
                  a.setReturnedTarget(undefined)
                  changeBatch(1)
                }}
              >
                Show all review targets
              </button>
            </>
          )}
          {!a.auto &&
            !a.credits &&
            !a.reviewing &&
            !a.returnedHosts && !a.returnedTarget && !a.teamReview &&
            a.radioScope === "all" &&
            (a.bookmarkReview || (!a.runReview && a.savedPlanets.length > 0)) && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={!!a.bookmarkReview}
                    onChange={(e) => {
                      a.setBookmarkReview(e.target.checked
                        ? new Set(a.savedPlanets.map(t => t.hostname))
                        : undefined)
                      a.setRunReview(e.target.checked)
                      chooseHost("")
                      chooseSaved("published")
                      changeBatch(1)
                    }}
                  />
                  Only bookmarked planet matches
                </label>
                {a.bookmarkReview && (
                  <p role="status">
                    {a.reviewMatches.length} unreviewed catalog {a.reviewMatches.length === 1 ? "match" : "matches"} in your bookmark selection.
                    {" "}Toggle off and on to include bookmark edits.
                    {loopback && " This tab keeps the selected names for up to 10 minutes during ChatGPT sign-in."}
                    {" "}Reloading or starting a new run clears this selection.
                  </p>
                )}
              </>
            )}
          {!a.auto &&
            !a.credits &&
            !a.reviewing &&
            !a.bookmarkReview &&
            (a.returnedHosts || a.runMatches.length > 0) && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={a.runReview}
                    onChange={(e) => {
                      a.setRunReview(e.target.checked)
                      chooseHost("")
                      chooseSaved("published")
                      changeBatch(1)
                    }}
                  />
                  {a.returnedHosts
                    ? "Only planet matches from before sign-in"
                    : "Only planet matches from this run"}
                </label>
                {a.runReview && (
                  <p role="status">
                    {a.reviewMatches.length} unreviewed catalog {a.reviewMatches.length === 1 ? "match" : "matches"}{" "}
                    {a.returnedHosts ? "from before sign-in" : "in this run"}.
                    {loopback &&
                      " This tab keeps the target names for up to 10 minutes during ChatGPT sign-in."}{" "}
                    Reloading or starting a new run clears this selection.
                  </p>
                )}
              </>
            )}
          {a.batchStatus && <p role="status">{a.batchStatus}</p>}
          {c.provider === "ChatGPT" && authError && (
            <>
              <p role="alert">{recovery === "status" && modelWait || authError}</p>
              {recovery === "status" && loopback && (
                <button
                  disabled={loading || !!modelWait}
                  onClick={() => reloadModels((n) => n + 1)}
                >
                  Retry connection
                </button>
              )}
            </>
          )}
          {c.provider === "ChatGPT" && loopback && !loading && !a.auto &&
            !a.queue.length && !a.credits && !a.reviewing && !a.returnedTarget &&
            !a.runReview && a.radioScope !== "returned" && (
              <FollowUpImport records={a.records} replace={!!a.plan.length}
                apply={hosts => {
                  setAutoAI(false)
                  chooseHost("")
                  chooseRadio(undefined)
                  chooseSaved("published")
                  changeBatch(1)
                  a.planSelection("Follow-up", hosts)
                  open("")
                  document.querySelector(".survey")?.scrollTo(0, 0)
                }} />
            )}
          {c.provider === "ChatGPT" && loopback && canKeepRadio && !models.length && (
            <>
              <label>
                <input type="checkbox" disabled={loading} checked={keepRadio}
                  onChange={(e) => setKeepRadio(e.target.checked)} />
                Keep radio targets during sign-in
              </label>
              {keepRadio && (
                <p>
                  This tab keeps all {a.fileCount} system names from your file,
                  including other campaigns, for a successful return within 10 minutes.
                  Scans and AI reviews stay off.
                </p>
              )}
            </>
          )}
          {c.provider === "ChatGPT" && loopback && canKeepTeam && !models.length && (
            <>
              <label>
                <input type="checkbox" disabled={loading} checked={keepTeam}
                  onChange={(e) => setKeepTeam(e.target.checked)} />
                Keep team assignment during sign-in
              </label>
              {keepTeam && (
                <p>
                  This tab keeps all {a.plan.length} system names, part {a.part} of {a.size}
                  {" "}and scan settings for a return within 10 minutes. Your Log and
                  AI approval stay out of this selection. Scans stay off.
                </p>
              )}
            </>
          )}
          {c.provider === "ChatGPT" && loopback && a.scanMode === "Registry" && a.shortlist && (
            <p>
              This tab can restore flagged measurements and scan limits on
              return from sign-in within 10 minutes. Listener checks live
              availability again. Reviews and probes stay off until you start.
            </p>
          )}
          {c.provider === "ChatGPT" &&
            loopback &&
            sessionUnknown &&
            !loading && (
              <>
                <p role="status">
                  Local session status unknown. Reviews are off. Retry the
                  connection or disconnect directly from the local app.
                </p>
                <button onClick={() => disconnect()}>Disconnect ChatGPT</button>
              </>
            )}
          {c.provider === "ChatGPT" &&
          !loopback &&
          location.hostname === "localhost" &&
          location.protocol === "http:" ? (
            <p>
              ChatGPT sign-in requires the local IPv4 address.{" "}
              <a href={"http://127.0.0.1:" + location.port + "/?setup=ai"}>
                Open local AI setup
              </a>
              . Browser settings and daily usage are separate on that address.
            </p>
          ) : (
            c.provider === "ChatGPT" &&
            !loopback && (
              <div className="localSetup">
                <strong>Connect ChatGPT on your computer</strong>
                <p>
                  Plan sign-in runs in the local app. Your ChatGPT session stays
                  on that computer.
                </p>
                <a
                  href="http://127.0.0.1:5190/?setup=ai"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open the running local app ↗
                </a>
                <ol>
                  <li>
                    <a href="/listener-local.zip" download>
                      Download Listener ZIP
                    </a>{" "}
                    and extract it into a private folder.
                  </li>
                  <li>
                    Install Node.js 24 or newer. On Windows, double-click{" "}
                    <code>Start-Listener.cmd</code>. On other systems, run{" "}
                    <code>node listener.mjs --open</code> in the extracted
                    Listener folder.
                  </li>
                  <li>
                    Keep the terminal open. In the local app, select Continue
                    with ChatGPT. Use the link above if no page opens. Approval
                    and a daily budget are separate steps.
                  </li>
                </ol>
                {followUp}
                <p>
                  For public radio work, select Network → Join public beta
                  before enabling reviews. Browser budgets and pilot logins are
                  separate.
                </p>
                <details>
                  <summary>Check the installation</summary>
                  <p>
                    Run <code>node listener.mjs --check</code> to test local
                    setup without contacting ChatGPT. This cannot confirm plan
                    eligibility.
                  </p>
                  <a href="/listener-local.sha256" download>
                    ZIP checksum
                  </a>{" "}
                  ·{" "}
                  <a href="/listener-source.tar.gz" download>
                    Source code
                  </a>
                </details>
              </div>
            )
          )}
          {c.provider === "ChatGPT" &&
            loopback &&
            (c.connectionId || c.expiresAt ? (
              <>
                <p className={models.length ? "completeKey" : undefined}>
                  {models.length
                    ? "ChatGPT connected · Local session"
                    : "Signed in · Model access unavailable · Local session"}
                  {c.expiresAt &&
                    " until " + new Date(c.expiresAt).toLocaleTimeString()}
                </p>
                {reviewWait && <p role="status">{reviewWait}</p>}
                {c.connectionId && !a.credits && !a.reviewing && (
                  <button
                    disabled={loading || !!a.queue.length || !!a.auto}
                    onClick={() => {
                      refreshFor.current = c.connectionId
                      reloadModels((n) => n + 1)
                    }}
                  >
                    Refresh models
                  </button>
                )}
                <button disabled={loading} onClick={() => disconnect()}>
                  Disconnect ChatGPT
                </button>
                {!models.length && (
                  <button
                    disabled={loading || !!a.queue.length}
                    onClick={() => connect(true)}
                  >
                    Use another account
                  </button>
                )}
              </>
            ) : (
              <>
                {signInWait && (
                  <p role="status">
                    ChatGPT is limiting sign-in requests until{" "}
                    {new Date(signInWait).toLocaleString()}. Start a new sign-in
                    after that time. Numerical scans can continue.
                  </p>
                )}
                <button
                  className="chatlogin"
                  data-oai-siwc-button=""
                  disabled={loading || !!a.queue.length || !!signInWait}
                  onClick={() => connect(retryFresh || recovery === "fresh")}
                >
                  Continue with ChatGPT
                </button>
                {retryFresh && recovery !== "fresh" && (
                  <p role="status">
                    Continue with ChatGPT will request a fresh registration.
                    The previous one stays saved until sign-in succeeds.
                  </p>
                )}
                <p>
                  Eligible plans only. Sign in on this computer and approve plan
                  usage. No requests run until you enable reviews.
                </p>
                <button
                  disabled={loading || !!a.queue.length || !!signInWait}
                  onClick={() => connect(true)}
                >
                  Use another account
                </button>
              </>
            ))}
          {c.provider === "ChatGPT" && loopback && !c.connectionId && (
            <SignInCheck />
          )}
          {c.provider === "ChatGPT" && loopback && registered && (
            <details>
              <summary>Saved ChatGPT registration</summary>
              <p>
                If sign-in keeps failing, forget this browser’s local
                registration and sign in again. This disconnects ChatGPT here.
                Your pilot, scans and daily usage stay saved. Manage provider
                access in ChatGPT.
              </p>
              <button disabled={loading} onClick={() => disconnect(true)}>
                Forget local registration
              </button>
            </details>
          )}
          {c.provider === "ChatGPT" && forgotten && (
            <p role="status">
              Local registration removed. Continue with ChatGPT to start fresh.
            </p>
          )}
          {(c.provider !== "ChatGPT" || loopback) && (
            <p>
              Automatically review results as you scan in this tab until you
              stop, close it or reach today's allocation.{" "}
              {c.provider === "ChatGPT"
                ? "One request per target uses ChatGPT plan allowance or credits. Output length varies."
                : c.provider === "Ollama"
                  ? "Choose a model configured for local inference. Cloud models can send measurements off this computer."
                  : "One request per system. Paid provider rates apply."}
            </p>
          )}
          {(c.provider !== "ChatGPT" || loopback) && (
            <>
              {(approve(c.provider).limit > 0 ||
                a.credits > 0 ||
                a.reviewing) && (
                <button
                  onClick={() => {
                    a.stopAI()
                    const stopped = stopProviderReviews(c.provider)
                    setStopNotice(
                      stopped
                        ? "Stop requested for " +
                            c.provider +
                            " across tabs on this site in this browser. Scans continue. Sent requests may still use tokens."
                        : "Check other tabs. Listener could not save the stop request.",
                    )
                  }}
                >
                  Stop {c.provider} reviews across tabs
                </button>
              )}
              {stopNotice && <p role="status">{stopNotice}</p>}
            </>
          )}
          {a.credits || a.reviewing ? (
            <>
              {c.provider === "ChatGPT" && !loading && c.model && (
                <p>Review model · {labels[c.model] || c.model}</p>
              )}
              <AllocationPanel key={c.provider} provider={c.provider} locked />
              <button className="primary" onClick={a.stopAI}>
                Stop reviews
              </button>
            </>
          ) : (
            <>
              <select
                aria-label="AI provider"
                value={c.provider}
                onChange={(e) =>
                  a.configure({ ...defaults, provider: e.target.value })
                }
              >
                {reviewProviders.map(provider => <option key={provider}>{provider}</option>)}
              </select>
              {(c.provider !== "ChatGPT" || loopback) && (
                <>
                  {c.provider === "ChatGPT" ? (
                    models.length > 0 && (
                      <select
                        aria-label="ChatGPT model"
                        value={c.model}
                        onChange={(e) =>
                          a.configure({ ...c, model: e.target.value })
                        }
                      >
                        {models.map((m) => (
                          <option key={m} value={m}>
                            {labels[m] || m}
                          </option>
                        ))}
                      </select>
                    )
                  ) : (
                    <input
                      value={c.model}
                      placeholder="Model ID"
                      onChange={(e) =>
                        a.configure({ ...c, model: e.target.value.trim() })
                      }
                    />
                  )}
                  {c.provider === "Ollama" && (
                    <OllamaModels model={c.model} choose={model => a.configure({ ...c, model })} />
                  )}
                  {c.provider !== "Ollama" && c.provider !== "ChatGPT" && (
                    <input
                      type="password"
                      autoComplete="off"
                      value={c.key}
                      placeholder="Provider key"
                      onChange={(e) =>
                        a.configure({ ...c, key: e.target.value.trim() })
                      }
                    />
                  )}
                  {c.provider === "ChatGPT" ? (
                    <p>
                      Listener sends measurements through the local server.
                      Reviews stay on this device. Your pilot identity is
                      separate.
                    </p>
                  ) : (
                    <p>
                      The browser sends catalog, TESS or radio measurements
                      directly to the provider. Keys stay in memory. Reviews are
                      saved on this device.
                    </p>
                  )}
                  <AllocationPanel key={c.provider} provider={c.provider} />
                  {selectionIssue && (
                    <div role="alert">
                      <p>
                        {selectionIssue} The current list may include other targets.
                        Check the targets and limits before approving any reviews.
                      </p>
                      <button onClick={() => setSelectionIssue("")}>
                        Use current selection with AI off
                      </button>
                    </div>
                  )}
                  {limitsRestored && planBeforeApproval && (
                    <p role="status">
                      Review plan restored. Check the limits below. AI is off.
                    </p>
                  )}
                  {planBeforeApproval && (
                    <details
                      className="autoScan"
                      onToggle={(event) => {
                        if (event.target === event.currentTarget)
                          setPlanning(event.currentTarget.open)
                      }}
                    >
                      <summary>Plan automatic reviews</summary>
                      {planning && (
                        <>
                          <p>
                            {scanMode === "Priority"
                              ? "Verify + radio"
                              : scanMode}
                            {" · "}
                            {a.scanLimit
                              ? "Scan limit " + a.scanLimit
                              : "All available"}
                            {" · "}
                            {remaining.toLocaleString()} tokens left today
                          </p>
                          <p>
                            Planning uses no tokens. These settings apply to
                            Auto scan in this tab. Check them again after
                            sign-in. These limits exclude manual reviews and
                            saved batches. All share today's allocation.
                          </p>
                          {reviewPlan}
                          <p>
                            To use this plan, enable automatic reviews, then
                            check Include enabled AI reviews before Auto scan.
                          </p>
                        </>
                      )}
                    </details>
                  )}
                  {loopback &&
                    c.provider === "ChatGPT" &&
                    !keepTeam &&
                    !a.runReview &&
                    !a.auto &&
                    (a.teamReview ||
                      selectedHost ||
                      a.returnedTarget ||
                      selectedRun ||
                      a.radioScope !== "all") && (
                      <p>
                        This tab keeps the selected{" "}
                        {a.teamReview && !a.returnedTarget
                          ? "planet names"
                          : selectedHost || a.returnedTarget
                            ? "system name and review type"
                            : "radio window numbers"}{" "}
                        for up to 10 minutes during sign-in. Reviews stay off.
                      </p>
                    )}
                  {a.teamReview && !a.auto && (
                    <p role="status">
                      {a.plan.length
                        ? `Team survey · Part ${a.part} of ${a.size}. Only catalog matches assigned to this part are available for review. ${nextSaved ? "" : "No assigned matches await review."}`
                        : "Open a planet plan in Team survey to review assigned matches."}{" "}
                      Switch scan targets away from Team survey to review the
                      full Log.
                    </p>
                  )}
                  {!a.auto &&
                    !a.teamReview &&
                    !a.runReview &&
                    !a.returnedTarget &&
                    (a.hasPendingRadio || a.radioScope !== "all") && (
                      <>
                        <label>
                          Radio review scope
                          <select
                            aria-label="Radio review scope"
                            value={a.radioScope}
                            style={{ flex: 1, minWidth: 0 }}
                            onChange={(e) => {
                              a.setRadioScope(e.target.value as RadioScope)
                              chooseSaved("radio")
                              chooseRadio(undefined)
                              changeBatch(1)
                            }}
                          >
                            {Object.entries(radioScopes)
                              .filter(
                                ([key]) =>
                                  key !== "returned" || a.returnedWindows,
                              )
                              .map(([key, label]) => (
                                <option
                                  key={key}
                                  value={key}
                                  disabled={
                                    key.startsWith("run") &&
                                    !a.radioReceipts?.size
                                  }
                                >
                                  {label}
                                </option>
                              ))}
                          </select>
                        </label>
                        {a.radioScope !== "all" && (
                          <p role="status">
                            {a.savedQueues.radio.length === 0 &&
                              "No unreviewed windows in this selection. "}
                            {a.radioScope.startsWith("run") &&
                              "Only windows accepted in the latest automatic run in this tab. "}
                            {a.radioScope === "returned" &&
                              "Only selected windows still awaiting review for this pilot. A new run or reload clears this selection. "}
                            {(a.radioScope === "wide" ||
                              a.radioScope === "runWide") &&
                              widerCheck + " "}
                            {(a.radioScope === "unmatched" ||
                              a.radioScope === "runUnmatched") &&
                              "Flags with missing comparisons are excluded. Interference remains possible. "}
                            Select All windows to restore other review targets.
                          </p>
                        )}
                      </>
                    )}
                  {nextSaved && !a.auto && (
                    <div className="autoScan">
                      <strong>Review completed scans</strong>
                      {savedModes.length > 1 &&
                        (a.teamReview ||
                          a.runReview ||
                          a.radioScope === "all") && (
                          <label>
                            Review targets
                            <select
                              aria-label="Review targets"
                              value={savedMode}
                              onChange={(e) => {
                                chooseSaved(e.target.value as SavedMode)
                                chooseHost("")
                                changeBatch(1)
                              }}
                            >
                              {savedModes.map((key) => (
                                <option value={key} key={key}>
                                  {savedTitles[key]} ·{" "}
                                  {a.savedQueues[key].length}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      {savedHosts.length > 1 && (
                        <label>
                          {savedMode === "tess"
                            ? "TESS target"
                            : "Planet system"}
                          <select
                            aria-label={
                              savedMode === "tess"
                                ? "TESS target"
                                : "Saved planet system"
                            }
                            style={{ flex: 1, minWidth: 0 }}
                            value={selectedHost}
                            onChange={(e) => chooseHost(e.target.value)}
                          >
                            <option value="">All unreviewed</option>
                            {savedHosts.map((t) => (
                              <option key={t.hostname} value={t.hostname}>
                                {name(t)}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {radioRun && a.savedQueues.radio.length > 1 && (
                        <label>
                          Window
                          <select
                            aria-label="Saved radio window"
                            style={{ flex: 1, minWidth: 0 }}
                            value={selectedRun?.id ?? ""}
                            onChange={(e) =>
                              chooseRadio(
                                e.target.value === ""
                                  ? undefined
                                  : Number(e.target.value),
                              )
                            }
                          >
                            <option value="">Flagged first</option>
                            {a.savedQueues.radio.map((r) => (
                              <option key={r.id} value={r.id}>
                                {hostFor(r.id)} #{r.id + 1}
                                {r.result.hits ? " · flagged" : ""}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {"id" in nextSaved ? (
                        <p>
                          {batch.length} unreviewed
                          {!selectedRun && " · flagged windows first"}. Next is{" "}
                          {hostFor(nextSaved.id)} #{nextSaved.id + 1}. Each
                          review rechecks the archive and sends one measurement
                          with catalog context to {c.provider}. No new claims or
                          points.
                        </p>
                      ) : (
                        <p>
                          {batch.length} unreviewed{" "}
                          {batch.length === 1 ? "system" : "systems"} ·{" "}
                          {savedTitles[savedMode]}. Next is {name(nextSaved)}.{" "}
                          {savedMode === "tess"
                            ? "Each review rechecks three TESS sectors and sends transit depths, control measurements and catalog context to "
                            : "Each review sends public catalog measurements for one matching system to "}
                          {c.provider}. Your log stays private.
                          {savedMode === "estimated" &&
                            " Estimated sizes need confirmation."}
                        </p>
                      )}
                      {radioRun && !nextPrompt && (
                        <>
                          {radioCheck?.error && (
                            <p role="alert">{radioCheck.error}</p>
                          )}
                          {radioCheck && !radioCheck.error ? (
                            <button onClick={cancelPreview}>
                              Cancel replay
                            </button>
                          ) : (
                            <button disabled={!radioKey} onClick={previewRadio}>
                              {batchSize > 1
                                ? "Replay and estimate batch"
                                : "Replay and preview prompt"}
                            </button>
                          )}
                          <p role="status">
                            {radioCheck?.progress ||
                              "Downloads and checks each selected window locally without using AI or tokens."}
                          </p>
                        </>
                      )}
                      {tessQueue && !nextPrompt && (
                        <p role="status">
                          {transitCheck?.error ||
                            "Rechecking TESS measurements…"}
                        </p>
                      )}
                      {nextPrompt && (
                        <details open={radioRun ? true : undefined}>
                          <summary>
                            Preview next prompt · {nextReserve.toLocaleString()}{" "}
                            tokens reserved on send
                          </summary>
                          <pre
                            style={{
                              whiteSpace: "pre-wrap",
                              overflowWrap: "anywhere",
                            }}
                          >
                            {nextPrompt}
                          </pre>
                        </details>
                      )}
                      <ReviewShortfall
                        provider={c.provider}
                        plan={planned.length ? planned : [{ reserve: nextReserve }]}
                        fits={fits}
                        daily={remaining}
                        limit={batchBudget}
                        batch
                      />
                      <label>
                        Maximum reviews
                        <input
                          type="number"
                          min={1}
                          max={batch.length}
                          step={1}
                          value={batchSize || ""}
                          onChange={(e) => changeBatch(Number(e.target.value))}
                        />
                      </label>
                      <label>
                        Batch token budget
                        <select
                          aria-label="Batch token budget"
                          style={{ flex: 1, minWidth: 0 }}
                          value={batchBudget}
                          onChange={(e) =>
                            setBatchBudget(Number(e.target.value))
                          }
                        >
                          {runTokenLimits.map((n) => (
                            <option key={n} value={n}>
                              {n
                                ? n.toLocaleString() + " tokens"
                                : "Daily allocation only"}
                            </option>
                          ))}
                        </select>
                      </label>
                      {batchBudget > 0 && (
                        <p>
                          Each estimate must fit both budgets. A request can use
                          more than estimated.
                        </p>
                      )}
                      {planned.length > 0 && (
                        <details>
                          <summary>
                            {planned.length} planned reviews ·{" "}
                            {plannedTotal.toLocaleString()} tokens in estimated
                            reserves
                          </summary>
                          <ol>
                            {planned.map((item) => (
                              <li key={item.host}>
                                {item.host} · {item.reserve.toLocaleString()}{" "}
                                tokens
                              </li>
                            ))}
                          </ol>
                          <p>
                            {plannedTotal > remaining &&
                              "The total exceeds today's remaining allocation. "}
                            {batchBudget > 0 &&
                              plannedTotal > batchBudget &&
                              "The total exceeds the batch budget. "}
                            Each request reserves tokens separately. Actual
                            usage can vary. The batch stops if the next reserve
                            won't fit.
                          </p>
                        </details>
                      )}
                      {fits > 0 && fits < planned.length && (
                        <>
                          <p>
                            The first {fits} of {planned.length} fit the current
                            estimates. Reducing the maximum keeps this order and
                            sends no requests.
                            {radioRun &&
                              " Replay the shorter selection to check its estimate again."}
                          </p>
                          <button
                            type="button"
                            onClick={() => changeBatch(fits)}
                          >
                            Reduce to {fits} {fits === 1 ? "review" : "reviews"}
                          </button>
                        </>
                      )}
                      <button
                        disabled={
                          unavailable ||
                          (!!radioCheck && !nextPrompt) ||
                          (savedMode === "tess" && !nextPrompt) ||
                          missing > 0 ||
                          !Number.isSafeInteger(batchSize) ||
                          batchSize < 1 ||
                          batchSize > batch.length
                        }
                        onClick={() =>
                          void a.reviewSaved(
                            savedMode,
                            batchSize,
                            batchBudget,
                            selectedHost,
                            selectedRun?.id,
                          )
                        }
                      >
                        {savedMode === "radio"
                          ? "Review saved windows"
                          : savedMode === "tess"
                            ? "Review TESS transits"
                            : savedMode === "published"
                              ? "Review planet matches"
                              : "Review estimated matches"}
                      </button>
                      <p>
                        Uses today’s allocation. Closing AI setup stops this
                        batch. Automatic reviews stay off.
                      </p>
                    </div>
                  )}
                  {remaining < minimum && (
                    <p role="status">
                      Automatic reviews need at least {minimum.toLocaleString()}{" "}
                      tokens for instructions and output, plus the measurement
                      data. Numerical scans work without AI.
                    </p>
                  )}
                  <button
                    className="primary"
                    disabled={
                      a.runReview ||
                      !!a.returnedTarget ||
                      a.radioScope === "returned" ||
                      unavailable ||
                      remaining < minimum
                    }
                    onClick={() => {
                      if (a.enable()) open("")
                    }}
                  >
                    Enable automatic reviews
                  </button>
                </>
              )}
            </>
          )}
        </>
      ) : (
        <>
          {s && !mode && (
            <div className="reading">
              <div className="bar">
                <h2>{name(s)}</h2>
                <button title="Dismiss result" onClick={() => choose(null)}>
                  <X />
                </button>
              </div>
              <LifeSearch target={s} />
              {coverage &&
                (!a.ready || a.offline ? (
                  <p>Radio coverage unavailable.</p>
                ) : (
                  <section className="windowCoverage">
                    <strong>
                      {coverage.measured} / {coverage.windows} radio windows
                      analyzed
                    </strong>
                    <progress
                      aria-label="Radio windows analyzed"
                      value={coverage.measured}
                      max={coverage.windows}
                    />
                    <p>
                      {coverage.free} unassigned · {coverage.flagged} flagged ·{" "}
                      {coverage.repeated} repeated
                    </p>
                    {coverage.probes > 0 && (
                      <p role="status">Network · {fleetSummary(coverage)}</p>
                    )}
                    {coverage.flagged > 0 && (
                      <p>
                        Repeats check the same data. Interference remains
                        possible.
                      </p>
                    )}
                    {map.cadencePeaks && coverage.peak && (
                      <>
                        {coverage.peak.frequencyMHz !== undefined && (
                          <p>
                            {coverage.peak.frequencyMHz.toFixed(6)} MHz · No other control within ±100 Hz.
                            Other sequences with controls within ±600 Hz · {coverage.peak.controls600}.
                            The window’s strongest hit may differ.
                          </p>
                        )}
                        <button onClick={() => show("Inspect/" + coverage.peak!.id)}>
                          Inspect peak #{coverage.peak.id + 1} · S/N {coverage.peak.snr.toFixed(2)}
                        </button>
                      </>
                    )}
                    {firstCheck !== undefined && !a.auto && (
                      <>
                        <button
                          disabled={!!a.queue.length || a.reviewing || a.pilotBusy}
                          onClick={() => a.repeatWindow(firstCheck, "first")}
                        >
                          First repeat #{firstCheck + 1} · No AI
                        </button>
                        <p>Check this flag only if no other pilot has started its first repeat.</p>
                      </>
                    )}
                    <div className="bar">
                      {coverage.eligible > 0 && (
                        <button
                          disabled={a.queue.includes(s)}
                          onClick={() => a.add([s], true)}
                        >
                          Verify one · {coverage.eligible} open
                        </button>
                      )}
                      {coverage.evidence !== undefined &&
                        coverage.evidence !== report?.windowId && (
                          <button
                            onClick={() => show("Inspect/" + coverage.evidence)}
                          >
                            {coverage.flagged
                              ? "Flagged evidence"
                              : "View evidence"}
                          </button>
                        )}
                    </div>
                  </section>
                ))}
              {report?.transit && <Eclipse report={report.transit} />}
              {radio(s) && (
                <p>
                  {report?.summary ||
                    (a.queue.includes(s)
                      ? "Queued for research…"
                      : availableHosts.has(s.hostname)
                        ? "Select Next band to research."
                        : "")}
                </p>
              )}
              <RadioChecks id={report?.windowId} />
              {report?.ai && (
                <details open>
                  <summary>
                    {report.model} · {report.tokens ?? "Unknown"} tokens
                  </summary>
                  <p>{report.ai}</p>
                  <ReviewInput review={report.review} />
                </details>
              )}
              {!!report?.previous?.length && (
                <details>
                  <summary>
                    {radio(s) ? "Previous windows" : "Previous observations"} ·{" "}
                    {report.previous.length}
                  </summary>
                  {report.previous.map((entry) => (
                    <div key={entry.windowId ?? "catalog"}>
                      <p>{entry.summary}</p>
                      <RadioChecks id={entry.windowId} />
                      {entry.ai && (
                        <p>
                          {entry.model} · {entry.tokens ?? "Unknown"} tokens ·{" "}
                          {entry.ai}
                        </p>
                      )}
                      <ReviewInput review={entry.review} />
                      {entry.windowId !== undefined && (
                        <button
                          onClick={() => show("Inspect/" + entry.windowId)}
                        >
                          Evidence · #{entry.windowId + 1}
                        </button>
                      )}
                    </div>
                  ))}
                </details>
              )}
              <div className="bar">
                {radio(s) && !a.auto && !a.queue.length && (
                  <button
                    disabled={!a.ready || !!a.offline}
                    onClick={() => {
                      setAutoAI(false)
                      a.setCampaign("")
                      a.setRadioFocus(s)
                      a.setRepeatFilter("all")
                      scanType(
                        availableHosts.has(s.hostname)
                          ? "Radio"
                          : coverage?.eligible
                            ? "Verify"
                            : "Watch",
                      )
                      document.querySelector(".survey")?.scrollTo(0, 0)
                    }}
                  >
                    Plan radio scan
                  </button>
                )}
                {!a.auto && !a.queue.length && (
                  <button
                    onClick={() => {
                      a.setCenter(s)
                      scanType("Nearby")
                      setAutoAI(false)
                      document.querySelector(".survey")?.scrollTo(0, 0)
                    }}
                  >
                    Search nearby
                  </button>
                )}
                {s.planets.length > 0 && (
                  <button onClick={visit}>View planets</button>
                )}
                {report?.windowId !== undefined && (
                  <button onClick={() => show("Inspect/" + report.windowId)}>
                    Evidence
                  </button>
                )}
                {(radio(s) ||
                  !report ||
                  (hasLightCurve(s.hostname) && !report.transit) ||
                  (a.credits > 0 && !report.ai)) && (
                  <button
                    disabled={
                      a.queue.includes(s) ||
                      (radio(s) &&
                        (!availableHosts.has(s.hostname) ||
                          !a.ready ||
                          !!a.offline))
                    }
                    onClick={() => launch([s])}
                  >
                    {radio(s)
                      ? availableHosts.has(s.hostname)
                        ? "Next band"
                        : coverage?.measured === coverage?.windows
                          ? "All bands checked"
                          : "All bands busy"
                      : "Research"}
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="bar">
            <small>
              {mode === "Log" ? "LOCAL RESULTS" : "SEARCH FOR LIFE"}
            </small>
            <button onClick={() => toggle(!expanded)}>
              {expanded ? "Less" : "Why these?"}
            </button>
          </div>
          {expanded && (
            <p>
              Our screen favors planets up to 1.8 Earth radii receiving
              0.25–1.75× Earth’s starlight. High priority requires a match with
              a published radius. Provisional matches rely on estimated radii.
              Within tiers we consider closeness to Earth’s values, proximity
              and multiple matches. Missing data can hide matches.
            </p>
          )}
          {mode === "Log" && !list.length && <p>Select a star to begin.</p>}
          {mode === "Log" && list.length > 0 && (
            <>
              {completedMatches.length > 0 && (
                <>
                  <p>
                    Systems matching the size and starlight screen ·{" "}
                    {completedMatches.length}. Export their catalog measurements
                    without your private notes or AI reviews.
                  </p>
                  <button onClick={() => downloadMatches(completedMatches)}>
                    Download planet matches
                  </button>
                  <MatchSensitivity systems={completedMatches} choose={s => {
                    choose(s)
                    open("")
                  }} />
                  {followUp}
                </>
              )}
              <p>
                Your download includes saved measurements and private AI
                reviews, including original prompts when available.
              </p>
              <button onClick={() => downloadLog(a.records)}>
                Download private log
              </button>
            </>
          )}
          {list.map((t) => (
            <button
              className="target"
              key={t.hostname}
              onClick={() => {
                if (mode) {
                  choose(t)
                  open("")
                } else launch([t])
              }}
            >
              <div>
                {name(t)}
                <p>
                  {scanMode === "Nearby" && !mode && a.center
                    ? separation(t, a.center).toFixed(1) +
                      " ly from " +
                      name(a.center)
                    : ly(t) + " ly"}{" "}
                  ·{" "}
                  {radio(t)
                    ? "Radio"
                    : priority(t) +
                      " · " +
                      profile(t).matches +
                      (profile(t).matches === 1 ? " match" : " matches")}
                </p>
              </div>
              <ChevronRight />
            </button>
          ))}
          {!mode && (
            <>
              {list.length > 0 && (
                <button className="primary" onClick={() => launch(list)}>
                  Screen next {list.length} <ChevronRight />
                </button>
              )}
              <div className="bar">
                <small>
                  <Radio /> RADIO SEARCH
                </small>
                <button onClick={() => show("Missions")}>
                  {availableHosts.size} available
                </button>
              </div>
              <div className="bands">
                {nextRadio.map((t) => (
                  <button
                    title={"Scan " + t.hostname}
                    key={t.hostname}
                    onClick={() => launch([t])}
                  >
                    {name(t)}
                  </button>
                ))}
              </div>
              {nextRadio.length > 0 && (
                <button className="radioGo" onClick={() => launch(nextRadio)}>
                  Scan {nextRadio.length} radio{" "}
                  {nextRadio.length === 1 ? "target" : "targets"} →
                </button>
              )}
              <div className="bar">
                <small>PARALLEL PROBES</small>
                {Array.from({ length: a.capacity }, (_, i) => (
                  <button
                    key={i}
                    aria-label={i + 1 + " parallel probes"}
                    aria-pressed={a.slots === i + 1}
                    disabled={!!a.queue.length}
                    className={a.slots === i + 1 ? "completeKey" : ""}
                    onClick={() => a.resize(i + 1)}
                  >
                    {i + 1}
                  </button>
                ))}
              </div>
              <small>STELLAR DIMMING · TESS</small>
              <div className="bands">
                {stars
                  .filter((t) => hasLightCurve(t.hostname))
                  .map((t) => (
                    <button key={t.hostname} onClick={() => launch([t])}>
                      {t.hostname === "HD 39091" ? "π Mensae" : t.hostname}
                    </button>
                  ))}
              </div>
              <button className="radioGo" onClick={() => show("Research lab")}>
                Open research lab →
              </button>
              <p>
                <span className="completeKey">Teal · Researched</span> · Dotted
                line · Active
                <br />
                {localOnly
                  ? "Local only · Join the beta in Network."
                  : "Radio results and pilot names are public."}{" "}
                <a href="/privacy.html" target="_blank" rel="noreferrer">
                  Privacy
                </a>
              </p>
            </>
          )}
        </>
      )}
    </div>
  )
}
