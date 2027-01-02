import test from "node:test"
import assert from "node:assert/strict"
import { PGlite } from "@electric-sql/pglite"
import { readFileSync } from "node:fs"
import references from "./.generated/references.json" with { type: "json" }
import { respond } from "./hosted.mjs"
import { shared } from "./shared.mjs"
import { replay } from "./replay.mjs"
import { atmosphereReport } from "./atmosphere.mjs"
import { screenInfrared, wiseExample } from "./methods.ts"
import { infraredExport } from "./afterglow.mjs"
import { registry } from "./registry.mjs"
import { claimWindow, submitMeasurement } from "./submission.ts"
import { community } from "./community.mjs"
import { Readable } from "node:stream"
import { createHash, scryptSync } from "node:crypto"
import { unzipSync } from "fflate"
import { execFile, execFileSync, spawnSync } from "node:child_process"
import { promisify } from "node:util"
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  existsSync,
  rmSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { copyFileSync, cpSync } from "node:fs"

test("Docker inputs match the public source and the runtime files pass offline checks", (t) => {
  const [, deny, ...rules] = readFileSync(".dockerignore", "utf8")
    .trim()
    .split(/\r?\n/)
  assert.equal(deny, "**")
  const allowed = rules.map((rule) => {
    assert.match(rule, /^![\w./-]+$/)
    assert.doesNotMatch(rule, /\.\.|\.session|\.sqlite|\.env|PROGRESS/)
    return rule.slice(1)
  })
  const archive = execFileSync("tar", ["-tzf", "dist/listener-source.tar.gz"], {
    encoding: "utf8",
  })
  assert.deepEqual(archive.trim().split(/\r?\n/).sort(), allowed)
  assert.deepEqual(allowed.filter((s) => s.startsWith("public/")), [
    "public/listener.svg",
    "public/privacy.html",
  ])
  const cwd = mkdtempSync(join(tmpdir(), "listener-runtime-"))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const runtime = readFileSync("Dockerfile", "utf8").split(/^FROM /m).at(-1)
  const copies = runtime.split(/\r?\n/).filter((s) => s.startsWith("COPY "))
  for (const line of copies) {
    if (line.startsWith("COPY --from=build ")) {
      const [, , source, dest] = line.split(" ")
      assert.ok(["./dist", "./node_modules/jose"].includes(dest))
      assert.equal(source, "/app/" + dest.slice(2))
      cpSync(dest, join(cwd, dest), { recursive: true })
    } else {
      const names = line.split(" ").slice(1)
      assert.equal(names.pop(), "./")
      for (const name of names) {
        assert.ok(allowed.includes(name), name)
        copyFileSync(name, join(cwd, name))
      }
    }
  }
  const options = { cwd, encoding: "utf8", timeout: 20000, env: {} }
  const output = execFileSync(
    process.execPath,
    ["listener.mjs", "--check"],
    options,
  )
  assert.match(output, /sign-in route passed/)
  assert.match(output, /Two CPU probes validated/)
  execFileSync(
    process.execPath,
    ["--input-type=module", "-e", 'import "./worker.mjs"'],
    options,
  )
  assert.equal(existsSync(join(cwd, "listener.sqlite")), false)
})

test("portable backup captures committed WAL research, skips access records and restores in a fresh server", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "listener-recovery-"))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const zip = unzipSync(readFileSync("dist/listener-local.zip"))
  for (const [name, bytes] of Object.entries(zip)) {
    if (
      !/^Listener\/[\w.-]+\.(mjs|ts|json)$/.test(name) &&
      !name.startsWith("Listener/node_modules/jose/")
    )
      continue
    assert.doesNotMatch(name, /\.\./)
    const path = join(cwd, name.slice("Listener/".length))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, bytes, { flag: "wx" })
  }
  const file = join(cwd, "network.sqlite")
  const run = (args, db = file) =>
    spawnSync(process.execPath, args, {
      cwd,
      encoding: "utf8",
      timeout: 10000,
      env: { ...process.env, LISTENER_DB: db },
    })
  const boot = ["--input-type=module", "-e", "await import('./server.mjs')"]
  assert.equal(run(["backup.mjs"]).status, 1)
  assert.equal(existsSync(file), false)
  const started = run(boot)
  assert.equal(started.status, 0, started.stderr)
  const db = new DatabaseSync(file)
  let saved
  try {
    db.prepare("INSERT INTO players VALUES('PrivatePilot','salt',?)").run(
      scryptSync("test-passphrase", "salt", 64),
    )
    db.exec(`
      INSERT INTO sessions VALUES('PrivateSession','PrivatePilot',999999);
      INSERT INTO registrations VALUES('PrivateClient','PrivateRegistration','PrivateSubject');
      INSERT INTO memberships VALUES('PrivatePilot','Team');
      INSERT INTO team_runs VALUES('PrivatePilot',262,'Team');
      INSERT INTO reviews VALUES(262,'PrivatePilot','local','model','PrivateReview',12);
      INSERT INTO leases VALUES(1,'PrivatePilot',999999,'Probe');
    `)
    db.prepare(
      "INSERT INTO runs VALUES(262,'PrivatePilot','Probe',11,10,?)",
    ).run(JSON.stringify(references[262].measurement))
    db.exec("BEGIN IMMEDIATE; DELETE FROM runs")
    saved = run(["backup.mjs"])
    db.exec("ROLLBACK")
    assert.equal(
      db.prepare("SELECT token FROM sessions").get().token,
      "PrivateSession",
    )
  } finally {
    db.close()
  }
  assert.equal(saved.status, 0, saved.stderr)
  assert.doesNotMatch(
    saved.stdout + saved.stderr,
    /PrivatePilot|PrivateSession|PrivateReview/,
  )
  const folder = saved.stdout.match(/listener-backup-[\w-]+/)[0]
  const path = join(cwd, folder, "listener.sqlite")
  assert.doesNotMatch(
    readFileSync(path, "latin1"),
    /PrivateSession|PrivateClient|PrivateSubject|PrivateRegistration/,
  )
  const check = ["backup.mjs", "--check", folder]
  assert.equal(run(check).status, 0)
  const restored = join(cwd, "restored.sqlite")
  copyFileSync(path, restored)
  const reboot = run(boot, restored)
  assert.equal(reboot.status, 0, reboot.stderr)
  const recovered = new DatabaseSync(restored)
  try {
    for (const table of ["sessions", "leases", "registrations"])
      assert.equal(recovered.prepare("SELECT * FROM " + table).get(), undefined)
    assert.equal(
      recovered.prepare("SELECT followup FROM reviews").get().followup,
      "PrivateReview",
    )
    assert.equal(
      recovered
        .prepare(
          "SELECT team FROM memberships JOIN team_runs USING(player,team)",
        )
        .get().team,
      "Team",
    )
    assert.deepEqual(
      JSON.parse(recovered.prepare("SELECT result FROM runs").get().result),
      references[262].measurement,
    )
  } finally {
    recovered.close()
  }
  const login = run(
    [
      "--input-type=module",
      "-e",
      `
      import { server } from "./server.mjs"
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
      try {
        const origin = "http://127.0.0.1:" + server.address().port
        const response = await fetch(origin + "/api/account", {
          method: "POST", headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({ name: "PrivatePilot", password: "test-passphrase" })
        })
        if (!response.ok || (await response.json()).player !== "PrivatePilot")
          throw Error("Restored account failed to sign in")
      } finally { server.close() }
      `,
    ],
    restored,
  )
  assert.equal(login.status, 0, login.stderr)
  writeFileSync(path, "changed", { flag: "a" })
  assert.equal(run(check).status, 1)
})

test("offline radio clusters reproduce both releases and reject missing, changed or mixed assignments", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-audit-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const invoke = promisify(execFile)
  for (const [campaign, windows] of [
    ["cadence-v1", 144],
    ["hip35136-v1", 256],
  ]) {
    const call = (rank, env = process.env) =>
      invoke(
        process.execPath,
        [
          "radio-cluster.mjs",
          rank ? "run" : "merge",
          campaign,
          "3",
          dir,
          ...(rank ? [String(rank)] : []),
        ],
        { encoding: "utf8", env, timeout: 30000 },
      )
    const offline = {
      ...process.env,
      LISTENER_RECORDING: join(dir, "missing.fil"),
    }
    if (windows === 256)
      await assert.rejects(call(1, offline), /No download attempted/)
    await assert.rejects(call(4), { code: 2 })
    const partial = await Promise.all(
      [1, 3].map((rank) => call(rank, windows === 144 ? offline : process.env)),
    )
    await assert.rejects(
      call(),
      (e) => e.code === 1 && JSON.parse(e.stdout).missing.join() === "2",
    )
    const last = await call(2)
    assert.equal(
      [...partial, last].reduce(
        (n, r) => n + JSON.parse(r.stdout).processed,
        0,
      ),
      windows,
    )
    await assert.rejects(call(2), /already exists/)
    assert.equal(
      JSON.parse((await call(undefined, offline)).stdout).matchedWindows,
      windows,
    )
    const path = join(dir, "radio-audit-1-" + campaign + "-2-of-3.json")
    const packet = JSON.parse(readFileSync(path, "utf8"))
    assert.doesNotMatch(
      JSON.stringify(packet),
      /player|probe|hits|measurement|session/i,
    )
    packet.entries[0][1] = "0".repeat(64)
    writeFileSync(path, JSON.stringify(packet))
    await assert.rejects(call(), /digest mismatch/)
    packet.part = 1
    writeFileSync(path, JSON.stringify(packet))
    await assert.rejects(
      call(),
      (e) => e.code === 1 && JSON.parse(e.stdout).invalid.join() === "2",
    )
  }
})

test("offline radio workers share pending parts, respect reservations and never replace existing results", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-radio-pool-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const invoke = promisify(execFile)
  const call = async (action, ...args) =>
    JSON.parse(
      (
        await invoke(
          process.execPath,
          ["radio-cluster.mjs", action, "cadence-v1", "8", dir, ...args],
          {
            timeout: 30000,
            encoding: "utf8",
            env: { LISTENER_RECORDING: join(dir, "missing.fil") },
          },
        )
      ).stdout,
    )
  const path = (part) =>
    join(dir, "radio-audit-1-cadence-v1-" + part + "-of-8.json")
  mkdirSync(path(1) + ".working")
  await assert.rejects(call("fill", "0"), { code: 2 })
  await assert.rejects(call("fill", "9"), { code: 2 })
  await assert.rejects(call("run", "1"), /reserved/)
  const pair = await Promise.all([call("fill", "2"), call("fill", "2")])
  assert.deepEqual(pair.flatMap((r) => r.completed).sort(), [2, 3, 4, 5])
  assert.ok(pair.every((r) => r.processed === 36))
  const pending = await call("status")
  assert.deepEqual(pending.reserved, [1])
  assert.deepEqual(pending.missing, [6, 7, 8])
  assert.equal(pending.presentWindows, 72)
  assert.equal(pending.matchedWindows, undefined)
  await assert.rejects(call("merge"), { code: 1 })
  const original = readFileSync(path(2), "utf8")
  const damaged = JSON.parse(original)
  damaged.entries[0][1] = "0".repeat(64)
  writeFileSync(path(2), JSON.stringify(damaged))
  await assert.rejects(call("status"), (error) => {
    const report = JSON.parse(error.stdout)
    assert.deepEqual(report.mismatchedWindows, [258])
    assert.deepEqual(report.invalid, [2])
    assert.equal(report.presentWindows, 54)
    return error.code === 1
  })
  const fresh = join(dir, "recovered")
  const restored = await call("recover", fresh)
  assert.deepEqual(restored.recovered, [3, 4, 5])
  assert.deepEqual(restored.pending, [1, 2, 6, 7, 8])
  assert.equal(readFileSync(path(2), "utf8"), JSON.stringify(damaged))
  assert.ok(existsSync(path(1) + ".working"))
  await assert.rejects(call("recover", fresh), /new recovery directory/)
  const resumed = JSON.parse(
    (
      await invoke(
        process.execPath,
        ["radio-cluster.mjs", "fill", "cadence-v1", "8", fresh],
        { encoding: "utf8", timeout: 30000 },
      )
    ).stdout,
  )
  assert.deepEqual(resumed.completed, restored.pending)
  assert.equal(resumed.matchedWindows, 144)
  assert.equal(resumed.processed, 90)
  writeFileSync(path(2), original)
  rmSync(path(1) + ".working", { recursive: true })
  const finish = await Promise.all([call("fill"), call("fill")])
  assert.deepEqual(finish.flatMap((r) => r.completed).sort(), [1, 6, 7, 8])
  assert.equal((await call("merge")).matchedWindows, 144)
  assert.equal((await call("status")).matchedWindows, 144)
  assert.deepEqual((await call("fill")).completed, [])
  assert.equal(readFileSync(path(2), "utf8"), original)
  writeFileSync(path(2), "PRIVATE")
  await assert.rejects(call("fill"), (err) => {
    assert.deepEqual(JSON.parse(err.stdout).invalid, [2])
    assert.doesNotMatch(err.stdout + err.stderr, /PRIVATE/)
    return err.code === 1
  })
  assert.equal(readFileSync(path(2), "utf8"), "PRIVATE")
})

test("offline registry merge verifies before publishing, preserves inputs and never adds repeat counts", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener-merge-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const run = (id) => ({
    id,
    player: "Private",
    points: 10,
    result: references[id].measurement,
  })
  const a = join(dir, "a.json"),
    b = join(dir, "b.json"),
    out = join(dir, "combined.json")
  const first = registry([
    run(262),
    { ...run(262), player: "Other", points: 25 },
  ])
  const second = registry([
    run(256),
    run(262),
    { ...run(262), player: "Other", points: 25 },
  ])
  writeFileSync(a, JSON.stringify(first))
  writeFileSync(b, JSON.stringify(second))
  const merge = (output) =>
    spawnSync(
      process.execPath,
      ["verify-registry.mjs", "--merge", output, b, a],
      { encoding: "utf8", timeout: 15000 },
    )
  assert.equal(merge(out).status, 0)
  assert.deepEqual(JSON.parse(readFileSync(out, "utf8")), second)
  assert.equal(merge(a).status, 1)
  assert.deepEqual(JSON.parse(readFileSync(a, "utf8")), first)
  for (const item of second.results) {
    const changed = structuredClone(second)
    changed.results.find((row) => row.id === item.id).measurement.hits++
    writeFileSync(b, JSON.stringify(changed))
    const path = join(dir, "bad.json")
    assert.equal(merge(path).status, 1)
    assert.equal(existsSync(path), false)
  }
})
test("radio registry excludes private fields, groups repeats and replays both archives offline", (t) => {
  const run = (id) => ({
    id,
    player: "PrivatePilot",
    probe: "PrivateProbe",
    team: "PrivateTeam",
    points: 10,
    result: { ...references[id].measurement, notes: "PrivateText" },
  })
  const check = { ...run(262), player: "PrivateCheck", points: 25 }
  const snapshot = registry([check, run(0), run(262), run(256)])
  assert.deepEqual(
    snapshot.results.map((r) => r.id),
    [0, 256, 262],
  )
  assert.equal(snapshot.results[2].repeatChecks, 1)
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /Private|player|probe|team|notes/,
  )
  assert.throws(() => registry([check]), /history/)
  assert.throws(() => registry([run(262), run(262)]), /Conflicting/)
  assert.throws(
    () =>
      registry([run(262), { ...check, result: { ...check.result, hits: 0 } }]),
    /Conflicting/,
  )
  assert.throws(
    () =>
      registry([{ ...run(0), result: { ...run(0).result, score: "Private" } }]),
    /Invalid/,
  )
  const dir = mkdtempSync(join(tmpdir(), "listener-registry-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  function verify(value, env = process.env) {
    const file = join(dir, "registry.json")
    writeFileSync(file, JSON.stringify(value))
    return spawnSync(process.execPath, ["verify-registry.mjs", file], {
      encoding: "utf8",
      timeout: 15000,
      env,
    })
  }
  const ok = verify(snapshot)
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /"verifiedWindows":3/)
  const offline = {
    ...process.env,
    LISTENER_RECORDING: join(dir, "absent.fil"),
  }
  assert.match(verify(snapshot, offline).stderr, /No download attempted/)
  assert.equal(verify(registry([run(262)]), offline).status, 0)
  for (const alter of [
    (r) => r.results[0].measurement.score++,
    (r) => r.results[2].measurement.hits++,
    (r) => (r.results[0].data = "https://invalid.example/Private"),
    (r) => r.results.reverse(),
    (r) => r.results.push(r.results[2]),
    (r) => (r.campaigns[0].source = "Private"),
  ]) {
    const copy = structuredClone(snapshot)
    alter(copy)
    const failed = verify(copy)
    assert.equal(failed.status, 1)
    assert.doesNotMatch(failed.stderr, /Private/)
  }
})
test("portable ZIP checks local ChatGPT setup without the checkout, npm, telescope file or pilot database", (t) => {
  const bytes = readFileSync("dist/listener-local.zip")
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    readFileSync("dist/listener-local.sha256", "utf8").split(" ")[0],
  )
  const dir = mkdtempSync(join(tmpdir(), "listener-clean-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const [name, content] of Object.entries(unzipSync(bytes))) {
    assert.match(name, /^Listener\/[\w@.\/-]+$/)
    assert.doesNotMatch(
      name,
      /\.\.|sqlite|\.session|\.env|\.fil$|\.fits$|PROGRESS|\.generated|\.netlify/,
    )
    const file = join(dir, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content, { flag: "wx" })
  }
  const root = join(dir, "Listener")
  const sample = join(dir, "PRIVATE-comparison.json")
  const log = join(dir, "PRIVATE-worker.jsonl")
  writeFileSync(log, [
    { version: 1, event: "validated", window: 263, host: "51 Peg", hits: 2, points: 10, stoppedOnFlag: false },
    { version: 1, event: "finished", validatedWindows: 1, firstPasses: 1, repeatChecks: 0, points: 10 },
  ].map(row => JSON.stringify(row)).join("\n"))
  const replayed = spawnSync(process.execPath, ["fleet-report.mjs", "--replay", log], {
    cwd: root, encoding: "utf8", timeout: 15000,
  })
  assert.equal(replayed.status, 0, replayed.stderr)
  assert.match(replayed.stderr, /Replayed 1 distinct window offline/)
  assert.doesNotMatch(replayed.stderr + replayed.stdout, /PRIVATE/)
  assert.deepEqual(JSON.parse(replayed.stdout).flagsWithoutLoggedRepeat,
    [{ window: 263, host: "51 Peg", hits: 2 }])
  const cadence = (...args) => spawnSync(process.execPath, ["audit-cadence.mjs", ...args],
    { cwd: root, encoding: "utf8", timeout: 15000 })
  const checkSingle = (data, valid = false) => {
    writeFileSync(sample, JSON.stringify(data))
    const result = cadence("--verify-single", sample)
    assert.equal(result.status, valid ? 0 : 1, result.stderr)
    assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE|https?:|\.json\b/)
    if (valid) return JSON.parse(result.stdout)
    assert.equal(result.stdout, "")
  }
  const [windowReport] = JSON.parse(cadence("263").stdout)
  assert.deepEqual(checkSingle(windowReport, true), {
    schema: "listener-interference-1", window: 263, host: "51 Peg",
    retainedHits: 2, comparisonDirections: 15,
  })
  assert.equal(cadence("--verify", sample).status, 1)
  checkSingle([windowReport])
  checkSingle({ ...windowReport, window: "263" })
  checkSingle({ ...windowReport, archive: "https://PRIVATE.invalid" })
  windowReport.inputs[15].sha256 = "PRIVATE"
  checkSingle(windowReport)
  const [ideal] = JSON.parse(cadence("--recovery", "263").stdout)
  assert.deepEqual(checkSingle(ideal, true), {
    method: "cadence-ideal-repeat-1", lowMHz: 1626, highMHz: 1726, windows: 16,
    simulatedRepeatsRejected: ideal.windows.reduce((n, row) => n + row.idealVetoed, 0),
  })
  ideal.windows[15].contaminatedRetained++
  checkSingle(ideal)
  for (const mode of ["run", "fill", "status", "merge"]) {
    const output = execFileSync(
      process.execPath,
      [
        "radio-cluster.mjs",
        mode,
        "cadence-v1",
        "2",
        "results",
        ...(mode === "run" ? ["1"] : []),
      ],
      { cwd: root, encoding: "utf8", timeout: 15000 },
    )
    const result = JSON.parse(output)
    if (mode === "run" || mode === "fill") assert.equal(result.processed, 72)
    if (mode === "fill") assert.deepEqual(result.completed, [2])
    if (mode !== "run") assert.equal(result.matchedWindows, 144)
  }
  writeFileSync(
    join(root, "sample.json"),
    JSON.stringify(
      registry([
        {
          id: 262,
          player: "Test",
          points: 10,
          result: references[262].measurement,
        },
      ]),
    ),
  )
  assert.match(
    execFileSync(process.execPath, ["verify-registry.mjs", "sample.json"], {
      cwd: root,
      encoding: "utf8",
      timeout: 15000,
    }),
    /"verifiedWindows":1/,
  )
  const output = execFileSync(process.execPath, ["listener.mjs", "--check"], {
    cwd: root,
    encoding: "utf8",
    timeout: 15000,
    env: {
      NODE_USE_ENV_PROXY: "1",
      HTTPS_PROXY: "http://127.0.0.1:1",
      NO_PROXY: "127.0.0.1",
    },
  })
  assert.match(output, /sign-in route passed/)
  assert.match(output, /single-use callback checks passed/)
  assert.match(
    output,
    /Offline simulation passed for signed sign-in, model selection, review usage and sign-out/,
  )
  assert.doesNotMatch(
    output,
    /offline-model|offline-only|oaiapp_|connectionId|Bearer|id_token/,
  )
  assert.match(output, /Two CPU probes validated separate radio windows/)
  const reportFile = join(dir, "spectrum.json")
  const spectrumReport = atmosphereReport()
  writeFileSync(reportFile, JSON.stringify(spectrumReport))
  const verifySpectrum = () => spawnSync(process.execPath,
    ["verify-evidence.mjs", "--atmosphere", reportFile],
    { cwd: root, encoding: "utf8", timeout: 10000 })
  const spectrumCheck = verifySpectrum()
  assert.equal(spectrumCheck.status, 0, spectrumCheck.stderr)
  assert.equal(JSON.parse(spectrumCheck.stdout).omissions, 135)
  spectrumReport.checks[2].omissions[62].contrastPpm++
  writeFileSync(reportFile, JSON.stringify(spectrumReport))
  assert.equal(verifySpectrum().status, 1)
  const csvFile = join(dir, "private.csv")
  writeFileSync(csvFile, wiseExample)
  writeFileSync(reportFile, JSON.stringify(infraredExport(screenInfrared(wiseExample), true)))
  const verifyInfrared = () => spawnSync(process.execPath,
    ["verify-evidence.mjs", "--afterglow", reportFile, csvFile],
    { cwd: root, encoding: "utf8", timeout: 10000 })
  const checked = verifyInfrared()
  assert.equal(checked.status, 0, checked.stderr)
  assert.deepEqual(JSON.parse(checked.stdout), { method: "afterglow-color-1", accepted: 1 })
  writeFileSync(csvFile, wiseExample.replace("4.082", "4.081"))
  const mismatch = verifyInfrared()
  assert.equal(mismatch.status, 1)
  assert.doesNotMatch(mismatch.stderr, /private|081824|4\.081/)
  assert.match(
    execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        "import {pulseVersion} from './timing-cluster.mjs'; import './lighthouse.mjs'; console.log(pulseVersion)",
      ],
      { cwd: root, encoding: "utf8", timeout: 10000 },
    ),
    /pulse-omission-1/,
  )
  assert.equal(existsSync(join(root, "listener-worker.session")), false)
  // A fresh trial uses synthetic data and needs neither the telescope file
  // nor credentials. Verify that the extracted app includes the whole scorer.
  const trial = (...args) =>
    JSON.parse(
      execFileSync(process.execPath, ["detector-trial.mjs", ...args], {
        cwd: root,
        encoding: "utf8",
        timeout: 15000,
      }),
    )
  const prepared = trial("prepare", "trial")
  const scored = trial(
    "score",
    "trial",
    join("trial", "inputs", "template.json"),
  )
  assert.equal(scored.benchmark, prepared.benchmark)
  assert.equal(scored.candidate.planted, 24)
  assert.equal(scored.candidate.recovered, 0)
  assert.equal(scored.references.length, 2)
  assert.doesNotMatch(output, /authorize\?|state=|cookie|code_challenge/)
  const run = (...args) =>
    spawnSync(process.execPath, ["listener.mjs", ...args], {
      cwd: root,
      encoding: "utf8",
      timeout: 10000,
    })
  assert.equal(run("--chek").status, 2)
  // Exercise the independent online diagnostic with no real network traffic.
  const probe = (reply) => {
    writeFileSync(
      join(root, "issuer-fixture.mjs"),
      `
      globalThis.fetch = async (url, options) => {
        const headers = new Headers(options.headers)
        if (String(url) !== "https://auth.openai.com/.well-known/jwks.json" ||
            (options.method || "GET") !== "GET" || options.body ||
            headers.has("authorization") || headers.has("cookie")) {
          throw Error("Unexpected request")
        }
        ${reply}
      }
    `,
    )
    return spawnSync(
      process.execPath,
      ["--import", "./issuer-fixture.mjs", "listener.mjs", "--check-auth"],
      {
        cwd: root,
        encoding: "utf8",
        timeout: 10000,
      },
    )
  }
  const reachable = probe(
    `const { generateKeyPairSync } = await import("node:crypto")
     const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
     return Response.json({keys:[{...publicKey.export({format:"jwk"}),kid:"PRIVATE fixture"}]})`,
  )
  assert.equal(reachable.status, 0)
  assert.match(reachable.stdout, /Public ChatGPT sign-in keys reached/)
  assert.doesNotMatch(reachable.stdout + reachable.stderr, /PRIVATE/)
  const dns = probe(
    'throw Error("PRIVATE proxy", {cause:{code:"ENOTFOUND",hostname:"PRIVATE hostname"}})',
  )
  assert.equal(dns.status, 1)
  assert.match(dns.stderr, /DNS lookup failed/)
  assert.doesNotMatch(dns.stdout + dns.stderr, /PRIVATE/)
  for (const reply of [
    'throw Error("PRIVATE transport")',
    'return Response.json({keys:[{kty:"RSA",kid:"PRIVATE fixture"}]})',
    "return Response.json({keys:[]})",
  ]) {
    const failed = probe(reply)
    assert.equal(failed.status, 1)
    assert.match(failed.stderr, /Could not load public ChatGPT sign-in keys/)
    assert.doesNotMatch(failed.stdout + failed.stderr, /PRIVATE/)
  }
  assert.equal(existsSync(join(root, "listener.sqlite")), false)
  // A damaged model catalog reader should fail the offline check at the
  // correct stage, even if the initial callback and identity checks pass.
  const bridge = join(root, "chatgpt.mjs")
  const intact = readFileSync(bridge, "utf8")
  writeFileSync(
    bridge,
    intact.replace(
      "active.labels = modelChoices(models)",
      "active.labels = {}",
    ),
  )
  const catalogFailure = run("--check")
  assert.equal(catalogFailure.status, 1)
  assert.match(catalogFailure.stderr, /simulated model access/)
  assert.doesNotMatch(
    catalogFailure.stderr,
    /offline-only|oaiapp_|Bearer|id_token|127\.0\.0\.1/,
  )
  writeFileSync(bridge, intact)
  // Simulate an incomplete extraction only in this test's temporary ZIP copy.
  const index = join(root, "dist", "index.html")
  writeFileSync(
    index,
    readFileSync(index, "utf8").replace(
      /src="\/assets\/index-[\w-]+\.js"/,
      'src="/assets/index-missing.js"',
    ),
  )
  const failed = run("--check")
  assert.equal(failed.status, 1)
  assert.match(failed.stderr, /AI setup page/)
  assert.doesNotMatch(
    failed.stderr,
    /authorize\?|state=|cookie|code_challenge|127\.0\.0\.1/,
  )
  assert.equal(existsSync(join(root, "hip.fil")), false)
  assert.equal(existsSync(join(root, "listener.sqlite")), false)
})
test("portable launcher opens only the listening loopback setup page and supports a manual fallback", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listener launch-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const files = unzipSync(readFileSync("dist/listener-local.zip"))
  const script = Buffer.from(files["Listener/Start-Listener.cmd"]).toString()
  assert.ok(script.includes('node.exe "%~dp0listener.mjs" --open\r\n'))
  assert.match(script, /Install Node.js 24/)
  for (const [name, content] of Object.entries(files)) {
    assert.match(name, /^Listener\/[\w@.\/-]+$/)
    assert.ok(!name.includes(".."))
    const file = join(dir, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content, { flag: "wx" })
  }
  const root = join(dir, "Listener")
  // Use an ephemeral port and intercept the OS launcher. No browser, real
  // installation, model connection or participant database is involved.
  writeFileSync(
    join(root, "launch-fixture.mjs"),
    `
    import {Server} from "node:net"
    import child from "node:child_process"
    import {syncBuiltinESMExports} from "node:module"
    import {EventEmitter} from "node:events"
    import assert from "node:assert/strict"
    const listen=Server.prototype.listen
    let server
    const occupied = process.env.TEST_BUSY ? new Server() : null
    if (occupied) {
      await new Promise(resolve => occupied.listen(0,"127.0.0.1",resolve))
      occupied.unref()
    }
    Server.prototype.listen=function(port,host){
      assert.equal(port,5190)
      assert.equal(host,"127.0.0.1")
      server=this
      return listen.call(this,occupied?.address().port ?? 0,host)
    }
    child.spawn=(command,args,options)=>{
      const fake=new EventEmitter()
      fake.unref=()=>{}
      setImmediate(async()=>{
        assert.equal(server.listening,true)
        const url="http://127.0.0.1:"+server.address().port+"/?setup=ai"
        assert.deepEqual(args,[url])
        assert.equal(options.shell,false)
        assert.equal((await fetch(url)).status,200)
        console.log("Verified local launch")
        if(process.env.TEST_FALLBACK) fake.emit("error",new Error("PRIVATE details"))
        server.close()
      })
      return fake
    }
    syncBuiltinESMExports()
  `,
  )
  const blocked = (reason, busy = "") => {
    const result = spawnSync(process.execPath, ["--import", "./launch-fixture.mjs", "listener.mjs", "--open"], {
      cwd: root, encoding: "utf8", windowsHide: true, timeout: 10000,
      env: { ...process.env, TEST_BUSY: busy },
    })
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stderr, reason)
    assert.doesNotMatch(result.stdout + result.stderr, /Verified local launch|PRIVATE|http:\/\//)
    assert.equal(existsSync(join(root, "listener.sqlite")), false)
  }
  blocked(/Port 5190 is already in use/, "1")
  const campaign = join(root, "dist", "campaigns.json")
  const changed = JSON.parse(readFileSync(campaign, "utf8"))
  changed.windows[399].host = "PRIVATE mismatch"
  writeFileSync(campaign, JSON.stringify(changed))
  blocked(/campaign manifest/)
  writeFileSync(campaign, files["Listener/dist/campaigns.json"])
  const asset = Object.keys(files).find(name => /^Listener\/dist\/assets\/index-.*\.js$/.test(name))
  writeFileSync(join(dir, asset), "")
  blocked(/AI setup page/)
  const damaged = Buffer.from(files[asset])
  damaged[damaged.length - 1] ^= 1
  writeFileSync(join(dir, asset), damaged)
  blocked(/packaged AI setup page.*Keep your original folder and database/)
  writeFileSync(join(dir, asset), files[asset])
  const worker = Object.keys(files).find(name => /^Listener\/dist\/assets\/radio\.worker-.*\.js$/.test(name))
  writeFileSync(join(dir, worker), files[worker].subarray(0, 32))
  blocked(/packaged research workers/)
  writeFileSync(join(dir, worker), files[worker])
  const page = "Listener/dist/index.html"
  writeFileSync(join(dir, page), Buffer.from(files[page]).toString() + "<!-- PRIVATE -->")
  blocked(/packaged AI setup page/)
  writeFileSync(join(dir, page), files[page])
  for (const fallback of ["", "1"]) {
    const win = process.platform === "win32"
    const result = spawnSync(
      win ? process.env.ComSpec : process.execPath,
      win ? ["/d", "/c", "Start-Listener.cmd"] : ["listener.mjs", "--open"],
      {
        cwd: root,
        encoding: "utf8",
        windowsHide: true,
        timeout: 15000,
        env: {
          ...process.env,
          NODE_OPTIONS: "--import=./launch-fixture.mjs",
          TEST_FALLBACK: fallback,
        },
      },
    )
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /Verified local launch/)
    assert.equal(result.stderr.includes("manually"), Boolean(fallback))
    assert.doesNotMatch(
      result.stdout + result.stderr,
      /PRIVATE|authorize\?|code_challenge|Bearer/,
    )
  }
})
import { manifest, verifyCampaigns, identity } from "./campaigns.mjs"

test("release manifest binds every input to a stable campaign and frozen measurements", async () => {
  const published = JSON.parse(readFileSync("dist/campaigns.json", "utf8"))
  assert.deepEqual(published, manifest())
  assert.equal(new Set(published.windows.map((w) => w.key)).size, 400)
  const raw = references.map(({ release, ...r }) => {
    assert.deepEqual(release, identity(r.id))
    return structuredClone(r)
  })
  await verifyCampaigns(raw)
  assert.throws(() => identity(400))
  await assert.rejects(verifyCampaigns(raw.slice(1)), /Incomplete/)
  raw[262].measurement.hits++
  await assert.rejects(verifyCampaigns(raw), /changed: cadence-v1/)
  raw[2].host = "51 Peg"
  await assert.rejects(verifyCampaigns(raw), /metadata/)
})
const firstRepeat = { firstRepeatId: 262, probe: "FirstCheck", verify: true }
async function campaignClaims(client) {
  for (const invalid of [
    { id: 262 }, { next: true }, { host: "51 Peg" }, { verify: false },
    { firstRepeatId: 399 }, { firstRepeatId: "262" },
  ]) assert.ok((await client("claim", { ...firstRepeat, ...invalid })).error)
  const probe = "Scoped"
  assert.match(
    (await client("claim", { id: 399, probe, expectedPlayer: "Former" })).error,
    /Pilot changed/,
  )
  assert.ok((await client("claim", { id: 399, probe, verify: true })).error)
  assert.ok(
    (await client("claim", { next: true, probe, campaign: "future" })).error,
  )
  assert.ok(
    (await client("claim", { id: 12, probe, campaign: "cadence-v1" })).error,
  )
  assert.equal(
    (
      await client("claim", {
        next: true,
        probe,
        campaign: "hip35136-v1",
        verify: true,
      })
    ).id,
    null,
  )
  const { id } = await client("claim", {
    next: true,
    probe,
    campaign: "cadence-v1",
  })
  assert.equal(id, 265)
  await client("stop", { id })
}

test("conditional network reads isolate pilots, recheck session and lease expiry, and observe writes", async (t) => {
  let now = 50000
  t.mock.method(Date, "now", () => now)
  const secret = "a".repeat(48)
  const data = {
    pilots: [{ name: "Pilot", team: "BLUE", hash: "private-password" }],
    sessions: [
      {
        player: "Pilot",
        token: createHash("sha256").update(secret).digest("hex"),
        expires: now + 100,
      },
    ],
    runs: [],
    reviews: [],
    limits: [],
    active: [
      { id: 2, player: "Pilot", expires: now + 200 },
      { id: 3, player: "Other", expires: now + 300 },
    ],
  }
  let version = "1",
    reads = 0,
    transfers = 0,
    expireMidRead = false
  const cache = {}
  const store = {
    async getWithMetadata(_, options) {
      reads++
      assert.equal(options.consistency, "strong")
      if (expireMidRead) {
        now += 100
        expireMidRead = false
      }
      if (options.etag === version) return { data: null, etag: version }
      transfers++
      return { data: structuredClone(data), etag: version }
    },
  }
  const poll = (tag = "", cookie = secret) =>
    shared(
      store,
      new Request("https://listener.test/api/state", {
        headers: { "If-None-Match": tag, cookie: "__Host-listener=" + cookie },
      }),
      "state",
      references,
      "127.0.0.1",
      cache,
    )
  const first = await poll()
  const tag = first.headers.get("etag")
  assert.equal((await first.json()).team, "BLUE")
  assert.equal((await poll(tag)).status, 304)
  const guest = await poll(tag, "")
  const anonymous = guest.headers.get("etag")
  assert.notEqual(anonymous, tag)
  assert.equal((await guest.json()).player, "")
  assert.equal(reads, 3)
  assert.equal(transfers, 1)
  assert.doesNotMatch(JSON.stringify(cache), /private-password/)
  now += 100
  assert.equal((await (await poll(tag)).json()).player, "")
  expireMidRead = true
  const prior = cache.view
  const expired = await poll(anonymous)
  assert.deepEqual(
    (await expired.json()).active.map((r) => r.id),
    [3],
  )
  assert.equal(prior.active.length, 2)
  assert.equal(cache.view.active.length, 1)
  assert.equal(transfers, 1)
  assert.equal(reads, 5)
  const partial = expired.headers.get("etag")
  assert.notEqual(partial, anonymous)
  assert.equal((await poll(partial)).status, 304)
  now += 100
  const empty = await poll(partial)
  assert.equal((await empty.json()).active.length, 0)
  assert.equal(transfers, 1)
  const last = empty.headers.get("etag")
  assert.notEqual(last, partial)
  assert.equal((await poll(last)).status, 304)
  version = "2"
  data.runs.push({ id: 2, player: "Pilot", points: 10 })
  const updated = await poll(last)
  assert.equal((await updated.json()).leaderboard[0].points, 10)
  assert.equal(transfers, 2)
  assert.equal((await poll(updated.headers.get("etag"))).status, 304)
})

test("CPU watch receives only new measurements after an idle shared-network poll", async (t) => {
  const { work } = await import("./worker.mjs")
  const { syncBuiltinESMExports } = await import("node:module")
  const timers = (await import("node:timers/promises")).default
  const dir = mkdtempSync(join(tmpdir(), "listener-delta-"))
  const sessionFile = join(dir, "pilot.session")
  const origin = "https://listener.test"
  const player = "Waiting"
  const token = "a".repeat(48)
  writeFileSync(sessionFile, JSON.stringify({ origin, player, cookie: "__Host-listener=" + token }))
  const row = (id) => ({
    id, player: "Original", probe: "First", points: 10, at: id,
    result: references[id].measurement,
  })
  const data = {
    pilots: [{ name: player }, { name: "Original" }],
    sessions: [{ player, token: createHash("sha256").update(token).digest("hex"), expires: Date.now() + 600000 }],
    runs: references.filter(({ id }) => ![256, 257, 258, 288].includes(id)).map(({ id }) => row(id)),
    active: [256, 257, 258].map((id) => ({ player, id, probe: "Busy", expires: Date.now() + 60000 })),
    reviews: [], limits: [],
  }
  let version = 1, waits = 0
  const store = {
    async getWithMetadata() { return { data: structuredClone(data), etag: String(version) } },
    async setJSON(_, next) {
      Object.assign(data, next)
      version++
      return { modified: true }
    },
  }
  const timer = t.mock.method(timers, "setTimeout", async (ms) => {
    assert.equal(ms, 60000)
    assert.ok(++waits <= 3)
    if (waits === 2) {
      data.reviews.push({ id: 2, player: "Original", followup: "Instrument check" })
      version++
    }
    if (waits === 3) {
      data.active = []
      data.runs.push(row(288))
      version++
    }
  })
  syncBuiltinESMExports()
  t.after(() => {
    timer.mock.restore()
    syncBuiltinESMExports()
    rmSync(dir, { recursive: true, force: true })
  })
  const transfers = []
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const action = new URL(url).pathname.slice(5)
    if (action === "cadence/288") return new Response(readFileSync("dist/api/cadence/288"))
    assert.ok(["state", "claim", "submit"].includes(action))
    const res = await shared(store, new Request(url, options), action, references, "127.0.0.1")
    if (action === "state") {
      assert.equal(options.headers["X-Listener-View"], "worker")
      assert.match(res.headers.get("vary"), /X-Listener-View/)
      if (res.status === 200) assert.equal("reviews" in await res.clone().json(), false)
      transfers.push(res.status === 304 ? "unchanged" : (await res.clone().json()).runs.length)
    }
    return res
  })
  assert.equal(await work({
    origin, sessionFile, continuous: true, minutes: 5, slots: 3, limit: 1,
    newFlagsOnly: true, firstRepeatOnly: true, verify: true, log: () => {},
  }), 1)
  assert.deepEqual(transfers, [396, 0, "unchanged", 1])
  assert.equal(data.runs.at(-1).id, 288)
  assert.equal(data.runs.at(-1).points, 25)
  assert.equal(data.active.length, 0)
})

test("staggered lease expiry keeps history cursors and reuses one confirmed store body across 5,000 sessions", async (t) => {
  let now = 100000
  t.mock.method(Date, "now", () => now)
  const leases = 50
  const pilots = Array.from({ length: 5000 }, (_, i) => ({ name: "Pilot" + i }))
  const data = {
    pilots,
    sessions: pilots.map(({ name }, i) => ({
      player: name,
      token: createHash("sha256")
        .update(i.toString(16).padStart(48, "0"))
        .digest("hex"),
      expires: now + 60000,
    })),
    runs: references.slice(leases).map(({ id, measurement }) => ({
      id,
      player: pilots[id].name,
      points: 10,
      result: measurement,
    })),
    active: pilots
      .slice(0, leases)
      .map(({ name }, id) => ({ player: name, id, expires: now + id + 1 })),
    reviews: [],
  }
  let checks = 0,
    transfers = 0
  const cache = {}
  const store = {
    async getWithMetadata(_, opts) {
      assert.equal(opts.consistency, "strong")
      checks++
      if (opts.etag === "stable") return { etag: "stable", data: null }
      transfers++
      return { etag: "stable", data: structuredClone(data) }
    },
  }
  const poll = (cursor, tag = "", view = cache) =>
    shared(
      store,
      new Request("https://listener.test/api/state", {
        headers: {
          cookie: "__Host-listener=" + (4999).toString(16).padStart(48, "0"),
          "X-Listener-Runs": cursor,
          "If-None-Match": tag,
        },
      }),
      "state",
      references,
      "127.0.0.1",
      view,
    )
  const initial = await (await poll("start")).json()
  assert.equal(initial.firstRepeatClaims, true)
  assert.equal(initial.runs.length, references.length - leases)
  assert.equal(initial.active.length, leases)
  let tag = (await poll(initial.cursor)).headers.get("etag")
  for (let i = 1; i <= leases; i++) {
    now++
    const response = await poll(initial.cursor, tag)
    assert.equal(response.status, 200)
    const next = await response.json()
    assert.equal(next.player, "Pilot4999")
    assert.equal(next.cursor, initial.cursor)
    assert.equal(next.base, initial.cursor)
    assert.deepEqual(next.runs, [])
    assert.deepEqual(next.active, data.active.slice(i))
    tag = response.headers.get("etag")
  }
  assert.equal((await poll(initial.cursor, tag)).status, 304)
  assert.equal(checks, leases + 3)
  assert.equal(transfers, 1)
  // A separate cold instance must agree with the progressively pruned view.
  assert.equal((await poll(initial.cursor, tag, {})).status, 304)
})

test("poll batches isolate sessions, cursors and deployment stores, and recover after read failures", async () => {
  const secret = "7".repeat(48)
  const data = {
    pilots: [{ name: "TestPilot", team: "Blue", hash: "do-not-serialize" }],
    sessions: [
      {
        player: "TestPilot",
        token: createHash("sha256").update(secret).digest("hex"),
        expires: Date.now() + 60000,
      },
    ],
    runs: [{ id: 0, player: "TestPilot", points: 10 }],
    active: [],
    reviews: [],
  }
  let reads = 0,
    fail = false
  const cache = {}
  const store = {
    async getWithMetadata(_, opts) {
      reads++
      assert.equal(opts.consistency, "strong")
      if (fail) throw Error("Unavailable")
      return {
        etag: "1",
        data: opts.etag === "1" ? null : structuredClone(data),
      }
    },
  }
  const poll = (headers = {}, snapshot = cache, source = store) =>
    shared(
      source,
      new Request("https://listener.test/api/state", { headers }),
      "state",
      references,
      "127.0.0.1",
      snapshot,
    )
  const auth = { cookie: "__Host-listener=" + secret }
  const [first, guest, other] = await Promise.all([
    poll(auth),
    poll({ "X-Listener-Runs": "start" }),
    poll(
      auth,
      {},
      {
        async getWithMetadata() {
          return {
            etag: "1",
            data: { ...data, pilots: [], sessions: [], runs: [] },
          }
        },
      },
    ),
  ])
  assert.equal(reads, 1)
  const text = await first.text()
  assert.equal(JSON.parse(text).team, "Blue")
  assert.doesNotMatch(text, /do-not-serialize|sessions|token/)
  const compact = await guest.json()
  assert.equal(compact.player, "")
  assert.equal(compact.leaderboard, undefined)
  assert.equal((await other.json()).runs.length, 0)
  assert.equal(guest.headers.get("etag"), null)
  const tag = (await poll({ "x-listener-runs": compact.cursor })).headers.get(
    "etag",
  )
  assert.ok(tag)
  const results = await Promise.all(
    Array.from({ length: 65 }, (_, i) =>
      poll({
        "if-none-match": tag,
        "x-listener-runs": i === 0 ? "start" : compact.cursor,
        ...(i === 1 ? auth : {}),
      }),
    ),
  )
  assert.equal(reads, 4)
  assert.equal(results[0].headers.get("etag"), null)
  assert.deepEqual((await results[0].json()).runs, data.runs)
  assert.equal((await results[1].json()).player, "TestPilot")
  assert.ok(results.slice(2).every((r) => r.status === 304))
  fail = true
  const failed = await Promise.allSettled([poll(), poll(auth)])
  assert.ok(failed.every((r) => r.status === "rejected"))
  assert.equal(reads, 5)
  fail = false
  assert.equal((await poll()).status, 200)
  assert.equal(reads, 6)
})
test("a later poll observes a new version while an older read is outstanding", async () => {
  const cache = {}
  const started = Promise.withResolvers(),
    release = Promise.withResolvers()
  let reads = 0
  const store = {
    async getWithMetadata() {
      const version = String(++reads)
      if (version === "1") {
        started.resolve()
        await release.promise
      }
      return {
        etag: version,
        data: {
          runs: [],
          pilots: [],
          sessions: [],
          reviews: [],
          active: [{ id: Number(version), expires: Date.now() + 60000 }],
        },
      }
    },
  }
  const poll = () =>
    shared(
      store,
      new Request("https://listener.test/api/state"),
      "state",
      references,
      "127.0.0.1",
      cache,
    )
  const early = poll()
  await started.promise
  try {
    assert.equal((await (await poll()).json()).active[0].id, 2)
  } finally {
    release.resolve()
  }
  assert.equal((await (await early).json()).active[0].id, 1)
  assert.equal(cache.view.version, "2")
})
test("review cursors reuse votes during launches and replace edits and deletions", async () => {
  const vote = { id: 0, player: "A", followup: "Instrument check" }
  const data = { pilots: [], sessions: [], reviews: [vote], active: [], runs: [] }
  const store = { getWithMetadata: async () => ({ etag: "1", data: structuredClone(data) }) }
  const poll = (cursor, reviews, tag = "") =>
    shared(store, new Request("https://listener.test/api/state", {
      headers: {
        "X-Listener-Runs": cursor,
        ...(reviews ? { "X-Listener-Reviews": reviews } : {}),
        "If-None-Match": tag,
      },
    }), "state", references, "127.0.0.1", {})
  const initial = await (await poll("start", "start")).json()
  const { cursor, reviewCursor } = initial
  assert.match(reviewCursor, /^[a-f0-9]{64}$/)
  assert.deepEqual(initial.reviews, [vote])
  const cached = await poll(cursor, reviewCursor)
  assert.equal((await cached.json()).reviews, null)
  const tag = cached.headers.get("etag")
  assert.equal((await poll(cursor, reviewCursor, tag)).status, 304)
  data.active.push({ id: 1, expires: Date.now() + 60000 })
  const launch = await (await poll(cursor, reviewCursor, tag)).json()
  assert.equal(launch.reviews, null)
  assert.deepEqual(launch.active, data.active)
  vote.followup = "Control pointing"
  const edited = await (await poll(cursor, reviewCursor)).json()
  assert.deepEqual(edited.reviews, [vote])
  const latest = (await poll(cursor, edited.reviewCursor)).headers.get("etag")
  assert.ok(latest)
  const stale = await poll(cursor, reviewCursor, latest)
  assert.equal(stale.headers.get("etag"), null)
  assert.deepEqual((await stale.json()).reviews, [vote])
  const legacy = await (await poll(cursor, undefined, latest)).json()
  assert.deepEqual(legacy.reviews, [vote])
  assert.equal(legacy.reviewCursor, undefined)
  data.reviews = []
  assert.deepEqual((await (await poll(cursor, edited.reviewCursor)).json()).reviews, [])
})

test("history cursors resume across cold starts and reset when a prior submission changes", async () => {
  const data = { pilots: [], sessions: [], reviews: [], active: [], runs: [] }
  let version = 0
  const store = {
    getWithMetadata: async () => ({
      etag: String(++version),
      data: structuredClone(data),
    }),
  }
  const poll = async (cursor, tag = "") =>
    shared(
      store,
      new Request("https://listener.test/api/state", {
        headers: { "X-Listener-Runs": cursor, "If-None-Match": tag },
      }),
      "state",
      references,
      "127.0.0.1",
      {},
    )
  data.runs.push({
    id: 0,
    player: "A",
    points: 10,
    result: references[0].measurement,
  })
  const first = await poll("start")
  const initial = await first.json()
  assert.equal(initial.base, null)
  assert.deepEqual(initial.runs, data.runs)
  assert.equal(initial.leaderboard, undefined)
  const tag = (await poll(initial.cursor)).headers.get("etag")
  assert.ok(tag)
  assert.equal((await poll(initial.cursor, "W/" + tag)).status, 304)
  data.active.push({ id: 1, player: "B", expires: Date.now() + 60000 })
  const busy = await (await poll(initial.cursor, tag)).json()
  assert.deepEqual(busy.runs, [])
  assert.equal(busy.active.length, 1)
  assert.equal(busy.cursor, initial.cursor)
  data.runs.push({
    id: 1,
    player: "B",
    points: 10,
    result: references[1].measurement,
  })
  data.active = []
  const next = await (await poll(initial.cursor)).json()
  assert.equal(next.base, initial.cursor)
  assert.deepEqual(next.runs, [data.runs[1]])
  assert.deepEqual(initial.runs.concat(next.runs), data.runs)
  data.runs[0].team = "NEW"
  const reset = await (await poll(next.cursor)).json()
  assert.equal(reset.base, null)
  assert.deepEqual(reset.runs, data.runs)
})
function localPilot(store) {
  let cookie = ""
  const host = "127.0.0.1:5190"
  return async (action, body) => {
    const req = Object.assign(
      Readable.from(body ? [JSON.stringify(body)] : []),
      {
        method: body ? "POST" : "GET",
        url: "/community/" + action,
        headers: {
          cookie,
          host,
          origin: "http://" + host,
          "content-type": "application/json",
        },
        socket: {
          localPort: 5190,
          localAddress: "127.0.0.1",
          remoteAddress: "127.0.0.1",
        },
      },
    )
    return community(
      req,
      {
        setHeader(name, value) {
          if (name === "Set-Cookie") cookie = value.split(";")[0]
        },
      },
      (data) => data,
      (url, options) =>
        shared(
          store,
          new Request(url, options),
          new URL(url).pathname.slice(5),
          references,
          "127.0.0.1",
        ),
    )
  }
}
test("coalesced writes isolate pilots, retry against new leases and never acknowledge lost commits", async () => {
  const cache = {}
  const cookie = (i) => String(i).repeat(48)
  const pilots = ["Aster", "Orion", "Vega"].map((name) => ({ name }))
  let state = {
    pilots,
    sessions: pilots.map(({ name }, i) => ({
      player: name,
      expires: Date.now() + 60000,
      token: createHash("sha256").update(cookie(i)).digest("hex"),
    })),
    runs: [],
    active: [],
    limits: [],
    reviews: [],
  }
  let writes = 0,
    version = 0,
    offline = false
  const store = {
    async getWithMetadata() {
      return { etag: String(version), data: structuredClone(state) }
    },
    async setJSON(key, data, opts) {
      assert.equal(opts.onlyIfMatch, String(version))
      if (offline) throw Error("store unavailable")
      writes++
      version++
      if (writes === 1) {
        state.active.push({
          id: 0,
          player: "Vega",
          probe: "Elsewhere",
          expires: Date.now() + 60000,
        })
        return { modified: false }
      }
      state = structuredClone(data)
      return { modified: true }
    },
  }
  async function call(i, action, body, view = cache) {
    const response = await shared(
      store,
      new Request("https://listener.test/api/" + action, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "__Host-listener=" + cookie(i),
        },
        body: JSON.stringify(body),
      }),
      action,
      references,
      "127.0.0.1",
      view,
    )
    assert.equal(response.headers.get("set-cookie"), null)
    const json = await response.json()
    assert.doesNotMatch(JSON.stringify(json), /cookie|sessions|token|password/)
    return json
  }
  const claim = { next: true, probe: "Test", campaign: "hip35136-v1" }
  const stale = await Promise.all([
    call(0, "claim", { ...claim, expectedPlayer: "Orion" }),
    call(1, "claim", { ...claim, expectedPlayer: "Aster" }),
  ])
  assert.ok(stale.every((r) => /Pilot changed/.test(r.error)))
  assert.equal(writes, 0)
  const pair = await Promise.all([
    call(0, "claim", claim),
    call(1, "claim", claim),
  ])
  assert.ok(pair.every((r) => Number.isSafeInteger(r.expires)))
  assert.deepEqual(
    pair.map(({ player, id }) => ({ player, id })),
    [
      { player: "Aster", id: 1 },
      { player: "Orion", id: 2 },
    ],
  )
  assert.equal(writes, 2)
  const run = {
    id: 1,
    result: references[1].measurement,
    probe: claim.probe,
    expires: pair[0].expires,
  }
  const replies = await Promise.all([
    call(1, "submit", run),
    call(0, "submit", { id: 1, result: {} }),
    call(0, "submit", run),
    call(0, "submit", run),
    call(1, "stop", { id: 2 }),
    call(2, "claim", { id: 2, probe: "Replacement" }),
    call(2, "stop", { id: 2, probe: "Test", expires: pair[1].expires }),
    call(2, "submit", {
      id: 2,
      probe: "Test",
      expires: pair[1].expires,
      result: references[2].measurement,
    }),
  ])
  assert.ok(replies[0].error && replies[1].error && replies[3].error)
  assert.equal(replies[2].points, 10)
  assert.equal(replies[5].id, 2)
  assert.match(replies[7].error, /replaced/)
  assert.equal(writes, 3)
  assert.equal(state.runs.length, 1)
  assert.equal(state.runs[0].player, "Aster")
  assert.deepEqual(
    state.active.map((r) => r.player),
    ["Vega", "Vega"],
  )
  await Promise.all([
    call(0, "claim", { id: 0, probe: "Busy" }),
    call(1, "stop", {}),
  ])
  assert.equal(writes, 3)
  offline = true
  const failed = await Promise.allSettled([
    call(0, "claim", claim),
    call(1, "claim", claim),
  ])
  assert.ok(
    failed.every(
      (r) =>
        r.status === "rejected" && r.reason.message === "store unavailable",
    ),
  )
  assert.equal(state.active.length, 2)
  offline = false
  const recovered = await Promise.all([
    call(0, "claim", claim),
    call(1, "claim", claim),
  ])
  assert.deepEqual(
    recovered.map((r) => r.id),
    [3, 4],
  )
  assert.equal(writes, 4)
  const { id, expires } = recovered[0]
  const stop = { id, expires, probe: claim.probe }
  assert.deepEqual(await call(0, "stop", { ...stop, expires: expires - 1 }, null), {})
  assert.equal(writes, 4)
  assert.ok(state.active.some(row => row.id === id))
  assert.deepEqual(await call(0, "stop", stop, null), {})
  assert.equal(writes, 5)
  assert.ok(!state.active.some(row => row.id === id))
  assert.deepEqual(await call(0, "stop", stop, null), {})
  assert.equal(writes, 5)
  // Newer flags, ties in reverse order, a self-check and another campaign.
  state.active = []
  state.runs = [[262, 3], [297, 2], [288, 2], [276, 1], [10, 1]].map(([id, at]) => ({
    id, at, result: references[id].measurement, player: id === 276 ? "Aster" : "Vega",
  }))
  const verify = { ...claim, campaign: "cadence-v1", verify: true }
  const wave = await Promise.all([0, 1].map(i => call(i, "claim", verify)))
  assert.deepEqual(wave.map(r => r.id), [288, 276])
  assert.equal((await call(0, "claim", verify)).id, 297)
  assert.equal((await call(1, "claim", verify)).id, 262)
})
test("guest bursts isolate cookies, retry first creation and enforce shared limits before issuing sessions", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1800000000000 })
  const cache = {}
  let data = null,
    attempts = 0
  const discarded = new Set()
  const store = {
    async getWithMetadata() {
      return data && { etag: String(attempts), data: structuredClone(data) }
    },
    async setJSON(_, next, options) {
      assert.deepEqual(
        options,
        data ? { onlyIfMatch: String(attempts) } : { onlyIfNew: true },
      )
      attempts++
      if (attempts === 1) {
        for (const s of next.sessions) discarded.add(s.token)
        data = {
          pilots: [{ name: "Existing" }],
          sessions: [],
          limits: [],
          runs: [],
          active: [],
          reviews: [],
        }
        return { modified: false }
      }
      data = structuredClone(next)
      return { modified: true }
    },
  }
  const call = async (ip, cookie = "", action = "pilot") => {
    const res = await shared(
      store,
      new Request("https://listener.test/api/" + action, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify(
          action === "claim" ? { next: true, probe: "Pulse" } : {},
        ),
      }),
      action,
      references,
      ip,
      cache,
    )
    return {
      status: res.status,
      cookie: res.headers.get("set-cookie"),
      body: await res.json(),
    }
  }
  const first = await Promise.all(
    Array.from({ length: 32 }, () => call("group-a")),
  )
  assert.equal(attempts, 2)
  assert.equal(data.pilots[0].name, "Existing")
  assert.equal(new Set(first.map((r) => r.body.player)).size, 32)
  assert.equal(new Set(first.map((r) => r.cookie)).size, 32)
  for (const { body, cookie, status } of first) {
    assert.equal(status, 200)
    assert.deepEqual(Object.keys(body), ["player"])
    assert.match(
      cookie,
      /^__Host-listener=[0-9a-f]{48}; HttpOnly; SameSite=Strict; Secure; Path=\//,
    )
    const token = createHash("sha256")
      .update(cookie.split(";")[0].split("=")[1])
      .digest("hex")
    assert.equal(discarded.has(token), false)
    assert.equal(
      data.sessions.find((s) => s.token === token)?.player,
      body.player,
    )
  }
  const second = await Promise.all([
    ...Array.from({ length: 10 }, () => call("group-a")),
    call("group-b"),
    call("group-a", first[0].cookie.split(";")[0], "claim"),
  ])
  assert.equal(attempts, 3)
  assert.deepEqual(
    second.map((r) => r.status),
    [...Array(8).fill(200), 400, 400, 200, 200],
  )
  assert.equal(second[8].cookie, null)
  assert.equal(second[9].cookie, null)
  assert.equal(second[11].cookie, null)
  assert.equal(second[11].body.player, first[0].body.player)
  assert.equal(data.sessions.length, 41)
  assert.equal(data.limits[0].count, 40)
  assert.equal(data.active.length, 1)
  while (data.pilots.length < 4999)
    data.pilots.push({ name: "Test" + data.pilots.length })
  const last = await Promise.all([call("group-b"), call("group-b")])
  assert.deepEqual(
    last.map((r) => r.status),
    [200, 503],
  )
  assert.equal(last[1].cookie, null)
  assert.equal(data.pilots.length, 5000)
  assert.equal(data.sessions.length, 42)
  assert.equal(attempts, 4)
  const full = await Promise.all([call("group-c"), call("group-c")])
  assert.ok(full.every((r) => r.status === 503 && !r.cookie))
  assert.equal(attempts, 4)
})
test("capacity reuses only abandoned empty guests and rechecks contributions after a write conflict", async () => {
  const name = i => "Pilot-" + i.toString(16).padStart(10, "0")
  const expires = Date.now() + 60000
  let data = {
    pilots: Array.from({ length: 5000 }, (_, i) => ({ name: i < 10 ? name(i) : "Member" + i })),
    sessions: [
      { player: name(0), token: "live", expires },
      { player: name(7), token: "expired", expires: 1 },
    ],
    active: [{ id: 1, player: name(1), expires }],
    runs: [{ id: 2, player: name(2), points: 10 }],
    reviews: [{ id: 3, player: name(3), followup: "Repeat observation" }],
    limits: [],
  }
  data.pilots[4].team = "KEEP"
  data.pilots[5].hash = "registered"
  data.pilots[6].futureMetadata = true
  let version = 0
  const store = {
    async getWithMetadata() {
      return { etag: "v" + version, data: structuredClone(data) }
    },
    async setJSON(_, next, options) {
      assert.equal(options.onlyIfMatch, "v" + version++)
      assert.equal(next.pilots.length, 5000)
      if (version === 1) {
        data.runs.push({ id: 7, player: name(7), points: 10 })
        return { modified: false }
      }
      data = structuredClone(next)
      return { modified: true }
    },
  }
  const join = cache => shared(store, new Request("https://listener.test/api/pilot", {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}",
  }), "pilot", references, "127.0.0.1", cache)
  const original = structuredClone(data)
  const first = await join()
  assert.equal(first.status, 200)
  assert.equal(version, 2)
  assert.ok(data.pilots.some(p => p.name === name(9)))
  const cache = {}
  const burst = await Promise.all([join(cache), join(cache)])
  assert.deepEqual(burst.map(r => r.status), [200, 503])
  assert.equal(burst[1].headers.get("set-cookie"), null)
  assert.equal(version, 3)
  assert.deepEqual(data.pilots.slice(0, 8), original.pilots.slice(0, 8))
  assert.ok(!data.pilots.some(p => p.name === name(8) || p.name === name(9)))
  assert.deepEqual(data.runs, [...original.runs, { id: 7, player: name(7), points: 10 }])
  assert.deepEqual(data.active, original.active)
  assert.deepEqual(data.reviews, original.reviews)
  assert.equal(data.sessions.length, 3)
  assert.equal((await join()).status, 503)
  assert.equal(version, 3)
})
test("full network does not issue an uncommitted guest cookie", async () => {
  const store = {
    async getWithMetadata() {
      return {
        etag: "full",
        data: {
          pilots: Array.from({ length: 5000 }, (_, i) => ({
            name: "bench" + i,
          })),
          sessions: [],
          runs: [],
          limits: [],
          reviews: [],
          active: [],
        },
      }
    },
  }
  const response = await shared(
    store,
    new Request("https://listener.test/api/pilot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
    "pilot",
    references,
    "127.0.0.1",
  )
  assert.equal(response.status, 503)
  assert.equal(response.headers.get("set-cookie"), null)
})
test("atomic shared store retries collisions and never returns pilot credentials", async () => {
  let state = null,
    version = 0
  const store = {
    async getWithMetadata() {
      return state
        ? { etag: String(version), data: structuredClone(state) }
        : null
    },
    async setJSON(key, data, opts) {
      if (state ? opts.onlyIfMatch !== String(version) : !opts.onlyIfNew)
        return { modified: false }
      state = structuredClone(data)
      version++
      return { modified: true }
    },
  }
  function client() {
    let cookie = ""
    return async (action, data) => {
      const request = new Request("https://listener.test/api/" + action, {
        method: data ? "POST" : "GET",
        body: JSON.stringify(data),
        headers: {
          "Content-Type": "application/json",
          cookie,
          origin: "https://listener.test",
        },
      })
      const res = await shared(store, request, action, references, "127.0.0.1")
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie
      return res.json()
    }
  }
  const a = client(),
    b = client()
  await a("account", {
    name: "Observer",
    register: true,
    password: "test-only-secret",
  })
  await b("pilot", {})
  const claim = (c) => c("claim", { id: 262, probe: "Glider" })
  const pair = await Promise.all([claim(a), claim(b)])
  assert.equal(pair.filter((r) => r.id === 262).length, 1)
  const winner = pair[0].error ? b : a,
    other = pair[0].error ? a : b
  assert.ok((await winner("submit", { id: 262, result: {} })).error)
  const record = { id: 262, result: references[262].measurement }
  assert.equal((await winner("submit", record)).points, 10)
  await campaignClaims(other)
  const challenger = localPilot(store)
  await challenger("pilot", {})
  const racers = [other, challenger]
  const race = await Promise.all(racers.map((c) => c("claim", firstRepeat)))
  assert.equal(race.filter((r) => r.id === 262).length, 1)
  assert.equal(race.filter((r) => r.error).length, 1)
  await racers[race.findIndex((r) => r.id === 262)]("stop", { id: 262 })
  assert.equal((await challenger("claim", firstRepeat)).id, 262)
  await challenger("stop", { id: 262 })
  assert.equal(
    (await other("claim", { probe: "Probe", next: true, verify: true })).id,
    262,
  )
  assert.equal((await other("submit", record)).points, 25)
  assert.match((await challenger("claim", firstRepeat)).error, /First repeat/)
  const data = await b("state")
  const beforeIdle = version
  assert.equal(
    (await b("claim", { probe: "No work", next: true, verify: true })).id,
    null,
  )
  assert.equal(version, beforeIdle)
  assert.equal(data.active.length, 0)
  assert.doesNotMatch(JSON.stringify(data), /password|hash|token|salt|secret/)
  assert.equal((await a("evidence/262")).submissions.length, 2)
  const bytes = Uint8Array.from(readFileSync("dist/api/cadence/262")).buffer
  assert.equal(
    (await replay(await a("evidence/262"), bytes)).method,
    "cadence-1",
  )
  const jobs = await Promise.all(
    [1, 2, 3].map(() => a("claim", { probe: "V", host: "51 Peg" })),
  )
  assert.equal(new Set(jobs.map((r) => r.id)).size, 3)
  assert.ok((await a("claim", { probe: "V", host: "51 Peg" })).error)
  const relay = localPilot(store)
  const { player } = await relay("pilot", {})
  assert.match(player, /^Pilot-/)
  assert.equal((await relay("state")).player, player)
  assert.equal((await relay("state")).firstRepeatClaims, true)
  const calls = []
  const interrupted = async (action, body) => {
    calls.push(action)
    const reply = await relay(action, body)
    if (action !== "state") throw new TypeError("Lost relay response")
    return reply
  }
  const recovered = await claimWindow(interrupted, player, "Relay", {
    host: "51 Peg",
    campaign: "cadence-v1",
    next: true,
    verify: true,
  })
  assert.equal(recovered.id, 262)
  assert.equal(
    await submitMeasurement(interrupted, recovered, record.result),
    25,
  )
  assert.deepEqual(calls, ["claim", "state", "submit", "state"])
  assert.equal((await relay("evidence/262")).submissions.length, 3)
  const relayed = await relay("claim", { id: 0, probe: "Relay" })
  assert.equal(relayed.id, 0)
  const guard = { id: 0, probe: "Relay", expires: relayed.expires }
  const stale = { ...guard, expires: guard.expires - 1 }
  await relay("stop", stale)
  assert.match(
    (await relay("submit", { ...stale, result: references[0].measurement }))
      .error,
    /replaced/,
  )
  assert.equal(
    (await relay("submit", { ...guard, result: references[0].measurement }))
      .points,
    10,
  )
  assert.equal(
    (await a("state")).leaderboard.find((row) => row.player === player).points,
    35,
  )
  await relay("logout", {})
  assert.match(
    (
      await relay("claim", {
        id: 399,
        probe: "Scout",
        expectedPlayer: "Former",
      })
    ).error,
    /Pilot changed/,
  )
  assert.equal((await relay("state")).player, "")
  const order = []
  for (let i = 0; i < 3; i++)
    order.push((await b("claim", { next: true, probe: "Fleet" })).id)
  assert.deepEqual(order, [265, 274, 283])
})
test("Postgres beta preserves identities, exclusive leases, expiry and verification", async (t) => {
  const db = new PGlite()
  await db.exec(
    "CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;",
  )
  t.after(() => db.close())
  await db.exec(readFileSync("postgres.sql", "utf8"))
  assert.equal(
    (
      await db.query(
        "SELECT COUNT(*)::int n FROM pg_tables WHERE schemaname='listener' AND rowsecurity",
      )
    ).rows[0].n,
    7,
  )
  await db.exec("SET ROLE anon")
  await assert.rejects(
    db.query("SELECT * FROM listener.pilots"),
    /permission denied/,
  )
  await db.exec("RESET ROLE")
  const rows = (
    await db.query("SELECT id,host FROM listener.windows ORDER BY id")
  ).rows
  assert.deepEqual(
    rows,
    references.map(({ id, host }) => ({ id, host })),
  )
  const origin = "https://listener.test"
  function client() {
    let cookie = ""
    return async (action, data) => {
      const request = new Request(origin + "/api/" + action, {
        method: data ? "POST" : "GET",
        body: JSON.stringify(data),
        headers: { "Content-Type": "application/json", cookie, origin },
      })
      const reply = await respond(db, request, action, references, "127.0.0.1")
      cookie = reply.headers.get("set-cookie")?.split(";")[0] || cookie
      return reply.json()
    }
  }
  const a = client(),
    b = client()
  const credential = { name: "Alpha", password: "only-for-test" }
  assert.equal(
    (await a("account", { ...credential, register: true })).player,
    "Alpha",
  )
  await a("logout", {})
  assert.match(
    (await a("claim", { id: 399, probe: "Scout", expectedPlayer: "Alpha" }))
      .error,
    /Pilot changed/,
  )
  assert.equal((await a("state")).player, "")
  assert.ok(
    (await a("account", { ...credential, password: "incorrect-test" })).error,
  )
  assert.equal((await a("account", credential)).player, "Alpha")
  await a("team", { team: "team1" })
  const job = { probe: "test", id: 262 }
  const reservation = await a("claim", job)
  assert.equal(reservation.id, 262)
  const oldLease = { ...job, expires: reservation.expires - 1 }
  await a("stop", oldLease)
  assert.match(
    (await a("submit", { ...oldLease, result: references[262].measurement }))
      .error,
    /replaced/,
  )
  assert.ok((await b("claim", job)).error)
  assert.equal((await a("claim", { probe: "test", host: "51 Peg" })).id, 256)
  await a("stop", { id: 256 })
  assert.ok((await a("submit", { id: 262, result: {} })).error)
  const record = { id: 262, result: references[262].measurement }
  assert.equal(
    (await a("submit", { ...record, ...job, expires: reservation.expires }))
      .points,
    10,
  )
  assert.ok((await a("claim", job)).error)
  await campaignClaims(b)
  const third = client()
  await third("pilot", {})
  assert.equal((await b("claim", firstRepeat)).id, 262)
  assert.match((await third("claim", firstRepeat)).error, /First repeat/)
  await b("stop", { id: 262 })
  assert.equal(
    (await b("claim", { probe: "test", verify: true, next: true })).id,
    262,
  )
  assert.equal((await b("submit", record)).points, 25)
  assert.match((await third("claim", firstRepeat)).error, /First repeat/)
  const state = await a("state")
  assert.equal(state.team, "TEAM1")
  assert.equal(state.firstRepeatClaims, true)
  assert.equal(state.runs[0].team, "TEAM1")
  assert.equal(state.leaderboard[0].points, 25)
  assert.equal((await b("evidence/262")).submissions.length, 2)
  assert.equal((await a("claim", { probe: "test", next: true })).id, 0)
  assert.equal((await a("claim", { probe: "test", next: true })).id, 265)
  assert.equal((await a("claim", { probe: "test", next: true })).id, 274)
  await db.query("UPDATE listener.reservations SET expires=0")
  assert.ok(
    (await a("submit", { id: 0, result: references[0].measurement })).error,
  )
  assert.equal((await b("claim", { probe: "test", next: true })).id, 0)
  assert.equal(
    (await b("submit", { id: 0, result: references[0].measurement })).points,
    10,
  )
})
