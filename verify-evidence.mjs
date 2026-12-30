import { readFileSync, statSync } from "node:fs"
import { replay, replayPacket, packetLimit, replayBatch } from "./replay.mjs"

const [recordFile, observationFile] = process.argv.slice(2)
if (recordFile === "--lighthouse") {
  try {
    const { pulseReportLimit, reproducePulses, pulseReport } = await import("./lighthouse.mjs")
    const { loadRecording } = await import("./power.mjs")
    if (process.argv.length !== 4) throw Error()
    const stat = statSync(observationFile)
    if (!stat.isFile() || stat.size > pulseReportLimit) throw Error()
    const windows = await reproducePulses(readFileSync(observationFile, "utf8"),
      async id => (await loadRecording({ offline: true }))(id).buffer)
    const { shared, events } = pulseReport(windows)
    console.log(JSON.stringify({ method: "lighthouse-1", windows: windows.length,
      shared, events, gpuExecutionVerified: false }, null, 2))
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
