import { readFileSync, writeFileSync } from "node:fs"
import { gunzipSync, constants } from "node:zlib"
import { createHash } from "node:crypto"
const input = readFileSync("listen-prefix.gz")
const hash = (b) => createHash("sha256").update(b).digest("hex")
if (
  hash(input) !==
  "6a3017a990c0485db891e8ff697593d64cd1fa86f4f38c1cb5fde3f2fec739fa"
)
  throw Error("Unexpected archive prefix")
const raw = gunzipSync(input, { finishFlush: constants.Z_SYNC_FLUSH })
const stars = JSON.parse(readFileSync("stars.json"))
const scans = []
function angle(text) {
  const [a, b, c] = text.match(/[\d.]+/g).map(Number)
  return (a + b / 60 + c / 3600) * (text.startsWith("-") ? -1 : 1)
}
for (let i = 0; i + 512 <= raw.length;) {
  const size = parseInt(raw.toString("ascii", i + 124, i + 136), 8)
  if (!Number.isFinite(size) || i + 512 + size > raw.length) break
  const bytes = raw.subarray(i + 512, i + 512 + size)
  i += 512 + Math.ceil(size / 512) * 512
  if (bytes[0] !== 35) continue
  const lines = bytes.toString().trim().split("\n")
  const file = lines[1].split("ID:")[1].trim()
  const target = lines[3].split(":")[1].trim()
  const [, mjd, ra, dec] = lines[4].match(
    /MJD:\s*(\S+)\s+RA:\s*(\S+)\s+DEC:\s*(\S+)/,
  )
  const host = stars.find(
    (s) =>
      Math.hypot(
        (angle(ra) * 15 - s.ra) * Math.cos((s.dec * Math.PI) / 180),
        angle(dec) - s.dec,
      ) < 0.01,
  )?.hostname
  const hits = lines
    .slice(9)
    .filter((l) => l.trim() && !l.startsWith("#"))
    .map((line) => {
      const [, drift, snr, freq] = line.trim().split(/\s+/).map(Number)
      if (![freq, drift, snr].every(Number.isFinite))
        throw Error("Unexpected hit")
      return [freq, drift, snr]
    })
  scans.push({
    file,
    target,
    mjd: +mjd,
    ra,
    dec,
    host,
    hash: hash(bytes),
    hits,
  })
}
scans.sort((a, b) => a.mjd - b.mjd)
const collections = [
  scans.filter((s) => s.target.startsWith("HIP113357")),
  scans.filter((s) => s.mjd > 57507.7386 && s.mjd < 57507.76),
]
for (const [i, sequence] of collections.entries()) {
  if (
    sequence.length !== 6 ||
    sequence.some((s, j) =>
      j % 2 ? s.host : s.host !== ["51 Peg", "Gl 49"][i],
    )
  )
    throw Error("Invalid cadence")
  console.log(sequence.map((s) => [s.target, s.hits.length]))
}

const table = Buffer.from(
  readFileSync("hipparcos.xml", "utf8")
    .split('<STREAM encoding="base64">')[1]
    .split("</STREAM>")[0],
  "base64",
)
if (table.length !== 23 * 28) throw Error("Incomplete Hipparcos rows")
const catalog = []
for (let offset = 0; offset < table.length; offset += 28) {
  const hip = table.readInt32BE(offset),
    ra = table.readDoubleBE(offset + 4),
    dec = table.readDoubleBE(offset + 12),
    plx = table.readDoubleBE(offset + 20)
  const first = scans.findIndex((s) => s.target === "HIP" + hip)
  const group = scans.slice(first, first + 6)
  const cadence =
    group.length === 6 &&
    group.every((s, i) => {
      const t = (s.mjd - group[0].mjd) * 86400
      const sep = Math.hypot(
        (angle(s.ra) * 15 - ra) * Math.cos((dec * Math.PI) / 180),
        angle(s.dec) - dec,
      )
      return (
        Math.abs(t - i * 335) < 90 &&
        (i % 2 ? sep > 0.5 && sep < 15 : s.target === "HIP" + hip && sep < 0.04)
      )
    })
  if (!cadence)
    console.log(
      hip,
      group
        .map(
          (s) =>
            Math.round((s.mjd - group[0].mjd) * 86400) +
            "/" +
            Math.hypot(
              (angle(s.ra) * 15 - ra) * Math.cos((dec * Math.PI) / 180),
              angle(s.dec) - dec,
            ).toFixed(3),
        )
        .join(" "),
    )
  if (!cadence || plx <= 0 || [4872, 113357].includes(hip)) continue
  catalog.push({ hostname: "HIP " + hip, ra, dec, plx, group })
}
catalog.sort((a, b) => b.plx - a.plx)
console.log(catalog.length)

if (catalog.length !== 14) throw Error("Unexpected cadence count")
writeFileSync(
  "radio-stars.json",
  JSON.stringify(
    catalog.map(({ group, ...star }) => star),
    null,
    2,
  ),
)
const dataset = JSON.stringify([...collections, ...catalog.map((s) => s.group)])
writeFileSync("cadences.json", dataset)
console.log(hash(dataset))
