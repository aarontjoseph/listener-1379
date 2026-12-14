import { readFileSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"

const catalog = [
  {
    host: "HD 39091",
    tic: 261136679,
    file: "pi-men.fits",
    url: "https://archive.stsci.edu/missions/tess/tid/s0001/0000/0002/6113/6679/tess2018206045859-s0001-0000000261136679-0120-s_lc.fits",
    sha: "1eecffff3afa7e8c4ad763b6907e62447bacf339968292d86be45acd9bf1d609",
  },
  {
    host: "LHS 3844",
    tic: 410153553,
    file: "lhs.fits",
    url: "https://archive.stsci.edu/missions/tess/tid/s0001/0000/0004/1015/3553/tess2018206045859-s0001-0000000410153553-0120-s_lc.fits",
    sha: "8484c32c7ed43da7f8f190685b89f49b81369f56a42944b27371aa6936c11bdb",
  },
]
// Pinned sector 1 SPOC light curves only. The FITS table offsets are specific to this release.
for (const { host, tic, file, url, sha } of catalog) {
  const raw = readFileSync(file)
  if (createHash("sha256").update(raw).digest("hex") !== sha)
    throw Error("Unexpected FITS digest")
  let offset = 0
  function header() {
    const fields = {}
    while (offset < raw.length) {
      const card = raw.toString("ascii", offset, offset + 80)
      offset += 80
      const key = card.slice(0, 8).trim()
      if (key === "END") {
        offset = Math.ceil(offset / 2880) * 2880
        return fields
      }
      if (card[8] === "=")
        fields[key] = card.slice(10).split("/")[0].replaceAll("'", "").trim()
    }
    throw Error("Truncated header")
  }
  const primary = header(),
    table = header()
  if (
    +primary.TICID !== tic ||
    primary.SECTOR !== "1" ||
    table.EXTNAME !== "LIGHTCURVE" ||
    +table.NAXIS1 !== 100 ||
    table.TTYPE8 !== "PDCSAP_FLUX" ||
    table.TTYPE10 !== "QUALITY" ||
    table.BJDREFI !== "2457000"
  )
    throw Error("Unexpected light curve schema")
  const time = [],
    flux = []
  for (let i = 0; i < Number(table.NAXIS2); i++) {
    const start = offset + i * 100
    const t = raw.readDoubleBE(start),
      f = raw.readFloatBE(start + 32),
      quality = raw.readInt32BE(start + 40)
    if (quality !== 0 || !Number.isFinite(t) || !Number.isFinite(f) || f <= 0)
      continue
    time.push(+t.toFixed(7))
    flux.push(f)
  }
  console.log(host, time.length, flux[0], time[0])
  writeFileSync(
    "tess-" + tic + ".json",
    JSON.stringify({ host, tic, url, sha, sector: 1, time, flux }),
  )
}
