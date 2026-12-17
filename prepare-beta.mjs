import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { slice } from "./data.mjs"
import { caseIndex } from "./cases.mjs"
import history from "./case-history.json" with { type: "json" }
import { verifyBytes, checkedPower, checkedCadence } from "./replay.mjs"
import { campaigns, verifyCampaigns, identity } from "./campaigns.mjs"
import { fingerprint, verifyRoot } from "./radio-audit.mjs"
import { count, band, source, sha } from "./science.mjs"
import { archive, section, total, hostFor, windowLabel } from "./cadence.mjs"
const raw = readFileSync("cadences.json")
if (
  createHash("sha256").update(raw).digest("hex") !==
  "ff6f5d9a85b3eeb0d32956445b48466b0eab2add5647ce312a828290e450a2ac"
)
  throw Error("Unexpected cadence dataset")
const list = JSON.parse(raw)
const references = []
for (const dir of ["dist/api/data", "dist/api/cadence", ".generated"])
  mkdirSync(dir, { recursive: true })
for (let id = 0; id < total; id++) {
  const host = hostFor(id)
  if (id < count) {
    const data = slice(id)
    await verifyBytes(id, data.buffer)
    writeFileSync("dist/api/data/" + id, Buffer.from(data.buffer))
    references.push({
      id,
      host,
      band: band(id),
      measurement: checkedPower(data, id),
      provenance: {
        source,
        sha256: sha,
        format: "little-endian float32, 273 rows by 256 channels",
        mjd: 57563.808587962965,
        data: "/api/data/" + id,
      },
    })
  } else {
    const scans = section(list, id)
    await verifyBytes(id, Buffer.from(JSON.stringify(scans)))
    writeFileSync("dist/api/cadence/" + id, JSON.stringify(scans))
    references.push({
      id,
      host,
      band: windowLabel(id),
      measurement: checkedCadence(scans, id),
      provenance: {
        source: archive,
        format: "turboSETI hit lists, MHz, Hz/s, S/N",
        data: "/api/cadence/" + id,
        pointings: scans.map(({ hits, ...meta }) => meta),
      },
    })
  }
}
await verifyCampaigns(references)
for (const campaign of campaigns)
  verifyRoot(
    campaign,
    references
      .slice(campaign.start, campaign.end)
      .map((r) => fingerprint(r.id, r.measurement)),
  )
for (const r of references) r.release = identity(r.id)
caseIndex(history, references)
writeFileSync(".generated/references.json", JSON.stringify(references))
