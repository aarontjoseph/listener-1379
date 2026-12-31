import { readFileSync, statSync } from "node:fs"
import { replay, replayPacket, packetLimit, replayBatch } from "./replay.mjs"

const [recordFile, observationFile] = process.argv.slice(2)
if (recordFile === "--drifter") {
  try {
    const { orbitReportLimit, reproduceOrbitBatch } = await import("./methods.ts")
    const files = process.argv.slice(3)
    if (!files.length || files.length > 241) throw Error()
    const texts = files.map(file => {
      const stat = statSync(file)
      if (!stat.isFile() || stat.size > orbitReportLimit) throw Error()
      return readFileSync(file, "utf8")
    })
    console.log(JSON.stringify(reproduceOrbitBatch(texts), null, 2))
  } catch {
    console.error("Could not reproduce Drifter geometry. Supply 1 to 241 unchanged reports up to 32 KiB each.")
    process.exitCode = 1
  }
} else if (recordFile === "--afterglow") {
  try {
    const { infraredLimit, checkInfrared } = await import("./afterglow.mjs")
    const { screenInfrared } = await import("./methods.ts")
    if (process.argv.length !== 4 && process.argv.length !== 5) throw Error()
    function read(path, limit) {
      const stat = statSync(path)
      if (!stat.isFile() || stat.size > limit) throw Error()
      return readFileSync(path, "utf8")
    }
    const batch = process.argv.length === 5
      ? screenInfrared(read(process.argv[4], 1048576)) : null
    console.log(JSON.stringify(checkInfrared(read(observationFile, infraredLimit), batch)))
  } catch {
    console.error("Could not reproduce the Afterglow report. Supply the JSON followed by the original CSV for local screens.")
    process.exitCode = 1
  }
} else if (recordFile === "--atmosphere") {
  try {
    const { atmosphereLimit, reproduceAtmosphere } = await import("./atmosphere.mjs")
    if (process.argv.length !== 4) throw Error()
    const stat = statSync(observationFile)
    if (!stat.isFile() || stat.size > atmosphereLimit) throw Error()
    console.log(JSON.stringify(reproduceAtmosphere(readFileSync(observationFile, "utf8")), null, 2))
  } catch {
    console.error("Could not reproduce the WASP-39 b spectrum and checks. Supply one unmodified report from this release.")
    process.exitCode = 1
  }
} else if (recordFile === "--lighthouse") {
  try {
    const { pulseReportLimit, pulseBatchLimit, reproducePulseBatch } = await import("./lighthouse.mjs")
    const { loadRecording } = await import("./power.mjs")
    const paths = process.argv.slice(3)
    if (!paths.length || paths.length > 256) throw Error()
    let bytes = 0
    const texts = paths.map(path => {
      const stat = statSync(path)
      bytes += stat.size
      if (!stat.isFile() || stat.size > pulseReportLimit || bytes > pulseBatchLimit) throw Error()
      return readFileSync(path, "utf8")
    })
    const { windows, summary } = await reproducePulseBatch(texts,
      async id => (await loadRecording({ offline: true }))(id).buffer)
    console.log(JSON.stringify(paths.length > 1 ? summary : {
      method: "lighthouse-1", windows: windows.length, shared: summary.shared,
      events: summary.events, gpuExecutionVerified: false }, null, 2))
  } catch {
    console.error("Could not reproduce the Lighthouse report. Check the JSON and the local HIP 35136 recording.")
    process.exitCode = 1
  }
} else if (
  recordFile === "--worksheet" &&
  observationFile &&
  process.argv.length === 4
) {
  try {
    const { replayWorksheet } = await import("./cases.mjs")
    const stat = statSync(observationFile)
    if (!stat.isFile() || stat.size > packetLimit) throw Error()
    console.log(await replayWorksheet(readFileSync(observationFile, "utf8")))
  } catch {
    console.error(
      "Choose one verified replay file with a threshold crossing from this release.",
    )
    process.exitCode = 1
  }
} else if (recordFile === "--batch" || recordFile === "--worksheets") {
  const paths = process.argv.slice(3)
  if (!paths.length || paths.length > 400) {
    console.error("Supply 1 to 400 replay files after " + recordFile + ".")
    process.exitCode = 2
  } else {
    const files = paths.map((path) => ({
      get size() {
        const stat = statSync(path)
        return stat.isFile() ? stat.size : 0
      },
      text: () => readFileSync(path, "utf8"),
    }))
    if (recordFile === "--worksheets") {
      const { reviewBatch } = await import("./cases.mjs")
      const { audit, markdown } = await reviewBatch(files)
      if (markdown) process.stdout.write(markdown)
      else console.error("No verified threshold crossings.")
      if (audit.rejected.length) {
        console.error("Excluded file positions " + audit.rejected.join(", "))
        process.exitCode = 1
      }
    } else {
      const audit = await replayBatch(files)
      console.log(JSON.stringify(audit, null, 2))
      if (audit.rejected.length) process.exitCode = 1
    }
  }
} else if (!recordFile || process.argv.length > 4) {
  console.error(
    "Usage: node verify-evidence.mjs REPLAY.json or node verify-evidence.mjs EVIDENCE.json OBSERVATION",
  )
  process.exitCode = 2
} else {
  try {
    if (!observationFile && statSync(recordFile).size > packetLimit)
      throw Error("Replay file exceeds 2 MiB.")
    const text = readFileSync(recordFile, "utf8")
    const result = observationFile
      ? await replay(
          JSON.parse(text),
          Uint8Array.from(readFileSync(observationFile)).buffer,
        )
      : await replayPacket(text)
    console.log(JSON.stringify(result, null, 2))
    console.log(
      "Input, provenance and measurement match. Two implementations agree on the same recording. Attribution and signal origin remain unverified.",
    )
  } catch (error) {
    console.error(
      error instanceof SyntaxError ? "Invalid JSON file." : error.message,
    )
    process.exitCode = 1
  }
}
