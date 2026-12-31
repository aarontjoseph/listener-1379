import { openSync, statSync, fstatSync, readSync, closeSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { fleetFlags } from "./cadence.mjs"
import { fleetReport } from "./fleet-summary.mjs"
export { fleetReport }

function check(ok) {
  if (!ok) throw Error("Invalid worker report")
}

function* logs(files) {
  check(files.length > 0 && files.length <= 256)
  for (const file of files) {
    check(statSync(file).isFile())
    const fd = openSync(file, "r")
    try {
      const stat = fstatSync(fd)
      check(stat.isFile() && stat.size > 0 && stat.size <= 1024 * 1024)
      const bytes = Buffer.alloc(stat.size)
      let offset = 0
      while (offset < bytes.length) {
        const n = readSync(fd, bytes, offset, bytes.length - offset)
        check(n > 0)
        offset += n
      }
      // Windows PowerShell redirects native output to UTF-16LE by default.
      const encoding = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : "utf-8"
      yield new TextDecoder(encoding, { fatal: true }).decode(bytes)
    } finally {
      closeSync(fd)
    }
  }
}

// A summary is a shortlist, never evidence. The worker still has to find a
// live flag, win an exclusive repeat lease and recompute the measurement.
export function fleetSelection(file, inScope) {
  try {
    const [text] = logs([file])
    const selected = new Map()
    for (const [id, hits] of fleetFlags(JSON.parse(text)))
      if (inScope(id)) selected.set(id, result => result?.hits === hits)
    return selected
  } catch {
    throw Error("Invalid VERIFY_FLEET. Use a fleet-report.mjs summary up to 1 MiB.")
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const report = fleetReport(logs(process.argv.slice(2)))
    console.log(JSON.stringify(report, null, 2))
    const { failed, cancelled, incomplete } = report.streams
    if (failed || cancelled || incomplete) process.exitCode = 2
  } catch {
    console.error("Use 1–256 compatible worker --jsonl files up to 1 MiB each. Check for partial lines, conflicting hits or incorrect totals.")
    process.exitCode = 1
  }
}
