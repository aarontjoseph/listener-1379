import { execFileSync } from "node:child_process"
import { copyFileSync, lstatSync, readFileSync, writeFileSync } from "node:fs"
import { manifest } from "./campaigns.mjs"

// Explicit allowlist. Never package the checkout, database, credentials or local progress log.
const files = `
LICENSE README.md PLAN.md DECISIONS.md CONTRIBUTING.md
netlify.toml netlify/functions/network.mjs postgres.sql shared.mjs schedule.mjs
hosted.mjs prepare-beta.mjs beta.test.mjs browser.test.mjs benchmark-shared.mjs benchmark-writes.mjs community.mjs workspace.ts
.github/ISSUE_TEMPLATE/research-method.yml .github/pull_request_template.md
Dockerfile .dockerignore .gitignore .gitattributes package.json package-lock.json tsconfig.json vite.config.mjs
bundle.mjs portable.mjs listener.mjs local-schema.mjs backup.mjs power.mjs benchmark.mjs benchmark-fleet.mjs fleet-report.mjs server.mjs worker.mjs test.mjs chatgpt.mjs data.mjs import-radio.mjs
science.mjs science.d.mts cadence.mjs cadence.d.mts campaigns.mjs campaigns.d.mts fleet-summary.mjs fleet-summary.d.mts
calibration.mjs calibration.d.mts calibration.worker.ts CalibrationPanel.tsx calibrate-radio.mjs interval.mjs timing-cluster.mjs cluster-hashes.json
interference.mjs interference.d.mts InterferencePanel.tsx audit-cadence.mjs
build-diagnostics.mjs radio-diagnostics.json RadioChecks.tsx radio-review.ts compare-grid.py grid-comparison.json
detector-check.mjs detector-trial.mjs channel-check.mjs channel-check.d.mts
cases.mjs cases.d.mts case-history.json .github/ISSUE_TEMPLATE/measurement-review.yml
replay.mjs replay.d.mts verify-evidence.mjs registry.mjs registry.d.mts verify-registry.mjs radio-audit.mjs radio-cluster.mjs radio-fingerprints.json compute.mjs crosscheck.mjs window-hashes.json
index.html public/listener.svg public/privacy.html allocation.ts AllocationPanel.tsx OllamaModels.tsx art.ts map.ts
probe.ts radio.worker.ts routes.ts standings.ts submission.ts DriftPlot.tsx expedition.tsx Fleet.tsx main.tsx survey.tsx planet-plan.ts
expedition.css style.css survey.css
stars.json planets.json cadences.json radio-stars.json hipparcos.xml
dimming.ts Eclipse.tsx import-tess.mjs tess-410153553.json tess-261136679.json
tess-410153553-s27.json tess-410153553-s28.json tess-261136679-s27.json tess-261136679-s28.json
Laboratory.tsx methods.ts afterglow.mjs afterglow.d.mts atmosphere.mjs atmosphere.d.mts wasp39.json METHODS.md pulse-gpu.mjs pulse-gpu.d.mts lighthouse.mjs lighthouse.d.mts
`
  .trim()
  .split(/\s+/)
for (const name of files) {
  if (!/^[\w.][\w./-]*$/.test(name) || name.includes(".."))
    throw Error("Expected a literal relative release path.")
}
const context = [
  "# Generated from the release allowlist by node bundle.mjs --dockerignore",
  "**",
  ...files.map((name) => "!" + name).sort(),
  "",
].join("\n")
if (process.argv[2] === "--dockerignore") {
  writeFileSync(".dockerignore", context)
  process.exit(0)
}
if (readFileSync(".dockerignore", "utf8").replaceAll("\r\n", "\n") !== context)
  throw Error(
    "Build context differs from the release. Run node bundle.mjs --dockerignore.",
  )
await import("./build-diagnostics.mjs")
for (const name of files) {
  if (!lstatSync(name).isFile()) throw Error("Invalid source file " + name)
  if (name.startsWith("public/")) copyFileSync(name, "dist/" + name.slice(7))
}
execFileSync("tar", ["-czf", "dist/listener-source.tar.gz", ...files])
writeFileSync("dist/campaigns.json", JSON.stringify(manifest()))
await import("./portable.mjs")
