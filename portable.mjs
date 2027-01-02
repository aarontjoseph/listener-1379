import { readFileSync, writeFileSync, lstatSync, readdirSync } from "node:fs"
import { createHash } from "node:crypto"
import { zipSync } from "fflate"

const entries = {}
function add(file, name = file) {
  if (!lstatSync(file).isFile() || name.includes("..") || name.includes("\\"))
    throw Error("Invalid archive file")
  entries["Listener/" + name] = readFileSync(file)
}
for (const file of `
listener.mjs server.mjs schedule.mjs local-schema.mjs backup.mjs campaigns.mjs cadence.mjs power.mjs science.mjs community.mjs chatgpt.mjs allocation.ts
worker.mjs standings.ts compute.mjs replay.mjs crosscheck.mjs verify-evidence.mjs registry.mjs verify-registry.mjs radio-audit.mjs radio-cluster.mjs radio-fingerprints.json benchmark-fleet.mjs fleet-report.mjs
timing-cluster.mjs cluster-hashes.json methods.ts afterglow.mjs atmosphere.mjs wasp39.json lighthouse.mjs data.mjs calibration.mjs calibrate-radio.mjs interval.mjs
detector-check.mjs detector-trial.mjs channel-check.mjs fleet-summary.mjs CONTRIBUTING.md
window-hashes.json cadences.json radio-stars.json cases.mjs radio-diagnostics.json radio-review.ts grid-comparison.json audit-cadence.mjs interference.mjs LICENSE README.md METHODS.md
dist/listener-source.tar.gz dist/campaigns.json dist/index.html dist/listener.svg dist/privacy.html
node_modules/jose/package.json node_modules/jose/LICENSE.md
`
  .trim()
  .split(/\s+/))
  add(file)
for (const dep of [
  "react",
  "react-dom",
  "scheduler",
  "lucide-react",
  "three",
  "@fontsource/space-grotesk",
  "@fontsource/ibm-plex-mono",
])
  add(
    "node_modules/" + dep + "/LICENSE",
    "licenses/" + dep.replace("/", "-") + ".txt",
  )
for (const name of readdirSync("dist/assets")) {
  if (
    !/^(?:index|calibration\.worker|radio\.worker|three\.webgpu|tess-\d+(?:-s\d+)?|(?:ibm-plex-mono|space-grotesk)-latin-\d+-normal)-[\w-]+\.(?:js|css|woff2?)$/.test(
      name,
    )
  )
    throw Error("Unexpected frontend artifact: " + name)
  add("dist/assets/" + name)
}
// Pin the page, styles, split bundles and workers to this build. Only
// include known frontend artifacts, never files from a user's extraction.
const assets = Object.entries(entries)
  .filter(([name]) => /^Listener\/dist\/(?:index\.html|assets\/[^/]+\.(?:js|css))$/.test(name))
  .map(([name, bytes]) => [
    name.slice("Listener/".length), bytes.length,
    createHash("sha256").update(bytes).digest("hex"),
  ])
const launcher = entries["Listener/listener.mjs"].toString()
const marker = "/* portable assets */ []"
if (!launcher.includes(marker) || !assets.some(([path]) => path.includes("radio.worker-")))
  throw Error("Incomplete portable frontend")
entries["Listener/listener.mjs"] = Buffer.from(launcher.replace(marker, () => JSON.stringify(assets)))
for (const name of readdirSync("node_modules/jose/dist/webapi", {
  recursive: true,
})) {
  const path = name.replaceAll("\\", "/")
  if (/^[\w/-]+\.js$/.test(path)) add("node_modules/jose/dist/webapi/" + path)
}
entries["Listener/Start-Listener.cmd"] = Buffer.from(
  [
    "@echo off",
    "setlocal DisableDelayedExpansion",
    "title Listener 1379",
    'if not exist "%~dp0listener.mjs" (',
    "  echo Extract the entire Listener ZIP before starting.",
    "  pause",
    "  exit /b 1",
    ")",
    "where.exe node.exe >nul 2>&1",
    "if errorlevel 1 (",
    "  echo Install Node.js 24 or newer from https://nodejs.org/ and try again.",
    "  pause",
    "  exit /b 1",
    ")",
    'node.exe "%~dp0listener.mjs" --open',
    "if errorlevel 1 pause",
    "",
  ].join("\r\n"),
)
entries["Listener/START-HERE.txt"] = Buffer.from(`Listener 1379
Extract the entire ZIP into a private writable folder. Use Node.js 24.
If the packaged page or research worker check fails, extract a fresh ZIP
into a new folder. Keep the old folder and its private database intact.
On Windows, double-click Start-Listener.cmd to open AI setup.
Keep the terminal open while using Listener. Press Ctrl+C to stop.
On other systems or to start from a terminal in the Listener folder run

  node listener.mjs --open

If no page opens, visit http://127.0.0.1:5190/?setup=ai on this computer.
To contribute radio results, use Network > Join public beta before enabling reviews.
Only enable AI after checking your plan and daily token allowance.
To check the installation without signing in, run node listener.mjs --check.
This checks the setup page, simulates cancelled and signed returns, model
selection and token reporting, and verifies two radio windows in memory.
It cannot confirm ChatGPT plan access. It uses no real account or tokens.
For an optional online connectivity check run node listener.mjs --check-auth.
This requests public sign-in keys from auth.openai.com without signing in.
For local CPU research leave the local server running and open a second terminal
in this directory. Run node worker.mjs to process one window. The worker uses
a separate pilot. Keep listener-worker.session private. See README.md for
bounded batches and explicit public participation. Set STOP_ON_FLAG=1 to
end new launches on a first-pass flag or STOP_ON_FLAG=unmatched to wait for
a flag without close archive matches. STOP_ON_FLAG=no-control-100 waits
for a new cadence flag with a hit free of control matches within 100 Hz.
Set FIRST_REPEAT_ONLY=1 with VERIFY=1 to check flags awaiting their first
repeat, or with VERIFY=priority to fill spare slots with first passes.
Preview the selection with node worker.mjs --plan before claiming work.
For machine-readable progress run node worker.mjs --jsonl instead. This
starts real work. Capture standard output separately from diagnostics.
Combine logs offline with node fleet-report.mjs one.jsonl two.jsonl.
Add --replay before the filenames to check the hit counts against local observations.
HIP windows need a local recording. Replay never downloads data.
To schedule outstanding first repeats, see "Schedule outstanding fleet
checks" in README.md for VERIFY_FLEET and its required settings.
Set TARGET_PLAN to a downloaded radio targets JSON file to use multiple
bookmarked stars. Leave TARGET_STAR unset when using a plan.
Set FLAG_REPLAY_DIR to an existing
folder to save checked replay files. Open them in Research lab > Replay file.
Keep listener.sqlite, its side files and your browser profile private.
The first HIP 35136 power request retrieves a 72 MB telescope file.
Source code is in dist/listener-source.tar.gz. See README.md for details.
`)
const bytes = zipSync(entries, { level: 6, mtime: new Date(2020, 0, 1) })
writeFileSync("dist/listener-local.zip", bytes)
writeFileSync(
  "dist/listener-local.sha256",
  createHash("sha256").update(bytes).digest("hex") + "  listener-local.zip\n",
)
