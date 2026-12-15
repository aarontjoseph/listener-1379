import { readFileSync } from "node:fs"
import { replay } from "./replay.mjs"

const [recordFile, observationFile] = process.argv.slice(2)
if (!recordFile || !observationFile) {
  console.error("Usage: node verify-evidence.mjs EVIDENCE.json OBSERVATION")
  process.exitCode = 2
} else {
  try {
    const record = JSON.parse(readFileSync(recordFile, "utf8"))
    const bytes = Uint8Array.from(readFileSync(observationFile)).buffer
    const result = await replay(record, bytes)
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
