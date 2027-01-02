test("cadence strength ranks retained hits once per star within the selected range", async () => {
  const { campaignCoverage } = await import("./standings.ts")
  const run = (id, snr, hits = 1, player = "A") => ({
    id, player, at: id, result: { hits, snr, method: "cadence-1" },
  })
  const network = {
    player: "C", active: [],
    runs: [run(0, 900), run(256, 500, 0), run(259, 42), run(258, 42),
      run(258, 42, 1, "B"), run(257, 30), run(260, Infinity), run(265, 90)],
  }
  const { rows } = campaignCoverage(network)
  assert.equal(rows.get("HIP 35136").peak, undefined)
  assert.deepEqual(rows.get("51 Peg").peak, { id: 258, snr: 42 })
  assert.deepEqual(rows.get("Gl 49").peak, { id: 265, snr: 90 })
  assert.deepEqual(campaignCoverage(network, { start: 256, end: 258 }).rows.get("51 Peg").peak,
    { id: 257, snr: 30 })
})

test("sky coverage counts distinct windows and separates active repeats from new work", async () => {
  const { campaignCoverage, fleetSummary } = await import("./standings.ts")
  const run = (id, player, hits = 1) => ({
    id,
    player,
    result: { hits },
    at: id,
  })
  const { rows, checks } = campaignCoverage({
    player: "pilot",
    runs: [run(256, "pilot", 0), run(262, "A"), run(262, "B"), run(0, "pilot")],
    active: [
      { id: 262, player: "C" },
      { id: 257, player: "D" },
      { id: 262, player: "E" },
    ],
  })
  assert.deepEqual(rows.get("51 Peg"), {
    windows: 9,
    measured: 2,
    active: 2,
    probes: 3,
    repeatProbes: 2,
    free: 6,
    eligible: 0,
    flagged: 1,
    repeated: 1,
    evidence: 262,
  })
  assert.deepEqual(checks, [])
  assert.equal(
    fleetSummary(rows.get("51 Peg")),
    "3 probes on 2 windows · 2 verifying",
  )
  assert.equal(rows.get("HIP 35136").free, 255)
  assert.equal(rows.get("HIP 35136").evidence, 0)
  assert.equal(rows.get("HIP 35136").eligible, 0)
  assert.equal(rows.get("Gl 49").measured, 0)
  assert.equal(rows.size, 17)
})

test("verification fleet ignores own work, non-hits, busy windows and full checks", async () => {
  const { verificationWindows } = await import("./standings.ts")
  const run = (id, player = "other", hits = 1) => ({
    id,
    player,
    result: { hits },
    at: id,
  })
  const network = {
    player: "me",
    runs: [
      run(1, "me"),
      run(2, "a", 0),
      run(3),
      run(4),
      run(4, "b"),
      run(5),
      run(6),
      run(7),
      run(7, "b"),
      run(7, "c"),
      run(7, "d"),
    ],
    active: [
      { id: 3, player: "me" },
      ...["a", "b", "c"].map((player) => ({ id: 5, player })),
    ],
  }
  assert.deepEqual(verificationWindows(network), [6, 4])
})
import test from "node:test"
import { Readable } from "node:stream"
import { community } from "./community.mjs"
import {
  replay,
  checkedPower,
  checkedCadence,
  createPacket,
  replayBatch,
  replayPacket,
  packetLimit,
} from "./replay.mjs"
import { execFileSync, execFile } from "node:child_process"
import { promisify } from "node:util"
import { byColumn, byFrequency } from "./crosscheck.mjs"

test("local beta relay keeps discovery, credentials and private fields separate", async () => {
  const host = "127.0.0.1:5190",
    token = "a".repeat(48)
  let calls = 0,
    sent,
    cookie
  async function request(action, body, extra = {}) {
    const req = Object.assign(
      Readable.from(body ? [JSON.stringify(body)] : []),
      {
        socket: {
          localPort: 5190,
          localAddress: "127.0.0.1",
          remoteAddress: "127.0.0.1",
        },
        url: "/community/" + action,
        method: body ? "POST" : "GET",
        headers: {
          host,
          origin: "http://" + host,
          "content-type": "application/json",
          cookie: "chat=private; publicpilot=" + token + "; listener=local",
          authorization: "Bearer private",
          ...extra,
        },
      },
    )
    return community(
      req,
      {
        setHeader(k, v) {
          if (k === "Set-Cookie") cookie = v
        },
      },
      (data, status) => status,
      async (url, opts) => {
        calls++
        sent = {
          url,
          headers: Object.fromEntries(opts.headers),
          body: opts.body,
          redirect: opts.redirect,
        }
        return Response.json(
          {},
          {
            headers: {
              "set-cookie":
                "__Host-listener=" +
                (action === "logout" ? "" : token) +
                "; Secure; Path=/",
            },
          },
        )
      },
    )
  }
  for (const action of [
    "chat/status",
    "chat/review",
    "claim?extra",
    "../api/claim",
    "state",
  ])
    assert.equal(await request(action, {}), 403)
  assert.equal(
    await request("pilot", {}, { origin: "https://other.example" }),
    403,
  )
  assert.equal(
    await request("state", null, { "x-forwarded-for": "1.2.3.4" }),
    403,
  )
  assert.equal(await request("state", null, { host: "other.example" }), 403)
  assert.equal(await request("claim", { probe: { secret: "private" } }), 400)
  assert.equal(calls, 0)
  assert.equal(
    await request("claim", {
      id: 5,
      probe: "Test",
      expectedPlayer: "Aster",
      key: "private",
    }),
    200,
  )
  assert.deepEqual(JSON.parse(sent.body), {
    id: 5,
    probe: "Test",
    expectedPlayer: "Aster",
  })
  assert.equal(
    await request("submit", {
      id: 5,
      result: { hits: 1, ai: "private" },
      key: "private",
    }),
    200,
  )
  assert.deepEqual(sent, {
    url: "https://listener-1379.netlify.app/api/submit",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      cookie: "__Host-listener=" + token,
    },
    body: JSON.stringify({ id: 5, result: { hits: 1 } }),
  })
  assert.equal(
    cookie,
    "publicpilot=" +
      token +
      "; HttpOnly; SameSite=Strict; Path=/community/; Max-Age=2592000",
  )
  assert.equal(await request("logout", {}), 200)
  assert.match(cookie, /^publicpilot=; .*Max-Age=0$/)
})
import {
  spectrum,
  spectralChecks,
  simultaneousPulses,
  pulseOmissions,
  gpuAgrees,
  color,
  screenInfrared,
  infraredSensitivity,
  wiseExample,
  wiseHeader,
  trajectory,
  orbitChecks,
  reproduceOrbit,
  checkOrbitGeometry,
  reproduceOrbitBatch,
  pulse,
  timeSeries,
  coincidences,
} from "./methods.ts"
import wasp from "./wasp39.json" with { type: "json" }
test("Atmosphere replay checks reference samples, provenance and all computed quantities", async () => {
  const { atmosphereReport, reproduceAtmosphere, atmosphereLimit } = await import("./atmosphere.mjs")
  const report = atmosphereReport()
  const replay = r => reproduceAtmosphere(JSON.stringify(r))
  assert.equal(replay(report).samples, 120)
  assert.throws(() => reproduceAtmosphere(" ".repeat(atmosphereLimit + 1)), /size/)
  assert.throws(() => replay({ ...report, pilot: "extra" }))
  assert.throws(() => replay({ ...report, source: "other" }))
  assert.throws(() => replay({ ...report, medianContrastPpm: 0 }))
  for (const change of [
    r => r.checks[1].bands[2].count++,
    r => r.checks[0].errorPpm += 0.001,
    r => r.checks[2].omissions[62].contrastPpm++,
    r => r.samples[0].bandwidth++,
    r => {
      r.samples.forEach(p => p.plntransdep += 1)
      r.checks = spectralChecks(r.samples)
      r.medianContrastPpm = spectrum(r.samples).difference
    },
  ]) {
    const copy = structuredClone(report)
    change(copy)
    assert.throws(() => replay(copy))
  }
  report.checks[0].errorPpm += 1e-13
  assert.equal(replay(report).omissions, 135)
})
test("WASP-39 contrast propagates band errors and tests every single-sample omission", () => {
  const rows = spectralChecks(wasp)
  assert.deepEqual(
    rows.map((r) => [
      r.widthNm,
      r.omissions.length,
      ...[r.contrastPpm, r.errorPpm, r.minPpm, r.maxPpm].map(Math.round),
    ]),
    [
      [60, 27, 913, 86, 880, 938],
      [100, 45, 965, 66, 932, 1009],
      [140, 63, 957, 56, 931, 986],
    ],
  )
  for (const r of rows)
    assert.equal(
      new Set(r.omissions.map((o) => o.omittedUm)).size,
      r.omissions.length,
    )
  const ramp = wasp.map((p) => ({
    ...p,
    plntransdep: 1 + p.centralwavelng / 4,
  }))
  for (const r of spectralChecks(ramp))
    assert.ok(r.omissions.every((o) => Math.abs(o.contrastPpm) < 1e-8))
  const doubled = spectralChecks(
    wasp.map((p) => ({ ...p, plntransdeperr1: 2 * p.plntransdeperr1 })),
  )
  for (const [i, r] of rows.entries()) {
    assert.equal(doubled[i].contrastPpm, r.contrastPpm)
    assert.equal(doubled[i].errorPpm, 2 * r.errorPpm)
  }
  assert.throws(() => spectralChecks(wasp.slice(0, 10)), /two samples/)
  assert.throws(
    () =>
      spectralChecks([{ ...wasp[0], plntransdeperr1: 0 }, ...wasp.slice(1)]),
    /uncertainty/,
  )
  assert.throws(() => spectralChecks([...wasp].reverse()), /wavelength/)
})
test("Lighthouse replay checks observations, event membership and omission results without trusting GPU claims", async () => {
  const { pulseReport, reproducePulses, readPulseReport } = await import("./lighthouse.mjs")
  const input = [208, 209, 210, 211].map(id => ({
    id, values: timeSeries(slice(id)), omissions: pulseOmissions(slice(id)), gpuVerified: true,
  }))
  const record = pulseReport(input)
  const text = JSON.stringify(record)
  const replayed = await reproducePulses(text, async id => slice(id).buffer)
  assert.deepEqual(replayed, input.map(row => ({ ...row, gpuVerified: false })))
  for (const edit of [
    r => r.source = "https://example.invalid/",
    r => r.windows[0].window = 0,
    r => r.windows[1].window++,
    r => r.windows[2].sha256 = "invalid",
    r => r.windows[3].hits.pop(),
    r => r.events[0].windows.pop(),
    r => r.extra = "PRIVATE",
  ]) {
    const changed = structuredClone(record)
    edit(changed)
    assert.throws(() => readPulseReport(JSON.stringify(changed)))
  }
  await assert.rejects(reproducePulses(text, async () => slice(1).buffer), /checksum/)
  const changed = structuredClone(input)
  changed[0].values[0] *= 2
  await assert.rejects(reproducePulses(JSON.stringify(pulseReport(changed)), async id => slice(id).buffer))
  const control = new AbortController()
  const calls = []
  await assert.rejects(reproducePulses(text, async id => {
    calls.push(id)
    control.abort()
    return slice(id).buffer
  }, control.signal), { name: "AbortError" })
  assert.deepEqual(calls, [208])
})
test("Lighthouse batches recover cross-report coincidences without double counting overlaps or filling gaps", async () => {
  const { pulseReport, reproducePulseBatch, previewPulses } = await import("./lighthouse.mjs")
  const file = (id, length = 1, gpuVerified = false) =>
    JSON.stringify(pulseReport(Array.from({ length }, (_, i) => ({
      id: id + i, values: timeSeries(slice(id + i)), omissions: pulseOmissions(slice(id + i)), gpuVerified,
    }))))
  const a = file(208), b = file(211), copy = file(208, 1, true)
  const reads = []
  const read = async id => { reads.push(id); return slice(id).buffer }
  const { summary } = await reproducePulseBatch([b, a, copy], read)
  assert.deepEqual(reads, [208, 211])
  assert.deepEqual(summary.windows, [209, 212])
  assert.deepEqual(summary.sharedOnlyAfterMerge, [75])
  assert.deepEqual(summary.events.find(e => e.sample === 75).windows, [209, 212])
  assert.equal(summary.duplicates, 1)
  assert.equal((await reproducePulseBatch([a, copy], read)).summary.shared, 0)
  const merged = await reproducePulseBatch([b, a, file(208, 2)], read)
  assert.equal(merged.summary.shared, 1)
  assert.deepEqual(merged.summary.sharedOnlyAfterMerge, [])
  const inconsistent = JSON.parse(a)
  inconsistent.windows[0].omissions[0].below = []
  reads.length = 0
  await assert.rejects(reproducePulseBatch([a, JSON.stringify(inconsistent)], read))
  await assert.rejects(reproducePulseBatch([b, "invalid"], read))
  assert.deepEqual(reads, [])
  assert.throws(() => previewPulses([]))
  assert.throws(() => previewPulses(Array(257).fill(a)))
  const all = Array.from({ length: 16 }, (_, i) => file(i * 16, 16))
  assert.throws(() => previewPulses(Array(8).fill(all).flat()))
  const complete = await reproducePulseBatch(all, read)
  assert.equal(complete.summary.shared, 5)
  assert.equal(complete.summary.events.length, 13)
  assert.equal(reads.length, 256)
})
test("Lighthouse finds exact simultaneous rows across the GBT recording and rejects missing data", () => {
  const data = Array.from({ length: 256 }, (_, id) => ({
    id,
    values: timeSeries(slice(id)),
  }))
  const result = simultaneousPulses(data)
  assert.equal(result.events.length, 13)
  assert.equal(result.shared, 5)
  assert.deepEqual(
    result.events.filter((e) => e.windows.length > 1),
    [
      { sample: 50, windows: [225, 226] },
      { sample: 74, windows: [245, 246, 247] },
      { sample: 75, windows: [209, 210, 211, 212] },
      { sample: 271, windows: [164, 165] },
      { sample: 272, windows: [164, 165] },
    ],
  )
  assert.equal(simultaneousPulses(data.slice(208, 212)).shared, 1)
  assert.throws(() => simultaneousPulses([]))
  assert.throws(() => simultaneousPulses([data[1], data[1]]))
  assert.throws(() => simultaneousPulses([data[1], data[3]]))
  assert.throws(() => simultaneousPulses([{ id: 1, values: [1] }]))
  const values = data[208].values
  assert.ok(gpuAgrees(values, values.map(Math.fround)))
  assert.ok(!gpuAgrees(values, null))
  assert.ok(!gpuAgrees(values, []))
  assert.ok(
    !gpuAgrees(
      values,
      values.map(() => NaN),
    ),
  )
  const near = Array.from({ length: 273 }, (_, i) => 1 + (i % 3) * 1e-7)
  const spike = near.slice()
  spike[75] += 2e-6
  assert.ok(!gpuAgrees(near, spike))
})
test("Afterglow replay checks both rankings against separate input and rejects altered results", async () => {
  const { infraredExport, checkInfrared, infraredLimit } = await import("./afterglow.mjs")
  const example = screenInfrared(wiseExample)
  const csv = wiseExample + "\n" + wiseExample.split("\n")[1].replace("081824", "081825")
  const batch = screenInfrared(csv)
  for (const data of [batch, infraredSensitivity(batch)]) {
    const raw = JSON.stringify(infraredExport(data, true))
    assert.deepEqual(checkInfrared(raw, batch), { method: data.method, accepted: 2 })
    assert.throws(() => checkInfrared(raw, null))
    assert.throws(() => checkInfrared(raw, screenInfrared(csv.replace("4.082", "4.081"))))
    for (const alter of [
      r => r.sources.reverse(),
      r => r.sources[0].w3mpro += 1e-13,
      r => r.sources[1].minRatio *= 1.01,
      r => r.sources[0].positive = "never",
      r => r.sources[0].independentRank = 10,
      r => r.sources[0].extra = true,
      r => r.input = "HD 69830 · AllWISE",
    ]) {
      const copy = JSON.parse(raw)
      alter(copy)
      assert.throws(() => checkInfrared(JSON.stringify(copy), batch))
    }
  }
  assert.throws(() => checkInfrared(" ".repeat(infraredLimit + 1), null), /8 MiB/)
  const ref = infraredExport(example, false)
  assert.equal(checkInfrared(JSON.stringify(ref), null).accepted, 1)
  assert.throws(() => checkInfrared(JSON.stringify(ref), example))
  ref.excluded.flags++
  assert.throws(() => checkInfrared(JSON.stringify(ref), null))
})
test("Afterglow tests the full correlation interval and preserves independent ranks", () => {
  const base = screenInfrared([
    wiseExample,
    "J081823.16-123806.1,0.35,0,0.021,0.001,0000,BBAA,0,0",
    "J081825.16-123806.1,0.75,0,0.125,0.125,0000,BBAA,0,0",
    "J081826.16-123806.1,0.375,0,0.25,0.125,0000,BBAA,0,0",
  ].join("\n"))
  const before = structuredClone(base)
  const result = infraredSensitivity(base)
  assert.deepEqual(base, before)
  assert.deepEqual([result.always, result.sometimes, result.never], [2, 1, 1])
  assert.deepEqual(result.sources.map(s => s.independentRank), [2, 1, 3, 4])
  assert.equal(result.sources[2].minLowerMag, 0)
  assert.equal(result.sources[3].maxLowerMag, 0)
  for (const s of result.sources) {
    for (let i = -100; i <= 100; i++) {
      const a = s.w3sigmpro, b = s.w4sigmpro
      const bound = s.colorMag - 3 * Math.sqrt(a*a + b*b - 2*(i/100)*a*b)
      assert.ok(bound >= s.minLowerMag - 1e-12 && bound <= s.maxLowerMag + 1e-12)
    }
  }
})
test("Afterglow ranks conservative color bounds and rejects ambiguous or incomplete photometry", () => {
  const ref = screenInfrared(wiseExample).sources[0]
  assert.equal(ref.lowerMag.toFixed(3), "0.309")
  assert.equal(ref.upperMag.toFixed(3), "0.463")
  assert.equal(ref.relativeRatio.toFixed(2), "1.43")
  const example = wiseExample.split("\n")[1]
  const row = (n) => example.replace("081824", "08182" + n)
  const data = [
    wiseHeader,
    example,
    row(0).replace("4.082", "4.182").replace("0.015", "0.200"),
    row(1),
    row(1).replace("4.082", "7"),
    row(2).replace("0000", "0010"),
    row(3).replace("BBAA", "BBAU"),
    row(5).replace(",0,0", ",,0"),
    row(6).replace("3.696", ""),
    row(7).replace("0.021", "0"),
    row(8).replace("0.021", "1e999"),
    row(9).replace("J081829", "invalid"),
  ]
  const report = screenInfrared(data.join("\r\n"))
  assert.equal(report.inputRows, 11)
  assert.equal(report.redAcrossRange, 1)
  assert.deepEqual(report.excluded, {
    designation: 1,
    duplicate: 2,
    flags: 2,
    saturation: 1,
    photometry: 3,
  })
  assert.deepEqual(
    report.sources.map((s) => s.designation),
    [ref.designation, "J081820.16-123806.1"],
  )
  assert.deepEqual(
    screenInfrared(
      data
        .map((line) =>
          line
            .split(",")
            .reverse()
            .map((v) => JSON.stringify(v))
            .join(","),
        )
        .join("\n"),
    ),
    report,
  )
  for (const text of [
    wiseHeader,
    wiseExample + ",0",
    wiseExample.replace("w3sat", "w4sat"),
    wiseExample.replace("w4sat", "password"),
    wiseHeader + "\n" + (example + "\n").repeat(5001),
  ])
    assert.throws(() => screenInfrared(text))
})
test("Drifter checks geometry separately and merges only fully verified reports offline", async t => {
  const altered = orbitChecks(90)
  altered.checks[1].corners[3].yAU *= -1
  assert.throws(() => checkOrbitGeometry(altered), /geometry mismatch/)
  const base = orbitChecks(-120)
  base.hypothetical[0].inverseAxisPerAU = 1
  assert.throws(() => checkOrbitGeometry(base), /geometry mismatch/)
  const texts = [90, -90, 0, 90].map(n => JSON.stringify(orbitChecks(n)))
  const summary = reproduceOrbitBatch(texts)
  assert.deepEqual(summary.anglesDeg, [-90, 0, 90])
  assert.equal(summary.oppositePairs, 1)
  assert.equal(summary.duplicates, 1)
  assert.deepEqual(summary.nominalRadiusRangeAU, [orbitChecks(0).nominal.radiusAU, orbitChecks(90).nominal.radiusAU])
  assert.throws(() => reproduceOrbitBatch([]))
  assert.throws(() => reproduceOrbitBatch(Array(242).fill(texts[0])))
  assert.throws(() => reproduceOrbitBatch([...texts, JSON.stringify(altered)]))
  const dir = mkdtempSync(join(tmpdir(), "listener-orbit-"))
  const paths = texts.map((_, i) => join(dir, "PRIVATE-" + i + ".json"))
  t.after(() => { for (const file of paths) unlinkSync(file); rmdirSync(dir) })
  paths.forEach((file, i) => writeFileSync(file, texts[i]))
  const invoke = () => promisify(execFile)(process.execPath, ["verify-evidence.mjs", "--drifter", ...paths],
    { windowsHide: true, timeout: 5000 })
  assert.deepEqual(JSON.parse((await invoke()).stdout), summary)
  writeFileSync(paths[3], JSON.stringify(altered))
  await assert.rejects(invoke(), e => {
    assert.equal(e.code, 1)
    assert.equal(e.stdout, "")
    assert.doesNotMatch(e.stderr, /PRIVATE/)
    return true
  })
})
test("Drifter replay validates all angles, source fields, bounds and individual corners", () => {
  for (let i = -120; i <= 120; i++) {
    const original = orbitChecks(i)
    assert.deepEqual(reproduceOrbit(JSON.stringify(original)), original)
  }
  const original = orbitChecks(90)
  const shifted = structuredClone(original)
  shifted.nominal.xAU += 1e-15
  assert.deepEqual(reproduceOrbit(JSON.stringify(shifted)), original)
  for (const mutate of [
    r => r.input.e += 1e-14, r => r.input.solution++,
    r => r.angleDeg = 90.1, r => r.nominal.xAU += 0.001,
    r => r.hypothetical.reverse(), r => r.checks[1].corners[2].qAU += 0.01,
    r => r.checks[0].radiusAU[1] = null, r => r.checks[1].multiplier += 1e-14,
    r => r.private = "unrelated", r => delete r.limits,
  ]) {
    const altered = structuredClone(original)
    mutate(altered)
    assert.throws(() => reproduceOrbit(JSON.stringify(altered)))
  }
  assert.throws(() => reproduceOrbit(" ".repeat(32768) + JSON.stringify(original)))
})
test("Drifter brackets the archived orbit and keeps the parabolic comparison finite", () => {
  const ref = orbitChecks(90)
  assert.equal(ref.nominal.radiusAU.toFixed(6), "0.563296")
  assert.equal(ref.hypothetical[0].inverseAxisPerAU, 0)
  assert.equal(trajectory(1, ref.input.qAU).a, null)
  assert.ok(ref.hypothetical[1].inverseAxisPerAU > 0)
  assert.deepEqual(
    ref.checks[1].inverseAxisPerAU.map((n) => n.toFixed(6)),
    ["-0.786259", "-0.785642"],
  )
  assert.ok(
    [orbitChecks(0).nominal, ...orbitChecks(0).hypothetical].every(
      (p) => Math.abs(p.radiusAU - ref.input.qAU) < 1e-14,
    ),
  )
  for (let angle = 0; angle <= 120; angle++) {
    const { nominal, checks } = orbitChecks(angle)
    const opposite = orbitChecks(-angle).nominal
    assert.equal(nominal.xAU, opposite.xAU)
    assert.equal(nominal.yAU, -opposite.yAU)
    for (const c of checks) {
      assert.equal(c.corners.length, 4)
      assert.ok(
        c.radiusAU[0] < nominal.radiusAU && c.radiusAU[1] > nominal.radiusAU,
      )
      assert.ok(c.inverseAxisPerAU[1] < 0)
      assert.ok(c.eccentricity[0] > 1)
    }
    assert.ok(checks[0].radiusAU[0] > checks[1].radiusAU[0])
    assert.ok(checks[0].radiusAU[1] < checks[1].radiusAU[1])
  }
  for (const bad of [121, -121, 1.2, Infinity, NaN])
    assert.throws(() => orbitChecks(bad))
})
test("research lab benchmarks and negative controls", () => {
  assert.equal(wasp.length, 120)
  assert.equal(Math.round(spectrum(wasp).difference), 922)
  assert.equal(
    spectrum(wasp.map((p) => ({ ...p, plntransdep: 2 }))).difference,
    0,
  )
  assert.equal(color(4.082, 3.696, 0.015, 0.021).value.toFixed(3), "0.386")
  assert.equal(trajectory(1.201133796102373, 0.2559115812959116).bound, false)
  assert.equal(trajectory(0.75, 0.2559115812959116).bound, true)
  assert.equal(pulse(timeSeries(slice(2))).hits.length, 0)
  assert.deepEqual(pulse([1, 2, 3, 2, 1, 2, 3, 2, 100]).hits, [8])
  assert.ok(pulse(Array(12).fill(1)).flat)
  const rows = [
    { host: "A", frequency: 1307 },
    { host: "A", frequency: 1307.0001 },
    { host: "B", frequency: 1307.005 },
  ]
  assert.deepEqual(coincidences(rows, 1000)[0].others, [])
  assert.deepEqual(coincidences(rows, 10000)[2].others, ["A"])
})
import piMen from "./tess-261136679.json" with { type: "json" }
import lhs from "./tess-410153553.json" with { type: "json" }
import {
  dimming,
  fold,
  photometry,
  compareSectors,
  pairedVisits,
  visitSensitivity,
  phaseComparison,
  phaseBackground,
  repeatedContrast,
} from "./dimming.ts"
import pi27 from "./tess-261136679-s27.json" with { type: "json" }
import pi28 from "./tess-261136679-s28.json" with { type: "json" }
import lhs27 from "./tess-410153553-s27.json" with { type: "json" }
import lhs28 from "./tess-410153553-s28.json" with { type: "json" }
test("TESS pairs only the next half-orbit across phase zero and skips gaps", () => {
  const samples = (time, depth) =>
    [0, 0.01, 0.02].map((d) => ({ time: time + d, depth }))
  const data = [
    ...samples(1.26, 50),
    ...samples(1.76, 21),
    ...samples(2.26, 5),
    ...samples(2.76, 30),
    ...samples(3.26, 7).slice(1),
    ...samples(4.26, 10),
  ]
  const stats = pairedVisits(data, 1, 4, 3)
  assert.deepEqual(stats.pairs, [
    { cycle: 1, reference: 21, opposite: 5, difference: 16 },
  ])
  assert.equal(pairedVisits(data.slice(-3), 1, 4, 3).contrast, null)
  assert.throws(() => pairedVisits(data, 1, 5, 3), /phase/)
})
test("TESS sensitivity removes whole visits and preserves ties and upper medians", () => {
  const pair = (difference, cycle) => ({ cycle, reference: difference, opposite: 0, difference })
  assert.equal(visitSensitivity([]), null)
  assert.equal(visitSensitivity([pair(9, 1)]), null)
  assert.equal(visitSensitivity([pair(9, 1), pair(NaN, 2)]), null)
  for (const values of [[9, -1], [3, 1, 8], [2, 2, 8, -1], [5, 8, 2, 5, 6]]) {
    const pairs = values.map(pair)
    const expected = values.map((_, i) =>
      values.filter((_, j) => j !== i).sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)])
    const check = visitSensitivity(pairs)
    assert.deepEqual(check.omissions.map((p) => p.remainingMedian), expected)
    assert.equal(check.low, Math.min(...expected))
    assert.equal(check.high, Math.max(...expected))
    assert.deepEqual(pairs, values.map(pair))
  }
})
test("TESS phase comparison handles wraparound, missing bins and tied maxima", () => {
  const bins = Object.freeze([7, null, 1, 7, 3])
  assert.deepEqual(phaseComparison(bins, 4), {
    strongest: 0, ties: 2, sampled: 4, depthPpm: 7, gainPpm: 4, separationBins: 1,
  })
  assert.equal(phaseComparison(bins, 1), null)
  assert.equal(phaseComparison(bins, -1), null)
  assert.equal(phaseComparison([1, Infinity], 0), null)
  assert.equal(phaseComparison([-3, null, -1], 0).gainPpm, 2)
})
test("TESS background counts each opposite pair once, wraps exclusions and skips gaps", () => {
  const bins = Array(28).fill(0)
  bins[0] = -4
  bins[5] = bins[9] = bins[27] = 1000
  bins[6] = 4
  bins[21] = -3
  bins[8] = null
  const result = phaseBackground(Object.freeze(bins), 0)
  assert.deepEqual(result, {
    excludedRadius: 5, referenceGapPpm: 4, compared: 2, missing: 1,
    atLeastReference: 1, medianGapPpm: 4, maxGapPpm: 4,
  })
  assert.deepEqual(phaseBackground(bins, 14), result)
  assert.deepEqual(phaseBackground([...bins.slice(1), bins[0]], 27), result)
  assert.equal(phaseBackground(bins, 22), null)
  assert.equal(phaseBackground(bins, 0.5), null)
  assert.equal(phaseBackground(bins.slice(1), 0), null)
  assert.equal(phaseBackground(Array(22).fill(1), 0), null)
  assert.equal(phaseBackground([Infinity, ...bins.slice(1)], 0), null)
})
test("TESS repeat contrast preserves direction, excludes neighbors and skips incomplete controls", () => {
  const a = Array(28).fill(0), b = Array(28).fill(0)
  a[0] = 5
  b[0] = 3
  a[27] = b[27] = 100
  a[6] = 40
  b[6] = -40
  a[7] = b[7] = -3
  a[8] = null
  assert.deepEqual(repeatedContrast(a, b, 0), {
    minimumPpm: 3, compared: 4, missing: 2, atLeastReference: 1, excludedRadius: 5,
  })
  assert.equal(repeatedContrast(a, b, 14).minimumPpm, -5)
  assert.equal(repeatedContrast(a, b, 8), null)
  assert.equal(repeatedContrast(a, b.slice(1), 0), null)
  assert.equal(repeatedContrast(a, b, -1), null)
  assert.equal(repeatedContrast(a, [...b.slice(0, -1), NaN], 0), null)
})
test("TESS follow-up holds the sector 1 phase fixed on separate light curves", () => {
  const curves = [lhs, lhs27, lhs28]
  const pi = compareSectors("HD 39091", [piMen, pi27, pi28])
  const red = compareSectors("LHS 3844", curves)
  assert.deepEqual([pi, red].map(([first, a, b]) => {
    const result = repeatedContrast(a.bins, b.bins, first.peak)
    return [Math.round(result.minimumPpm), result.compared, result.atLeastReference]
  }), [[205, 98, 0], [2776, 22, 0]])
  assert.deepEqual([...pi, ...red].map(({ bins, peak }) => {
    const result = phaseBackground(bins, peak)
    return [result.compared, result.atLeastReference, Math.round(result.maxGapPpm)]
  }), [[49, 0, 32], [49, 4, 497], [49, 0, 53], [11, 0, 324], [11, 0, 419], [11, 0, 460]])
  for (const [i, row] of [...pi, ...red].entries()) {
    const result = phaseComparison(row.bins, row.peak)
    const max = Math.max(...row.bins.filter(v => v !== null))
    assert.equal(result.strongest, row.bins.indexOf(max))
    assert.equal(result.separationBins, i === 5 ? 1 : 0)
    assert.equal(result.gainPpm.toFixed(1), i === 5 ? "261.7" : "0.0")
  }
  assert.deepEqual([...pi, ...red].map(({ visits }) => {
    const { low, high } = visitSensitivity(visits.pairs)
    return [Math.round(low), Math.round(high)]
  }), [[272, 294], [208, 228], [236, 318], [3048, 3056], [3279, 3284], [2897, 3078]])
  const pairs = (rows) =>
    rows.map(({ visits: v }) => [
      v.pairs.length,
      v.deeper,
      Math.round(v.contrast),
    ])
  assert.deepEqual(pairs(pi), [
    [4, 4, 294],
    [3, 3, 208],
    [2, 2, 318],
  ])
  assert.deepEqual(pairs(red), [
    [48, 47, 3056],
    [47, 47, 3279],
    [42, 41, 3078],
  ])
  const metrics = (rows) =>
    rows.map((r) => [
      r.peak,
      Math.round(r.depth),
      Math.round(r.opposite),
      r.cycles,
      r.count,
    ])
  assert.deepEqual(metrics(pi), [
    [57, 273, -17, 5, 18264],
    [57, 223, 18, 4, 16155],
    [57, 278, -9, 4, 15188],
  ])
  assert.deepEqual(metrics(red), [
    [34, 3188, 7, 53, 18275],
    [34, 3213, -83, 48, 16142],
    [34, 2887, 112, 45, 15207],
  ])
  const { depths } = dimming(lhs28, 30)
  assert.equal(fold(depths, photometry["LHS 3844"].period, 30).peak, 33)
  assert.equal(fold([], 1, 30, 0).peak, -1)
  assert.throws(() => fold([], 1, 30, 120), /phase/)
  assert.throws(() => compareSectors("LHS 3844", [lhs, pi27, lhs28]), /target/)
  assert.throws(() => compareSectors("LHS 3844", [lhs, lhs28, lhs27]), /sector/)
  assert.throws(
    () =>
      compareSectors("LHS 3844", [
        lhs,
        lhs27,
        { ...lhs28, time: [], flux: [] },
      ]),
    /sector/,
  )
})
test("stellar dimming handles gaps, nulls and an injected transit", () => {
  const time = Array.from({ length: 1440 }, (_, i) => i / 720)
  const flux = time.map(() => 1)
  assert.equal(dimming({ time, flux }, 30).dips.length, 0)
  const injected = flux.map((f, i) => (Math.abs(720 - i) < 8 ? 0.99 : f))
  const { dips } = dimming({ time, flux: injected }, 30)
  assert.equal(dips.length, 1)
  assert.ok(Math.abs(dips[0].time - 1) < 0.003)
  assert.equal(
    dimming(
      {
        time: time.filter((t) => Math.abs(1 - t) > 0.02),
        flux: injected.filter((_, i) => Math.abs(1 - time[i]) > 0.02),
      },
      30,
    ).dips.length,
    0,
  )
})
test("TESS sector 1 known transit benchmarks", () => {
  for (const [curve, count, hits, contrast, cycles] of [
    [piMen, 18264, 5, 273, 5],
    [lhs, 18275, 1, 3188, 53],
  ]) {
    const p = photometry[curve.host]
    assert.equal(curve.time.length, count)
    const { dips, depths } = dimming(curve, p.minutes)
    assert.equal(dips.length, hits)
    const result = fold(depths, p.period, p.minutes)
    assert.equal(Math.round(result.depth), contrast)
    assert.equal(result.cycles, cycles)
    if (curve === piMen)
      assert.ok(Math.abs((dips[4].time - dips[0].time) / 4 - p.period) < 0.01)
  }
})
import assert from "node:assert/strict"
import { slice } from "./data.mjs"
import { work } from "./worker.mjs"
import { compute, createProbe } from "./compute.mjs"
import { nextPrimary, hostFor } from "./cadence.mjs"
test("unrestricted first passes rotate across available hosts and respect explicit targets", () => {
  const occupied = new Set()
  const hosts = []
  for (let i = 0; i < total; i++) {
    const id = nextPrimary(occupied)
    assert.ok(Number.isInteger(id) && !occupied.has(id))
    hosts.push(hostFor(id))
    occupied.add(id)
  }
  for (let round = 0; round < 9; round++)
    assert.equal(new Set(hosts.slice(round * 17, round * 17 + 17)).size, 17)
  assert.equal(nextPrimary(occupied), undefined)
  occupied.delete(258)
  assert.equal(nextPrimary(occupied, "Gl 49"), undefined)
  assert.equal(nextPrimary(occupied, "51 Peg"), 258)
})
test("one CPU probe reuses its thread across methods and closes on a bad checksum", async () => {
  const threads = []
  const track = worker => threads.push(worker)
  process.on("worker", track)
  const probe = createProbe(true)
  try {
    assert.equal(threads.length, 0)
    const first = probe.compute(2, slice(2).buffer)
    const extra = slice(3)
    await assert.rejects(probe.compute(3, extra.buffer), /active measurement/)
    assert.deepEqual(await first, analyze(slice(2), 2))
    const scans = section(cadences, 262)
    const bytes = new TextEncoder().encode(JSON.stringify(scans))
    assert.deepEqual(await probe.compute(262, bytes.buffer), compare(scans, 262))
    assert.equal(bytes.byteLength, 0)
    assert.deepEqual(await probe.compute(3, extra.buffer), analyze(slice(3), 3))
    assert.equal(threads.length, 1)
    await assert.rejects(probe.compute(3, slice(2).buffer), /checksum/)
    await assert.rejects(probe.compute(4, slice(4).buffer), /checksum/)
  } finally {
    process.off("worker", track)
    await probe.close()
  }
  assert.equal(threads[0].threadId, -1)
})
test("cancelling a reused CPU probe never credits or transfers a later observation", async () => {
  const controller = new AbortController()
  const probe = createProbe(true, controller.signal)
  try {
    await probe.compute(2, slice(2).buffer)
    const next = probe.compute(3, slice(3).buffer)
    controller.abort()
    await assert.rejects(next, { name: "AbortError" })
    const skipped = slice(4)
    await assert.rejects(probe.compute(4, skipped.buffer), { name: "AbortError" })
    assert.ok(skipped.byteLength > 0)
  } finally {
    await probe.close()
  }
})
test("CPU probes transfer inputs, reject corrupt observations and respect cancellation", async () => {
  const sample = slice(2)
  const expected = analyze(sample, 2)
  assert.deepEqual(await compute(2, sample.buffer, true), expected)
  assert.equal(sample.byteLength, 0)
  await assert.rejects(compute(2, new ArrayBuffer(4), true), /checksum/)
  const controller = new AbortController()
  const pending = compute(2, slice(2).buffer, true, controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: "AbortError" })
})
import { analyze, rows, width, count } from "./science.mjs"
import {
  calibrate,
  simulate,
  summarize,
  gridCheck,
  gridIds,
} from "./calibration.mjs"
import { crossings } from "./science.mjs"
import { intervals } from "./interval.mjs"
import { timing, plantedBright } from "./calibration.mjs"
import {
  assignments,
  clusterStatus,
  fill,
  recover,
  runShard,
  merge,
  pulseVersion,
} from "./timing-cluster.mjs"
import {
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  rmdirSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { prepare as prepareDetector } from "./detector-check.mjs"
import { prepareTrial, assessTrial } from "./detector-trial.mjs"
import {
  score as scoreDetector,
  benchmark as detectorDigest,
} from "./channel-check.mjs"

test("detector benchmark pins public cases and separates synthetic counts from archive flags", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-channel-"))
  const out = join(dir, "inputs")
  t.after(() => {
    for (const name of readdirSync(out)) unlinkSync(join(out, name))
    rmdirSync(out)
    rmdirSync(dir)
  })
  const report = await prepareDetector(out)
  assert.equal(report.benchmark, detectorDigest)
  await assert.rejects(prepareDetector(out), /EEXIST/)
  const read = (name) =>
    JSON.parse(readFileSync(join(out, name + ".json"), "utf8"))
  for (const input of read("manifest").inputs) {
    const bytes = readFileSync(join(out, input.file))
    assert.equal(bytes.length, 273 * 256 * 4)
    assert.equal(createHash("sha256").update(bytes).digest("hex"), input.sha256)
  }
  const baseline = read("persistent-1")
  const short = read("interval-1")
  assert.deepEqual(scoreDetector(baseline).synthetic, {
    recovered: 2,
    planted: 5,
    extra: 0,
    nonTargets: 1019,
  })
  assert.deepEqual(scoreDetector(short).synthetic, {
    recovered: 4,
    planted: 5,
    extra: 8,
    nonTargets: 1019,
  })
  assert.deepEqual(
    scoreDetector(short).results[3].extra,
    [8, 40, 72, 104, 136, 168, 200, 232],
  )
  const cli = JSON.parse(
    execFileSync(
      process.execPath,
      ["detector-check.mjs", "score", join(out, "interval-1.json")],
      { encoding: "utf8" },
    ),
  )
  assert.deepEqual(cli, scoreDetector(short))
  assert.deepEqual(cli.results.at(-1), {
    name: "hip35136-window-3",
    offsets: [0],
    groundTruth: "unknown",
  })
  short.channels["hip35136-window-3"] = [3, 5, 9]
  assert.deepEqual(scoreDetector(short).synthetic, cli.synthetic)
  for (const offsets of [[-1], [256], [1.25], [0, 0], ["1"], null]) {
    assert.throws(
      () =>
        scoreDetector({
          ...baseline,
          channels: { ...baseline.channels, null: offsets },
        }),
      /offsets/,
    )
  }
  for (const changes of [
    { method: "bad" },
    { benchmark: "old" },
    { channels: {} },
    { notes: "PRIVATE" },
  ]) {
    assert.throws(() => scoreDetector({ ...baseline, ...changes }), /benchmark/)
  }
})

test("reviewer trials keep labels private, bind fresh samples and compare both baselines offline", (t) => {
  const root = mkdtempSync(join(tmpdir(), "listener-trial-"))
  const a = join(root, "a"),
    b = join(root, "b")
  const prediction = join(root, "predictions.json")
  t.after(() => {
    for (const dir of [a, b]) {
      const inputs = join(dir, "inputs")
      for (const name of readdirSync(inputs)) unlinkSync(join(inputs, name))
      rmdirSync(inputs)
      unlinkSync(join(dir, "reviewer.seed"))
      rmdirSync(dir)
    }
    unlinkSync(prediction)
    rmdirSync(root)
  })
  const trial = prepareTrial(a)
  assert.notEqual(prepareTrial(b).benchmark, trial.benchmark)
  assert.throws(() => prepareTrial(a), /EEXIST/)
  const inputs = join(a, "inputs")
  const template = join(inputs, "template.json")
  const manifest = JSON.parse(readFileSync(join(inputs, "manifest.json")))
  const plan = JSON.parse(readFileSync(template))
  assert.equal(trial.inputs, 16)
  assert.equal(readdirSync(inputs).length, 18)
  assert.doesNotMatch(
    JSON.stringify([trial, manifest, plan]),
    /seed|targets|persistent|limited|interference/,
  )
  assert.equal(new Set(manifest.inputs.map((r) => r.sha256)).size, 16)
  for (const row of manifest.inputs) {
    const bytes = readFileSync(join(inputs, row.file))
    assert.equal(bytes.length, rows * width * 4)
    assert.equal(createHash("sha256").update(bytes).digest("hex"), row.sha256)
    plan.channels[row.name] = intervals(
      new Float32Array(Uint8Array.from(bytes).buffer),
      0,
    ).map((r) => r.channel)
  }
  plan.method = "trial-1"
  writeFileSync(prediction, JSON.stringify(plan))
  const scored = assessTrial(a, prediction)
  assert.equal(scored.candidate.planted, 24)
  assert.equal(scored.candidate.nonTargets, 4072)
  assert.deepEqual(
    scored.candidate.byPower.map((r) => r.planted),
    [8, 8, 8],
  )
  assert.equal(scored.candidate.byPower[2].recovered, 8)
  assert.equal(
    scored.candidate.byPower.reduce((sum, r) => sum + r.recovered, 0),
    scored.candidate.recovered,
  )
  assert.equal(scored.candidate.groups.interference.extra, 32)
  assert.equal(scored.candidate.groups.null.extra, 0)
  assert.deepEqual(
    { ...scored.candidate, method: "interval-1" },
    scored.references[1],
  )
  assert.equal(scored.references[0].groups.interference.extra, 0)
  assert.doesNotMatch(
    JSON.stringify(scored),
    /sample-|reviewer|seed|offsets|targets/,
  )
  assert.deepEqual(assessTrial(a, prediction), scored)
  assert.throws(() => assessTrial(b, prediction), /benchmark/)
  writeFileSync(prediction, "PRIVATE")
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        ["detector-trial.mjs", "score", a, prediction],
        { stdio: "pipe" },
      ),
    (e) => {
      assert.match(e.stderr.toString(), /Invalid prediction JSON/)
      assert.doesNotMatch(e.stderr.toString(), /PRIVATE/)
      return true
    },
  )
  writeFileSync(join(inputs, "sample-01.f32"), "broken")
  assert.throws(() => assessTrial(a, template), /input changed/)
  writeFileSync(join(a, "reviewer.seed"), Buffer.alloc(32))
  assert.throws(() => assessTrial(a, template), /manifest mismatch/)
})

test("recording cache publishes complete bytes once and preserves competing files", async (t) => {
  const prior = process.env.LISTENER_RECORDING
  const raw = readFileSync(prior || "hip.fil")
  const dir = mkdtempSync(join(tmpdir(), "listener-recording-"))
  const file = join(dir, "hip.fil")
  process.env.LISTENER_RECORDING = file
  t.after(() => {
    if (prior === undefined) delete process.env.LISTENER_RECORDING
    else process.env.LISTENER_RECORDING = prior
    for (const name of readdirSync(dir)) unlinkSync(join(dir, name))
    rmdirSync(dir)
  })
  let downloads = 0
  const warnings = []
  t.mock.method(console, "warn", (message) => warnings.push(message))
  t.mock.method(globalThis, "fetch", async () => {
    downloads++
    return {
      ok: true,
      arrayBuffer: async () =>
        raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
    }
  })
  const [a, b, c, d] = await Promise.all(
    ["a", "b", "c", "d"].map((s) => import("./power.mjs?cache=" + s)),
  )
  const readers = await Promise.all([a.loadRecording(), b.loadRecording()])
  for (const read of readers) assert.deepEqual(read(2), slice(2))
  assert.equal(downloads, 2)
  if (warnings.length) {
    assert.equal(warnings.length, 2)
    for (const message of warnings)
      assert.match(message, /Using verified data in memory/)
    assert.deepEqual(readdirSync(dir), [])
    // A filesystem without hard links can still use a pre-seeded recording.
    writeFileSync(file, raw, { flag: "wx" })
  }
  assert.deepEqual(readdirSync(dir), ["hip.fil"])
  assert.deepEqual((await c.loadRecording())(3), slice(3))
  assert.equal(downloads, 2)
  const second = join(dir, "other.fil")
  process.env.LISTENER_RECORDING = second
  const pending = d.loadRecording()
  writeFileSync(second, "preserve this file", { flag: "wx" })
  await assert.rejects(pending, /Observation hash failed/)
  assert.equal(readFileSync(second, "utf8"), "preserve this file")
  assert.deepEqual(readdirSync(dir).sort(), ["hip.fil", "other.fil"])
})

test("all start positions match direct float32 injection and full interval scans", () => {
  const sample = slice(2)
  const result = timing(sample, 2)
  const trial = result.trials.find((t) => t.percent === 25 && t.channel === 539)
  const medians = Array.from(
    { length: rows },
    (_, t) => sample.slice(t * width, (t + 1) * width).sort()[128],
  )
  let direct = ""
  for (let start = 0; start <= 137; start++) {
    const data = sample.slice()
    for (let t = start; t < start + 136; t++)
      data[t * width + 27] += medians[t] * 0.25
    direct += intervals(data, 2).some((h) => h.channel === 539) ? "1" : "0"
  }
  assert.equal(direct, trial.trace)
  assert.equal(direct, "0".repeat(130) + "1".repeat(8))
  assert.equal(plantedBright(1, 1, 2, 25), 0)
  assert.equal(plantedBright(1, 1, 1, 25), 1)
})
test("pulse omission screen distinguishes a planted narrow peak and a broad pulse", () => {
  const data = new Float32Array(256 * 273)
  for (let i = 0; i < 273; i++)
    data.fill(1 + (i % 3) * 0.01, i * 256, (i + 1) * 256)
  data[20 * 256 + 65] = 100
  data.fill(2, 90 * 256, 91 * 256)
  const before = data.slice()
  assert.deepEqual(pulseOmissions(data), [
    { sample: 20, below: [3], flat: [] },
    { sample: 90, below: [], flat: [] },
  ])
  assert.deepEqual(data, before)
  assert.deepEqual(pulseOmissions(new Float32Array(273 * 256)), [])
})
test("distributed pulse checks restore cross-machine coincidences and reject altered files", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-pulse-"))
  const files = []
  t.after(() => {
    for (const file of files) unlinkSync(file)
    rmdirSync(dir)
  })
  for (const rank of [2, 3, 1])
    files.push((await runShard(dir, rank, 3, pulseVersion)).file)
  const result = merge(dir, 3, pulseVersion)
  assert.deepEqual(result.summary.robustShared, [74, 75])
  assert.deepEqual(
    result.summary.shared.find((e) => e.sample === 75),
    { sample: 75, windows: [209, 210, 211, 212], survivedAll: [210, 211] },
  )
  assert.throws(() => merge(dir, 3), /ENOENT/)
  await assert.rejects(runShard(dir, 2, 3, pulseVersion), /EEXIST/)
  const part = JSON.parse(readFileSync(files[0], "utf8"))
  part.reports.find((r) => r.hits.length).hits = []
  part.sha256 = createHash("sha256")
    .update(JSON.stringify(part.reports))
    .digest("hex")
  writeFileSync(files[0], JSON.stringify(part))
  assert.throws(() => merge(dir, 3, pulseVersion), /published reference/)
  assert.deepEqual(clusterStatus(dir, 3, pulseVersion).invalid, [2])
})
test("autonomous cluster workers share ranks, respect limits and resume without replacing other work", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-fill-"))
  const file = (rank) => join(dir, pulseVersion + "-" + rank + "-of-8.json")
  const lock = file(2) + ".working"
  mkdirSync(lock)
  t.after(() => {
    for (const name of readdirSync(dir)) {
      if (name.endsWith(".working")) rmdirSync(join(dir, name))
      else unlinkSync(join(dir, name))
    }
    rmdirSync(dir)
  })
  await assert.rejects(fill(dir, 8, pulseVersion, 0), /task limit/)
  await assert.rejects(fill(dir, 8, pulseVersion, 9), /task limit/)
  const stopped = await fill(dir, 8, pulseVersion, 8, AbortSignal.abort())
  assert.deepEqual(stopped.completed, [])
  const first = await fill(dir, 8, pulseVersion, 1)
  assert.deepEqual(first.completed, [1])
  assert.equal(first.windows, 32)
  const before = readFileSync(file(1))
  const launch = async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["timing-cluster.mjs", "pulse-fill", "8", dir, "2"],
      { timeout: 30000 },
    )
    return JSON.parse(stdout)
  }
  const reports = await Promise.all([launch(), launch(), launch()])
  assert.deepEqual(
    reports.flatMap((r) => r.completed).sort(),
    [3, 4, 5, 6, 7, 8],
  )
  assert.ok(reports.every((r) => r.windows === 64))
  const waiting = await fill(dir, 8, pulseVersion)
  assert.deepEqual(waiting.reserved, [2])
  assert.deepEqual(waiting.completed, [])
  assert.equal(waiting.status.verifiedWindows, 224)
  assert.deepEqual(readFileSync(file(1)), before)
  rmdirSync(lock)
  assert.deepEqual((await fill(dir, 8, pulseVersion)).completed, [2])
  assert.equal(merge(dir, 8, pulseVersion).windows, 256)
  writeFileSync(file(2), "malformed")
  const bad = await fill(dir, 8, pulseVersion)
  assert.deepEqual(bad.status.invalid, [2])
  assert.deepEqual(bad.completed, [])
  assert.equal(readFileSync(file(2), "utf8"), "malformed")
})
test("cluster partitions every window once and rejects missing, misplaced and changed outputs", async (t) => {
  for (const size of [1, 3, 8, 256]) {
    const ids = Array.from({ length: size }, (_, i) =>
      assignments(i + 1, size),
    ).flat()
    assert.deepEqual(
      ids.sort((a, b) => a - b),
      Array.from({ length: 256 }, (_, i) => i),
    )
  }
  assert.throws(() => assignments(0, 4))
  assert.throws(() => assignments(3, 2))
  assert.throws(() => assignments(1, 257))
  const dir = mkdtempSync(join(tmpdir(), "listener-timing-"))
  const files = []
  t.after(() => {
    for (const file of files) unlinkSync(file)
    rmdirSync(dir)
  })
  for (const rank of [3, 1, 2]) {
    if (rank === 2) assert.throws(() => merge(dir, 3), /ENOENT/)
    files.push((await runShard(dir, rank, 3)).file)
  }
  const result = merge(dir, 3)
  assert.equal(result.windows, 256)
  assert.deepEqual(
    result.summary.map((r) => r.recovered),
    [138, 39932, 123924, 140898],
  )
  assert.deepEqual(
    result.summary.map((r) => r.sometimes),
    [0, 30, 0, 0],
  )
  const part = JSON.parse(readFileSync(files[0], "utf8"))
  writeFileSync(files[0], JSON.stringify({ ...part, rank: 1 }))
  assert.throws(() => merge(dir, 3), /misplaced/)
  part.reports[0].trials[0].trace = "0"
  writeFileSync(files[0], JSON.stringify(part))
  assert.throws(() => merge(dir, 3), /Invalid/)
  part.sha256 = createHash("sha256")
    .update(JSON.stringify(part.reports))
    .digest("hex")
  writeFileSync(files[0], JSON.stringify(part))
  assert.throws(() => merge(dir, 3), /published reference/)
  assert.deepEqual(clusterStatus(dir, 3).invalid, [3])
})
test("cluster recovery reuses verified ranks and preserves missing and malformed inputs", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-recover-"))
  const out = join(dir, "repaired")
  const original = await runShard(dir, 1, 3, pulseVersion)
  const bad = join(dir, pulseVersion + "-2-of-3.json")
  const outputs = [1, 2, 3].map((rank) =>
    join(out, pulseVersion + "-" + rank + "-of-3.json"),
  )
  t.after(() => {
    for (const file of [...outputs, original.file, bad]) unlinkSync(file)
    rmdirSync(out)
    rmdirSync(dir)
  })
  const payload = JSON.parse(readFileSync(original.file, "utf8"))
  payload.notes = "private metadata"
  writeFileSync(original.file, JSON.stringify(payload))
  writeFileSync(bad, "{")
  const status = clusterStatus(dir, 3, pulseVersion)
  assert.deepEqual(status, {
    version: pulseVersion,
    size: 3,
    verifiedWindows: 86,
    remainingWindows: 170,
    missing: [3],
    invalid: [2],
  })
  await assert.rejects(recover(dir, 3, out), /No verified shards/)
  const recovered = await recover(dir, 3, out, pulseVersion)
  assert.equal(recovered.recomputedWindows, 170)
  assert.equal(recovered.mergedWindows, 256)
  assert.equal(recovered.sha256, merge(out, 3, pulseVersion).sha256)
  assert.equal(clusterStatus(out, 3, pulseVersion).remainingWindows, 0)
  assert.doesNotMatch(readFileSync(outputs[0], "utf8"), /private metadata/)
  assert.equal(readFileSync(bad, "utf8"), "{")
  assert.equal(readFileSync(original.file, "utf8"), JSON.stringify(payload))
  assert.deepEqual(clusterStatus(dir, 3, pulseVersion), status)
  await assert.rejects(recover(dir, 3, out, pulseVersion), /EEXIST/)
})
test("interval screen enforces exact thresholds, earliest ties and last sample", () => {
  const data = new Float32Array(width * rows).fill(1)
  for (let t = 0; t < rows; t++) {
    if (t < 72) data[t * width] = 1.25
    if (t < 73 || t >= 200) data[t * width + 1] = 1.25
    if (t >= 200) data[t * width + 2] = 1.25
    if (t % 3 === 0) data[t * width + 3] = 10
  }
  const hits = intervals(data, 1, true)
  assert.deepEqual(
    hits.map((h) => [h.channel, h.first, h.last, h.bright]),
    [
      [257, 1, 91, 73],
      [258, 183, 273, 73],
    ],
  )
  assert.equal(hits[1].trace, "0".repeat(200) + "1".repeat(73))
  assert.throws(() => intervals(data, 256))
  data[0] = NaN
  assert.throws(() => intervals(data, 0))
})
test("interval results agree with independent cumulative counts on all 65,536 channels", () => {
  let countExtra = 0,
    total = 0
  for (let id = 0; id < count; id++) {
    const data = slice(id)
    const actual = intervals(data, id, true)
    const medians = Array.from(
      { length: rows },
      (_, i) => data.slice(i * width, (i + 1) * width).sort()[128],
    )
    const sums = new Uint16Array(rows + 1)
    let index = 0
    for (let c = 0; c < width; c++) {
      let best = 0,
        last = 0
      for (let t = 1; t <= rows; t++) {
        sums[t] =
          sums[t - 1] +
          Number(data[(t - 1) * width + c] / medians[t - 1] >= 1.25)
        if (t >= 91 && sums[t] - sums[t - 91] > best) {
          best = sums[t] - sums[t - 91]
          last = t
        }
      }
      if (best < 73) continue
      const h = actual[index++]
      assert.equal(h.channel, id * width + c)
      assert.equal(h.last, last)
      assert.equal(h.bright, best)
      assert.equal(
        h.trace.slice(h.first - 1, h.last).split("1").length - 1,
        best,
      )
    }
    assert.equal(actual.length, index)
    total += index
    if (index) {
      const existing = crossings(data, id).channels
      for (const hit of actual)
        if (!existing.includes(hit.channel)) {
          assert.ok(id === 73 || id === 74)
          countExtra++
        }
    }
  }
  assert.deepEqual([total, countExtra], [199, 89])
})
test("calibration isolates planted carriers, excludes existing crossings and leaves samples unchanged", async () => {
  const data = new Float32Array(rows * width).fill(1)
  for (let t = 0; t < rows; t++) data[t * width + 17] = 5
  const copy = data.slice()
  const report = simulate(data, 0)
  assert.deepEqual(data, copy)
  assert.deepEqual(report.control, [17])
  assert.equal(report.trials.length, 24)
  assert.ok(report.trials.every((t) => t.channel !== 17 && !t.strongest))
  assert.deepEqual(
    summarize([report]).map((r) => r.recovered),
    [0, 3, 3, 3, 0, 0, 0, 0],
  )
  assert.deepEqual(
    summarize([report]).map((r) => r.intervalFound),
    [0, 3, 3, 3, 0, 3, 3, 3],
  )
  const paired = summarize([simulate(slice(73), 73)])
  assert.ok(paired.every((r) => r.attempts === 4 && r.paired === 3))
  assert.equal(paired[7].intervalFound, 3)
  assert.equal(paired[7].persistentFound, 0)
  await assert.rejects(calibrate(data.buffer, 0), /checksum/)
  const real = await calibrate(slice(2).buffer, 2)
  assert.deepEqual(
    summarize([real]).map((r) => r.recovered),
    [0, 2, 4, 4, 0, 0, 0, 0],
  )
  assert.equal(real.originalHits[0].channel, 512)
  const crowded = crossings(slice(110), 110)
  assert.equal(crowded.details.length, 49)
  assert.equal(crowded.result.hits, 49)
  assert.deepEqual(crowded.result, analyze(slice(110), 110))
  assert.equal(crowded.details.find((h) => h.channel === 28340).score, 63.09)
})
process.env.LISTENER_DB = ":memory:"
const { server, handleRequest } = await import("./server.mjs")
test("local probes use the pilot and lease clock after the request finishes arriving", async (t) => {
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  let cookie = ""
  async function request(action, body, during = () => {}) {
    let reply
    const req = {
      url: "/api/" + action,
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      socket: { remoteAddress: "127.0.0.2" },
      async *[Symbol.asyncIterator]() {
        const text = JSON.stringify(body)
        yield text.slice(0, 1)
        await during()
        yield text.slice(1)
      },
    }
    await handleRequest(req, {
      setHeader(name, value) {
        if (name === "Set-Cookie") cookie = value.split(";")[0]
      },
      writeHead() {},
      end(value) { reply = JSON.parse(value) },
    })
    return reply
  }
  const { player } = await request("pilot", {})
  assert.ok(player)
  const job = { id: 399, probe: "Slow", expectedPlayer: player }
  const first = await request("claim", job, () => { now += 35000 })
  assert.equal(first.expires, now + 120000)
  const second = await request("claim", job, () => { now = first.expires })
  assert.equal(second.expires, now + 120000)
  await request("stop", { ...job, expires: second.expires })
  const cancelled = await request("claim", job, () => request("logout", {}))
  assert.match(cancelled.error, /Pilot changed/)
  const state = await request("state", {})
  assert.equal(state.player, "")
  assert.ok(!state.active.some(row => row.player === player))
})
test("flat field, injected carrier, and intermittent impulse", () => {
  const data = new Float32Array(width * rows).fill(1)
  assert.equal(analyze(data, 0).hits, 0)
  data[0] = 1000
  assert.equal(analyze(data, 0).hits, 0)
  for (let t = 0; t < rows; t++) data[t * width + 45] = 2
  const result = analyze(data, 0)
  assert.equal(result.hits, 1)
  assert.equal(result.channel, 45)
})
test("column check excludes a stronger transient and keeps the earliest tied carrier", () => {
  const samples = new Float32Array(273 * 256).fill(1)
  for (let t = 0; t < 164; t++) {
    samples[t * 256 + 100] = samples[t * 256 + 7] = 1.25
    if (t < 163) samples[t * 256 + 1] = 8
  }
  const before = samples.slice()
  const result = byColumn(samples, 0)
  assert.equal(result.channel, 7)
  assert.equal(result.persistent, 164)
  assert.equal(result.hits, 2)
  assert.deepEqual(result, analyze(samples, 0))
  assert.deepEqual(samples, before)
})
test("frequency index checks a drifting candidate against both stationary and predicted controls", () => {
  const scans = Array.from({ length: 6 }, (_, i) => ({
    mjd: i / 288,
    hits: [],
  }))
  scans[0].hits = [
    [1050, 4, 10],
    [1126, 4, 90],
    [1060, -4, 12],
    [1070, 4, 20],
  ]
  for (const i of [2, 4])
    scans[i].hits = [
      [1070 + i * 0.0012, 4, 20],
      [1060 - i * 0.0012, -4, 12],
      [1050 + i * 0.0012, 4, 10],
    ]
  scans[1].hits = [[1060, 0, 1]]
  scans[5].hits = [[1070.006, 0, 1]]
  const before = structuredClone(scans)
  const result = byFrequency(scans, 256, "51 Peg")
  assert.deepEqual(result, {
    method: "cadence-1",
    host: "51 Peg",
    input: 3,
    recurring: 3,
    vetoed: 2,
    hits: 1,
    frequency: 1050,
    drift: 4,
    snr: 10,
  })
  assert.deepEqual(result, compare(scans, 256))
  assert.deepEqual(scans, before)
})
test("both radio calculations agree across every archived six-pointing window", () => {
  for (let id = count; id < total; id++)
    checkedCadence(section(cadences, id), id)
})
test("archive checks and deterministic benchmark across all windows", () => {
  assert.throws(() => slice(-1))
  assert.throws(() => slice(count))
  assert.equal(analyze(slice(2), 2).channel, 512)
  assert.equal(
    Array.from({ length: count }, (_, id) =>
      checkedPower(slice(id), id),
    ).filter((r) => r.hits).length,
    63,
  )
})
test("leased window, validation, verification, session recovery and concurrency", async (t) => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => server.close())
  const base = "http://127.0.0.1:" + server.address().port + "/api/"
  function client() {
    let cookie = ""
    return async (action, data, format = (value) => value) => {
      const response = await fetch(base + action, {
        method: data ? "POST" : "GET",
        headers: { cookie: format(cookie), "Content-Type": "application/json" },
        body: JSON.stringify(data),
      })
      cookie = response.headers.get("set-cookie")?.split(";")[0] || cookie
      return response.json()
    }
  }
  const a = client(),
    b = client()
  const user = { name: "observer", password: "test-only-phrase" }
  assert.equal(
    (await a("account", { ...user, register: true })).player,
    user.name,
  )
  for (const separator of [";", "; ", ";  ", ";\t"]) {
    const state = await a("state", undefined, (value) =>
      ["other_listener=unused", value, "registration=unused"].join(separator),
    )
    assert.equal(state.player, user.name)
  }
  assert.equal((await a("state", undefined, (value) => value + "x")).player, "")
  await a("logout", {})
  const staleClaim = { id: 2, probe: "Voyager", expectedPlayer: "Former" }
  assert.match((await a("claim", staleClaim)).error, /Pilot changed/)
  assert.equal((await a("state")).player, "")
  assert.ok((await a("account", { ...user, password: "wrong-secret" })).error)
  assert.equal((await a("account", user)).player, user.name)
  assert.match((await a("claim", staleClaim)).error, /Pilot changed/)
  const job = { id: 2, probe: "Voyager" }
  const contenders = await Promise.all([a("claim", job), b("claim", job)])
  assert.equal(contenders.filter((x) => x.error).length, 1)
  const [first, second] = contenders[0].error ? [b, a] : [a, b]
  assert.ok((await first("submit", { id: 2, result: {} })).error)
  const response = await fetch(base + "data/2")
  const task = {
    id: 2,
    result: analyze(new Float32Array(await response.arrayBuffer()), 2),
  }
  const expires = contenders.find((r) => !r.error).expires
  assert.ok(Number.isSafeInteger(expires))
  const oldLease = { ...job, expires: expires - 1 }
  await first("stop", oldLease)
  assert.match(
    (await first("submit", { ...task, ...oldLease })).error,
    /replaced/,
  )
  assert.equal((await first("submit", { ...task, ...job, expires })).points, 10)
  assert.ok((await first("claim", job)).error)
  assert.ok((await first("submit", task)).error)
  assert.equal((await second("claim", job)).id, 2)
  assert.equal((await second("submit", task)).points, 25)
  assert.equal((await a("state")).leaderboard.length, 2)
  const pollWorker = (cursor, tag = "") => fetch(base + "state", { headers: {
    "X-Listener-Runs": cursor, "X-Listener-View": "worker", "If-None-Match": tag,
  } })
  const initialPoll = await pollWorker("start")
  assert.equal(initialPoll.headers.get("etag"), null)
  const initialView = await initialPoll.json()
  assert.equal(initialView.runs.length, 2)
  assert.equal(initialView.base, null)
  assert.equal("reviews" in initialView, false)
  assert.equal("leaderboard" in initialView, false)
  const nextPoll = await pollWorker(initialView.cursor)
  const workerTag = nextPoll.headers.get("etag")
  assert.ok(workerTag)
  assert.deepEqual((await nextPoll.json()).runs, [])
  const suggestion = {
    id: 2,
    provider: "Ollama",
    model: "model-id",
    followup: "Instrument check",
  }
  assert.ok((await first("review", { ...suggestion, id: 1 })).error)
  await first("review", suggestion)
  assert.equal((await a("state")).reviews[0].followup, "Instrument check")
  assert.equal((await pollWorker(initialView.cursor, workerTag)).status, 304)
  const browser = await fetch(base + "state", { headers: { "If-None-Match": workerTag } })
  assert.equal(browser.status, 200)
  assert.equal((await browser.json()).reviews[0].followup, "Instrument check")
  const scans = await a("cadence/256")
  assert.equal(scans.length, 6)
  assert.equal((await a("claim", { id: 256, probe: "Voyager" })).id, 256)
  const live = await pollWorker(initialView.cursor, workerTag)
  assert.equal(live.status, 200)
  assert.ok((await live.json()).active.some(r => r.id === 256))
  assert.equal(
    (await a("submit", { id: 256, result: compare(scans, 256) })).points,
    10,
  )
  const added = await (await pollWorker(initialView.cursor, workerTag)).json()
  assert.equal(added.base, initialView.cursor)
  assert.deepEqual(added.runs.map(r => r.id), [256])
  const pair = [client(), client()]
  const assigned = await Promise.all(
    pair.map((c) => c("claim", { host: "51 Peg", probe: "Test" })),
  )
  assert.deepEqual(assigned.map((r) => r.id).sort(), [257, 258])
  await Promise.all(pair.map((c) => c("stop", {})))
  const fleet = client()
  const pilot = await fleet("pilot", {})
  assert.ok((await fleet("team", { team: "PII space" })).error)
  await fleet("team", { team: "Lab-24" })
  assert.equal((await fleet("state")).team, "LAB-24")
  assert.ok((await fleet("evidence/262")).error)
  const claims = await Promise.all(
    [261, 262, 263].map((id) => fleet("claim", { id, probe: "Voyager" })),
  )
  assert.ok(claims.every((c) => c.player === pilot.player))
  assert.ok((await fleet("claim", { id: 264, probe: "Voyager" })).error)
  await fleet("stop", { id: 261 })
  assert.equal((await fleet("state")).active.length, 2)
  const result = compare(await fleet("cadence/262"), 262)
  assert.equal((await fleet("submit", { id: 262, result })).points, 10)
  assert.equal((await fleet("state")).active[0].id, 263)
  await fleet("team", { team: "" })
  assert.equal(
    (await fleet("state")).runs.find((r) => r.id === 262).team,
    "LAB-24",
  )
  const registry = await b("evidence/262")
  assert.deepEqual(registry.measurement, result)
  assert.equal(registry.provenance.pointings.length, 6)
  assert.equal(registry.window, 263)
  assert.equal(registry.provenance.pointings[0].hits, undefined)
  const cadenceBytes = await (await fetch(base + "cadence/262")).arrayBuffer()
  assert.equal((await replay(registry, cadenceBytes)).hits, 2)
  assert.equal(registry.release.key, "cadence-v1/cadence-1/6")
  const { release, ...legacy } = registry
  assert.equal((await replay(legacy, cadenceBytes)).key, release.key)
  await assert.rejects(
    replay(
      { ...registry, release: { ...release, key: "spoof" } },
      cadenceBytes,
    ),
    /metadata/,
  )
  const powerRecord = await b("evidence/2")
  const samples = slice(2).buffer
  assert.equal((await replay(powerRecord, samples)).window, 3)
  for (const [record, bytes] of [
    [registry, cadenceBytes],
    [powerRecord, samples],
  ]) {
    const { verified, packet } = await createPacket(
      { ...record, notes: "PRIVATE REVIEW" },
      bytes,
      record.id,
    )
    assert.deepEqual(await replayPacket(packet), verified)
    const { replayWorksheet } = await import("./cases.mjs")
    const sheet = await replayWorksheet(packet)
    assert.ok(sheet.includes(verified.key))
    assert.doesNotMatch(
      sheet,
      /PRIVATE REVIEW|submissions|player|observationBase64/,
    )
    if (record.id === 2) {
      assert.ok(
        sheet.includes(
          stability(slice(2), record.measurement.channel).join(" / "),
        ),
      )
      assert.ok(sheet.includes(record.measurement.frequency.toFixed(6)))
      assert.match(sheet, /273 \| 1 \| 273 \| 0 \|/)
      assert.match(sheet, /62 of 63/)
    } else {
      assert.ok(
        sheet.includes("| 1681.417803 | -0.039412 | 10.627429 | 0 | 0 | 4 |"),
      )
    }
    const modified = JSON.parse(packet)
    modified.evidence.notes = "PRIVATE REVIEW"
    assert.equal(await replayWorksheet(JSON.stringify(modified)), sheet)
    modified.evidence.measurement.hits = 0
    await assert.rejects(
      replayWorksheet(JSON.stringify(modified)),
      /measurement/,
    )
    assert.doesNotMatch(packet, /PRIVATE REVIEW|"submissions"|"player"/)
    const obj = JSON.parse(packet)
    assert.deepEqual(
      Buffer.from(obj.observationBase64, "base64"),
      Buffer.from(bytes),
    )
    const bad = (data) => replayPacket(JSON.stringify({ ...obj, ...data }))
    await assert.rejects(bad({ observationBase64: "!" }), /encoding/)
    await assert.rejects(bad({ observationBase64: "AAAA" }), /checksum/)
    await assert.rejects(
      bad({ evidence: { ...obj.evidence, measurement: {} } }),
      /measurement/,
    )
    await assert.rejects(
      bad({ evidence: { ...obj.evidence, release: null } }),
      /Choose/,
    )
  }
  await assert.rejects(replayPacket("x".repeat(packetLimit + 1)), /2 MiB/)
  await assert.rejects(replayPacket("{"), /Invalid replay JSON/)
  const temp = mkdtempSync(join(tmpdir(), "listener-replay-"))
  const file = join(temp, "packet.json")
  const powerFile = join(temp, "private-filename.json")
  writeFileSync(file, (await createPacket(registry, cadenceBytes, 262)).packet)
  writeFileSync(powerFile, (await createPacket(powerRecord, samples, 2)).packet)
  t.after(() => {
    unlinkSync(file)
    unlinkSync(powerFile)
    rmdirSync(temp)
  })
  const cliBatch = ["verify-evidence.mjs", "--batch", file, powerFile, file]
  const worksheet = execFileSync(
    process.execPath,
    ["verify-evidence.mjs", "--worksheet", file],
    { encoding: "utf8" },
  )
  assert.match(worksheet, /Verified measurement/)
  assert.match(worksheet, /1681\.417803/)
  const sheets = (...paths) =>
    execFileSync(
      process.execPath,
      ["verify-evidence.mjs", "--worksheets", ...paths],
      {
        encoding: "utf8",
        stdio: "pipe",
      },
    )
  const book = sheets(file, powerFile, file)
  assert.equal(book, sheets(powerFile, file, file))
  assert.match(book, /Duplicate files · 1/)
  assert.match(book, /Flagged windows · 2/)
  assert.equal(book.match(/## Verified measurement/g).length, 2)
  assert.ok(book.includes(worksheet.trim()))
  assert.match(book, /Peak channel/)
  assert.doesNotMatch(book, /private-filename|observationBase64|player/)
  assert.throws(
    () => sheets(file, join(temp, "PRIVATE")),
    (err) => {
      assert.equal(err.status, 1)
      assert.match(err.stderr, /Excluded file positions 2/)
      assert.match(err.stdout, /Rejected files · 1/)
      assert.doesNotMatch(err.stdout + err.stderr, /PRIVATE/)
      return true
    },
  )
  const { reviewBatch } = await import("./cases.mjs")
  const emptyBook = await reviewBatch([{ size: 1, text: async () => "{" }])
  assert.equal(emptyBook.markdown, "")
  assert.deepEqual(emptyBook.audit.rejected, [1])
  const audit = JSON.parse(
    execFileSync(process.execPath, cliBatch, { encoding: "utf8" }),
  )
  assert.deepEqual(
    audit.windows.map((r) => r.window),
    [3, 263],
  )
  assert.equal(audit.flaggedWindows, 2)
  assert.equal(audit.duplicates, 1)
  assert.deepEqual(audit.rejected, [])
  assert.doesNotMatch(
    JSON.stringify(audit),
    /private-filename|observationBase64|player/,
  )
  assert.throws(
    () => execFileSync(process.execPath, [...cliBatch, join(temp, "PRIVATE")]),
    (err) => {
      assert.equal(err.status, 1)
      assert.doesNotMatch(err.stdout.toString(), /PRIVATE/)
      assert.deepEqual(JSON.parse(err.stdout).rejected, [4])
      return true
    },
  )
  const ctl = new AbortController()
  let reads = 0
  const item = {
    size: packetLimit,
    text: async () => {
      reads++
      return readFileSync(file, "utf8")
    },
  }
  await assert.rejects(replayBatch(Array(401).fill(item)), /400/)
  assert.equal(reads, 0)
  await assert.rejects(
    replayBatch([item, item], ctl.signal, () => ctl.abort()),
    { name: "AbortError" },
  )
  assert.equal(reads, 1)
  assert.deepEqual(
    (await replayBatch([{ ...item, size: packetLimit + 1 }])).rejected,
    [1],
  )
  assert.equal(reads, 1)
  assert.match(
    execFileSync(process.execPath, ["verify-evidence.mjs", file], {
      encoding: "utf8",
    }),
    /cadence-v1\/cadence-1\/6/,
  )
  await assert.rejects(replay(powerRecord, cadenceBytes), /checksum/)
  await assert.rejects(replay(registry, cadenceBytes, 263), /checksum/)
  await assert.rejects(
    replay({ ...registry, host: "Gl 49" }, cadenceBytes),
    /metadata/,
  )
  await assert.rejects(
    replay(
      {
        ...registry,
        provenance: { ...registry.provenance, data: "https://example.org/" },
      },
      cadenceBytes,
    ),
    /metadata/,
  )
  await assert.rejects(
    replay({ ...registry, measurement: { ...result, hits: 0 } }, cadenceBytes),
    /measurement/,
  )
  new Uint8Array(samples)[42] ^= 1
  await assert.rejects(replay(powerRecord, samples), /checksum/)
  assert.equal((await b("evidence/2")).submissions.length, 2)
  await fleet("stop", { id: 263 })
  const agents = Array.from({ length: 32 }, client)
  const results = await Promise.all(
    agents.map((c) => c("claim", { id: 0, probe: "Oracle" })),
  )
  assert.equal(results.filter((x) => !x.error).length, 1)
  const winner = agents[results.findIndex((x) => !x.error)]
  await winner("stop", {})
  assert.equal((await a("state")).active.length, 0)
  const origin = new URL(base).origin
  const logs = []
  const recorder = { origin, log: (r) => logs.push(r) }
  assert.ok(
    (await a("claim", { id: 399, verify: true, probe: "Repeat" })).error,
  )
  const targeted = { ...recorder, verify: true, verifyWindow: 263 }
  for (const invalid of [
    { verifyWindow: 0 },
    { verifyWindow: 401 },
    { verifyWindow: 1.5 },
    { verify: false },
    { verify: "priority" },
    { continuous: true },
    { limit: 2 },
    { campaign: "hip35136-v1" },
    { host: "Gl 49" },
  ])
    await assert.rejects(work({ ...targeted, ...invalid }), /VERIFY_WINDOW/)
  assert.equal(await work({ ...targeted, verifyWindow: 400 }), 0)
  assert.equal(logs.length, 0)
  const replayDir = mkdtempSync(join(tmpdir(), "listener-replays-"))
  t.after(() => {
    for (const file of readdirSync(replayDir)) unlinkSync(join(replayDir, file))
    rmdirSync(replayDir)
  })
  assert.equal(
    await work({
      ...recorder,
      host: "51 Peg",
      verify: true,
      verifyFilter: "unmatched",
      replayDir,
      slots: 2,
    }),
    1,
  )
  assert.equal(logs[0].points, 25)
  assert.equal(logs[0].archiveMatch, "unmatched")
  assert.equal(logs[0].window, 263)
  assert.match(logs[0].replayFile, /^listener-replay-263-[a-f0-9]{12}\.json$/)
  const savedPacket = readFileSync(join(replayDir, logs[0].replayFile), "utf8")
  assert.deepEqual(
    await replayPacket(savedPacket),
    await replay(registry, cadenceBytes),
  )
  assert.doesNotMatch(savedPacket, /"player"|"submissions"|"probe"|"cookie"/)
  assert.equal(await work({ ...recorder, host: "HIP 35136" }), 1)
  assert.equal(logs[1].points, 10)
  assert.equal(await work({ ...recorder, host: "Gl 49", verify: true }), 0)
  await assert.rejects(work({ origin: "http://example.com" }), /loopback/)
  await assert.rejects(work({ origin, limit: -1 }), /WINDOWS/)
  await assert.rejects(work({ origin, slots: 4 }), /PROBES/)
  const batch = []
  assert.equal(
    await work({
      origin,
      host: "Gl 49",
      slots: 3,
      limit: 3,
      team: "Cluster",
      registryDir: replayDir,
      log: (r) => batch.push(r),
    }),
    3,
  )
  const summary = batch.pop()
  assert.equal(summary.validatedWindows, 3)
  assert.match(summary.registryFile, /^listener-run-[a-f0-9]{16}\.json$/)
  const firstFile = readFileSync(join(replayDir, summary.registryFile), "utf8")
  const { prepareRegistry } = await import("./registry.mjs")
  assert.deepEqual(
    prepareRegistry(JSON.parse(firstFile)).map((row) => row.id + 1),
    batch.map((r) => r.window).sort((a, b) => a - b),
  )
  assert.doesNotMatch(
    firstFile,
    /CLUSTER|Listener CPU|"player"|"team"|"probe"|"cookie"/,
  )
  assert.equal(new Set(batch.map((r) => r.player)).size, 1)
  assert.equal(new Set(batch.map((r) => r.window)).size, 3)
  assert.equal(
    (await a("state")).runs.filter((r) => r.team === "CLUSTER").length,
    3,
  )
  const priority = []
  assert.equal(
    await work({
      origin,
      verify: "priority",
      host: "51 Peg",
      limit: 2,
      slots: 2,
      registryDir: replayDir,
      log: (e) => priority.push(e),
    }),
    2,
  )
  const secondFile = priority.pop().registryFile
  assert.notEqual(secondFile, summary.registryFile)
  assert.equal(
    readFileSync(join(replayDir, summary.registryFile), "utf8"),
    firstFile,
  )
  const snapshot = JSON.parse(readFileSync(join(replayDir, secondFile), "utf8"))
  assert.equal(prepareRegistry(snapshot).length, 2)
  assert.ok(snapshot.results.find((r) => r.id === 262).repeatChecks >= 1)
  assert.deepEqual(priority.map((e) => e.points).sort(), [10, 25])
  assert.ok(priority.every((e) => e.host === "51 Peg"))
  const exact = {
    ...targeted,
    campaign: "cadence-v1",
    host: "51 Peg",
    sessionFile: join(replayDir, "repeat.session"),
  }
  assert.equal(await work(exact), 1)
  assert.equal(logs.at(-1).window, 263)
  assert.equal(logs.at(-1).points, 25)
  assert.equal(await work(exact), 0)
  assert.equal(await work(targeted), 0)
  assert.equal((await a("state")).active.length, 0)
  const distributed = []
  await work({
    origin,
    limit: 3,
    slots: 3,
    log: (e) => distributed.push(e.host),
  })
  assert.equal(new Set(distributed).size, 3)
  assert.equal((await a("state")).active.length, 0)
  await assert.rejects(work({ origin, verify: "invalid" }), /VERIFY/)
  await assert.rejects(work({ origin, campaign: "unknown" }), /CAMPAIGN/)
  await assert.rejects(
    work({ origin, campaign: "cadence-v1", host: "HIP 35136" }),
    /target/,
  )
  const scoped = []
  await work({
    origin,
    campaign: "hip35136-v1",
    slots: 2,
    limit: 2,
    log: (r) => scoped.push(r),
  })
  assert.equal(scoped.length, 2)
  assert.ok(
    scoped.every(
      (r) =>
        r.host === "HIP 35136" && r.key.startsWith("hip35136-v1/persistent-1/"),
    ),
  )
  // Simulate restarting the CLI while a previous process still owns leases.
  const saved = readFileSync(exact.sessionFile, "utf8")
  const { cookie, player } = JSON.parse(saved)
  const sibling = client()
  const leases = []
  for (let i = 0; i < 3; i++) {
    const lease = await sibling(
      "claim",
      { next: true, expectedPlayer: player, probe: "Existing " + i },
      () => cookie,
    )
    assert.equal(lease.player, player)
    leases.push(lease)
  }
  const resumed = {
    ...recorder,
    sessionFile: exact.sessionFile,
    slots: 3,
    limit: 2,
  }
  const busyPlan = await work({ ...resumed, plan: true })
  assert.equal(busyPlan.launchableNow, 0)
  assert.deepEqual(busyPlan.firstWave, [])
  assert.ok(busyPlan.next)
  const busyBudget = await work({ ...resumed, plan: true, observationBudget: 10000000 })
  assert.deepEqual(busyBudget.budgetedFirstWave, [])
  assert.ok(busyBudget.budgetedWindows.length)
  assert.equal(busyBudget.firstOverBudget, null)
  assert.equal(await work(resumed), 0)
  assert.equal(logs.at(-1).availableProbes, 0)
  const released = leases.pop()
  await sibling("stop", { id: released.id }, () => cookie)
  assert.equal((await work({ ...resumed, plan: true })).launchableNow, 1)
  assert.equal(await work(resumed), 2)
  const remaining = (await a("state")).active
  assert.equal(remaining.length, 2)
  for (const lease of leases) {
    assert.ok(remaining.some((r) =>
      r.id === lease.id && r.player === player && r.expires === lease.expires,
    ))
    await sibling("stop", { id: lease.id }, () => cookie)
  }
  assert.equal(readFileSync(exact.sessionFile, "utf8"), saved)
  assert.equal((await a("state")).active.length, 0)
})
import {
  claimWindow,
  probeLabel,
  submitMeasurement,
  RequestRefused,
} from "./submission.ts"
test("lost browser launch replies recover only one exact assignment without claiming twice", async () => {
  const player = "Pilot",
    name = "Leviathan / " + "V".repeat(18)
  const host = "HIP 35136",
    campaign = "hip35136-v1"
  const request = { host, campaign, next: true }
  const expires = Date.now() + 120000
  async function launch(change, target = request) {
    const actions = []
    let probe
    const api = async (action, body) => {
      actions.push(action)
      if (action === "claim") {
        probe = body.probe
        assert.equal(body.expectedPlayer, player)
        assert.equal(probeLabel(probe), name)
        assert.ok(probe.length <= 50)
        throw new TypeError("Disconnected")
      }
      const lease = { id: 4, expires, player, probe }
      return change(lease)
    }
    try {
      return await claimWindow(api, player, name, target)
    } finally {
      assert.deepEqual(actions, ["claim", "state"])
    }
  }
  const recover = (lease) => ({
    player,
    active: [{ ...lease, probe: name, id: 3 }, lease],
  })
  assert.equal((await launch(recover)).id, 4)
  assert.equal((await launch(recover, { id: 4 })).id, 4)
  await assert.rejects(launch(recover, { id: 3 }), /match/)
  await assert.rejects(
    launch(recover, { host, campaign: "cadence-v1" }),
    /match/,
  )
  await assert.rejects(launch(recover, { host: "51 Peg" }), /match/)
  await assert.rejects(
    launch((l) => ({ player: "Other", active: [l] })),
    /Pilot changed/,
  )
  for (const change of [
    (l) => [],
    (l) => [l, l],
    (l) => [{ ...l, player: "Other" }],
    (l) => [{ ...l, probe: name }],
  ]) {
    await assert.rejects(
      launch((l) => ({ player, active: change(l) })),
      /confirm/,
    )
  }
  let count = 0
  await assert.rejects(
    claimWindow(
      async () => {
        count++
        throw new RequestRefused("Denied")
      },
      player,
      name,
      request,
    ),
    /Denied/,
  )
  assert.equal(count, 1)
})
test("browser submissions require an exact lease and matching measurement receipt", async () => {
  const lease = {
    player: "Pilot",
    probe: "Voyager",
    id: 2,
    expires: Date.now() + 120000,
  }
  const result = analyze(slice(2), 2)
  const receipt = { ...lease, points: 10, result }
  const lost = new TypeError("Network interruption")
  for (const changed of [
    { expires: lease.expires + 1 },
    { player: "Other" },
    { probe: "Other" },
    { id: 1 },
  ]) {
    const requests = []
    const api = async (action) => {
      requests.push(action)
      if (action === "submit") throw lost
      return {
        player: lease.player,
        active: [{ ...lease, ...changed }],
        runs: [],
      }
    }
    await assert.rejects(submitMeasurement(api, lease, result), lost)
    assert.deepEqual(requests, ["submit", "state"])
  }
  for (const bad of [
    null,
    { ...receipt, points: 1000 },
    { ...receipt, result: { ...result, hits: 99 } },
  ]) {
    await assert.rejects(
      submitMeasurement(async () => bad, lease, result),
      /receipt/,
    )
  }
  let count = 0
  await assert.rejects(
    submitMeasurement(
      async () => {
        count++
        throw new RequestRefused("Rejected")
      },
      lease,
      result,
    ),
    /Rejected/,
  )
  assert.equal(count, 1)
  await assert.rejects(
    submitMeasurement(
      async (action) => {
        if (action === "submit") throw lost
        return { player: "Other", runs: [receipt], active: [] }
      },
      lease,
      result,
    ),
    /Pilot changed/,
  )
  const requests = []
  await assert.rejects(
    submitMeasurement(
      async (action) => {
        requests.push(action)
        if (action === "submit") throw lost
        return { player: lease.player, runs: [], active: [lease] }
      },
      lease,
      result,
    ),
    lost,
  )
  assert.deepEqual(requests, ["submit", "state", "submit", "state"])
})
test("CPU observation budget is shared across simultaneous probes and charged again for retries", async t => {
  const origin = "http://127.0.0.1:5190"
  const player = "BudgetPilot", logs = [], active = new Set()
  let next = 0, reads = 0, fail = false, requests = 0
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests++
    const [, , action, index] = new URL(url).pathname.split("/")
    if (action === "pilot") return Response.json({ player },
      { headers: { "set-cookie": "listener=" + "a".repeat(48) } })
    if (action === "state") return Response.json({ player, runs: [], active: [] })
    if (action === "claim") {
      const id = next++
      active.add(id)
      return Response.json({ id, player, probe: JSON.parse(options.body).probe, expires: Date.now() + 60000 })
    }
    if (action === "data") {
      reads++
      if (fail) return new Response(null, { status: 503 })
      return new Response(slice(Number(index)).buffer)
    }
    if (action === "submit" || action === "stop") {
      const body = JSON.parse(options.body)
      assert.ok(active.delete(body.id))
      return Response.json({ points: 10, result: body.result })
    }
    assert.fail(action)
  })
  const size = 273 * 256 * 4
  const config = { origin, host: "HIP 35136", slots: 3, limit: 6,
    observationBudget: 3 * size - 1, log: row => logs.push(row) }
  for (const invalid of [0, -1, 1.2, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    await assert.rejects(work({ ...config, observationBudget: invalid }), /OBSERVATION_BYTES/)
  assert.equal(requests, 0)
  const plan = await work({ ...config, plan: true })
  assert.equal(plan.withinBudget, 2)
  assert.equal(plan.budgetedBytes, 2 * size)
  assert.equal(plan.forecast.observationBytes, 6 * size)
  assert.deepEqual(plan.budgetedFirstWave, plan.firstWave.slice(0, 2).map(
    row => ({ ...row, observationBytes: size }),
  ))
  assert.deepEqual(plan.budgetedWindows, plan.budgetedFirstWave)
  assert.deepEqual(plan.firstOverBudget, {
    ...plan.firstWave[2], observationBytes: size, shortByBytes: 1,
  })
  assert.equal(plan.remainingBytes, size - 1)
  const tiny = await work({ ...config, plan: true, observationBudget: 1 })
  assert.deepEqual(tiny.budgetedFirstWave, [])
  assert.deepEqual(tiny.budgetedWindows, [])
  assert.equal(tiny.firstOverBudget.shortByBytes, size - 1)
  assert.equal(tiny.remainingBytes, 1)
  assert.equal(reads, 0)
  assert.equal(await work(config), 2)
  assert.equal(active.size, 0)
  assert.equal(reads, 2)
  assert.equal(next, 2, "no third claim when the remaining bytes cannot cover another observation")
  assert.equal(logs.filter(row => row.stoppedOnObservationBudget).length, 1)
  assert.ok(logs.every(row => row.chargedBytes <= 2 * size))
  fail = true
  assert.equal(await work({ ...config, slots: 1, observationBudget: size }), 0)
  assert.equal(reads, 3)
  assert.equal(active.size, 0)
  assert.ok(logs.at(-1).stoppedOnObservationBudget)
  assert.equal(logs.at(-1).chargedBytes, size)
})
test("CPU budget preflight skips guest creation, team changes and idle waits below the scoped minimum", async t => {
  const dir = mkdtempSync(join(tmpdir(), "listener-budget-"))
  t.after(() => rmdirSync(dir))
  let requests = 0
  t.mock.method(globalThis, "fetch", async () => {
    requests++
    throw Error("Unexpected network request.")
  })
  const logs = []
  const config = {
    origin: "http://127.0.0.1:5190", sessionFile: join(dir, "worker.session"),
    team: "Fleet", slots: 3, log: row => logs.push(row),
  }
  const size = id => Buffer.byteLength(JSON.stringify(section(cadences, id)))
  const hip = 273 * 256 * 4
  const peg = Math.min(...Array.from({length: 9}, (_, i) => size(256 + i)))
  for (const [settings, minimum] of [
    [{ campaign: "hip35136-v1", continuous: true }, hip],
    [{ host: "51 Peg", verify: true, continuous: true, newFlagsOnly: true, minutes: 3 }, peg],
    [{ verify: true, verifyWindow: 263 }, size(262)],
  ]) {
    assert.equal(await work({ ...config, ...settings, observationBudget: minimum - 1 }), 0)
    assert.deepEqual(logs.pop(), {
      stoppedOnObservationBudget: true, observationBudget: minimum - 1,
      chargedBytes: 0, minimumObservationBytes: minimum,
    })
  }
  assert.equal(requests, 0)
  assert.deepEqual(readdirSync(dir), [])
})
test("CPU fleet reconciles lost writes by probe, retries reads and rejects false receipts", async (t) => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => server.close())
  const origin = "http://127.0.0.1:" + server.address().port
  const real = globalThis.fetch
  let claims = 0,
    submits = 0,
    reads = 0,
    mode = "recover"
  const lost = () => {
    throw new TypeError("socket closed")
  }
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const action = new URL(url).pathname.split("/")[2]
    if (action === "claim" && ++claims === 1)
      return new Response(null, { status: 409 })
    if (action === "data" && ++reads === 1)
      return new Response(null, { status: 503 })
    if (action === "submit" && ++submits === 1) return lost()
    if (action === "submit" && mode === "false")
      return Response.json({ points: 10, result: {} })
    if (action === "submit" && mode === "denied")
      return new Response(null, { status: 403 })
    const response = await real(url, options)
    if (mode === "recover" && (action === "claim" || action === "submit")) {
      assert.equal(response.status, 200)
      await response.json()
      return lost()
    }
    return response
  })
  const logs = []
  const config = { origin, host: "HIP 35136", log: (r) => logs.push(r) }
  assert.equal(await work({ ...config, slots: 3, limit: 3 }), 3)
  assert.equal(new Set(logs.map((r) => r.window)).size, 3)
  assert.deepEqual([claims, reads, submits], [4, 4, 4])
  mode = "false"
  await assert.rejects(work(config), /receipt/)
  mode = "denied"
  await assert.rejects(work(config), /403/)
  assert.equal(submits, 6)
  assert.equal(logs.length, 3)
  const state = await (await real(origin + "/api/state")).json()
  assert.equal(state.active.length, 0)
  assert.equal(state.runs.filter((r) => r.player === logs[0].player).length, 3)
})
test("CPU first-pass flag stops continuous refill while another probe finishes and exports a checked replay", async (t) => {
  const { source, sha, band } = await import("./science.mjs")
  const dir = mkdtempSync(join(tmpdir(), "listener-flag-"))
  t.after(() => {
    for (const file of readdirSync(dir)) unlinkSync(join(dir, file))
    rmdirSync(dir)
  })
  const player = "PrivatePilot",
    logs = []
  let claims = 0,
    stops = 0,
    corrupt = false,
    release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const timer = setTimeout(release, 5000)
  t.after(() => clearTimeout(timer))
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const [, , action, index] = new URL(url).pathname.split("/")
    if (action === "state") return Response.json({ player, active: [], runs: [] })
    if (action === "pilot")
      return Response.json(
        { player },
        { headers: { "set-cookie": "listener=" + "a".repeat(48) } },
      )
    if (action === "claim") {
      const id = 2 + claims++
      return Response.json({
        id,
        player,
        probe: JSON.parse(options.body).probe,
        expires: Date.now() + 120000,
      })
    }
    if (action === "data") {
      if (index === "3") await gate
      return new Response(slice(Number(index)).buffer)
    }
    if (action === "submit")
      return Response.json({
        points: 10,
        result: JSON.parse(options.body).result,
      })
    if (action === "evidence") {
      assert.equal(index, "2")
      return Response.json({
        schema: "listener-evidence-1",
        id: 2,
        window: 3,
        host: "HIP 35136",
        telescope: "Green Bank Telescope",
        band: band(2),
        provenance: {
          source,
          sha256: sha,
          data: "/api/data/2",
          mjd: 57563.808587962965,
          format: "little-endian float32, 273 rows by 256 channels",
        },
        measurement: corrupt ? {} : analyze(slice(2), 2),
        submissions: [{ player }],
      })
    }
    if (action === "stop") stops++
    throw Error("Unexpected action")
  })
  const config = {
    slots: 2,
    limit: 5,
    stopOnFlag: true,
    continuous: true,
    sessionFile: join(dir, "private.session"),
    replayDir: dir,
    signal: AbortSignal.timeout(10000),
    log: (r) => {
      logs.push(r)
      release()
    },
  }
  await assert.rejects(work({ ...config, verify: true }), /STOP_ON_FLAG/)
  await assert.rejects(work({ ...config, stopOnFlag: "yes" }), /STOP_ON_FLAG/)
  await assert.rejects(
    work({ ...config, replayDir: join(dir, "missing") }),
    /FLAG_REPLAY_DIR/,
  )
  await assert.rejects(
    work({ ...config, registryDir: join(dir, "missing") }),
    /REGISTRY_DIR/,
  )
  assert.equal(await work(config), 2)
  assert.equal(claims, 2)
  assert.equal(logs[0].stoppedOnFlag, true)
  assert.equal(logs[1].replayFile, undefined)
  const packet = readFileSync(join(dir, logs[0].replayFile), "utf8")
  assert.equal((await replayPacket(packet)).window, 3)
  assert.doesNotMatch(packet, /PrivatePilot|listener=|submissions/)
  corrupt = true
  claims = 0
  await assert.rejects(work({ ...config, slots: 1 }), /Window 3 was validated/)
  assert.equal(stops, 0)
  assert.equal(readdirSync(dir).length, 2)
  assert.equal(readFileSync(join(dir, logs[0].replayFile), "utf8"), packet)
})
test("CPU registries reject missing or misattributed receipts after credit without resubmitting", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-run-history-"))
  t.after(() => rmdirSync(dir))
  const player = "PrivatePilot"
  let receipt,
    submissions = 0
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const action = new URL(url).pathname.split("/")[2]
    if (action === "pilot")
      return Response.json(
        { player },
        { headers: { "set-cookie": "listener=" + "a".repeat(48) } },
      )
    if (action === "claim")
      return Response.json({
        id: 2,
        player,
        probe: JSON.parse(options.body).probe,
        expires: Date.now() + 120000,
      })
    if (action === "data") return new Response(slice(2).buffer)
    if (action === "submit") {
      submissions++
      receipt = { ...JSON.parse(options.body), player, points: 10 }
      return Response.json(receipt)
    }
    if (action === "state")
      return Response.json({
        player,
        runs: submissions === 1 ? [] : [{ ...receipt, probe: "different" }],
      })
    throw Error("Unexpected action")
  })
  for (const expected of [1, 2]) {
    await assert.rejects(
      work({ registryDir: dir, log: () => {} }),
      /1 validated.*REGISTRY_DIR/,
    )
    assert.equal(submissions, expected)
    assert.deepEqual(readdirSync(dir), [])
  }
})
test("registry CPU selection checks file, live history and recomputation without widening a shortlist", async (t) => {
  const { registry } = await import("./registry.mjs")
  const dir = mkdtempSync(join(tmpdir(), "listener-selection-"))
  const file = join(dir, "private.json")
  t.after(() => {
    unlinkSync(file)
    rmdirSync(dir)
  })
  const player = "Volunteer"
  const runs = [256, 262, 276, 288, 297].map((id) => ({
    id,
    player: id === 288 ? player : "Other",
    at: id,
    points: 10,
    result: compare(section(cadences, id), id),
  }))
  const snapshot = registry(runs.slice(0, 4))
  const save = (data) => writeFileSync(file, JSON.stringify(data))
  let requests = 0
  const claimed = [],
    submitted = [],
    stopped = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests++
    const [, , action, index] = new URL(url).pathname.split("/")
    if (action === "pilot")
      return Response.json(
        { player },
        { headers: { "set-cookie": "listener=" + "c".repeat(48) } },
      )
    if (action === "state") return Response.json({ player, runs, active: [] })
    if (action === "cadence")
      return Response.json(section(cadences, Number(index)))
    const body = JSON.parse(options.body)
    if (action === "claim") {
      assert.ok(body.verify && !body.next)
      claimed.push(body.id)
      return Response.json({ ...body, player, expires: Date.now() + 60000 })
    }
    if (action === "submit") {
      submitted.push(body.id)
      return Response.json({ points: 25, result: body.result })
    }
    if (action === "stop") {
      stopped.push(body.id)
      return Response.json({})
    }
    throw Error("Unexpected action")
  })
  const config = {
    verify: true,
    verifyRegistry: file,
    limit: 3,
    slots: 3,
    log: () => {},
  }
  save(snapshot)
  for (const invalid of [
    { verify: false },
    { verify: "priority" },
    { verifyWindow: 263 },
    { continuous: true },
  ])
    await assert.rejects(work({ ...config, ...invalid }), /VERIFY_REGISTRY/)
  save({ ...snapshot, private: "Private" })
  await assert.rejects(work(config), /Invalid VERIFY_REGISTRY/)
  save(registry([runs[0]]))
  assert.equal(await work(config), 0)
  assert.equal(requests, 0)
  save(snapshot)
  assert.equal(await work({ ...config, verifyFilter: "unmatched" }), 1)
  assert.deepEqual(claimed, [262])
  assert.deepEqual(submitted, [262])
  const beforeEmpty = requests
  assert.equal(await work({ ...config, campaign: "hip35136-v1" }), 0)
  assert.equal(requests, beforeEmpty)
  const changed = snapshot.results.find((r) => r.id === 262)
  changed.measurement.snr += 1
  save(snapshot)
  await assert.rejects(work(config), /differs from network history/)
  assert.deepEqual(claimed, [262])
  runs[1].result.snr = changed.measurement.snr
  await assert.rejects(
    work({ ...config, slots: 1 }),
    /Recomputed measurement differs/,
  )
  assert.deepEqual(stopped, [262])
  assert.deepEqual(submitted, [262])
})
test("CPU repeat races redirect only after a competing fleet fills a selected flag", async (t) => {
  const { registry } = await import("./registry.mjs")
  const dir = mkdtempSync(join(tmpdir(), "listener-race-"))
  const file = join(dir, "flags.json")
  const player = "Checker"
  const runs = [262, 276, 288, 297, 387].map((id) => ({
    id,
    at: id,
    player: "Original",
    points: 10,
    result: compare(section(cadences, id), id),
  }))
  // Exclude 288 from the registry and 276 through the archive filter.
  writeFileSync(file, JSON.stringify(registry(runs.filter((r) => r.id !== 288))))
  t.after(() => {
    unlinkSync(file)
    rmdirSync(dir)
  })
  let scenario
  const claims = [],
    downloads = [],
    submissions = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const [, , action, index] = new URL(url).pathname.split("/")
    if (action === "pilot")
      return Response.json(
        { player },
        { headers: { "set-cookie": "listener=" + "b".repeat(48) } },
      )
    if (action === "state")
      return Response.json({
        player: scenario === "changed" && claims.length ? "Other" : player,
        firstRepeatClaims: true,
        runs,
        active: claims.flatMap((id) =>
          (scenario === "still open" ? ["A"] : ["A", "B", "C"]).map(
            (player) => ({ id, player }),
          ),
        ),
      })
    if (action === "cadence") {
      downloads.push(Number(index))
      return Response.json(section(cadences, Number(index)))
    }
    const body = JSON.parse(options.body)
    if (action === "claim") {
      assert.equal(body.expectedPlayer, player)
      assert.ok(body.verify && !body.next)
      if (scenario === "exclusive") {
        assert.equal(body.id, undefined)
        claims.push(body.firstRepeatId)
        if (body.firstRepeatId === 387)
          return Response.json({ id: 387, probe: body.probe, player, expires: Date.now() + 60000 })
        return new Response(null, { status: 400 })
      }
      claims.push(body.id)
      if (scenario === "redirect" && body.id === 297)
        return Response.json({ ...body, player, expires: Date.now() + 60000 })
      return new Response("PRIVATE", { status: 400 })
    }
    if (action === "submit") {
      submissions.push(body.id)
      return Response.json({ points: 25, result: body.result })
    }
    throw Error("Unexpected action " + action)
  })
  const config = {
    verify: true,
    verifyRegistry: file,
    verifyFilter: "unmatched",
    log: () => {},
  }
  for (scenario of ["redirect", "filled", "still open", "changed", "exact"]) {
    claims.length = 0
    if (scenario === "redirect") {
      assert.equal(await work(config), 1)
      assert.deepEqual(claims, [262, 297])
    } else if (scenario === "filled") {
      assert.equal(await work({ ...config, host: "51 Peg" }), 0)
      assert.deepEqual(claims, [262])
    } else {
      await assert.rejects(
        work(scenario === "exact" ? { verify: true, verifyWindow: 263 } : config),
        scenario === "changed" ? /Pilot changed/ : /rejected claim \(400\)/,
      )
      assert.deepEqual(claims, [262])
    }
  }
  assert.deepEqual(downloads, [297])
  assert.deepEqual(submissions, [297])
  scenario = "contended"
  claims.length = 0
  await assert.rejects(
    work({ ...config, verifyRegistry: undefined }),
    /rejected claim \(400\)/,
  )
  assert.deepEqual(claims, [262, 288, 297])
  assert.deepEqual(downloads, [297])
  scenario = "exclusive"
  claims.length = 0
  assert.equal(await work({ ...config, verifyRegistry: undefined, firstRepeatOnly: true }), 1)
  assert.deepEqual(claims, [262, 288, 297, 387])
  assert.deepEqual(downloads, [297, 387])
  assert.deepEqual(submissions, [297, 387])
})
test("CPU radio plans constrain forecasts, priority fallback and competing claims to bookmarked hosts", async t => {
  const { radioPlan } = await import("./cadence.mjs")
  const dir = mkdtempSync(join(tmpdir(), "listener-targets-"))
  const targetPlan = join(dir, "targets.json")
  const save = value => writeFileSync(targetPlan, JSON.stringify(value))
  t.after(() => {
    unlinkSync(targetPlan)
    rmdirSync(dir)
  })
  const packet = radioPlan(["Gl 49", "51 Peg"])
  const player = "Volunteer"
  const runs = [262, 288].map(id => ({
    id, player: "Other", at: id, points: 10,
    result: compare(section(cadences, id), id),
  }))
  const config = { targetPlan, limit: 3, slots: 3, verify: "priority", log: () => {} }
  const claims = [], downloads = [], stops = []
  let requests = 0, busy = false, wrong = false
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests++
    const [, , action, index] = new URL(url).pathname.split("/")
    if (action === "state") return Response.json({ player, runs, active: [] })
    if (action === "pilot") return Response.json({ player },
      { headers: { "set-cookie": "listener=" + "c".repeat(48) } })
    if (action === "cadence") {
      downloads.push(Number(index))
      return Response.json(section(cadences, Number(index)))
    }
    const body = JSON.parse(options.body)
    if (action === "claim") {
      claims.push(body.id ?? body.host)
      if (busy && body.host === "Gl 49") return Response.json({ id: null })
      const id = wrong ? 275 : body.id ?? (body.host === "Gl 49" ? 265 : 256)
      return Response.json({ id, player, probe: body.probe, expires: Date.now() + 60000 })
    }
    if (action === "submit")
      return Response.json({ points: body.id === 262 ? 25 : 10, result: body.result })
    if (action === "stop") {
      stops.push(body.id)
      return Response.json({})
    }
    throw Error("Unexpected action")
  })
  for (const value of [
    { ...packet, hosts: [] }, { ...packet, hosts: ["51 Peg", "51 Peg"] },
    { ...packet, hosts: ["unknown"] }, { ...packet, origin: "private" },
    { ...packet, schema: "future" }, { ...packet, hosts: ["Gl 49", "51 Peg"] },
  ]) {
    save(value)
    await assert.rejects(work(config), /TARGET_PLAN/)
  }
  save(packet)
  await assert.rejects(work({ ...config, host: "51 Peg" }), /TARGET_STAR/)
  await assert.rejects(work({ ...config, verify: true, limit: 1, verifyWindow: 289 }), /VERIFY_WINDOW/)
  assert.equal(requests, 0)
  const preview = await work({ ...config, plan: true })
  assert.equal(preview.firstPasses, 17)
  assert.equal(preview.repeatChecks, 1)
  assert.deepEqual(preview.firstWave.map(r => r.window), [263, 266, 257])
  assert.equal(preview.budgetedWindows, undefined)
  const sizes = [262, 265, 256].map(id => Buffer.byteLength(JSON.stringify(section(cadences, id))))
  const fit = await work({ ...config, plan: true, observationBudget: sizes[0] + sizes[1] })
  assert.equal(fit.remainingBytes, 0)
  assert.deepEqual(fit.budgetedWindows, preview.firstWave.slice(0, 2).map(
    (row, i) => ({ ...row, observationBytes: sizes[i] }),
  ))
  assert.deepEqual(fit.firstOverBudget, {
    ...preview.firstWave[2], observationBytes: sizes[2], shortByBytes: sizes[2],
  })
  assert.equal(await work({ ...config, campaign: "hip35136-v1" }), 0)
  assert.deepEqual(claims, [])
  assert.equal(await work(config), 3)
  assert.deepEqual(claims, [262, "Gl 49", "51 Peg"])
  assert.deepEqual(downloads.sort(), [256, 262, 265])
  claims.length = 0
  busy = true
  const single = { ...config, verify: false, limit: 1, slots: 1 }
  assert.equal(await work(single), 1)
  assert.deepEqual(claims, ["Gl 49", "51 Peg"])
  wrong = true
  await assert.rejects(work(single), /does not match/)
  assert.deepEqual(stops, [275])
  assert.equal(downloads.includes(275), false)
})
test("worker plan forecasts all 400 windows with one snapshot and no observation requests", async t => {
  let reads = 0
  const origin = "http://127.0.0.1:5190"
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, origin + "/api/state")
    assert.equal(options.method, "GET")
    reads++
    return Response.json({ player: "", active: [], runs: [] })
  })
  const plan = await work({ origin, plan: true, limit: 400, slots: 3 })
  assert.equal(reads, 1)
  const { systems, observationBytes } = plan.forecast
  assert.equal(systems.length, 17)
  assert.equal(plan.firstWave.length, 3)
  assert.deepEqual(systems.flatMap(s => s.repeatWindows), [])
  assert.deepEqual(systems.flatMap(s => s.firstPassWindows).sort((a,b) => a-b),
    Array.from({ length: 400 }, (_, i) => i + 1))
  const hip = systems.find(s => s.host === "HIP 35136")
  assert.equal(hip.observationBytes, 256 * 273 * 256 * 4)
  assert.equal(observationBytes, systems.reduce((sum, s) => sum + s.observationBytes, 0))
})
test("worker plans predict scoped work without creating pilots, taking leases or changing files", async (t) => {
  const origin = "http://127.0.0.1:5190"
  const dir = mkdtempSync(join(tmpdir(), "listener-plan-"))
  const sessionFile = join(dir, "pilot.session")
  const cookie = "listener=" + "a".repeat(48)
  const player = "PrivatePilot"
  const runs = [
    { id: 262, at: 1, player, result: { hits: 1 } },
    { id: 263, at: 2, player: "Another", result: { hits: 1 } },
    { id: 264, at: 3, player: "Another", result: { hits: 0 } },
  ]
  let reads = 0
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, origin + "/api/state")
    assert.equal(options.method, "GET")
    assert.equal(options.body, undefined)
    reads++
    return Response.json({
      player: options.headers.cookie === cookie ? player : "",
      active: [{ id: 256, player }, { id: 257, player }],
      runs,
    })
  })
  const config = {
    plan: true, origin, sessionFile, host: "51 Peg", campaign: "cadence-v1",
    team: "Team", slots: 3, limit: 4, verify: "priority", registryDir: dir,
  }
  try {
    const guest = await work(config)
    assert.equal(reads, 1)
    assert.deepEqual(readdirSync(dir), [])
    const bytes = [262, 263, 258, 259].reduce((sum, id) =>
      sum + Buffer.byteLength(JSON.stringify(section(cadences, id))), 0)
    assert.deepEqual(guest, {
      mode: "read-only",
      forecast: { observationBytes: bytes, systems: [{
        host: "51 Peg", firstPassWindows: [259, 260], repeatWindows: [263, 264],
        observationBytes: bytes,
      }] },
      session: "new guest",
      firstPasses: 4,
      repeatChecks: 2,
      systems: [
        {
          host: "51 Peg",
          windows: 9,
          measured: 3,
          activeFirstPasses: 2,
          activeRepeatProbes: 0,
          flagged: 2,
          repeated: 0,
          firstPasses: 4,
          repeatChecks: 2,
        },
      ],
      launchableNow: 3,
      firstWave: [
        { window: 263, host: "51 Peg", task: "repeat" },
        { window: 264, host: "51 Peg", task: "repeat" },
        { window: 259, host: "51 Peg", task: "first pass" },
      ],
      eligibleWithinLimit: 4,
      next: { window: 263, host: "51 Peg", task: "repeat" },
    })
    const saved = JSON.stringify({ origin, cookie, player })
    writeFileSync(sessionFile, saved)
    const returning = await work(config)
    assert.equal(reads, 2)
    assert.equal(returning.repeatChecks, 1)
    assert.deepEqual(returning.systems, [
      { ...guest.systems[0], repeatChecks: 1 },
    ])
    assert.equal(returning.launchableNow, 1)
    assert.equal(returning.next.window, 264)
    assert.deepEqual(returning.firstWave, [returning.next])
    assert.doesNotMatch(JSON.stringify(returning), /PrivatePilot|listener=|Another/)
    const exact = await work({ ...config, verify: true, verifyWindow: 263, limit: 1 })
    assert.equal(exact.next, null)
    assert.deepEqual(exact.firstWave, [])
    assert.equal(exact.eligibleWithinLimit, 0)
    assert.deepEqual(exact.forecast, { observationBytes: 0, systems: [] })
    assert.deepEqual(exact.systems, [
      { ...guest.systems[0], firstPasses: 0, repeatChecks: 0 },
    ])
    const first = await work({ ...config, verify: false })
    assert.deepEqual(first.next, { window: 259, host: "51 Peg", task: "first pass" })
    assert.equal(reads, 4)
    assert.equal(readFileSync(sessionFile, "utf8"), saved)
    assert.deepEqual(readdirSync(dir), ["pilot.session"])
  } finally {
    if (readdirSync(dir).includes("pilot.session")) unlinkSync(sessionFile)
    rmdirSync(dir)
  }
})
test("filtered CPU probes share a snapshot and repeat only eligible archive classifications", async (t) => {
  const player = "Filtered"
  const runs = [262, 288, 297, 370, 387, 276, 256].map((id) => ({
    id,
    player: id === 288 ? player : "Original",
    at: id,
    result: compare(section(cadences, id), id),
  }))
  const active = [{ id: 370, player }]
  const claims = [],
    logs = [],
    released = []
  let reads = 0,
    submissions = 0
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const [, , action, index] = new URL(url).pathname.split("/")
    if (action === "pilot")
      return Response.json(
        { player },
        {
          headers: { "set-cookie": "listener=" + "a".repeat(48) },
        },
      )
    if (action === "state") {
      reads++
      return Response.json({ player, runs, active })
    }
    if (action === "cadence")
      return Response.json(section(cadences, Number(index)))
    const body = JSON.parse(options.body)
    if (action === "claim") {
      assert.equal(body.expectedPlayer, player)
      claims.push(body)
      return Response.json({
        id: body.id ?? 256,
        player,
        probe: body.probe,
        expires: Date.now() + 120000,
      })
    }
    if (action === "stop") {
      released.push(body.id)
      return Response.json({})
    }
    if (action === "submit") {
      submissions++
      return Response.json({
        points: body.id === 256 ? 10 : 25,
        result: body.result,
      })
    }
    throw Error("Unexpected task")
  })
  const config = {
    campaign: "cadence-v1",
    verify: true,
    verifyFilter: "unmatched",
    log: (row) => logs.push(row),
  }
  for (const invalid of [
    { verify: false },
    { verifyFilter: "quiet" },
    { verifyWindow: 263 },
  ])
    await assert.rejects(work({ ...config, ...invalid }), /VERIFY_FILTER/)
  assert.equal(await work({ ...config, slots: 3, limit: 3 }), 3)
  assert.equal(reads, 1)
  assert.deepEqual(
    claims.map((c) => c.id),
    [262, 297, 387],
  )
  assert.ok(claims.every((c) => c.verify && !c.next))
  assert.ok(
    logs.every((r) => r.archiveMatch === "unmatched" && r.points === 25),
  )
  assert.equal(await work({ ...config, verifyFilter: "unknown" }), 0)
  assert.equal(claims.length, 3)
  assert.equal(
    await work({ ...config, verifyFilter: "unknown", verify: "priority" }),
    1,
  )
  assert.equal(claims.at(-1).verify, false)
  assert.equal(logs.at(-1).points, 10)
  assert.equal(await work({ ...config, verifyFilter: "matched" }), 1)
  assert.equal(claims.at(-1).id, 276)
  const strict = { ...config, verifyFilter: "no-control-100", limit: 3 }
  const preview = await work({ ...strict, plan: true })
  assert.equal(preview.repeatChecks, 1)
  assert.deepEqual(
    preview.systems.filter((s) => s.repeatChecks).map((s) => s.host),
    ["51 Peg"],
  )
  assert.ok(preview.systems.every((s) => s.firstPasses === 0))
  assert.equal(preview.systems.reduce((n, s) => n + s.activeRepeatProbes, 0), 1)
  assert.equal(preview.next.window, 263)
  assert.equal(await work(strict), 1)
  assert.equal(claims.at(-1).id, 262)
  assert.equal(logs.at(-1).archiveMatch, "unmatched")
  // A stale reported hit count must not bypass the local evidence check.
  runs[0].result.hits = 1
  await assert.rejects(
    work({ ...config, verifyFilter: "unknown" }),
    /Recomputed flag/,
  )
  assert.deepEqual(released, [262])
  assert.equal(submissions, 6)
})
test("selective CPU stops preserve matched and unknown flags and stop only on a validated unmatched first pass", async (t) => {
  const player = "Selective"
  const windows = [262, 2, 110, 3, 6, 10]
  const logs = [],
    submitted = []
  let claims = 0
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const [, , action, index] = new URL(url).pathname.split("/")
    if (action === "pilot")
      return Response.json(
        { player },
        { headers: { "set-cookie": "listener=" + "a".repeat(48) } },
      )
    if (action === "claim") {
      const { verify, probe } = JSON.parse(options.body)
      if (verify && claims > 0) return Response.json({ id: null })
      return Response.json({
        id: windows[claims++],
        player,
        probe,
        expires: Date.now() + 120000,
      })
    }
    if (action === "cadence")
      return Response.json(section(cadences, Number(index)))
    if (action === "data") return new Response(slice(Number(index)).buffer)
    if (action === "submit") {
      const { id, result } = JSON.parse(options.body)
      submitted.push(id)
      return Response.json({ points: id === 262 ? 25 : 10, result })
    }
    throw Error("Unexpected action " + action)
  })
  const config = {
    limit: windows.length,
    stopOnFlag: "unmatched",
    verify: "priority",
    log: (r) => logs.push(r),
  }
  await assert.rejects(work({ ...config, verify: true }), /STOP_ON_FLAG/)
  assert.equal(await work(config), 5)
  assert.equal(claims, 5)
  assert.deepEqual(submitted, windows.slice(0, 5))
  assert.deepEqual(
    logs.map((r) => r.archiveMatch),
    ["unmatched", "matched", "unknown", "quiet", "unmatched"],
  )
  assert.deepEqual(
    logs.filter((r) => r.stoppedOnFlag).map((r) => r.window),
    [7],
  )
  assert.deepEqual(
    logs.map((r) => r.points),
    [25, 10, 10, 10, 10],
  )
  // A strict stop ignores even a qualifying repeat, a HIP flag and
  // a cadence flag with a control between 10 and 100 Hz.
  windows.splice(0, windows.length, 262, 6, 297, 288, 370)
  claims = submitted.length = logs.length = 0
  assert.equal(await work({ ...config, stopOnFlag: "no-control-100" }), 4)
  assert.deepEqual(submitted, [262, 6, 297, 288])
  assert.ok(logs.every((r) => r.archiveMatch === "unmatched"))
  assert.deepEqual(logs.filter((r) => r.stoppedOnFlag).map((r) => r.window), [289])
})
test("a free CPU probe refills before a slow sibling finishes and shares its window cap", async (t) => {
  const player = "Parallel"
  const active = new Map()
  let claims = 0,
    peak = 0,
    release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  // A broken scheduler that waits for an entire batch should fail, not hang.
  const timer = setTimeout(release, 6000)
  t.after(() => clearTimeout(timer))
  const finished = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const [, , action, index] = new URL(url).pathname.split("/")
    if (action === "pilot")
      return Response.json(
        { player },
        { headers: { "set-cookie": "listener=" + "a".repeat(48) } },
      )
    if (action === "claim") {
      const id = claims++
      const lease = {
        id,
        player,
        probe: JSON.parse(options.body).probe,
        expires: Date.now() + 120000,
      }
      active.set(id, lease)
      peak = Math.max(peak, active.size)
      return Response.json(lease)
    }
    if (action === "data") {
      if (index === "0") await gate
      return new Response(slice(Number(index)).buffer)
    }
    if (action === "submit") {
      const { id, probe, expires, result } = JSON.parse(options.body)
      assert.equal(active.get(id).probe, probe)
      assert.equal(active.get(id).expires, expires)
      assert.deepEqual(result, analyze(slice(id), id))
      active.delete(id)
      if (id === 2) release()
      return Response.json({ points: 10, result })
    }
    throw Error("Unexpected task")
  })
  assert.equal(
    await work({ slots: 2, limit: 3, log: (r) => finished.push(r.window) }),
    3,
  )
  assert.deepEqual(finished, [2, 3, 1])
  assert.deepEqual([claims, peak, active.size], [3, 2, 0])
})
test("CPU refill stops during slow cleanup while an already claimed sibling can finish", async (t) => {
  const player = "Drain"
  let claims = 0,
    stops = 0
  const logs = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const [, , action, index] = new URL(url).pathname.split("/")
    if (action === "pilot")
      return Response.json(
        { player },
        { headers: { "set-cookie": "listener=" + "b".repeat(48) } },
      )
    if (action === "claim")
      return Response.json({
        id: claims++,
        player,
        expires: Date.now() + 120000,
      })
    if (action === "data")
      return new Response(
        index === "0" ? new Uint8Array(4) : slice(Number(index)).buffer,
      )
    if (action === "stop") {
      assert.equal(JSON.parse(options.body).id, 0)
      stops++
      await new Promise((resolve) => setTimeout(resolve, 1500))
      return Response.json({})
    }
    if (action === "submit")
      return Response.json({
        points: 10,
        result: JSON.parse(options.body).result,
      })
    throw Error("Unexpected task")
  })
  await assert.rejects(
    work({ slots: 2, limit: 5, log: (r) => logs.push(r.window) }),
    /checksum mismatch/,
  )
  assert.deepEqual(logs, [2])
  assert.deepEqual([claims, stops], [2, 1])
})
test("CPU failures export only confirmed sibling results and still reject the run", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-partial-"))
  t.after(() => {
    for (const file of readdirSync(dir)) unlinkSync(join(dir, file))
    rmdirSync(dir)
  })
  const player = "PrivatePilot"
  let claims, runs, stops, reads, scenario, cancel
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const [, , action, index] = new URL(url).pathname.split("/")
    const body = options.body && JSON.parse(options.body)
    if (action === "pilot")
      return Response.json(
        { player },
        { headers: { "set-cookie": "listener=" + "b".repeat(48) } },
      )
    if (action === "claim")
      return Response.json({
        id: claims++,
        player,
        probe: body.probe,
        expires: Date.now() + 120000,
      })
    if (action === "data")
      return new Response(
        index === "1" ? "corrupt" : slice(Number(index)).buffer,
      )
    if (action === "stop") {
      stops.push(body.id)
      return Response.json({})
    }
    if (action === "submit") {
      const row = { ...body, player, points: 10 }
      runs.push(row)
      if (scenario === "cancel") cancel.abort()
      return Response.json(row)
    }
    if (action === "state") {
      reads++
      return Response.json({ player, runs: scenario === "missing" ? [] : runs })
    }
    throw Error("Unexpected action")
  })
  for (scenario of ["complete", "missing", "cancel"]) {
    claims = reads = 0
    runs = []
    stops = []
    cancel = new AbortController()
    const logs = []
    const result = work({
      slots: 2,
      limit: 5,
      registryDir: dir,
      signal: cancel.signal,
      log: (row) => logs.push(row),
    })
    if (scenario === "cancel") {
      await assert.rejects(result, { name: "AbortError" })
      assert.equal(reads, 0)
    } else {
      await assert.rejects(
        result,
        scenario === "missing"
          ? /probe failed.*1 validated.*REGISTRY_DIR/
          : /checksum/,
      )
      assert.equal(reads, 1)
      assert.deepEqual(stops, [1])
    }
    assert.equal(claims, 2)
    assert.equal(runs.length, 1)
    if (scenario === "complete") {
      const summary = logs.at(-1)
      assert.equal(summary.partial, true)
      assert.equal(summary.validatedWindows, 1)
      assert.match(summary.registryFile, /^listener-partial-[a-f0-9]{16}\.json$/)
      const raw = readFileSync(join(dir, summary.registryFile), "utf8")
      assert.doesNotMatch(raw, /PrivatePilot|listener=|Listener CPU/)
      const { prepareRegistry } = await import("./registry.mjs")
      assert.deepEqual(
        prepareRegistry(JSON.parse(raw)).map((row) => row.id),
        [0],
      )
    } else assert.ok(logs.every((row) => !row.registryFile))
    assert.equal(readdirSync(dir).length, 1)
  }
})
test("graceful CPU stop drains concurrent claims and writes a checked registry without refilling", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-finish-"))
  t.after(() => {
    for (const file of readdirSync(dir)) unlinkSync(join(dir, file))
    rmdirSync(dir)
  })
  const finish = new AbortController()
  const player = "PrivatePilot",
    runs = [],
    logs = []
  let claims = 0
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const [, , action, index] = new URL(url).pathname.split("/")
    options.signal.throwIfAborted()
    if (action === "pilot")
      return Response.json(
        { player },
        {
          headers: { "set-cookie": "listener=" + "a".repeat(48) },
        },
      )
    if (action === "claim") {
      const id = claims++
      if (claims === 2) finish.abort()
      return Response.json({
        id,
        player,
        probe: JSON.parse(options.body).probe,
        expires: Date.now() + 120000,
      })
    }
    if (action === "data") return new Response(slice(Number(index)).buffer)
    if (action === "submit") {
      const receipt = { ...JSON.parse(options.body), player, points: 10 }
      runs.push(receipt)
      return Response.json(receipt)
    }
    if (action === "state") return Response.json({ player, runs })
    throw Error("Unexpected action " + action)
  })
  const config = {
    limit: 8,
    slots: 3,
    continuous: true,
    sessionFile: join(dir, "private.session"),
    registryDir: dir,
    finishSignal: finish.signal,
    signal: AbortSignal.timeout(5000),
    log: (row) => logs.push(row),
  }
  assert.equal(await work(config), 2)
  assert.equal(claims, 2)
  assert.equal(runs.length, 2)
  assert.equal(logs.at(-1).validatedWindows, 2)
  const raw = readFileSync(join(dir, logs.at(-1).registryFile), "utf8")
  assert.doesNotMatch(raw, /PrivatePilot|listener=|Listener CPU/)
  assert.deepEqual(
    JSON.parse(raw).results.map((row) => row.id),
    [0, 1],
  )
  assert.equal(await work(config), 0)
  assert.equal(claims, 2)
})
test("CPU control priority ranks real cadence flags without excluding other checks", async t => {
  const runs = [276, 297, 288, 262].map((id, at) => ({
    id, at, player: "Original", points: 10, result: compare(section(cadences, id), id),
  }))
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(new URL(url).pathname, "/api/state")
    return Response.json({ player: "Checker", runs, active: [] })
  })
  const config = { plan: true, verify: true, slots: 3, limit: 4, campaign: "cadence-v1" }
  const normal = await work(config)
  assert.equal(normal.next.window, 277)
  const prioritized = await work({ ...config, controlPriority: true })
  assert.equal(prioritized.controlPriority, true)
  assert.deepEqual(prioritized.controlForecast, [
    { window: 289, reason: "no-control-100" },
    { window: 263, reason: "no-control-100" },
    { window: 298, reason: "unmatched" },
    { window: 277, reason: "matched" },
  ])
  assert.equal(prioritized.next.controlReason, "no-control-100")
  assert.equal(normal.controlForecast, undefined)
  assert.deepEqual(prioritized.firstWave.map(r => r.window), [289, 263, 298])
  assert.equal(prioritized.repeatChecks, 4)
  assert.equal(prioritized.forecast.observationBytes, normal.forecast.observationBytes)
  for (const change of [{ verify: false }, { verifyWindow: 289, limit: 1 }, { controlPriority: "bad" }])
    await assert.rejects(work({ ...config, controlPriority: true, ...change }), /CONTROL_PRIORITY/)
})
test("CPU team follow-ups use only first-pass credit and never fall back to unrelated work", async t => {
  const player = "Checker"
  const runs = [262, 276, 288, 297].map((id, i) => ({
    id, player: id === 297 ? player : "Original",
    points: 10, team: i === 0 ? "OTHER" : "SKY",
    at: id, result: compare(section(cadences, id), id),
  }))
  runs.push({ ...runs[0], points: 25, player: "A", team: "SKY", at: 500 })
  runs.push({ ...runs[1], points: 25, player: "B", team: "OTHER", at: 501 })
  const calls = [], claims = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = new URL(url).pathname
    calls.push(path)
    if (path === "/api/state")
      return Response.json({ player, runs, active: [], firstRepeatClaims: true })
    if (path === "/api/pilot")
      return Response.json({ player }, { headers: { "set-cookie": "listener=" + "a".repeat(48) } })
    if (path === "/api/claim") {
      const body = JSON.parse(options.body)
      claims.push(body.firstRepeatId)
      assert.equal(body.firstRepeatId, 288)
      assert.equal(body.next, undefined)
      return Response.json({ id: 288, player, probe: body.probe, expires: Date.now() + 60000 })
    }
    if (path === "/api/cadence/288") return Response.json(section(cadences, 288))
    if (path === "/api/submit") return Response.json({ result: runs[2].result, points: 25 })
    throw Error("Unexpected request " + path)
  })
  const config = { verifyTeam: "Sky", verify: true, limit: 3, log: () => {} }
  for (const invalid of [{ verify: "priority" }, { verify: false }, { verifyWindow: 289 },
      { verifyTeam: "" }, { verifyTeam: "Not a code" }])
    await assert.rejects(work({ ...config, ...invalid }), /VERIFY_TEAM/)
  assert.deepEqual(calls, [])
  const preview = await work({ ...config, plan: true })
  assert.equal(preview.verifyTeam, "SKY")
  assert.equal(preview.repeatChecks, 2)
  assert.equal(preview.firstPasses, 0)
  assert.deepEqual(preview.forecast.systems.flatMap(r => r.repeatWindows).sort(), [277, 289])
  assert.equal(await work({ ...config, team: "Local", verifyTeam: "NONE" }), 0)
  assert.ok(calls.every(p => p === "/api/state"))
  assert.equal(await work({ ...config, firstRepeatOnly: true, slots: 2 }), 1)
  assert.deepEqual(claims, [288])
  assert.ok(!calls.includes("/api/team"))
})
test("strict CPU repeats skip competing leases and never redirect an exact request", async (t) => {
  const player = "Second"
  const runs = [262, 288].map((id) => ({
    id, player: "Original", result: compare(section(cadences, id), id), at: id,
  }))
  const active = []
  const claims = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = new URL(url).pathname
    if (path === "/api/pilot")
      return Response.json({ player }, { headers: { "set-cookie": "listener=" + "a".repeat(48) } })
    if (path === "/api/state") return Response.json({ player, runs, active, firstRepeatClaims: true })
    if (path === "/api/claim") {
      const body = JSON.parse(options.body)
      assert.equal(body.id, undefined)
      assert.equal(body.verify, true)
      const id = body.firstRepeatId
      claims.push(id)
      if (id === 262) {
        active.push({ id, player: "Competing" })
        return new Response(null, { status: 400 })
      }
      return Response.json({ id, player, probe: body.probe, expires: Date.now() + 60000 })
    }
    if (path === "/api/cadence/288") return Response.json(section(cadences, 288))
    if (path === "/api/submit") return Response.json({ result: runs[1].result, points: 25 })
    throw Error("Unexpected request")
  })
  const config = { firstRepeatOnly: true, verify: true, log: () => {} }
  await assert.rejects(work({ ...config, verify: false }), /FIRST_REPEAT_ONLY/)
  await assert.rejects(work({ ...config, firstRepeatOnly: "bad" }), /FIRST_REPEAT_ONLY/)
  const exact = { ...config, verifyWindow: 263 }
  await assert.rejects(work(exact), /rejected claim/)
  assert.equal(await work(exact), 0)
  const preview = await work({ ...config, plan: true })
  assert.equal(preview.repeatChecks, 1)
  assert.equal(preview.next.window, 289)
  active.length = 0
  assert.equal(await work(config), 1)
  assert.deepEqual(claims, [262, 262, 288])
})
test("priority CPU workers require first-repeat support before joining or falling back to a first pass", async (t) => {
  const player = "Priority"
  const runs = [262, 288].map((id) => ({
    id, player: "First", result: compare(section(cadences, id), id), at: id,
  }))
  const active = [{ id: 262, player: "Other" }]
  const calls = [], claims = []
  let supported = false, loseSupport = false
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = new URL(url).pathname
    calls.push(path)
    if (path === "/api/state")
      return Response.json({ player, runs, active, firstRepeatClaims: supported || undefined })
    if (path === "/api/pilot")
      return Response.json({ player }, { headers: { "set-cookie": "listener=" + "a".repeat(48) } })
    if (path === "/api/claim") {
      const body = JSON.parse(options.body)
      claims.push(body)
      if (body.firstRepeatId === 288) {
        active.push({ id: 288, player: "Another" })
        if (loseSupport) supported = false
        return new Response(null, { status: 400 })
      }
      assert.equal(body.verify, false)
      assert.equal(body.next, true)
      return Response.json({ id: 256, player, probe: body.probe, expires: Date.now() + 60000 })
    }
    if (path === "/api/cadence/256") return Response.json(section(cadences, 256))
    if (path === "/api/submit")
      return Response.json({ result: compare(section(cadences, 256), 256), points: 10 })
    throw Error("Unexpected request")
  })
  const config = {
    firstRepeatOnly: true, verify: "priority", campaign: "cadence-v1",
    slots: 2, limit: 2, log: () => {},
  }
  for (const plan of [true, false])
    await assert.rejects(work({ ...config, plan, team: "Test" }), /cannot confirm exclusive/)
  assert.deepEqual(calls, ["/api/state", "/api/state"])
  supported = true
  const preview = await work({ ...config, plan: true })
  assert.equal(preview.firstRepeatOnly, true)
  assert.equal(preview.repeatChecks, 1)
  assert.deepEqual(preview.firstWave.map((r) => r.task), ["repeat", "first pass"])
  const one = { ...config, slots: 1, limit: 1 }
  loseSupport = true
  await assert.rejects(work(one), /cannot confirm exclusive/)
  assert.deepEqual(claims.map((r) => r.firstRepeatId), [288])
  active.pop()
  loseSupport = false
  supported = true
  assert.equal(await work(one), 1)
  assert.deepEqual(claims.map((r) => r.firstRepeatId), [288, 288, undefined])
  assert.equal(calls.filter((p) => p === "/api/submit").length, 1)
})
test("worker polls reject detached history and discard anonymous validators on guest creation", async (t) => {
  const cursor = "b".repeat(64)
  const etag = '"' + "c".repeat(64) + '"'
  const state = { firstRepeatClaims: true, player: "", runs: [], active: [], cursor, base: null }
  let scenario, reads
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = new URL(url).pathname
    if (path === "/api/pilot")
      return Response.json({ player: "Guest" }, { headers: { "set-cookie": "listener=" + "d".repeat(48) } })
    assert.equal(path, "/api/state")
    assert.equal(options.headers["X-Listener-Runs"], "start")
    assert.equal(options.headers["If-None-Match"], undefined)
    if (++reads === 1) return Response.json(state, { headers: { etag } })
    assert.ok(options.headers.cookie)
    if (scenario === "unchanged") return new Response(null, { status: 304 })
    return Response.json({ ...state, player: "Guest", base: scenario })
  })
  for (scenario of [cursor, "start", "unchanged", null]) {
    reads = 0
    const job = work({ firstRepeatOnly: true, verify: true, log: () => {} })
    if (scenario === null) assert.equal(await job, 0)
    else await assert.rejects(job, /network snapshot|history does not match/)
    assert.equal(reads, 2)
  }
})
test("new flag CPU watch excludes existing measurements and claims only later flags", async (t) => {
  const { syncBuiltinESMExports } = await import("node:module")
  const timers = (await import("node:timers/promises")).default
  const dir = mkdtempSync(join(tmpdir(), "listener-watch-"))
  const sessionFile = join(dir, "pilot.session")
  const player = "Returning"
  const origin = "http://127.0.0.1:5190"
  writeFileSync(sessionFile, JSON.stringify({
    origin, player, cookie: "listener=" + "a".repeat(48),
  }))
  const waits = [], claims = [], logs = []
  const row = (id, player = "Original") => ({
    id, player, at: 1, result: compare(section(cadences, id), id),
  })
  const runs = [row(262)]
  const finish = new AbortController()
  const clock = t.mock.method(timers, "setTimeout", async (ms) => {
    waits.push(ms)
    assert.ok(waits.length <= 3)
    if (waits.length === 1) runs.push(row(262, "Another"), row(288))
    if (waits.length === 3) finish.abort()
  })
  syncBuiltinESMExports()
  t.after(() => {
    clock.mock.restore()
    syncBuiltinESMExports()
    unlinkSync(sessionFile)
    rmdirSync(dir)
  })
  let reads = 0
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const action = new URL(url).pathname
    if (action === "/api/state") {
      reads++
      // A sibling process fills the pilot's slots before the first wake.
      // The new flag must wait for capacity even though it is eligible.
      const active = waits.length === 1
        ? [256, 257, 258].map((id) => ({ id, player }))
        : waits.length ? [] : [{ id: 262, player }]
      return Response.json({ player, runs, active })
    }
    if (action === "/api/claim") {
      const body = JSON.parse(options.body)
      claims.push(body.id)
      assert.equal(waits.length, 2)
      assert.equal(body.verify, true)
      assert.equal(body.expectedPlayer, player)
      assert.equal(body.id, 288)
      return Response.json({ ...body, player, expires: Date.now() + 60000 })
    }
    if (action === "/api/cadence/288") return Response.json(section(cadences, 288))
    if (action === "/api/submit") return Response.json({ result: row(288).result, points: 25 })
    throw Error("Unexpected action " + action)
  })
  const config = {
    origin, sessionFile, newFlagsOnly: true, continuous: true, verify: true,
    minutes: 5, slots: 2, campaign: "cadence-v1", log: (row) => logs.push(row),
  }
  for (const invalid of [
    { continuous: false }, { verify: "priority" }, { verify: false },
    { minutes: undefined }, { minutes: 1 }, { verifyWindow: 263 },
    { verifyRegistry: "file" }, { newFlagsOnly: "yes" },
  ]) await assert.rejects(work({ ...config, ...invalid }), /NEW_FLAGS_ONLY/)
  assert.equal(reads, 0)
  const preview = await work({ ...config, plan: true })
  assert.equal(preview.excludedWindows, 1)
  assert.equal(preview.launchableNow, 0)
  assert.equal(preview.next, null)
  assert.deepEqual(waits, [])
  assert.equal(await work(config), 1)
  assert.deepEqual(waits, [60000, 60000])
  assert.equal(reads, 4)
  assert.deepEqual(claims, [288])
  assert.equal(logs[1].window, 289)
  assert.equal(await work({ ...config, finishSignal: finish.signal }), 0)
  assert.equal(logs[2].excludedWindows, 2)
  assert.deepEqual(claims, [288])
})
test("idle CPU probes share a read and resume only matching work", async (t) => {
  const { syncBuiltinESMExports } = await import("node:module")
  const timers = (await import("node:timers/promises")).default
  let minute
  const clock = t.mock.method(timers, "setTimeout", async (ms) => {
    assert.equal(ms, 60000)
    assert.ok(++minute <= 3)
  })
  syncBuiltinESMExports()
  t.after(() => {
    clock.mock.restore()
    syncBuiltinESMExports()
  })
  const dir = mkdtempSync(join(tmpdir(), "listener-idle-"))
  const sessionFile = join(dir, "pilot.session")
  const player = "Returning"
  const origin = "http://127.0.0.1:5190"
  writeFileSync(sessionFile, JSON.stringify({ origin, player, cookie: "listener=" + "a".repeat(48) }))
  t.after(() => {
    unlinkSync(sessionFile)
    rmdirSync(dir)
  })
  const id = 262
  const result = compare(section(cadences, id), id)
  const etag = '"' + "b".repeat(64) + '"'
  for (const [verify, verifyFilter] of [[false], [true], ["priority"], ["priority", "unmatched"]]) {
    minute = 0
    const finish = new AbortController()
    const reads = [], claims = []
    const mock = t.mock.method(globalThis, "fetch", async (url, options) => {
      const action = new URL(url).pathname
      if (action === "/api/state") {
        reads.push(minute)
        if (minute === 1) {
          assert.equal(options.headers["If-None-Match"], etag)
          return new Response(null, { status: 304 })
        }
        const active = Array.from({ length: 9 }, (_, i) => ({ id: 256 + i, player: "Other" }))
          .filter((r) => minute < 3 || r.id !== id)
        const runs = minute >= 2 ? [{ id: 265, player: "Other", result }] : []
        if (minute === 3 && verify && !verifyFilter) runs.push({ id, player: "Other", result })
        return Response.json({ player, runs, active }, { headers: { etag } })
      }
      if (action === "/api/claim") {
        claims.push(minute)
        assert.equal(minute, 3)
        const body = JSON.parse(options.body)
        return Response.json({ ...body, id, player, expires: Date.now() + 60000 })
      }
      if (action === "/api/cadence/262") return Response.json(section(cadences, id))
      if (action === "/api/submit") {
        finish.abort()
        return Response.json({ result, points: verify ? 25 : 10 })
      }
      throw Error("Unexpected action " + action)
    })
    assert.equal(await work({
      origin, sessionFile, verify, verifyFilter, campaign: "cadence-v1", host: "51 Peg",
      slots: 3, limit: 3, continuous: true, finishSignal: finish.signal, log: () => {},
    }), 1)
    assert.deepEqual(reads, [0, 1, 2, 3])
    assert.deepEqual(claims, [3])
    mock.mock.restore()
  }
})

test("continuous CPU workers wait out a competing pilot claim and retry the same filtered flag", async (t) => {
  const { syncBuiltinESMExports } = await import("node:module")
  const timers = (await import("node:timers/promises")).default
  const waits = []
  const clock = t.mock.method(timers, "setTimeout", async (ms) => {
    waits.push(ms)
    assert.ok(waits.length <= 2)
  })
  syncBuiltinESMExports()
  t.after(() => {
    clock.mock.restore()
    syncBuiltinESMExports()
  })
  const dir = mkdtempSync(join(tmpdir(), "listener-slot-"))
  const sessionFile = join(dir, "pilot.session")
  const player = "Returning"
  const origin = "http://127.0.0.1:5190"
  const session = JSON.stringify({
    origin,
    player,
    cookie: "listener=" + "a".repeat(48),
  })
  writeFileSync(sessionFile, session)
  t.after(() => {
    unlinkSync(sessionFile)
    rmdirSync(dir)
  })
  const id = 262
  const result = compare(section(cadences, id), id)
  const runs = [{ id, player: "Original", result, at: 1 }]
  const active = [256, 257, 258].map((id) => ({ id, player, probe: "Other" }))
  const logs = []
  let claims = 0,
    submits = 0,
    scenario = "busy"
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const action = new URL(url).pathname
    if (action === "/api/state")
      return Response.json({
        player: claims && scenario === "changed" ? "Other pilot" : player,
        runs,
        active:
          claims && waits.length < 2 && scenario !== "invalid" ? active : [],
      })
    if (action === "/api/claim") {
      const body = JSON.parse(options.body)
      assert.equal(body.id, id)
      assert.equal(body.verify, true)
      if (++claims === 1) return new Response("PRIVATE", { status: 400 })
      assert.equal(waits.length, 2)
      return Response.json({ ...body, player, expires: Date.now() + 60000 })
    }
    if (action === "/api/cadence/262")
      return Response.json(section(cadences, id))
    if (action === "/api/submit") {
      submits++
      return Response.json({ result, points: 25 })
    }
    throw Error("Unexpected action " + action)
  })
  const config = {
    origin,
    sessionFile,
    continuous: true,
    verify: "priority",
    verifyFilter: "unmatched",
    log: (item) => logs.push(item),
  }
  assert.equal(await work(config), 1)
  assert.deepEqual(waits, [60000, 60000])
  assert.equal(claims, 2)
  assert.equal(submits, 1)
  assert.equal(logs[0].availableProbes, 0)
  assert.equal(logs[1].window, 263)
  for (scenario of ["changed", "invalid"]) {
    claims = 0
    waits.length = 0
    await assert.rejects(
      work(config),
      scenario === "changed" ? /Pilot changed/ : /rejected claim/,
    )
    assert.equal(claims, 1)
    assert.deepEqual(waits, [])
  }
  assert.equal(readFileSync(sessionFile, "utf8"), session)
})
test("fleet follow-up restricts first repeats to live listed flags before joining", async t => {
  const { fleetReport } = await import("./fleet-report.mjs")
  const dir = mkdtempSync(join(tmpdir(), "listener-followup-"))
  const file = join(dir, "fleet.json")
  t.after(() => { unlinkSync(file); rmdirSync(dir) })
  const config = { verifyFleet: file, verify: true, firstRepeatOnly: true, limit: 3 }
  const runs = [262, 276].map(id => ({
    id, at: id, player: "Source", points: 10, result: compare(section(cadences, id), id),
  }))
  const report = fleetReport([JSON.stringify({
    version: 1, event: "validated", window: 263, host: "51 Peg", hits: runs[0].result.hits,
    points: 10, stoppedOnFlag: false,
  })])
  const save = data => writeFileSync(file, "\ufeff" + JSON.stringify(data), "utf16le")
  save(report)
  const active = []
  let reads = 0
  t.mock.method(globalThis, "fetch", async url => {
    assert.ok(url.endsWith("/state"))
    reads++
    return Response.json({ firstRepeatClaims: true, player: "", runs, active })
  })
  for (const invalid of [{ firstRepeatOnly: false }, { verify: "priority" }, { continuous: true },
    { verifyWindow: 263 }, { verifyRegistry: file }])
    await assert.rejects(work({ ...config, ...invalid }), /VERIFY_FLEET/)
  assert.equal(await work({ ...config, campaign: "hip35136-v1" }), 0)
  assert.equal(reads, 0)
  const plan = await work({ ...config, plan: true })
  assert.equal(plan.repeatChecks, 1)
  assert.equal(plan.next.window, 263)
  active.push({ id: 262, player: "Checker" })
  assert.equal(await work(config), 0)
  assert.equal(reads, 2)
  report.flagsWithoutLoggedRepeat[0].hits++
  save(report)
  await assert.rejects(work(config), /VERIFY_FLEET differs/)
  save({ ...report, flagsWithoutLoggedRepeat: [] })
  await assert.rejects(work(config), /Invalid VERIFY_FLEET/)
  assert.equal(reads, 3)
})
test("fleet checks include quiet windows and repeats without copying private fields", async () => {
  const { inspectFleet, fleetReport } = await import("./fleet-summary.mjs")
  const receipt = (window, hits, points) => JSON.stringify({
    version: 1, event: "validated", host: "HIP 35136", window, hits, points,
    stoppedOnFlag: false, pilot: "PRIVATE",
  })
  const logs = [receipt(1, 0, 10), receipt(2, 1, 10), receipt(3, 2, 25)]
  const rows = [
    { id: 0, points: 10, result: { hits: 0 } },
    { id: 1, points: 10, result: { hits: 1 } },
    { id: 2, points: 25, result: { hits: 2 } },
  ]
  const good = inspectFleet([...logs, ...logs], rows)
  assert.deepEqual(good, {
    summary: fleetReport([...logs, ...logs]), issues: [],
    receipts: [{ window: 1, hits: 0 }, { window: 2, hits: 1 }, { window: 3, hits: 2 }],
  })
  assert.equal(good.summary.uniqueWindows, 3)
  const problems = inspectFleet(logs, [
    { ...rows[0], result: { hits: 4 } },
    { ...rows[1], points: 25 },
    { ...rows[2], points: 10, player: "PRIVATE" },
  ])
  assert.deepEqual(problems.issues.map(r => r.reason),
    ["Hit count differs", "First pass missing", "Repeat missing"])
  assert.equal(inspectFleet(logs, rows.slice(1)).issues[0].reason, "Window missing")
  assert.equal(inspectFleet(logs, [...rows, { ...rows[2], result: { hits: 3 } }]).issues[0].window, 3)
  assert.doesNotMatch(JSON.stringify([good, problems]), /PRIVATE/)
})
test("fleet report deduplicates observations and rejects inconsistent worker receipts", async () => {
  const { fleetReport } = await import("./fleet-report.mjs")
  const row = { version: 1, event: "validated", window: 1, host: "HIP 35136", points: 10,
    hits: 3, stoppedOnFlag: false }
  const first = JSON.stringify(row)
  const repeat = JSON.stringify({ ...row, points: 25 })
  const end = JSON.stringify({ version: 1, event: "finished", validatedWindows: 1,
    firstPasses: 1, repeatChecks: 0, points: 10 })
  const log = first + "\n" + end
  const report = fleetReport([repeat, log, log])
  assert.equal(report.streams.incomplete, 1)
  assert.equal(report.streams.finished, 2)
  assert.equal(report.uniqueWindows, 1)
  assert.equal(report.repeatedWindows, 1)
  assert.deepEqual(report.flagsWithoutLoggedRepeat, [])
  for (const bad of [
    "", first + "\n" + first, end, repeat + "\n" + end, log + "\n" + first,
    first.slice(0, -1), JSON.stringify({ ...row, host: "PRIVATE" }),
    JSON.stringify({ ...row, hits: 2 }), JSON.stringify({ ...row, window: 401 }),
  ]) assert.throws(() => fleetReport([log, bad]), /Invalid worker report/)
})
test("fleet replay checks quiet and repeated windows offline before emitting any summary", async t => {
  const dir = mkdtempSync(join(tmpdir(), "listener-fleet-replay-"))
  const file = join(dir, "PRIVATE.jsonl")
  t.after(() => { unlinkSync(file); rmdirSync(dir) })
  const receipt = (window, hits, points = 10) => JSON.stringify({
    version: 1, event: "validated", window, points, hits, stoppedOnFlag: false,
    host: window < 257 ? "HIP 35136" : "51 Peg", pilot: "PRIVATE",
  })
  const end = JSON.stringify({ version: 1, event: "finished", validatedWindows: 2,
    firstPasses: 1, repeatChecks: 1, points: 35 })
  const invoke = (env = process.env) => promisify(execFile)(process.execPath,
    ["fleet-report.mjs", "--replay", file, file], { env, windowsHide: true, timeout: 15000 })
  const save = (...rows) => writeFileSync(file, "\ufeff" + rows.join("\r\n"), "utf16le")
  save(receipt(257, 0), receipt(263, 2, 25), end)
  const result = await invoke()
  assert.match(result.stderr, /Replayed 2 distinct windows offline/)
  assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE/)
  const packet = JSON.parse(result.stdout)
  assert.equal(packet.repeatedWindows, 1)
  assert.equal(packet.streams.finished, 2)
  assert.deepEqual(packet.flagsWithoutLoggedRepeat, [])
  save(receipt(257, 1), receipt(263, 3, 25), end)
  await assert.rejects(invoke(), error => {
    assert.equal(error.code, 1)
    assert.equal(error.stdout, "")
    assert.match(error.stderr, /windows 257, 263/)
    assert.doesNotMatch(error.stderr, /PRIVATE/)
    return true
  })
  save(receipt(3, 1))
  await assert.rejects(invoke({ ...process.env, LISTENER_RECORDING: join(dir, "PRIVATE.fil") }), error => {
    assert.equal(error.code, 1)
    assert.equal(error.stdout, "")
    assert.match(error.stderr, /No download attempted/)
    assert.doesNotMatch(error.stderr, /PRIVATE/)
    return true
  })
  await assert.rejects(invoke(), error => {
    assert.equal(error.code, 2)
    assert.equal(JSON.parse(error.stdout).uniqueWindows, 1)
    assert.match(error.stderr, /Replayed 1 distinct/)
    return true
  })
})
test("offline fleet CLI reads Windows logs and distinguishes partial work from invalid input", async t => {
  const dir = mkdtempSync(join(tmpdir(), "listener-summary-"))
  const file = join(dir, "private.jsonl")
  t.after(() => { unlinkSync(file); rmdirSync(dir) })
  const invoke = () => promisify(execFile)(process.execPath, ["fleet-report.mjs", file],
    { windowsHide: true, timeout: 5000 })
  const row = JSON.stringify({ version: 1, event: "validated", window: 257, host: "51 Peg",
    hits: 1, points: 10, stoppedOnFlag: true })
  writeFileSync(file, "\ufeff" + row + "\r\n", "utf16le")
  await assert.rejects(invoke(), error => {
    assert.equal(error.code, 2)
    assert.deepEqual(JSON.parse(error.stdout).flagsWithoutLoggedRepeat,
      [{ window: 257, host: "51 Peg", hits: 1 }])
    return true
  })
  const end = JSON.stringify({ version: 1, event: "drained", validatedWindows: 1,
    firstPasses: 1, repeatChecks: 0, points: 10 })
  writeFileSync(file, row + "\n" + end)
  assert.equal(JSON.parse((await invoke()).stdout).streams.drained, 1)
  writeFileSync(file, "PRIVATE: invalid")
  await assert.rejects(invoke(), error => {
    assert.equal(error.code, 1)
    assert.equal(error.stdout, "")
    assert.doesNotMatch(error.stderr, /private/i)
    return true
  })
})
test("CPU JSON Lines distinguishes a byte limit from a failed configuration without exposing paths", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-report-"))
  t.after(() => rmdirSync(dir))
  const invoke = windows => promisify(execFile)(process.execPath, ["worker.mjs", "--jsonl"], {
    env: {
      WORKER_SESSION: join(dir, "private.session"),
      LISTENER_ORIGIN: "http://127.0.0.1:1",
      TEAM_CODE: "PRIVATE",
      WINDOWS: windows,
      OBSERVATION_BYTES: "1",
    },
    timeout: 5000,
    windowsHide: true,
  })
  const totals = { version: 1, validatedWindows: 0, firstPasses: 0, repeatChecks: 0, points: 0 }
  const { stdout } = await invoke("1")
  assert.deepEqual(stdout.trim().split(/\r?\n/).map(line => JSON.parse(line)), [
    { version: 1, event: "observation-limit", observationBudget: 1, chargedBytes: 0 },
    { ...totals, event: "finished" },
  ])
  await assert.rejects(invoke("0"), error => {
    assert.equal(error.code, 1)
    assert.deepEqual(JSON.parse(error.stdout), { ...totals, event: "failed" })
    return true
  })
  assert.deepEqual(readdirSync(dir), [])
})
test("CPU CLI graceful signal wakes idle polling and a second signal cancels", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-idle-"))
  t.after(() => {
    for (const file of readdirSync(dir)) unlinkSync(join(dir, file))
    rmdirSync(dir)
  })
  const invoke = (events, mode, structured = false) => {
    const mock = `
      globalThis.fetch = async (url, options) => {
        if (url.endsWith('/pilot')) return Response.json({player:'Idle'},
          { headers: { 'set-cookie':'listener='+'b'.repeat(48) } })
        if (!url.endsWith('/claim')) throw Error('Unexpected request')
        setTimeout(() => {
          for (const event of ${JSON.stringify(events)}) process.emit(event)
        }, 50)
        return Response.json({id:null})
      }`
    return promisify(execFile)(
      process.execPath,
      [
        "--import",
        "data:text/javascript," + encodeURIComponent(mock),
        "worker.mjs",
        ...(structured ? ["--jsonl"] : []),
      ],
      {
        env: {
          WORKER_SESSION: join(dir, events.join("-") + mode + structured + ".session"),
          WAIT_FOR_WORK: "1",
          FINISH_ON_STOP: mode,
        },
        timeout: 5000,
        windowsHide: true,
      },
    )
  }
  const { stdout, stderr } = await invoke(["SIGINT"], "1")
  assert.match(stdout, /Validated windows 0/)
  assert.match(stderr, /Stopping new claims/)
  const emptyReport = { version: 1, validatedWindows: 0, firstPasses: 0, repeatChecks: 0, points: 0 }
  const drained = await invoke(["SIGINT"], "1", true)
  assert.deepEqual(JSON.parse(drained.stdout), { ...emptyReport, event: "drained" })
  await assert.rejects(invoke(["SIGINT"], "0", true), error => {
    assert.equal(error.code, 1)
    assert.deepEqual(JSON.parse(error.stdout), { ...emptyReport, event: "cancelled" })
    return true
  })
  await assert.rejects(invoke(["SIGTERM", "SIGINT"], "1"), {
    code: 1,
    stderr: /Worker stopped/,
  })
  await assert.rejects(invoke(["SIGINT"], "0"), {
    code: 1,
    stderr: /Worker stopped/,
  })
  await assert.rejects(invoke([], "invalid"), {
    code: 1,
    stderr: /FINISH_ON_STOP/,
  })
})
test("CPU cancellation recovers an unacknowledged lease without stopping another probe", async (t) => {
  const ctl = new AbortController()
  const player = "Pilot"
  let lease
  const actions = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const action = new URL(url).pathname.split("/").at(-1)
    actions.push(action)
    if (action === "pilot")
      return Response.json(
        { player },
        { headers: { "set-cookie": "listener=" + "a".repeat(48) } },
      )
    if (action === "claim") {
      lease = {
        id: 4,
        probe: JSON.parse(options.body).probe,
        expires: Date.now() + 120000,
      }
      ctl.abort()
      throw ctl.signal.reason
    }
    options.signal.throwIfAborted()
    if (action === "state")
      return Response.json({
        player,
        active: [
          { ...lease, player, probe: "Other", id: 3 },
          { ...lease, player },
        ],
      })
    if (action === "stop") {
      actions.push(JSON.parse(options.body))
      return Response.json({})
    }
    throw Error("Unexpected request")
  })
  await assert.rejects(work({ signal: ctl.signal }), { name: "AbortError" })
  assert.deepEqual(actions, ["pilot", "claim", "state", "stop", lease])
})
test("simultaneous CPU starts register one pilot and resume its private session", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-start-"))
  const sessionFile = join(dir, "pilot.session")
  const origin = "http://127.0.0.1:5190"
  const cookie = "listener=" + "a".repeat(48)
  const player = "Original"
  const actions = []
  const waiting = Promise.withResolvers()
  const release = Promise.withResolvers()
  t.after(() => {
    release.resolve()
    for (const name of readdirSync(dir)) unlinkSync(join(dir, name))
    rmdirSync(dir)
  })
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const action = new URL(url).pathname.split("/")[2]
    actions.push(action)
    if (action === "pilot") {
      waiting.resolve()
      await release.promise
      return Response.json({ player }, { headers: { "set-cookie": cookie } })
    }
    assert.equal(options.headers.cookie, cookie)
    if (action === "state") return Response.json({ player, active: [] })
    assert.equal(action, "claim")
    assert.deepEqual(JSON.parse(readFileSync(sessionFile, "utf8")), { origin, player, cookie })
    return Response.json({ id: null })
  })
  const owner = work({ sessionFile })
  await waiting.promise
  assert.equal(readFileSync(sessionFile + ".tmp", "utf8"), "")
  await assert.rejects(work({ sessionFile }), /already in progress/)
  assert.deepEqual(actions, ["pilot"])
  release.resolve()
  assert.equal(await owner, 0)
  assert.deepEqual(readdirSync(dir), ["pilot.session"])
  assert.equal(await work({ sessionFile }), 0)
  assert.deepEqual(actions, ["pilot", "claim", "state", "claim"])
})
test("worker startup preserves existing files and cleans up failed registration", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-interrupt-"))
  const sessionFile = join(dir, "private-name.session")
  const tmp = sessionFile + ".tmp"
  t.after(() => {
    for (const name of readdirSync(dir)) unlinkSync(join(dir, name))
    rmdirSync(dir)
  })
  let requests = 0
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(new URL(url).pathname, "/api/pilot")
    if (++requests === 1) return new Response(null, { status: 503 })
    writeFileSync(sessionFile, "restored-private-data")
    return Response.json({ player: "New" }, {
      headers: { "set-cookie": "listener=" + "b".repeat(48) },
    })
  })
  const safeFailure = async pattern => assert.rejects(work({ sessionFile }), error => {
    assert.match(error.message, pattern)
    assert.doesNotMatch(error.message, /private-name|private-data|listener=/)
    return true
  })
  writeFileSync(tmp, "old-private-data")
  await safeFailure(/interrupted/)
  assert.equal(requests, 0)
  assert.equal(readFileSync(tmp, "utf8"), "old-private-data")
  unlinkSync(tmp)
  await safeFailure(/503/)
  assert.deepEqual(readdirSync(dir), [])
  await safeFailure(/Cannot save/)
  assert.equal(requests, 2)
  assert.deepEqual(readdirSync(dir), ["private-name.session"])
  assert.equal(readFileSync(sessionFile, "utf8"), "restored-private-data")
})
test("worker rejects unreadable sessions without revealing their contents or contacting the server", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-session-"))
  const sessionFile = join(dir, "pilot.session")
  t.after(() => {
    unlinkSync(sessionFile)
    rmdirSync(dir)
  })
  let calls = 0
  t.mock.method(globalThis, "fetch", async () => {
    calls++
    throw Error("Unexpected request")
  })
  for (const text of [
    "private-test-value",
    "null",
    JSON.stringify({
      origin: "http://127.0.0.1:5190",
      cookie: ["listener=" + "b".repeat(48)],
    }),
  ]) {
    writeFileSync(sessionFile, text)
    await assert.rejects(work({ sessionFile }), (error) => {
      assert.match(error.message, /worker session/i)
      assert.doesNotMatch(
        error.message,
        /private-test-value|listener=|pilot\.session/,
      )
      return true
    })
    assert.equal(readFileSync(sessionFile, "utf8"), text)
  }
  assert.equal(calls, 0)
})
test("expired or reassigned CPU sessions cannot register a replacement or verify under another identity", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-expired-"))
  const sessionFile = join(dir, "worker.session")
  t.after(() => {
    unlinkSync(sessionFile)
    rmdirSync(dir)
  })
  const origin = "http://127.0.0.1:5190"
  const cookie = "listener=" + "a".repeat(48)
  const actions = []
  let player = ""
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const action = new URL(url).pathname.split("/")[2]
    actions.push(action)
    assert.equal(options.headers.cookie, cookie)
    if (action === "state") return Response.json({ player, active: [] })
    if (action === "claim") {
      assert.equal(JSON.parse(options.body).expectedPlayer, player)
      return Response.json({ id: null })
    }
    throw Error("Unexpected request")
  })
  for (const saved of [
    { origin, cookie },
    { origin, cookie, player: "Original" },
  ]) {
    const text = JSON.stringify(saved)
    writeFileSync(sessionFile, text)
    player = saved.player ? "Other" : ""
    await assert.rejects(
      work({ sessionFile, team: "Fleet", verify: true }),
      /Worker session expired or pilot changed/,
    )
    assert.equal(readFileSync(sessionFile, "utf8"), text)
    assert.deepEqual(actions.splice(0), ["state"])
    player = "Original"
    assert.equal(await work({ sessionFile }), 0)
    assert.deepEqual(actions.splice(0), ["state", "claim"])
  }
})
test("worker excludes server payload fragments from malformed response errors", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("private-response-value"),
  )
  await assert.rejects(work(), {
    name: "SyntaxError",
    message: "Invalid JSON response from the research server.",
  })
})
test("worker time limit counts system sleep and ignores a clock rollback", async (t) => {
  let wall = Date.now(),
    elapsed = 100,
    claims = 0
  t.mock.method(Date, "now", () => wall)
  t.mock.method(performance, "now", () => elapsed)
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith("/pilot"))
      return Response.json(
        { player: "Timer" },
        { headers: { "set-cookie": "listener=" + "a".repeat(48) } },
      )
    assert.ok(url.endsWith("/claim"))
    claims++
    if (claims === 1) wall += 61000
    else {
      wall -= 61000
      elapsed += 61000
    }
    return Response.json({ id: null })
  })
  for (const expected of [1, 2]) {
    assert.equal(await work({ minutes: 1, verify: "priority" }), 0)
    assert.equal(claims, expected)
  }
})
test("CPU time budget drains assigned windows and prevents late priority fallback", async (t) => {
  for (const minutes of [0, -1, 1.1, 1441, NaN])
    await assert.rejects(work({ minutes }), /RUN_MINUTES/)
  let clock = 100,
    claims = 0,
    submits = 0,
    empty = false
  t.mock.method(performance, "now", () => clock)
  const sample = slice(2)
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = new URL(url).pathname
    if (path === "/api/pilot")
      return Response.json(
        { player: "Timer" },
        { headers: { "set-cookie": "listener=" + "a".repeat(48) } },
      )
    if (path === "/api/claim") {
      claims++
      clock += 60000
      return Response.json(empty ? { id: null } : { id: 2, player: "Timer" })
    }
    if (path === "/api/data/2") return new Response(sample.buffer)
    if (path === "/api/submit") {
      submits++
      assert.deepEqual(JSON.parse(options.body).result, analyze(sample, 2))
      return Response.json({ points: 10, result: analyze(sample, 2) })
    }
    throw Error("Unexpected worker operation")
  })
  const config = { minutes: 1, limit: 3, log: () => {} }
  assert.equal(await work(config), 1)
  assert.deepEqual([claims, submits], [1, 1])
  empty = true
  assert.equal(await work({ ...config, verify: "priority" }), 0)
  assert.deepEqual([claims, submits], [2, 1])
})
import { connection, readReview, modelChoices } from "./chatgpt.mjs"
test("split provider receipts reconcile both review paths without counting token details twice", async () => {
  const { receiptTokens, readProviderReview } = await import("./allocation.ts")
  const responses = {
    input_tokens: 125,
    output_tokens: 25,
    input_tokens_details: { cached_tokens: 40 },
    output_tokens_details: { reasoning_tokens: 14 },
  }
  const chat = { prompt_tokens: 100, completion_tokens: 50 }
  assert.equal(receiptTokens({ ...responses, total_tokens: 177 }), 177)
  assert.equal(receiptTokens({ ...responses, ...chat }), 150)
  assert.equal(receiptTokens({ ...responses, output_tokens: 0 }), 125)
  for (const usage of [
    null,
    [],
    {},
    { input_tokens: 1 },
    { completion_tokens: 1 },
    { ...responses, output_tokens: "2" },
    { ...chat, prompt_tokens: -1 },
    { ...chat, completion_tokens: 0.5 },
    { ...responses, total_tokens: null },
    { ...chat, total_tokens: 0 },
    { ...responses, input_tokens: Number.MAX_SAFE_INTEGER },
    { ...responses, ...chat, prompt_tokens: 99 },
    { input_tokens: 0, output_tokens: 0 },
  ])
    assert.equal(receiptTokens(usage), undefined)
  const stream = (type) =>
    readReview(
      new Response(
        'data: {"type":"response.output_text.delta","delta":"Repeat"}\n\n' +
          "data: " +
          JSON.stringify({ type, response: { usage: responses } }) +
          "\n\n",
      ).body,
    )
  assert.deepEqual(await stream("response.completed"), {
    ai: "Repeat",
    tokens: 150,
  })
  for (const type of ["response.failed", "response.incomplete", "error"])
    await assert.rejects(stream(type), {
      tokens: 150,
      message: "Incomplete review",
    })
  const choices = [{ message: { content: "Repeat" } }]
  assert.deepEqual(
    await readProviderReview(Response.json({ choices, usage: chat })),
    { ai: "Repeat", tokens: 150 },
  )
  await assert.rejects(
    readProviderReview(
      Response.json({ usage: chat, error: "PRIVATE" }, { status: 429 }),
    ),
    { tokens: 150 },
  )
})
test("ChatGPT assembles split stream events and retains receipts without accepting partial reviews", async () => {
  const read = (wire) =>
    readReview(
      new ReadableStream({
        start(controller) {
          for (const byte of new TextEncoder().encode(wire))
            controller.enqueue(Uint8Array.of(byte))
          controller.close()
        },
      }),
    )
  for (const nl of ["\n", "\r\n", "\r"]) {
    const delta = [
      ": heartbeat",
      "event: response.output_text.delta",
      'data: {"type":"response.output_text.delta",',
      'data: "delta":"Repeat ±10 Hz."}',
      "",
      "",
    ].join(nl)
    const terminal = [
      'data: {"type":"response.completed",',
      'data: "response":{"usage":{"total_tokens":91}}}',
    ].join(nl)
    for (const tail of ["", nl, nl + nl])
      assert.deepEqual(await read(delta + terminal + tail), {
        ai: "Repeat ±10 Hz.",
        tokens: 91,
      })
    await assert.rejects(read(delta + "data: PRIVATE" + nl + nl + terminal), {
      message: "Incomplete review",
      tokens: 91,
    })
    await assert.rejects(read(delta + "data: [DONE]" + nl + nl + terminal))
    await assert.rejects(read(delta + terminal.slice(0, -1)))
  }
})
test("ChatGPT uses only final assistant text and retains metered refusals without exposing provider metadata", async () => {
  const delta = {
    type: "response.output_text.delta",
    delta: "Control pointing\nPRIVATE partial",
  }
  const reply = (response, events = [delta]) => {
    const wire = [
      ...events,
      {
        type: "response.completed",
        response: { usage: { total_tokens: 73 }, ...response },
      },
    ]
      .map((event) => "data: " + JSON.stringify(event) + "\r\n\r\n")
      .join("")
    const bytes = new TextEncoder().encode(wire)
    return readReview(
      new ReadableStream({
        start(controller) {
          for (let i = 0; i < bytes.length; i += 7)
            controller.enqueue(bytes.slice(i, i + 7))
          controller.close()
        },
      }),
    )
  }
  const message = {
    type: "message",
    role: "assistant",
    status: "completed",
    content: [
      { type: "output_text", text: "Repeat observation\nCheck ±10 Hz." },
    ],
  }
  const output = [{ type: "reasoning", summary: "PRIVATE reasoning" }, message]
  for (const events of [[], [delta]])
    assert.deepEqual(await reply({ output }, events), {
      ai: message.content[0].text,
      tokens: 73,
    })
  const unmetered = await reply({
    output,
    usage: { total_tokens: { info: "PRIVATE" } },
  })
  assert.equal(unmetered.tokens, undefined)
  assert.doesNotMatch(JSON.stringify(unmetered), /PRIVATE/)
  for (const response of [
    { output: [] },
    { output: [{ ...message, status: "incomplete" }] },
    { output: [{ ...message, role: "user" }] },
    {
      output: [
        {
          ...message,
          content: [
            ...message.content,
            { type: "refusal", refusal: "PRIVATE" },
          ],
        },
      ],
    },
    { status: "failed" },
    { incomplete_details: { reason: "PRIVATE" } },
    { error: "PRIVATE" },
  ])
    await assert.rejects(reply(response), {
      message: "Incomplete review",
      tokens: 73,
    })
  for (const event of [
    { type: "response.refusal.delta", delta: "PRIVATE" },
    { type: "response.refusal.done", refusal: "PRIVATE" },
    { ...delta, delta: null },
  ])
    await assert.rejects(reply({ output }, [delta, event]), {
      message: "Incomplete review",
      tokens: 73,
    })
  await assert.rejects(
    reply({}, [
      delta,
      { type: "error", error: "PRIVATE", usage: { total_tokens: 57 } },
    ]),
    { message: "Incomplete review", tokens: 57 },
  )
})
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { DatabaseSync } from "node:sqlite"
import { stability, peakTiming, channelTrace } from "./science.mjs"
import { createHash } from "node:crypto"
test("HIP grid persists across shifted boundaries with the same neighboring channels", async () => {
  assert.equal(gridIds.length, 64)
  await assert.rejects(
    gridCheck(0, slice(0).buffer, slice(1).buffer),
    /grid window/,
  )
  await assert.rejects(
    gridCheck(2, slice(2).buffer, slice(1).buffer),
    /checksum/,
  )
  const corrupted = slice(2)
  corrupted[7] = 0
  await assert.rejects(
    gridCheck(2, slice(1).buffer, corrupted.buffer),
    /checksum/,
  )
  for (const id of gridIds) {
    const left = slice(id - 1),
      right = slice(id)
    const result = await gridCheck(id, left.buffer, right.buffer)
    assert.equal(result.channel, id * width)
    assert.deepEqual(
      result.comparisons.map((c) => c.offset),
      [0, 64, 128, 192],
    )
    for (const c of result.comparisons) {
      assert.equal(c.qualifies, id !== 74)
      assert.deepEqual(c.neighbors, [])
      if (![2, 74, 110, 254].includes(id)) continue
      // Reassemble by global channel index, independently of the worker.
      const samples = Float32Array.from({ length: rows * width }, (_, i) => {
        const channel = id * width - c.offset + (i % width)
        const source = channel < id * width ? left : right
        return source[Math.floor(i / width) * width + (channel % width)]
      })
      const original = crossings(samples, 0)
      assert.deepEqual(original.result, byColumn(samples, 0))
      assert.equal(original.channels.includes(c.offset), c.qualifies)
      if (c.qualifies) {
        const line = original.details.find((d) => d.channel === c.offset)
        assert.equal(line.score, c.score)
        assert.equal(line.persistent, c.persistent)
      }
    }
  }
})
test("three pointing comparison aligns the same 64 frequencies and reproduces the shared row cut", () => {
  const report = JSON.parse(readFileSync("grid-comparison.json", "utf8"))
  assert.equal(report.version, "grid-pointings-1")
  assert.equal(report.rows, 232)
  assert.deepEqual(report.offsets, [0, 64, 128, 192])
  assert.deepEqual(
    report.recordings.map((r) => r.source),
    ["HIP35136", "HIP28267", "HIP28267_OFF"],
  )
  const expected = gridIds.map((id) => id * width)
  for (const [i, r] of report.recordings.entries()) {
    assert.deepEqual(
      r.grid.map((g) => g.channel),
      expected,
    )
    assert.match(r.sha256, /^[0-9a-f]{64}$/)
    assert.equal(r.firstChannel, i ? 131072 : 0)
    for (const [k] of report.offsets.entries()) {
      assert.deepEqual(
        r.grid.filter((g) => g.passed[k]).map((g) => g.channel),
        i ? [512, 16896, 33280, 49664] : expected.filter((c) => c !== 18944),
      )
      assert.equal(
        r.grid.reduce((n, g) => n + g.neighborHits[k], 0),
        i ? 2 : 0,
      )
    }
  }
  for (const g of report.recordings[0].grid) {
    const samples = slice(g.channel / width)
    const ratios = []
    for (let row = 0; row < report.rows; row++) {
      const band = samples.slice(row * width, (row + 1) * width)
      ratios.push(band[0] / band.sort()[width / 2])
    }
    assert.equal(g.bright[0], ratios.filter((v) => v >= 1.25).length)
  }
})
test("radio review routing distinguishes missing comparisons from measured nonmatches", async () => {
  const { archiveMatch, matchesRepeat, wideControlHits, widePeak } = await import("./radio-review.ts")
  const totals = { quiet: 0, matched: 0, unmatched: 0, unknown: 0 }
  for (let id = 0; id < count; id++) {
    const result = analyze(slice(id), id)
    totals[archiveMatch(id, result)]++
  }
  assert.deepEqual(totals, {
    quiet: 193,
    matched: 4,
    unmatched: 58,
    unknown: 1,
  })
  assert.equal(archiveMatch(110, analyze(slice(110), 110)), "unknown")
  assert.equal(archiveMatch(2, { channel: 1536, hits: 1 }), "unknown")
  const rows = JSON.parse(readFileSync("radio-diagnostics.json", "utf8"))
  const selected = []
  for (let id = count; id < total; id++) {
    const result = compare(section(cadences, id), id)
    if (matchesRepeat("no-control-100", id, result)) selected.push(id)
  }
  assert.deepEqual(selected, [262, 288])
  const measured = compare(section(cadences, 288), 288)
  assert.equal(measured.snr, 24.196658)
  assert.deepEqual(widePeak(288, measured), {
    id: 288, snr: 23.755558, frequencyMHz: 1559.4726, controls600: 3,
  })
  assert.equal(widePeak(288, { ...measured, frequency: 0 }), undefined)
  assert.equal(widePeak(288, { ...measured, hits: 3 }), undefined)
  assert.equal(widePeak(297, compare(section(cadences, 297), 297)), undefined)
  assert.deepEqual(wideControlHits(288, { hits: 4 }).map((hit) =>
    [hit.frequencyMHz, hit.controlMatchesWithin600Hz]), [[1559.4726, 3]])
  assert.deepEqual(wideControlHits(288, { hits: 3 }), [])
  assert.equal(matchesRepeat("no-control-100", 262, { hits: 1 }), false)
  assert.equal(matchesRepeat("no-control-100", 6, analyze(slice(6), 6)), false)
  assert.deepEqual(
    rows
      .filter(
        (r) => archiveMatch(r.id, { hits: r.hits.length }) === "unmatched",
      )
      .map((r) => r.id),
    [262, 288, 297, 370, 387],
  )
  assert.equal(archiveMatch(262, { hits: 1 }), "unknown")
  assert.equal(archiveMatch(276, { hits: 1 }), "matched")
  assert.equal(archiveMatch(256, { hits: 0 }), "quiet")
})
test("peak timing preserves row counts across blocks, ties and gaps", () => {
  const flat = new Float32Array(width * rows).fill(1)
  assert.equal(peakTiming(flat, 0).startRow, null)
  for (const i of [89, 90, 91, 180, 181, 182, 272]) flat[i * width] = 1.25
  assert.deepEqual(peakTiming(flat, 0), {
    thirds: [2, 3, 2],
    runs: 3,
    longest: 3,
    startRow: 89,
    onGrid: false,
  })
  assert.throws(() => peakTiming(flat, -1))
  assert.throws(() => peakTiming(flat.slice(1), 0))
  const data = slice(2),
    peak = analyze(data, 2)
  assert.deepEqual(stability(data, peak.channel), [91, 91, 91])
})
test("trace replay binds every row to the exact HIP window and channel", async () => {
  const { tracePacket, verifyTrace } = await import("./registry.mjs")
  const samples = slice(110)
  const packet = tracePacket(110, 28327, channelTrace(samples, 110, 28327))
  assert.equal((await verifyTrace(packet, samples.buffer)).brightRows, 194)
  await assert.rejects(verifyTrace(packet, slice(111).buffer), /checksum/)
  await assert.rejects(verifyTrace(packet, samples.buffer.slice(4)), /metadata/)
  for (const edit of [
    (p) => (p.source = "https://invalid.example"),
    (p) => p.trace.reverse(),
    (p) => (p.frequencyMHz += 1),
    (p) => (p.trace[272].baseline += 1),
    (p) => (p.trace[72].bright = false),
    (p) => (p.trace[0].note = "private"),
  ]) {
    const changed = structuredClone(packet)
    edit(changed)
    await assert.rejects(verifyTrace(changed, samples.buffer))
  }
})
test("full HIP archive reproduces the peak grid and intermittent secondary channels", () => {
  let flagged = 0,
    aligned = 0
  for (let id = 0; id < count; id++) {
    const data = slice(id)
    const peak = analyze(data, id)
    const timing = peakTiming(data, peak.channel)
    assert.equal(
      timing.thirds.reduce((a, b) => a + b, 0),
      peak.persistent,
    )
    if (peak.hits) {
      flagged++
      assert.equal(timing.longest, rows)
      if (timing.onGrid) aligned++
    }
  }
  assert.deepEqual([flagged, aligned], [63, 62])
  const data = slice(110)
  const fragmented = peakTiming(data, 28327)
  const trace = channelTrace(data, 110, 28327)
  assert.equal(trace.length, rows)
  assert.equal(trace.filter((r) => r.bright).length, 194)
  assert.ok(trace.slice(72, 82).every((r) => r.bright))
  assert.equal(trace[71].bright || trace[82].bright, false)
  assert.equal(trace[72].power, data[72 * width + (28327 % width)])
  assert.equal(
    trace[72].baseline,
    Array.from(data.slice(72 * width, 73 * width)).sort((a, b) => a - b)[128],
  )
  assert.throws(() => channelTrace(data, 111, 28327))
  assert.throws(() => channelTrace(data.slice(1), 110, 28327))
  assert.throws(() => channelTrace(data.slice().fill(NaN, 0, 1), 110, 28327))
  assert.deepEqual(
    [fragmented.runs, fragmented.longest, fragmented.startRow],
    [59, 10, 72],
  )
})
test("local sign-in diagnostics only refresh public keys and suppress upstream details", async (t) => {
  const db = new DatabaseSync(":memory:")
  t.after(() => db.close())
  let attempts = 0,
    requests = 0
  const faults = [
    ["ENOTFOUND", /DNS lookup/],
    ["ERR_JWKS_TIMEOUT", /timed out/],
    ["CERT_NOT_YET_VALID", /device clock/],
    ["SELF_SIGNED_CERT_IN_CHAIN", /Keep certificate checks enabled/],
    ["ECONNRESET", /firewall and proxy/],
    ["ERR_JWKS_INVALID", /empty or invalid/],
    ["PRIVATE unsupported code", /HTTPS access/],
  ]
  const rsa = await exportJWK((await generateKeyPair("RS256")).publicKey)
  const unusable = [
    [],
    [{ kid: "metadata" }],
    [{ kty: "RSA", kid: "broken" }],
    [{ ...rsa, use: "enc" }],
    [{ ...rsa, alg: "RS512" }],
  ]
  const chat = connection(db, () => requests++, {
    async reload() {
      const fault = faults[attempts++]
      if (fault) {
        const cause = { code: fault[0], message: "PRIVATE upstream details" }
        throw Object.assign(Error("PRIVATE transport"), attempts % 2 ? { cause } : cause)
      }
    },
    jwks: () => ({
      keys: unusable[attempts - faults.length - 1] ??
        [{ kid: "bad", kty: "RSA" }, { ...rsa, kid: "good" }],
    }),
  })
  const host = "127.0.0.1:5190"
  const local = "http://" + host
  const check = (origin) =>
    chat(
      {
        headers: { host, origin },
        socket: {
          localAddress: "127.0.0.1",
          remoteAddress: "127.0.0.1",
          localPort: 5190,
        },
      },
      {
        setHeader(name) {
          assert.notEqual(name, "Set-Cookie")
        },
      },
      "/api/chat/check-issuer",
      {},
      (result, status = 200) => ({ result, status }),
    )
  assert.equal((await check("https://example.com")).status, 403)
  assert.equal(attempts, 0)
  for (const [, pattern] of [...faults, ...unusable.map(() => ["keys", /empty or invalid/])]) {
    const { status, result } = await check(local)
    assert.equal(status, 200)
    assert.equal(result.reachable, false)
    assert.match(result.hint, pattern)
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
  }
  assert.deepEqual(await check(local), { status: 200, result: { reachable: true } })
  assert.equal(requests, 0)
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM registrations").get().n, 0)
})

test("local ChatGPT registration, callback validation and streamed inference", async (t) => {
  const { privateKey, publicKey } = await generateKeyPair("RS256")
  let keyFailure, duringKeyLookup
  let auth,
    duringExchange,
    duringCatalog,
    duringReview,
    calls = 0,
    exchanges = 0,
    tokenOverrides = {},
    denied = false
  const registrationDb = new DatabaseSync(":memory:")
  t.after(() => registrationDb.close())
  const chat = connection(
    registrationDb,
    async (url, options) => {
      if (url.endsWith("/token")) {
        exchanges++
        const failure = await duringExchange?.()
        if (failure instanceof Response) return failure
        assert.equal(options.body.get("client_id"), "oaiapp_test")
        assert.equal(
          createHash("sha256")
            .update(options.body.get("code_verifier"))
            .digest("base64url"),
          auth.get("code_challenge"),
        )
        const jwt = await new SignJWT({ nonce: auth.get("nonce") })
          .setProtectedHeader({ alg: "RS256" })
          .setSubject("local-test")
          .setIssuer("https://auth.openai.com")
          .setAudience("oaiapp_test")
          .setIssuedAt()
          .setExpirationTime("2m")
          .sign(privateKey)
        return Response.json({
          id_token: jwt,
          access_token: "test",
          scope: denied ? "openid" : "chatgpt.tokens.use.direct",
          expires_in: 300,
          ...tokenOverrides,
        })
      }
      assert.equal(options.headers.Authorization, "Bearer test")
      if (url.endsWith("/models")) {
        if (duringCatalog) return duringCatalog(options.signal)
        return Response.json({
          models: [
            { slug: "hidden", visibility: "hide" },
            {
              slug: "model-test",
              display_name: "Test model",
              visibility: "list",
            },
          ],
        })
      }
      const body = JSON.parse(options.body)
      calls++
      assert.equal(body.connectionId, undefined)
      assert.equal(body.store, false)
      assert.equal(body.stream, true)
      assert.equal("max_output_tokens" in body, false)
      if (body.input[0].content === "revoked")
        return new Response(null, { status: 401 })
      if (duringReview) return duringReview(options.signal)
      return new Response(
        'data: {"type":"response.output_text.delta","delta":"review"}\n\ndata: {"type":"response.completed","response":{"usage":{"total_tokens":51}}}\n\n',
      )
    },
    async () => {
      if (keyFailure) throw Object.assign(Error("PRIVATE"), keyFailure)
      duringKeyLookup?.()
      return publicKey
    },
  )
  const origin = "http://127.0.0.1:5190",
    cookies = {}
  async function call(path, body = {}, separator = "; ", tab) {
    const headers = {
      origin,
      host: "127.0.0.1:5190",
      cookie: ["other_authorize=unused", ...Object.values(cookies)].join(
        separator,
      ),
    }
    const req = {
      headers,
      url: path,
      socket: {
        localAddress: "127.0.0.1",
        remoteAddress: "127.0.0.1",
        localPort: 5190,
      },
    }
    let output
    const res = {
      once(event, fn) {
        if (tab && event === "close") tab.close = fn
      },
      end() {},
      writeHead(_, h) {
        output = h.Location
      },
      setHeader(key, value) {
        if (key === "Set-Cookie")
          for (const c of [value].flat())
            cookies[c.split("=")[0]] = c.split(";")[0]
      },
    }
    await chat(req, res, path.split("?")[0], body, (data, status = 200) => {
      if (tab) tab.status = status
      output = data
    })
    return output
  }
  auth = new URL((await call("/api/chat/start")).url).searchParams
  const start = { state: auth.get("state") }
  const binding = cookies.authorize
  delete cookies.authorize
  assert.match((await call("/api/chat/ready", start)).error, /cookie missing/)
  const returned =
    "/auth/callback?state=" +
    auth.get("state") +
    "&code=test&client_id=oaiapp_test"
  assert.equal(await call(returned), "/?discovery=browser")
  cookies.authorize = "authorize=other"
  assert.equal(await call(returned), "/?discovery=browser")
  assert.equal(exchanges, 0)
  cookies.authorize = binding
  assert.deepEqual(await call("/api/chat/ready", start), { ready: true })
  assert.equal(auth.get("client_id"), "dynamic_agent_client")
  assert.match(await call("/auth/callback?state=bad&code=test"), /expired/)
  assert.equal(exchanges, 0)
  const registrations = () =>
    registrationDb.prepare("SELECT * FROM registrations ORDER BY id").all()
  denied = true
  assert.match(
    await call(
      "/auth/callback?state=" +
        auth.get("state") +
        "&code=test&client_id=oaiapp_test",
    ),
    /permission/,
  )
  assert.deepEqual(registrations(), [])
  assert.equal(cookies.registration, undefined)
  denied = false
  auth = new URL((await call("/api/chat/start")).url).searchParams
  const callback =
    "/auth/callback?state=" +
    auth.get("state") +
    "&code=test&client_id=oaiapp_test"
  assert.match(await call(callback, {}, ";"), /connected/)
  assert.match((await call("/api/chat/ready", start)).error, /expired/)
  assert.ok((await call("/api/chat/status")).expiresAt > Date.now())
  assert.match(await call(callback), /expired/)
  assert.deepEqual((await call("/api/chat/status")).models, ["model-test"])
  const { connectionId } = await call("/api/chat/status")
  assert.ok(connectionId)
  for (const separator of [";", ";  ", ";\t"])
    assert.equal(
      (await call("/api/chat/status", {}, separator)).connectionId,
      connectionId,
    )
  assert.ok(!cookies.discovery.includes(connectionId))
  assert.match(
    (await call("/api/chat/review", { input: "test", model: "model-test" }))
      .error,
    /changed/,
  )
  assert.equal(calls, 0)
  assert.deepEqual((await call("/api/chat/status")).labels, {
    "model-test": "Test model",
  })
  assert.deepEqual(modelChoices({ data: [{ id: "standard" }] }), {
    standard: "standard",
  })
  assert.ok(
    (
      await call("/api/chat/review", {
        model: "hidden",
        input: "test",
        connectionId,
      })
    ).error,
  )
  assert.deepEqual(
    await call("/api/chat/review", {
      model: "model-test",
      input: "test",
      connectionId,
    }),
    { ai: "review", tokens: 51 },
  )
  const oldSession = cookies.discovery
  assert.match(
    (
      await call("/api/chat/review", {
        model: "model-test",
        input: "revoked",
        connectionId,
      })
    ).error,
    /Reconnect/,
  )
  assert.equal(cookies.discovery, "discovery=")
  cookies.discovery = oldSession
  assert.equal((await call("/api/chat/review", { connectionId })).notSent, true)
  assert.equal((await call("/api/chat/status")).connected, false)
  await call("/api/chat/disconnect")
  assert.equal((await call("/api/chat/status")).connected, false)
  auth = new URL((await call("/api/chat/start")).url).searchParams
  assert.equal(auth.get("client_id"), "oaiapp_test")
  assert.match(
    await call("/auth/callback?state=" + auth.get("state") + "&code=test"),
    /connected/,
  )
  const beforeSwitch = cookies.discovery
  assert.notEqual((await call("/api/chat/status")).connectionId, connectionId)
  assert.match(
    (
      await call("/api/chat/review", {
        input: "test",
        model: "model-test",
        connectionId,
      })
    ).error,
    /changed/,
  )
  assert.equal(calls, 2)
  auth = new URL((await call("/api/chat/start", { newAccount: true })).url)
    .searchParams
  assert.equal(auth.get("client_id"), "dynamic_agent_client")
  assert.equal(cookies.discovery, "discovery=")
  assert.match(
    await call(
      "/auth/callback?state=" + auth.get("state") + "&error=access_denied",
    ),
    /denied/,
  )
  cookies.discovery = beforeSwitch
  assert.equal((await call("/api/chat/status")).connected, false)
  auth = new URL((await call("/api/chat/start")).url).searchParams
  denied = true
  assert.match(
    await call("/auth/callback?state=" + auth.get("state") + "&code=test"),
    /permission/,
  )
  denied = false
  for (tokenOverrides of [
    { expires_in: 0.5 },
    { expires_in: true },
    { access_token: " " },
    { scope: [] },
  ]) {
    auth = new URL((await call("/api/chat/start")).url).searchParams
    assert.match(
      await call("/auth/callback?state=" + auth.get("state") + "&code=test"),
      /permission/,
    )
    assert.equal((await call("/api/chat/status")).connected, false)
  }
  tokenOverrides = {}
  const callbackPath = () =>
    "/auth/callback?state=" + auth.get("state") + "&code=test"
  for (const [failure, expected] of [
    [{ code: "ERR_JWKS_NO_MATCHING_KEY" }, "signingkeys-missing"],
    [{ code: "ERR_JWKS_INVALID" }, "signingkeys-invalid"],
    [{ cause: { code: "ENOTFOUND" } }, "signingkeys-dns"],
    [{ code: "ERR_JWKS_TIMEOUT" }, "signingkeys-timeout"],
    [{ code: "CERT_HAS_EXPIRED" }, "signingkeys-clock"],
    [{ code: "SELF_SIGNED_CERT_IN_CHAIN" }, "signingkeys-trust"],
    [{ code: "ECONNRESET" }, "signingkeys-connection"],
    [{ code: "PRIVATE" }, "signingkeys"],
  ]) {
    auth = new URL((await call("/api/chat/start")).url).searchParams
    keyFailure = failure
    assert.equal(await call(callbackPath()), "/?discovery=" + expected)
    assert.equal((await call("/api/chat/status")).connected, false)
    assert.equal(await call(callbackPath()), "/?discovery=expired")
  }
  keyFailure = undefined
  for (const [error, expected] of [
    ["invalid_client", "registration"],
    ["unauthorized_client", "registration"],
    ["invalid_grant", "grant"],
    ["invalid_scope", "scope"],
    ["temporarily_unavailable", "temporary"],
    ["PRIVATE", "authorization"],
  ]) {
    auth = new URL((await call("/api/chat/start")).url).searchParams
    assert.equal(
      await call(
        callbackPath() + "&error=" + error + "&error_description=PRIVATE",
      ),
      "/?discovery=" + expected,
    )
    assert.equal(await call(callbackPath()), "/?discovery=expired")
  }
  assert.deepEqual(await call("/api/chat/status"), {
    connected: false, registered: true, retryFresh: true,
  })
  const rejectedHandle = cookies.registration
  cookies.registration = "registration=other-browser"
  assert.deepEqual(await call("/api/chat/status"), { connected: false })
  cookies.registration = rejectedHandle
  const expiredHint = Date.now() + 601000
  t.mock.method(Date, "now", () => expiredHint)
  assert.deepEqual(await call("/api/chat/status"), {
    connected: false, registered: true,
  })
  Date.now.mock.restore()
  let signInClock = expiredHint
  t.mock.method(Date, "now", () => signInClock)
  const originalHandle = cookies.registration
  const beforeDelay = signInClock
  duringKeyLookup = () => { signInClock += 3500 }
  tokenOverrides = { expires_in: 3 }
  auth = new URL((await call("/api/chat/start", { newAccount: true })).url).searchParams
  const delayedSwitch = callbackPath() + "&client_id=oaiapp_test"
  assert.equal(await call(delayedSwitch), "/?discovery=access-expired")
  assert.equal(await call(delayedSwitch), "/?discovery=expired")
  assert.equal(cookies.registration, originalHandle)
  assert.deepEqual(await call("/api/chat/status"), { connected: false, registered: true })
  tokenOverrides = { expires_in: 10 }
  auth = new URL((await call("/api/chat/start")).url).searchParams
  assert.equal(await call(callbackPath()), "/?discovery=connected")
  const delayed = await call("/api/chat/status")
  assert.equal(delayed.expiresAt, beforeDelay + 3500 + 10000)
  assert.equal(delayed.expiresAt - signInClock, 6500)
  signInClock = delayed.expiresAt
  assert.equal((await call("/api/chat/status")).connected, false)
  duringKeyLookup = undefined
  tokenOverrides = {}
  auth = new URL((await call("/api/chat/start")).url).searchParams
  duringExchange = () => Response.json(
    { error: "PRIVATE" }, { status: 429, headers: { "Retry-After": "45" } },
  )
  assert.equal(await call(callbackPath()), "/?discovery=limited")
  const signInAttempts = exchanges
  const waitBinding = cookies.listener_wait
  assert.ok(waitBinding)
  assert.deepEqual(await call("/api/chat/status"), {
    connected: false, registered: true, signInRetryAt: signInClock + 45000,
  })
  delete cookies.listener_wait
  assert.equal((await call("/api/chat/status")).signInRetryAt, undefined)
  cookies.listener_wait = waitBinding
  for (const newAccount of [true, false]) {
    const tab = {}
    const blocked = await call("/api/chat/start", { newAccount }, "; ", tab)
    assert.equal(tab.status, 429)
    assert.match(blocked.error, /Wait 45 seconds/)
    assert.equal(blocked.signInRetryAt, signInClock + 45000)
    assert.doesNotMatch(JSON.stringify(blocked), /PRIVATE|authorize|state=/)
  }
  assert.equal(await call(callbackPath()), "/?discovery=expired")
  assert.equal(exchanges, signInAttempts)
  signInClock += 45000
  assert.equal((await call("/api/chat/status")).signInRetryAt, undefined)
  assert.ok((await call("/api/chat/start")).url)
  delete cookies.listener_wait
  Date.now.mock.restore()
  for (const [status, error, expected] of [
    [400, "invalid_client", "registration"],
    [400, "invalid_grant", "grant"],
    [429, "PRIVATE", "limited"],
    [503, "PRIVATE", "temporary"],
    [400, "PRIVATE", "exchange"],
  ]) {
    auth = new URL((await call("/api/chat/start")).url).searchParams
    duringExchange = () =>
      Response.json({ error, error_description: "PRIVATE" }, { status })
    assert.equal(await call(callbackPath()), "/?discovery=" + expected)
    if (expected === "registration")
      assert.equal((await call("/api/chat/status")).retryFresh, true)
    assert.equal((await call("/api/chat/status")).connected, false)
    assert.equal(await call(callbackPath()), "/?discovery=expired")
  }
  for (const [failure, expected] of [
    [{ cause: { code: "ENOTFOUND" } }, "exchange-dns"],
    [{ name: "TimeoutError" }, "exchange-timeout"],
    [{ cause: { code: "UND_ERR_BODY_TIMEOUT" } }, "exchange-timeout"],
    [{ code: "CERT_NOT_YET_VALID" }, "exchange-clock"],
    [{ cause: { code: "SELF_SIGNED_CERT_IN_CHAIN" } }, "exchange-trust"],
    [{ code: "ECONNRESET" }, "exchange-connection"],
    [{ code: "PRIVATE" }, "exchange"],
  ]) {
    auth = new URL((await call("/api/chat/start")).url).searchParams
    duringExchange = () => {
      throw Object.assign(new Error("PRIVATE"), failure)
    }
    assert.equal(await call(callbackPath()), "/?discovery=" + expected)
    assert.equal((await call("/api/chat/status")).connected, false)
    assert.equal(await call(callbackPath()), "/?discovery=expired")
  }
  duringExchange = undefined
  auth = new URL((await call("/api/chat/start", { newAccount: true })).url)
    .searchParams
  assert.equal(
    await call(callbackPath() + "&error=invalid_client"),
    "/?discovery=authorization",
  )
  for (const action of ["disconnect", "start"]) {
    auth = new URL((await call("/api/chat/start")).url).searchParams
    let replacement
    const previous = cookies.registration
    duringExchange = async () => {
      assert.match(await call(callbackPath()), /expired/)
      replacement = await call("/api/chat/" + action)
    }
    assert.match(await call(callbackPath()), /expired/)
    assert.equal(cookies.registration, previous)
    assert.equal((await call("/api/chat/status")).connected, false)
    if (action === "start") {
      const state = new URL(replacement.url).searchParams.get("state")
      assert.deepEqual(await call("/api/chat/ready", { state }), {
        ready: true,
      })
    }
  }
  duringExchange = undefined
  // A valid catalog may arrive after the original grant has expired.
  auth = new URL((await call("/api/chat/start")).url).searchParams
  assert.match(await call(callbackPath()), /connected/)
  const later = Date.now() + 301000
  duringCatalog = async () => {
    t.mock.method(Date, "now", () => later)
    return Response.json({ data: [{ id: "late-model" }] })
  }
  assert.deepEqual(await call("/api/chat/status"), { connected: false })
  Date.now.mock.restore()
  auth = new URL((await call("/api/chat/start")).url).searchParams
  assert.match(await call(callbackPath()), /connected/)
  duringCatalog = async () => {
    auth = new URL((await call("/api/chat/start")).url).searchParams
    assert.match(await call(callbackPath()), /connected/)
    return new Response(null, { status: 401 })
  }
  assert.deepEqual(await call("/api/chat/status"), { connected: false })
  const modelFailure = code => () => {
    throw new TypeError("PRIVATE", { cause: { code, message: "PRIVATE" } })
  }
  for (const [lookup, reason] of [
    [() => new Response("PRIVATE", { status: 403 }), /permissions/],
    [() => new Response("PRIVATE", { status: 503 }), /503/],
    [() => Response.json({ models: [] }), /No visible models/],
    [() => new Response("<html>PRIVATE</html>"), /not valid JSON/],
    [() => Response.json({ error: "PRIVATE" }), /no model list/],
    [modelFailure("ENOTFOUND"), /DNS could not resolve api\.openai\.com/],
    [modelFailure("CERT_HAS_EXPIRED"), /certificate date check/],
    [modelFailure("SELF_SIGNED_CERT_IN_CHAIN"), /Keep certificate checks enabled/],
    [modelFailure("UND_ERR_CONNECT_TIMEOUT"), /Model lookup timed out/],
    [modelFailure("UND_ERR_SOCKET"), /firewall and proxy access/],
    [
      () => {
        throw new DOMException("PRIVATE", "TimeoutError")
      },
      /timed out/,
    ],
  ]) {
    duringCatalog = lookup
    const status = await call("/api/chat/status")
    assert.equal(status.connected, false)
    assert.ok(status.expiresAt > Date.now())
    assert.match(status.modelError, reason)
    assert.doesNotMatch(JSON.stringify(status), /PRIVATE|connectionId/)
    assert.equal(
      (
        await call("/api/chat/review", {
          model: "model-test",
          input: "example",
        })
      ).notSent,
      true,
    )
  }
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  let lookups = 0
  duringCatalog = () => {
    lookups++
    return new Response("PRIVATE", {
      status: 429, headers: { "Retry-After": "60" },
    })
  }
  const concurrentStatus = () =>
    Promise.all(Array.from({ length: 6 }, () => call("/api/chat/status")))
  const refused = await concurrentStatus()
  assert.equal(refused[0].modelRetryAt, now + 60000)
  assert.match(refused[0].modelError, /Wait 60 seconds/)
  for (const status of refused) assert.deepEqual(status, refused[0])
  now += 59000
  const lastSecond = await call("/api/chat/status")
  assert.equal(lastSecond.modelRetryAt, refused[0].modelRetryAt)
  assert.match(lastSecond.modelError, /Wait 1 second before/)
  assert.equal(lookups, 1)
  now += 1000
  duringCatalog = () => {
    lookups++
    return Response.json({ data: [{ id: "model-test" }] })
  }
  const connected = await concurrentStatus()
  assert.equal(lookups, 2)
  assert.equal(connected[0].connected, true)
  assert.equal(connected[0].modelRetryAt, undefined)
  for (const status of connected) assert.deepEqual(status, connected[0])
  assert.equal(calls, 2)
  const tab = {}
  const pendingModels = Promise.withResolvers()
  let sharedSignal
  duringCatalog = (signal) => {
    sharedSignal = signal
    return pendingModels.promise
  }
  const firstTab = call(
    "/api/chat/status",
    { refreshFor: connected[0].connectionId },
    "; ",
    tab,
  )
  const waiting = concurrentStatus()
  tab.close()
  assert.equal(sharedSignal.aborted, false)
  await call("/api/chat/disconnect")
  assert.equal(sharedSignal.aborted, true)
  pendingModels.resolve(Response.json({ data: [{ id: "obsolete" }] }))
  for (const status of [await firstTab, ...(await waiting)])
    assert.deepEqual(status, { connected: false })
  duringCatalog = undefined
  Date.now.mock.restore()
  auth = new URL((await call("/api/chat/start")).url).searchParams
  assert.match(await call(callbackPath()), /connected/)
  duringCatalog = () => new Response(null, { status: 401 })
  assert.match((await call("/api/chat/status")).error, /Session expired/)
  assert.deepEqual(await call("/api/chat/status"), {
    connected: false,
    registered: true,
  })
  assert.equal(calls, 2)
  duringCatalog = undefined
  for (const action of ["disconnect", "start"]) {
    auth = new URL((await call("/api/chat/start")).url).searchParams
    assert.match(await call(callbackPath()), /connected/)
    const session = await call("/api/chat/status")
    let cancelled = false
    duringReview = (signal) =>
      new Response(
        new ReadableStream(
          {
            async pull(controller) {
              const encode = (data) =>
                new TextEncoder().encode(
                  "data: " + JSON.stringify(data) + "\n\n",
                )
              controller.enqueue(
                encode({
                  type: "response.output_text.delta",
                  delta: "PRIVATE",
                }),
              )
              const switchResult = await call("/api/chat/" + action)
              cancelled = signal.aborted
              if (action === "start") {
                // A second sign-in can finish before the old stream settles.
                auth = new URL(switchResult.url).searchParams
                assert.match(await call(callbackPath()), /connected/)
                controller.enqueue(
                  encode({
                    type: "response.completed",
                    response: { usage: { total_tokens: 71 } },
                  }),
                )
                controller.close()
              } else controller.error(signal.reason)
            },
          },
          { highWaterMark: 0 },
        ),
      )
    const interrupted = await call("/api/chat/review", {
      model: "model-test",
      input: "race",
      connectionId: session.connectionId,
    })
    assert.equal(cancelled, true)
    assert.match(interrupted.error, /reserve retained/)
    assert.doesNotMatch(JSON.stringify(interrupted), /PRIVATE|notSent|tokens/)
    const current = await call("/api/chat/status")
    assert.equal(current.connected, action === "start")
    assert.notEqual(current.connectionId, session.connectionId)
  }
  const linked = await call("/api/chat/status")
  const initialCalls = calls
  // A second tab refreshes the same connection while the first lookup is
  // waiting on headers or decoding its response. Only the newer list is valid.
  const refresh = () =>
    call("/api/chat/status", { refreshFor: linked.connectionId })
  for (const failure of ["network", "empty"]) {
    let attempts = 0
    duringCatalog = async () => {
      attempts++
      if (failure === "network") throw Error("PRIVATE")
      return Response.json({ data: [] })
    }
    const [first, others] = await Promise.all([refresh(), concurrentStatus()])
    assert.equal(attempts, 1)
    assert.match(first.modelError, /Could not load|No visible models/)
    assert.doesNotMatch(JSON.stringify(first), /PRIVATE|connectionId/)
    for (const status of others) assert.deepEqual(status, first)
    duringCatalog = undefined
    assert.deepEqual(await refresh(), linked)
  }
  for (const late of ["unauthorized", "body", "network"]) {
    const newer = async () => {
      duringCatalog = undefined
      assert.deepEqual((await refresh()).models, ["model-test"])
    }
    duringCatalog = async () => {
      if (late === "body")
        return {
          ok: true,
          async json() {
            await newer()
            return { data: [{ id: "obsolete" }] }
          },
        }
      await newer()
      if (late === "network") throw Error("PRIVATE")
      return new Response(null, { status: 401 })
    }
    assert.deepEqual((await refresh()).models, ["model-test"])
    assert.deepEqual(await call("/api/chat/status"), linked)
  }
  duringCatalog = () => Response.json({ data: [{ id: "replacement" }] })
  assert.deepEqual(
    (await call("/api/chat/status", { refreshFor: "stale" })).models,
    ["model-test"],
  )
  assert.deepEqual(
    (await call("/api/chat/status", { refreshFor: linked.connectionId }))
      .models,
    ["replacement"],
  )
  assert.equal(
    (
      await call("/api/chat/review", {
        model: "model-test",
        connectionId: linked.connectionId,
        input: "example",
      })
    ).notSent,
    true,
  )
  assert.equal(calls, initialCalls)
  duringReview = () => new Response("PRIVATE", { status: 403 })
  const rejected = await call("/api/chat/review", {
    model: "replacement",
    connectionId: linked.connectionId,
    input: "example",
  })
  assert.match(rejected.error, /Refresh models/)
  assert.doesNotMatch(JSON.stringify(rejected), /PRIVATE|notSent/)
  duringCatalog = undefined
  assert.deepEqual((await call("/api/chat/status")).models, ["model-test"])
  assert.equal(calls, initialCalls + 1)
  for (const amount of [7123, "PRIVATE", 0, -2, 1.5]) {
    duringReview = () =>
      Response.json(
        {
          error: "PRIVATE",
          output: "PRIVATE",
          usage: { total_tokens: amount },
        },
        { status: 429 },
      )
    const failure = await call("/api/chat/review", {
      model: "model-test",
      input: "example",
      connectionId: linked.connectionId,
    })
    assert.equal(failure.tokens, amount === 7123 ? amount : undefined)
    assert.match(
      failure.error,
      amount === 7123 ? /7123 tokens used/ : /reserve retained/,
    )
    assert.doesNotMatch(JSON.stringify(failure), /PRIVATE|notSent|"ai"/)
  }
  now = Math.floor(Date.now() / 1000) * 1000
  t.mock.method(Date, "now", () => now)
  const reviewBody = { model: "model-test", input: "example", connectionId: linked.connectionId }
  const beforeLimit = calls
  duringReview = () => Response.json(
    { usage: { total_tokens: 79 }, error: "PRIVATE" },
    { status: 429, headers: { "Retry-After": new Date(now + 45000).toUTCString() } },
  )
  const limited = await call("/api/chat/review", reviewBody)
  assert.equal(limited.tokens, 79)
  assert.equal(limited.reviewRetryAt, now + 45000)
  assert.match(limited.error, /Wait 45 seconds/)
  assert.equal(limited.notSent, undefined)
  now += 43001
  const limitedStatus = await call("/api/chat/status")
  assert.equal(limitedStatus.connected, true)
  assert.equal(limitedStatus.reviewRetryAt, limited.reviewRetryAt)
  const blocked = await call("/api/chat/review", reviewBody)
  assert.equal(blocked.reviewRetryAt, limited.reviewRetryAt)
  assert.equal(blocked.notSent, true)
  assert.match(blocked.error, /Wait 2 seconds/)
  assert.doesNotMatch(JSON.stringify([limited, blocked]), /PRIVATE|GMT/)
  assert.equal(calls, beforeLimit + 1)
  now += 1999
  assert.equal((await call("/api/chat/status")).reviewRetryAt, undefined)
  duringReview = undefined
  assert.equal((await call("/api/chat/review", reviewBody)).tokens, 51)
  assert.equal(calls, beforeLimit + 2)
  Date.now.mock.restore()
  for (const [simulate, reason, tokens] of [
    [modelFailure("EAI_AGAIN"), /DNS could not resolve api\.openai\.com/],
    [modelFailure("CERT_NOT_YET_VALID"), /certificate date check/],
    [modelFailure("ERR_TLS_CERT_ALTNAME_INVALID"), /Keep certificate checks enabled/],
    [modelFailure("UND_ERR_BODY_TIMEOUT"), /review timed out/],
    [modelFailure("ECONNRESET"), /firewall and proxy access/],
    [() => Response.json({ error: "PRIVATE", usage: { total_tokens: 83 } }, { status: 409 }), /review conflict/, 83],
    [() => new Response("PRIVATE", { status: 409 }), /review conflict/],
    [() => new Response(null, { status: 204 }), /No complete review/],
    [() => new Response('data: {"type":"response.output_text.delta","delta":"PRIVATE"}\n\ndata: [DONE]\n\n'), /No complete review/],
    [() => { throw new DOMException("PRIVATE", "TimeoutError") }, /timed out/],
    [() => new Response(new ReadableStream({
      start(controller) { controller.error(Error("PRIVATE")) },
    })), /connection interrupted/],
  ]) {
    const tab = {}
    const before = calls
    duringReview = simulate
    const failed = await call("/api/chat/review", reviewBody, "; ", tab)
    assert.equal(tab.status, 502)
    assert.match(failed.error, reason)
    assert.equal(failed.tokens, tokens)
    assert.match(failed.error, tokens ? /83 tokens used/ : /reserve retained/)
    assert.doesNotMatch(JSON.stringify(failed), /PRIVATE|notSent|"ai"|reconnect/i)
    assert.equal((await call("/api/chat/status")).connectionId, linked.connectionId)
    assert.equal(calls, before + 1)
  }
  for (const [type, total] of [
    ["response.incomplete", 6100],
    ["response.failed", 51],
    ["response.completed", 23],
    ["response.failed", "PRIVATE"],
    ["response.incomplete", 0],
  ]) {
    const terminal = {
      type,
      response: { error: "PRIVATE", usage: { total_tokens: total } },
    }
    duringReview = () =>
      new Response(
        (type === "response.completed"
          ? ""
          : 'data: {"type":"response.output_text.delta","delta":"PRIVATE"}\n\n') +
          "data: " +
          JSON.stringify(terminal) +
          "\n\n",
      )
    const failure = await call("/api/chat/review", {
      model: "model-test",
      input: "example",
      connectionId: linked.connectionId,
    })
    assert.match(failure.error, /No complete review/)
    assert.equal(failure.tokens, total > 0 ? total : undefined)
    assert.doesNotMatch(JSON.stringify(failure), /PRIVATE|notSent|"ai"/)
  }
  registrationDb
    .prepare("INSERT INTO registrations VALUES(?,?,?)")
    .run("other", "separate-client", "separate-subject")
  const previousRegistration = cookies.registration
  const priorRows = registrations()
  const fresh = async () => {
    auth = new URL((await call("/api/chat/start", { newAccount: true })).url)
      .searchParams
    return callbackPath() + "&client_id=oaiapp_test"
  }
  denied = true
  assert.match(await call(await fresh()), /permission/)
  assert.equal(cookies.registration, previousRegistration)
  assert.deepEqual(registrations(), priorRows)
  assert.equal((await call("/api/chat/status")).connected, false)
  denied = false
  const changedCookie = await fresh()
  cookies.registration = "registration=other"
  assert.match(await call(changedCookie), /expired/)
  assert.deepEqual(registrations(), priorRows)
  cookies.registration = previousRegistration
  assert.match(await call(await fresh()), /connected/)
  assert.notEqual(cookies.registration, previousRegistration)
  assert.equal(registrations().length, 2)
  assert.equal(
    registrations().some(
      (r) => "registration=" + r.id === previousRegistration,
    ),
    false,
  )
  assert.deepEqual(
    registrations().find((r) => r.id === "other"),
    priorRows.find((r) => r.id === "other"),
  )
  const remembered = cookies.registration
  assert.deepEqual(await call("/api/chat/disconnect"), { registered: true })
  assert.equal(cookies.registration, remembered)
  auth = new URL((await call("/api/chat/start")).url).searchParams
  assert.equal(auth.get("client_id"), "oaiapp_test")
  duringExchange = async () => {
    await call("/api/chat/forget")
  }
  assert.match(await call(callbackPath()), /expired/)
  assert.equal(cookies.registration, "registration=")
  assert.deepEqual(
    registrations().map((row) => row.id),
    ["other"],
  )
  cookies.registration = remembered
  assert.deepEqual(await call("/api/chat/status"), { connected: false })
  auth = new URL((await call("/api/chat/start")).url).searchParams
  assert.equal(auth.get("client_id"), "dynamic_agent_client")
  await assert.rejects(
    readReview(new Response('data: {"type":"response.failed"}\n').body),
  )
})
import { compare, section, total } from "./cadence.mjs"
import cadences from "./cadences.json" with { type: "json" }
import { caseIndex, reviewSheet } from "./cases.mjs"
import hashes from "./window-hashes.json" with { type: "json" }
test("review history binds decisions to flagged inputs and preserves reopened cases", () => {
  const events = [
    "investigating",
    "needs-data",
    "instrument",
    "investigating",
  ].map((stage, i) => ({
    window: 263,
    sha256: hashes[262],
    stage,
    at: new Date(1000 * i).toISOString(),
    decision: i + 1,
  }))
  assert.deepEqual(caseIndex(events).get(262), events)
  assert.throws(() => caseIndex(events, []))
  assert.throws(() => caseIndex([events[2]]))
  assert.throws(() => caseIndex([...events, events[1]]))
  for (const bad of [
    { window: 0 },
    { decision: 0 },
    { stage: "discovery" },
    { sha256: hashes[1] },
    { private: "text" },
  ])
    assert.throws(() => caseIndex([{ ...events[0], ...bad }]))
  assert.match(reviewSheet(262, hashes[262]), /audit-cadence.mjs 263/)
  assert.match(reviewSheet(2, hashes[2]), /persistent-1/)
  assert.throws(() => reviewSheet(2, hashes[3]))
})
import {
  bandWindows,
  interferenceReport,
  recoveryReport,
  surroundings,
} from "./interference.mjs"
test("offline archive verification rejects altered hits, lost windows and duplicate rows", async t => {
  const { checkArchive } = await import("./interference.mjs")
  const dir = mkdtempSync(join(tmpdir(), "listener-archive-"))
  const file = join(dir, "PRIVATE.json")
  t.after(() => {
    if (readdirSync(dir).includes("PRIVATE.json")) unlinkSync(file)
    rmdirSync(dir)
  })
  const audit = (...args) => execFileSync(process.execPath, ["audit-cadence.mjs", ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
  const rows = JSON.parse(audit())
  const check = data => {
    writeFileSync(file, JSON.stringify(data))
    return audit("--verify", file)
  }
  assert.match(check(rows), /Reproduced 24 retained hits in 15 windows/)
  const reject = data => assert.throws(() => checkArchive(JSON.stringify(data), rows))
  reject(rows.slice(1))
  reject([rows[1], ...rows.slice(1)])
  reject("PRIVATE".repeat(160000))
  reject([{ ...rows[0], url: "PRIVATE" }, ...rows.slice(1)])
  rows.at(-1).candidates[0].sensitivity[0].control++
  assert.throws(() => check(rows), error => {
    assert.equal(error.status, 1)
    assert.match(error.stderr, /Comparison differs at window/)
    assert.doesNotMatch(error.stderr, /PRIVATE/)
    return true
  })
})
test("ideal repeats isolate control vetoes across all archived hit lists", () => {
  const rows = []
  for (let i = 0; i < 9; i++) {
    const band = bandWindows(256 + i).map((id) => ({
      id,
      scans: section(cadences, id),
    }))
    const before = JSON.stringify(band)
    const report = recoveryReport(band)
    assert.equal(JSON.stringify(band), before)
    assert.throws(() => recoveryReport(band.slice(1)))
    assert.throws(() => recoveryReport(band.toReversed()))
    for (const row of report.windows) {
      assert.equal(row.sha256, hashes[row.window - 1])
      assert.equal(row.input, row.idealRetained + row.idealVetoed)
      assert.ok(row.observedRetained <= row.idealRetained)
      assert.equal(row.contaminatedRetained, 0)
      rows.push(row)
    }
  }
  const sum = (key) => rows.reduce((n, row) => n + row[key], 0)
  assert.equal(new Set(rows.map((r) => r.window)).size, 144)
  assert.equal(sum("input"), 22784)
  assert.equal(sum("observedRepeats"), 1855)
  assert.equal(sum("observedRetained"), 24)
  assert.equal(sum("idealVetoed"), 15471)
  assert.equal(sum("idealRetained"), 7313)
})
test("cross-pointing matches count hosts once, include exact boundaries and keep sidebands separate", () => {
  const others = [
    {
      id: 265,
      scans: [
        {
          hits: [
            [1200.0006, 1, 10],
            [1200.0001, 1, 20],
            [1200.000601, 1, 20],
          ],
        },
        {
          hits: [
            [1199.99999, 0, 10],
            [1199.997, 1, 11],
          ],
        },
        { hits: [[1200.00001, 0, 10]] },
      ],
    },
  ]
  const result = surroundings(1200, others)
  assert.equal(result.matches.length, 3)
  assert.equal(result.matches[0].rows, 2)
  assert.equal(result.matches[0].nearest.deltaHz, 100)
  assert.deepEqual(result.sensitivity[0], {
    toleranceHz: 10,
    any: 1,
    target: 1,
    control: 1,
  })
  assert.equal(result.nearby.find((r) => r.offsetHz === -3000).directions, 1)
  assert.equal(surroundings(1190, others).matches.length, 0)
  assert.throws(() => bandWindows(2))
  assert.throws(() => interferenceReport(262, []))
})
import diagnostics from "./radio-diagnostics.json" with { type: "json" }
test("all retained cadence hits agree with a brute force control search on unfiltered source lists", () => {
  assert.equal(diagnostics.length, 15)
  const counts = [0, 0, 0]
  const bands = Array.from({ length: 9 }, (_, i) =>
    bandWindows(256 + i).map((id) => ({ id, scans: section(cadences, id) })),
  )
  for (const band of bands)
    for (const { id } of band) {
      const report = interferenceReport(id, band)
      const summary = diagnostics.find((r) => r.id === id)
      assert.equal(summary?.hits.length ?? 0, report.candidates.length)
      assert.equal(report.comparisonDirections, 15)
      for (const hit of report.candidates) {
        for (const [i, row] of hit.sensitivity.entries()) {
          const control = cadences.filter(
            (group, index) =>
              index !== Math.floor((id - 256) / 9) &&
              [1, 3, 5].some((scan) =>
                group[scan].hits.some(
                  ([f]) =>
                    Math.round(Math.abs(f - hit.frequencyMHz) * 1e6) <=
                    row.toleranceHz,
                ),
              ),
          )
          assert.equal(row.control, control.length)
          const compact = summary.hits[report.candidates.indexOf(hit)]
          assert.equal(compact.frequencyMHz, hit.frequencyMHz)
          assert.equal(
            compact[`controlMatchesWithin${row.toleranceHz}Hz`],
            control.length,
          )
          if (row.control) counts[i]++
        }
        assert.ok(hit.matches.every((m) => m.window !== report.window))
      }
    }
  assert.deepEqual(counts, [13, 22, 24])
})
test("cadence archive and control veto", () => {
  const all = Array.from({ length: total - 256 }, (_, i) =>
    compare(section(cadences, i + 256), i + 256),
  )
  assert.equal(all.length, 144)
  assert.equal(
    all.reduce((n, r) => n + r.hits, 0),
    24,
  )
  assert.ok(
    all.every(
      (r) => r.recurring === r.hits + r.vetoed && r.input >= r.recurring,
    ),
  )
  const synthetic = Array.from({ length: 6 }, (_, i) => ({
    mjd: 60000 + i / 288,
    hits: i % 2 ? [] : [[1100 + i * 0.0003, 1, 22]],
  }))
  assert.equal(compare(synthetic, 256).hits, 1)
  synthetic[1].hits.push([1100, 0, 18])
  assert.equal(compare(synthetic, 256).vetoed, 1)
  synthetic[2].hits = []
  assert.equal(compare(synthetic, 256).recurring, 0)
})
import { tracks } from "./cadence.mjs"
test("drift plot explains each archived track and counts overlapping vetoes once", () => {
  let retained = 0
  for (let id = 256; id < 400; id++) {
    const scans = section(cadences, id)
    const result = compare(scans, id)
    const lines = tracks(scans, id)
    assert.equal(lines.length, result.hits || Number(result.input > 0))
    for (const { offsets } of lines) {
      const passes = [2, 4].every(i => offsets[i].matches > 0) &&
        [1, 3, 5].every(i => offsets[i].matches === 0)
      assert.equal(passes, result.hits > 0)
      if (passes) retained++
    }
  }
  assert.equal(retained, 24)
  const scans = Array.from({ length: 6 }, (_, i) => ({
    mjd: 60000 + i / 864,
    hits: i % 2 ? [] : [[1050 + i / 1e4, 1, 20]],
  }))
  // Original only, both, predicted only, neither. No S/N cut on controls.
  scans[5].hits = [-500, 100, 900, 1150].map(hz => [1050 + hz / 1e6, -2, 3])
  const [line] = tracks(scans, 256)
  assert.equal(line.offsets[5].matches, 3)
  assert.deepEqual(line.offsets[5].neighbors.map(hit => hit.qualifies), [true, true, true, false])
  assert.equal(compare(scans, 256).vetoed, 1)
})
test("display both retained hits with inconsistent drift signs", () => {
  const hits = tracks(section(cadences, 262), 262)
  assert.equal(hits.length, 2)
  assert.ok(hits.every((h) => h.inconsistent))
  assert.ok(hits.every((h) => h.residuals.reversed < h.residuals.listed))
  assert.equal(hits[0].residuals.listed.toFixed(2), "108.56")
})
test("drift diagnostic handles clean, ambiguous and missing repeat tracks", () => {
  const scans = Array.from({ length: 6 }, (_, i) => ({
    mjd: 60000 + i / 864,
    hits: i % 2 ? [] : [[1050 + i / 1e4, 1, 20]],
  }))
  const first = () => tracks(scans, 256)[0]
  assert.ok(first().residuals.listed < 0.001)
  assert.ok(first().residuals.reversed > first().residuals.stationary)
  assert.equal(first().residuals.ambiguous, false)
  scans[2].hits.push([1050.00025, 1, 12])
  assert.equal(first().residuals.ambiguous, true)
  scans[4].hits = []
  assert.equal(first().residuals, null)
})
test("planet plans restrict input to ranked catalog hosts and allocate each once", async () => {
  const { planetPlan, parsePlan, assignment, planLimit } =
    await import("./planet-plan.ts")
  const catalog = ["a", "b", "c", "d", "e", "f", "g"]
  const packet = planetPlan(catalog, ["d", "e", "private", "a", "a"])
  assert.deepEqual(packet.hosts, ["a", "d", "e"])
  assert.deepEqual(parsePlan(JSON.stringify(packet), catalog), packet.hosts)
  for (const candidate of [
    null,
    { ...packet, notes: "private" },
    { ...packet, schema: "future" },
    ...[
      [],
      ["a", "a"],
      ["b", "a"],
      ["unknown"],
      ["https://example.invalid"],
      [1],
      null,
    ].map((hosts) => ({ ...packet, hosts })),
  ])
    assert.throws(() => parsePlan(JSON.stringify(candidate), catalog))
  assert.throws(() =>
    parsePlan(" ".repeat(planLimit) + JSON.stringify(packet), catalog),
  )
  for (let size = 1; size <= catalog.length; size++) {
    const groups = Array.from({ length: size }, (_, i) =>
      assignment(catalog, size, i + 1),
    )
    assert.deepEqual(groups.flat().sort(), catalog)
    assert.ok(
      groups.every(
        (group) => group.length >= Math.floor(catalog.length / size),
      ),
    )
  }
  for (const [size, part] of [
    [0, 1],
    [1, 0],
    [1, 2],
    [8, 1],
    [2, 1.5],
  ])
    assert.throws(() => assignment(catalog, size, part))
})
test("narrower planet cuts retain inclusive boundaries, unique ranked hosts and only original matches", async () => {
  const { compareCuts } = await import("./planet-plan.ts")
  const row = (planet, radiusEarth, fluxEarth, estimatedRadius = false, match = true) =>
    ({ planet, radiusEarth, fluxEarth, estimatedRadius, match })
  const rows = {
    A: [row("b", 1.5, 0.5), row("c", 1, 1.5), row("d", 1.6, 1.6)],
    B: [row("e", 1, 1, true), row("f", 1, 1, false, false), row("g", null, null, false, false)],
    C: [row("h", 1, 1)],
  }
  const check = (r, band, published) =>
    compareCuts(["A", "B", "C"], ["B", "A", "A"], h => rows[h], r, band, published)
  const result = check(1.5, 1, false)
  assert.deepEqual(result.hosts, ["A", "B"])
  assert.deepEqual(result.kept.map(p => p.planet), ["b", "c", "e"])
  assert.equal(result.matches.length, 4)
  assert.equal(result.matches[2].flux, false)
  assert.equal(result.matches[2].radius, false)
  assert.deepEqual(check(1.5, 1, true).hosts, ["A"])
  assert.deepEqual(check(1, 2, true).hosts, [])
  assert.equal(check(1.8, 0, false).kept.length, 4)
  assert.throws(() => check(2, 1, false))
  assert.throws(() => check(1, -1, false))
})
test("team reports reproduce only assigned catalog screens, including partial and overlapping submissions", async () => {
  const { partReport, combineReports, reportLimit } =
    await import("./planet-plan.ts")
  const plan = ["A", "B", "C", "D"]
  const screen = (host) => [
    {
      planet: host + " b",
      radiusEarth: 1.2,
      estimatedRadius: host !== "C",
      fluxEarth: host === "B" ? null : 1,
      match: host !== "B",
    },
  ]
  const make = (part, hosts) =>
    partReport(plan, 2, part, new Set(hosts), screen)
  const { planetRun, parseSurvey, planetPlan } = await import("./planet-plan.ts")
  const packet = planetRun(plan, ["B", "A", "PRIVATE", "B"], screen)
  const read = (p) => parseSurvey(JSON.stringify(p), plan, screen)
  assert.deepEqual(read(packet), { hosts: ["A", "B"], verified: true })
  assert.deepEqual(read(planetPlan(plan, ["A"])), {
    hosts: ["A"],
    verified: false,
  })
  assert.equal(packet.results[1].planets[0].fluxEarth, null)
  assert.doesNotMatch(JSON.stringify(packet), /PRIVATE/)
  assert.throws(() => read({ ...packet, ai: "PRIVATE" }))
  assert.throws(() => read({ ...packet, results: packet.results.toReversed() }))
  assert.throws(() => read({ ...packet, criteria: {} }))
  assert.throws(() => read({ ...packet, results: [] }))
  assert.throws(() =>
    read({ ...packet, results: packet.results.concat(packet.results) }),
  )
  const changed = structuredClone(packet)
  changed.results[1].planets[0].match = true
  assert.throws(() => read(changed))
  const combine = (...files) =>
    combineReports(
      plan,
      2,
      files.map((f) => JSON.stringify(f)),
      screen,
    )
  const first = make(1, ["A", "B", "PRIVATE"])
  assert.deepEqual(
    first.results.map((row) => row.host),
    ["A"],
  )
  assert.throws(() => make(1, ["B"]))
  const partial = combine(first, make(2, ["B"]), make(1, ["A", "C"]))
  assert.deepEqual(partial.remaining, ["D"])
  assert.equal(partial.matches, 2)
  assert.equal(partial.estimated, 1)
  assert.deepEqual(partial.parts, [
    { part: 1, completed: 2, remaining: [] },
    { part: 2, completed: 1, remaining: ["D"] },
  ])
  assert.deepEqual(combine(first, first).parts[1], {
    part: 2,
    completed: 0,
    remaining: ["B", "D"],
  })
  assert.equal(partial.duplicates, 1)
  assert.equal(combine(make(2, plan), make(1, plan)).checked.size, 4)
  for (const alter of [
    (r) => (r.part = 2),
    (r) => (r.size = 3),
    (r) => r.plan.reverse(),
    (r) => (r.extra = "PRIVATE"),
    (r) => r.results.push(r.results[0]),
    (r) => (r.results[0].host = "B"),
    (r) => (r.results[0].planets[0].match = false),
    (r) => (r.results[0].planets[0].radiusEarth = 2),
    (r) => (r.results[0].planets[0].ai = "PRIVATE"),
    (r) => (r.results = []),
  ]) {
    const copy = structuredClone(first)
    alter(copy)
    assert.throws(() => combine(first, copy))
  }
  assert.throws(() => combine())
  assert.throws(() =>
    combineReports(
      plan,
      2,
      [" ".repeat(reportLimit) + JSON.stringify(first)],
      screen,
    ),
  )
})
test("probe acceleration and exhaust spacing use distance along the projected arc", async () => {
  const { measureArc, arcPose } = await import("./routes.ts")
  for (const [length, bend, flare] of [
    [0, 91.8, 54], [0.25, -55, 53.5], [20, 78.8, 21.4],
    [53, -57, 0.018], [200, 80, 0], [3000, -340, 0],
  ]) {
    const arc = measureArc(length, bend, flare)
    assert.deepEqual(arc.at(-1), arcPose(length, bend, 0, flare))
    assert.deepEqual(arc.at(arc.total + 1), arcPose(length, bend, 1, flare))
    // Compare sampled travel against an independent high-resolution walk.
    let previous = arc.at(0), distance = 0
    for (let i = 1; i <= 4096; i++) {
      const point = arcPose(length, bend, i / 4096, flare)
      distance += Math.hypot(point.x - previous.x, point.y - previous.y)
      previous = point
      if (i % 31 === 0) {
        const actual = arc.at(distance)
        assert.ok(Math.hypot(point.x - actual.x, point.y - actual.y) < 0.06)
      }
    }
    assert.ok(Math.abs(arc.total - distance) < 0.05)
  }
})
test("probes brake continuously and settle at the observation during validation", async () => {
  const { approach } = await import("./routes.ts")
  assert.deepEqual(approach(-1), { distance: 0, lock: 0 })
  assert.deepEqual(approach(2), { distance: 1, lock: 1 })
  const join = 2 / 3, dt = 0.000001
  const speed = t => (approach(t).distance - approach(t - dt).distance) / dt
  assert.ok(Math.abs(speed(join) - speed(join + dt)) < 0.0001)
  assert.ok(Math.abs(speed(1)) < 0.0001)
  let previous = approach(0)
  for (let i = 1; i <= 1000; i++) {
    const next = approach(i / 1000)
    assert.ok(next.distance > previous.distance && next.distance <= 1)
    assert.ok(next.lock >= previous.lock && next.lock <= 1)
    previous = next
  }
})
test("dotted paths appear only for the active target", async (t) => {
  const { drawNetwork, paths, arcPose, launch, measureArc, flightDuration } =
    await import("./routes.ts")
  assert.equal(arcPose(200, 80, 0).x, 0)
  assert.equal(arcPose(200, 80, 0.5).y, 40)
  assert.equal(arcPose(200, 80, 1).y, 0)
  assert.ok(arcPose(200, 80, 0).heading > 0 && arcPose(200, 80, 1).heading < 0)
  const previous = globalThis.devicePixelRatio
  globalThis.devicePixelRatio = 1
  t.after(() => {
    if (previous === undefined) delete globalThis.devicePixelRatio
    else globalThis.devicePixelRatio = previous
    Object.assign(paths, { done: [], queued: [] })
    paths.flights.clear()
  })
  const bends = []
  const closeRoutes = []
  const wake = []
  let marker
  let dashes = 0,
    arcs = 0,
    clears = 0
  const context = new Proxy(
    {
      createRadialGradient: () => ({ addColorStop() {} }),
      translate: (x, y) => { marker = { x, y } },
      arc: (x, y, radius) => wake.push({ x, y, radius }),
      setLineDash: (pattern) => {
        if (pattern.length) dashes++
      },
      bezierCurveTo: (...points) => closeRoutes.push(points),
      quadraticCurveTo: (x, y, end, h) => {
        assert.equal(x, end / 2)
        assert.notEqual(y, 0)
        assert.equal(h, 0)
        bends.push(y)
        arcs++
      },
      clearRect: () => clears++,
    },
    { get: (obj, key) => obj[key] ?? (() => {}) },
  )
  const canvas = { width: 800, height: 600, getContext: () => context }
  function draw(time = 500, targetX = 200) {
    return drawNetwork(
      canvas,
      800,
      600,
      400,
      300,
      1,
      0,
      0,
      new Map([
        ["a", 0],
        ["b", 1],
        ["c", 2],
      ]),
      new Float32Array([100, 200, 0, targetX, 300, 0, 300, 400, 0]),
      time,
    )
  }
  paths.done = ["a"]
  paths.queued = ["b", "c"]
  assert.equal(draw(), false)
  assert.equal(dashes, 0)
  const ship = { started: 0, paint: "#ffffff", engine: "#ffaa00" }
  const first = launch("c", ship)
  const other = launch("b", ship)
  assert.equal(draw(), true)
  assert.equal(dashes, 2)
  other()
  assert.equal(draw(1200), false)
  assert.equal(dashes, 3)
  const second = launch("c", ship),
    third = launch("c", ship)
  draw()
  const lanes = bends.slice(-3)
  assert.equal(new Set(lanes).size, 3)
  first()
  draw()
  assert.deepEqual(bends.slice(-2), lanes.slice(1))
  second()
  third()
  assert.equal(paths.flights.size, 0)
  paths.done.push("c")
  draw()
  assert.equal(dashes, 8)
  assert.equal(clears, 6)
  assert.equal(arcs, 8)
  const { rapidFlightDuration } = await import("./routes.ts")
  const rapid = launch("b", { ...ship, duration: rapidFlightDuration })
  assert.equal(draw(rapidFlightDuration / 2), true)
  assert.equal(draw(rapidFlightDuration), false)
  assert.equal(arcs, 10)
  rapid()
  draw()
  assert.equal(arcs, 10)
  // A destination can overlap Sol when viewed along the line of sight.
  // The dotted path, heading and moving marker must still agree.
  const land = launch("b", ship)
  for (const length of [0, 0.25, 20, 53]) {
    wake.length = 0
    assert.equal(draw(500, 400 + length), true)
    const [x1, y1, x2, y2, end, h] = closeRoutes.at(-1)
    assert.equal(end, length)
    assert.equal(h, 0)
    assert.equal(y1, y2)
    const bend = y1 * 1.5
    const flare = length / 3 - x1
    assert.ok(Math.abs(bend) > 50)
    const arc = measureArc(length, bend, flare)
    const elapsed = 500 / flightDuration
    const travelled = arc.total * elapsed * (0.55 + 0.45 * elapsed)
    const close = (actual, point) =>
      assert.ok(Math.hypot(actual.x - point.x, actual.y - point.y) < 1e-8)
    close(marker, arc.at(travelled))
    // First eight circles are the solar system. The wake begins behind
    // the probe, never before its launch point.
    const trail = wake.slice(8)
    assert.equal(trail.length, Math.min(15, Math.floor((travelled - 9) / 3) + 1))
    trail.forEach((dot, j) => close(dot, arc.at(travelled - 9 - j * 3)))
    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      const pose = arcPose(length, bend, u, flare)
      const v = 1 - u
      const x = 3 * v * u * (v * x1 + u * x2) + u ** 3 * end
      assert.ok(Math.abs(pose.x - x) < 1e-8)
      assert.ok(Math.abs(pose.y - 3 * v * u * y1) < 1e-8)
      assert.ok(pose.speed > 0 && Number.isFinite(pose.heading))
    }
  }
  land()
  assert.equal(draw(500, 400), false)
  assert.equal(closeRoutes.length, 4)
  const fleet = Array.from({ length: 4 }, () => launch("c", ship))
  draw()
  const simultaneous = bends.slice(-4)
  assert.ok(simultaneous.every(Number.isFinite))
  assert.equal(new Set(simultaneous).size, 4)
  wake.length = 0
  assert.equal(draw(flightDuration), false)
  assert.deepEqual(wake.slice(8), [10, 13, 16, 19].map(radius => ({
    x: Math.hypot(100, 100), y: 0, radius,
  })))
  fleet.forEach((finish) => finish())
  wake.length = 0
  draw()
  assert.equal(wake.length, 8)

  // Three separate hosts project onto the same point. A second probe
  // joins the first host after the others already have their routes.
  const hosts = new Map([["a", 0], ["b", 4], ["c", 8]])
  const coords = new Float32Array(27)
  for (const index of hosts.values()) coords.set([600, 300, 0], index * 3)
  const project = () => {
    bends.length = 0
    drawNetwork(canvas, 800, 600, 400, 300, 1, 0, 0, hosts, coords, 500)
    return [...bends]
  }
  const leaveA = launch("a", ship)
  const leaveB = launch("b", ship)
  const leaveC = launch("c", ship)
  const [a, b, c] = project()
  assert.equal(new Set([a, b, c]).size, 3)
  assert.equal(a, -b)
  const leaveAgain = launch("a", ship)
  assert.deepEqual(project(), [a, -c, b, c])
  leaveA()
  coords[12] = 602
  assert.deepEqual(project().map(Math.sign), [-c, b, c].map(Math.sign))
  coords[12] = 720
  assert.deepEqual(project().map(Math.sign), [-c, b, c].map(Math.sign))
  coords[12] = 600
  const replacement = launch("b", ship)
  assert.deepEqual(project(), [-c, b, a, c])
  for (const finish of [leaveAgain, leaveB, leaveC, replacement]) finish()
  assert.deepEqual(project(), [])
  // Separate stars can move onto the same sightline after launch.
  coords[12] = 700
  coords[24] = 800
  const finish = [...hosts.keys()].map(host => launch(host, ship))
  assert.equal(new Set(project().map(Math.sign)).size, 1)
  coords[12] = coords[24] = 600
  const merged = project()
  assert.equal(new Set(merged).size, 3)
  const arrivals = () => {
    wake.length = 0
    drawNetwork(canvas, 800, 600, 400, 300, 1, 0, 0, hosts, coords, flightDuration)
    return wake.slice(8).map(dot => dot.radius)
  }
  const rings = arrivals()
  assert.deepEqual([...rings].sort((a, b) => a - b), [10, 13, 16])
  coords[12] = 605
  project()
  coords[12] = 600
  assert.deepEqual(project(), merged)
  finish[1]()
  assert.deepEqual(arrivals(), [rings[0], rings[2]])
  finish[0]()
  finish[2]()
  assert.deepEqual(arrivals(), [])
})
test("pilot game ranks and patches use distinct lifetime windows and link earned evidence", async () => {
  const { pilotProgress } = await import("./standings.ts")
  const run = (id, points = 10, player = "pilot") => ({
    id,
    points,
    player,
    at: id + 1,
  })
  const progress = (runs) => pilotProgress(runs, "pilot")
  const start = progress([run(-1), run(400), run(2, 500), run(3, 10, "other")])
  assert.equal(start.title, "Observer")
  assert.equal(start.earned, 0)
  assert.deepEqual(start.next, [10, "Listener"])
  const first = progress([run(0), run(0), run(0, 25)])
  assert.equal(first.title, "Listener")
  assert.equal(first.points, 10)
  assert.equal(first.earned, 1)
  assert.equal(first.patches[0].id, 0)
  const check = progress([run(262, 25), run(262, 10, "other")])
  assert.equal(check.title, "Operator")
  assert.equal(check.patches[1].id, 262)
  assert.equal(check.earned, 1)
  const group = [
    run(262),
    run(262, 25, "other"),
    run(262, 25, "third"),
    run(271, 25),
    run(280),
    run(289),
  ]
  const all = progress(
    [...group, ...Array.from({ length: 25 }, (_, i) => run(i))].reverse(),
  )
  assert.equal(all.earned, 6)
  assert.equal(all.points, 305)
  assert.equal(all.patches[2].id, 262)
  assert.equal(all.patches[3].id, 262)
  assert.equal(all.patches[4].id, 289)
  assert.equal(all.patches[5].id, 24)
  assert.deepEqual(all.next, [400, "Expedition Commander"])
  const max = progress(Array.from({ length: 320 }, (_, i) => run(i)))
  assert.equal(max.title, "Pioneer")
  assert.equal(max.next, undefined)
  assert.equal(max.points, 3200)
})
test("campaign ranks separate first passes from checks and share tied places", async () => {
  const { rankContributions } = await import("./standings.ts")
  const now = Date.now()
  const runs = [
    { id: 255, player: "A", team: "Red", points: 10, at: now },
    { id: 256, player: "A", team: "Blue", points: 10, at: now },
    { id: 257, player: "A", team: "Blue", points: 10, at: now },
    { id: 258, player: "B", team: "Blue", points: 10, at: now },
    { id: 259, player: "B", team: "Red", points: 10, at: now },
    { id: 256, player: "B", team: "Red", points: 25, at: now },
    { id: 257, player: "C", team: null, points: 25, at: now - 86400000 * 8 },
    { id: 399, player: "C", team: null, points: 10, at: now },
  ]
  const rank = (metric, teams = false, days = 0, campaign = "cadence-v1") =>
    rankContributions(runs, days, teams, campaign, metric, now).map((r) => [
      r.player,
      r.rank,
      r[metric],
    ])
  assert.deepEqual(rank("firsts"), [
    ["B", 1, 2],
    ["A", 1, 2],
    ["C", 3, 1],
  ])
  assert.deepEqual(rank("checks"), [
    ["B", 1, 1],
    ["C", 1, 1],
  ])
  assert.deepEqual(rank("checks", false, 7), [["B", 1, 1]])
  assert.deepEqual(rank("stars"), [
    ["C", 1, 2],
    ["B", 2, 1],
    ["A", 2, 1],
  ])
  assert.deepEqual(rank("stars", false, 7), [
    ["B", 1, 1],
    ["A", 1, 1],
    ["C", 1, 1],
  ])
  assert.deepEqual(rank("stars", true, 0, ""), [
    ["Red", 1, 2],
    ["Blue", 2, 1],
  ])
  assert.deepEqual(rank("points", true), [
    ["Red", 1, 35],
    ["Blue", 2, 30],
  ])
  assert.deepEqual(rank("firsts", true, 0, "hip35136-v1"), [["Red", 1, 1]])
  assert.deepEqual(rank("checks", false, 0, "unknown"), [])
})
test("distinct and reproduced windows retain evidence across group changes without double counting", async () => {
  const { rankContributions } = await import("./standings.ts")
  const now = Date.now()
  const run = (id, player, team, points, age = 0) => ({
    id,
    player,
    team,
    points,
    at: now - age * 86400000,
  })
  const runs = [
    run(262, "B", "Red", 25),
    run(262, "C", "Red", 25),
    run(262, "A", "Red", 10, 1),
    run(260, "A", "Blue", 10, 8),
    run(260, "D", null, 25),
    run(2, "A", "Red", 10),
    run(3, "B", "Red", 10),
    run(3, "B", "Red", 25),
  ]
  const board = (metric, teams = true, days = 0, campaign = "") =>
    rankContributions(runs, days, teams, campaign, metric, now)
  const red = board("unique")[0]
  const sky = board("stars")[0]
  assert.equal(sky.stars, 2)
  assert.deepEqual(sky.hosts, [["51 Peg", 1], ["HIP 35136", 2]])
  assert.deepEqual(sky.windowIds, [2, 3, 262])
  assert.equal(red.unique, 3)
  assert.equal(red.reproduced, 1)
  assert.deepEqual(red.windowIds, [2, 3, 262])
  assert.equal(red.points, 105)
  assert.deepEqual(board("checks")[0].windowIds, [3, 262])
  assert.deepEqual(board("firsts")[0].windowIds, [2, 3, 262])
  assert.deepEqual(
    board("reproduced").map((r) => [r.player, r.rank, r.windowIds]),
    [
      ["Red", 1, [262]],
      ["Blue", 1, [260]],
    ],
  )
  assert.deepEqual(
    board("reproduced", false).map((r) => [
      r.player,
      r.reproduced,
      r.windowIds,
    ]),
    [["A", 2, [260, 262]]],
  )
  assert.deepEqual(
    board("reproduced", true, 7).map((r) => r.player),
    ["Red"],
  )
  assert.deepEqual(board("reproduced", true, 0, "hip35136-v1"), [])
  assert.deepEqual(board("unique", true, 7, "cadence-v1")[0].windowIds, [262])
})
test("first repeat standings keep the earliest witnesses across periods and teams", async () => {
  const { rankContributions } = await import("./standings.ts")
  const now = Date.now()
  const entry = (id, player, team, age, points = 25) =>
    ({ id, player, team, points, at: now - age * 86400000 })
  const runs = [
    entry(262, "Late", "Blue", 0),
    entry(262, "First", null, 8),
    entry(262, "Source", "Red", 10, 10),
    entry(288, "Source", "Red", 20, 10),
    entry(288, "Source", "Red", 6),
    entry(288, "A", "Gold", 3),
    entry(288, "B", "Gold", 3),
    entry(288, "C", "Green", 3),
    entry(2, "Source", "Blue", 5, 10),
    entry(2, "A", "Silver", 4),
    entry(6, "Orphan", "Red", 1),
  ]
  const board = (teams, days, campaign = "") =>
    rankContributions(runs, days, teams, campaign, "firstRepeats", now)
      .map(r => [r.player, r.rank, r.firstRepeats, r.windowIds])
  assert.deepEqual(board(false, 7), [
    ["A", 1, 2, [2, 288]], ["B", 2, 1, [288]], ["C", 2, 1, [288]],
  ])
  assert.deepEqual(board(true, 0, "cadence-v1"), [
    ["Gold", 1, 1, [288]], ["Green", 1, 1, [288]],
  ])
  assert.deepEqual(board(true, 7, "hip35136-v1"), [["Silver", 1, 1, [2]]])
  const lifetime = board(false, 0)
  assert.ok(lifetime.some(([name]) => name === "First"))
  runs.reverse()
  assert.deepEqual(board(false, 0), lifetime)
})
test("leaderboard filters periods and retains contribution-time team credit", async () => {
  const { standings } = await import("./standings.ts")
  const now = Date.now()
  const runs = [
    { player: "alpha", team: "A", at: now - 8 * 86400000, points: 25 },
    { player: "beta", team: "A", at: now, points: 10 },
    { player: "omega", team: null, at: now, points: 25 },
  ]
  assert.equal(standings(runs, 7, true, now)[0].points, 10)
  assert.equal(standings(runs, 30, true, now)[0].points, 35)
  assert.equal(standings(runs, 7, false, now)[0].player, "omega")
})
test("batch sizing fits the ranked prefix within both allowances without substituting targets", async () => {
  const { fittingReviews } = await import("./allocation.ts")
  const plan = [3000, 4000, 2000].map((reserve) => ({ reserve }))
  assert.equal(fittingReviews(plan, 9000, 0), 3)
  assert.equal(fittingReviews(plan, 7000, 8000), 2)
  assert.equal(fittingReviews(plan, 9000, 5000), 1)
  assert.equal(fittingReviews(plan, 2999, 0), 0)
  assert.equal(fittingReviews(plan, 0, 9000), 0)
  assert.equal(fittingReviews(plan, 9000, NaN), 0)
  assert.equal(fittingReviews([{ reserve: 0 }], 9000, 0), 0)
})

test("daily allocation is opt-in and accounts for interrupted, oversized and unmetered reviews", async (t) => {
  const {
    dailyRequirement,
    ledgerKey,
    dayKey,
    allocation,
    approve,
    ledger,
    available,
    preference,
    preferenceKey,
    withAllocation,
    chatFailure,
    completedReview,
    readProviderReview,
    reserveSize,
  } = await import("./allocation.ts")
  const storage = new Map()
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => storage.get(k),
      setItem: (k, v) => storage.set(k, v),
    },
  })
  const original = Object.getOwnPropertyDescriptor(navigator, "locks")
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: (_, opts, call) => call() },
  })
  t.after(() => {
    delete globalThis.localStorage
    delete navigator.locks
    if (original) Object.defineProperty(navigator, "locks", original)
  })
  const provider = "ChatGPT",
    prompt = "target",
    approval = { provider, day: dayKey(), limit: 5000 }
  const ctl = new AbortController()
  const send = (f, a = approval) => withAllocation(a, prompt, ctl.signal, f)
  let calls = 0
  const review = async () => {
    calls++
    return { tokens: 400 }
  }
  for (const name of ["OpenAI", "OpenRouter", "Ollama"]) {
    storage.set(
      preferenceKey(name),
      JSON.stringify({ daily: 50000, percent: 20 }),
    )
    const submit = (choice, total) =>
      withAllocation(approve(name), prompt, ctl.signal, async () =>
        completedReview({
          choices: [choice],
          usage: { total_tokens: total },
        }),
      )
    const message = { content: "PRIVATE" }
    for (const choice of [
      { message, finish_reason: "length" },
      { message, finish_reason: "content_filter" },
      { message, finish_reason: null },
      { message: { ...message, refusal: "PRIVATE" } },
      { message: { content: " " } },
    ])
      await assert.rejects(submit(choice, 100), (error) => {
        assert.doesNotMatch(error.message, /PRIVATE/)
        return /No complete review/.test(error.message)
      })
    assert.equal(ledger(name).used, 500)
    assert.equal(ledger(name).held, 0)
    await assert.rejects(submit({}, "100"), /usage unknown/)
    assert.equal(ledger(name).held, reserveSize(name, prompt))
    assert.deepEqual(await submit({ message, finish_reason: "stop" }, 42), {
      ai: "PRIVATE",
      tokens: 42,
    })
    assert.equal(ledger(name).used, 542)
    assert.equal((await submit({ message }, 43)).tokens, 43)
    const failed = (response) =>
      withAllocation(approve(name), prompt, ctl.signal, () =>
        readProviderReview(response),
      )
    await assert.rejects(
      failed(
        Response.json(
          {
            choices: [{ message }],
            usage: { total_tokens: 711 },
            error: "PRIVATE",
          },
          { status: 429 },
        ),
      ),
      {
        message:
          "Provider returned 429. No complete review. Provider reported 711 tokens used.",
      },
    )
    assert.equal(ledger(name).used, 1296)
    assert.equal(ledger(name).held, reserveSize(name, prompt))
    for (const status of [200, 503]) {
      await assert.rejects(
        failed(new Response("PRIVATE", { status })),
        (error) => {
          assert.doesNotMatch(error.message, /PRIVATE/)
          return /usage unknown/.test(error.message)
        },
      )
    }
    assert.equal(ledger(name).held, 3 * reserveSize(name, prompt))
    await assert.rejects(
      submit({ message, finish_reason: "length" }, 12000),
      /No complete review/,
    )
    assert.equal(available(approve(name)), 0)
  }
  assert.equal(preference(provider).percent, 20)
  const sample = "test-preview"
  storage.set(ledgerKey(sample), JSON.stringify({ day: dayKey(), used: 401, held: 30 }))
  for (let percent = 1; percent <= 100; percent++) {
    storage.set(preferenceKey(sample), JSON.stringify({ daily: 100, percent }))
    const snapshot = new Map(storage)
    const { total, gap } = dailyRequirement(sample, 2049)
    assert.equal(gap, 2480 - percent)
    assert.ok(allocation({ daily: total, percent }) >= 2480)
    assert.ok(allocation({ daily: total - 1, percent }) < 2480)
    assert.deepEqual(storage, snapshot)
  }
  assert.equal(dailyRequirement(sample, 1_000_000_000).total, null)
  storage.set(ledgerKey(sample), "invalid")
  assert.equal(dailyRequirement(sample, 2049), null)
  storage.delete(ledgerKey(sample))
  storage.delete(preferenceKey(sample))
  assert.equal(allocation({ daily: 25000, percent: 20 }), 5000)
  assert.equal(allocation({ daily: 25000, percent: 101 }), 0)
  await assert.rejects(send(review), /reserve/)
  storage.set(
    preferenceKey(provider),
    JSON.stringify({ daily: 25000, percent: 20 }),
  )
  await assert.rejects(
    send(review, { ...approval, day: "yesterday" }),
    /New day/,
  )
  assert.equal(calls, 0)
  // Even a rapid edit back to the original amount must invalidate queued work.
  const edit = (revision) =>
    storage.set(
      preferenceKey(provider),
      JSON.stringify({ daily: 25000, percent: 20, revision }),
    )
  edit("first")
  const previous = approve(provider)
  edit("restored")
  assert.equal(available(previous), 0)
  await assert.rejects(send(review, previous), /approval ended/)
  const originalRequest = navigator.locks.request
  navigator.locks.request = (_, opts, call) => {
    edit("revoked during wait")
    return call()
  }
  await assert.rejects(send(review, approve(provider)), /approval ended/)
  navigator.locks.request = originalRequest
  assert.equal(available(approve(provider)), 5000)
  assert.equal(calls, 0)
  edit(undefined)
  const exactReserve = reserveSize(provider, prompt)
  const queued = { ...approval, sessionExpiresAt: Date.now() + 60000 }
  const lock = navigator.locks.request
  navigator.locks.request = (_, opts, call) => {
    queued.sessionExpiresAt = Date.now()
    return call()
  }
  await assert.rejects(send(review, queued), /ChatGPT session expired/)
  navigator.locks.request = lock
  assert.equal(available(approval), 5000)
  assert.equal(calls, 0)
  for (const runRemaining of [0, exactReserve - 1, NaN, Infinity, 3000.5]) {
    await assert.rejects(
      send(review, { ...approval, runRemaining }),
      /Next review needs/,
    )
    assert.equal(available(approval), 5000)
    assert.equal(calls, 0)
  }
  const runUsage = { held: 0, tokens: 0 }
  await send(review, { ...approval, runRemaining: exactReserve, runUsage })
  assert.deepEqual(runUsage, { held: 0, tokens: 400 })
  assert.equal(available(approval), 4600)
  const reserve = reserveSize(provider, prompt)
  await assert.rejects(
    send(async () => {
      throw Error("interrupted")
    }),
  )
  assert.equal(ledger(provider).held, reserve)
  const separateRun = { held: 0, tokens: 0 }
  for (const status of [400, 401, 409, 429]) {
    await assert.rejects(
      send(
        () =>
          chatFailure(
            Response.json({ error: "Local refusal", notSent: true }, { status }),
          ),
        { ...approval, runUsage: separateRun },
      ),
      /Local refusal/,
    )
    assert.equal(ledger(provider).held, reserve)
    assert.equal(ledger(provider).used, 400)
    assert.deepEqual(separateRun, { held: 0, tokens: 0 })
  }
  await send(async () => ({}), { ...approval, runUsage: separateRun })
  assert.deepEqual(separateRun, { held: reserve, tokens: 0 })
  assert.deepEqual(runUsage, { held: 0, tokens: 400 })
  assert.equal(ledger(provider).held, reserve * 2)
  await assert.rejects(send(review), /reserve/)
  assert.equal(calls, 1)
  const beforeFailure = storage.get("ledger:" + provider)
  // Simulate a different tab consuming every remaining byte of storage
  // between sending the review and receiving a much larger usage receipt.
  const save = localStorage.setItem
  storage.delete("ledger:" + provider)
  try {
    await send(async () => {
      const space = storage.get("ledger:" + provider).length
      localStorage.setItem = (key, value) => {
        if (value.length > space) throw Error("Full")
        save(key, value)
      }
      return { tokens: Number.MAX_SAFE_INTEGER }
    })
    assert.equal(ledger(provider).used, Number.MAX_SAFE_INTEGER)
    assert.equal(ledger(provider).held, 0)
    assert.equal(available(approval), 0)
    storage.delete("ledger:" + provider)
    localStorage.setItem = () => {
      throw Error("PRIVATE")
    }
    await assert.rejects(send(review), /No request sent/)
    assert.equal(calls, 1)
  } finally {
    localStorage.setItem = save
    storage.set("ledger:" + provider, beforeFailure)
  }
  for (const tokens of [32, 6000, -1, "123", 0, 0.5]) {
    storage.set(
      "ledger:" + provider,
      JSON.stringify({ day: dayKey(), held: 100, used: 20 }),
    )
    await assert.rejects(
      send(() =>
        chatFailure(
          Response.json(
            { error: "Incomplete", tokens },
            { status: tokens === 6000 ? 429 : 502 },
          ),
        ),
      ),
      /Incomplete/,
    )
    const valid = Number.isSafeInteger(tokens) && tokens > 0
    assert.equal(ledger(provider).held, 100 + (valid ? 0 : reserve))
    assert.equal(ledger(provider).used, 20 + (valid ? tokens : 0))
    if (tokens === 6000) await assert.rejects(send(review), /reserve/)
  }
  storage.set("ledger:" + provider, beforeFailure)
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  assert.deepEqual(ledger(provider, dayKey(tomorrow)), {
    day: dayKey(tomorrow),
    used: 0,
    held: 0,
    invalid: false,
  })
  storage.set(
    preferenceKey(provider),
    JSON.stringify({ daily: 50000, percent: 20 }),
  )
  await send(async () => ({ tokens: 12000 }), { ...approval, limit: 10000 })
  assert.equal(available({ ...approval, limit: 10000 }), 0)
  const storedDay = (day) => JSON.stringify({ day, used: 44, held: 2 })
  storage.set("ledger:" + provider, storedDay("2024-02-29"))
  assert.equal(ledger(provider, "2024-2-29").used, 44)
  assert.equal(ledger(provider, "2024-2-28").invalid, true)
  for (const bad of [
    "{",
    "null",
    "{}",
    storedDay("2023-2-29"),
    storedDay("2026-13-1"),
    storedDay("2026-1-0"),
    storedDay(dayKey(tomorrow)),
    JSON.stringify({ day: dayKey(), used: -1, held: 0 }),
  ]) {
    storage.set("ledger:" + provider, bad)
    assert.equal(available(approval), 0)
    assert.equal(ledger(provider).invalid, true)
    await assert.rejects(send(review), /reserve/)
  }
  storage.set(preferenceKey(provider), "{")
  assert.deepEqual(preference(provider), { daily: 0, percent: 20 })
  ctl.abort()
  await assert.rejects(send(review))
  assert.equal(calls, 1)
})
