import { existsSync, readFileSync, writeFileSync } from "node:fs"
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
for (const [sector, timestamp, release, hashes] of [
  [
    27,
    "2020186164531",
    "0189",
    [
      "af73b86bf85138b9875ef7f410edd1cc96458b0924e0f480ff24958925679e60",
      "f9e90d1ae6fa725b8701ae4d40b8a686c7eb70ef44d6a4c68fa924b69f2622ce",
    ],
  ],
  [
    28,
    "2020212050318",
    "0190",
    [
      "7578fb9b3211b6152943982f66c0588a70b160db238e836f1513e2ef59fa1033",
      "b946f5c144ba27f2c9cab8a5132d6f77047b508d9a2b986a36d9895947f416f3",
    ],
  ],
]) {
  for (const [i, source] of catalog.slice(0, 2).entries()) {
    catalog.push({
      ...source,
      sector,
      file: source.file.replace(".fits", "-" + sector + ".fits"),
      sha: hashes[i],
      url: source.url
        .replaceAll("s0001", "s00" + sector)
        .replace("2018206045859", timestamp)
        .replace("0120-s", release + "-s"),
    })
  }
}
// FITS table offsets are specific to these pinned SPOC products.
for (const { host, tic, file, url, sha, sector = 1 } of catalog) {
  const present = existsSync(file)
  const raw = present
    ? readFileSync(file)
    : Buffer.from(
        await (
          await fetch(url, { signal: AbortSignal.timeout(60000) })
        ).arrayBuffer(),
      )
  if (createHash("sha256").update(raw).digest("hex") !== sha)
    throw Error("Unexpected FITS digest")
  if (!present) writeFileSync(file, raw, { flag: "wx" })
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
    +primary.SECTOR !== sector ||
    Math.abs(Number(table.TIMEDEL) * 1440 - 2) > 1e-6 ||
    !Number.isFinite(Number(table.TIMEDEL)) ||
    table.TTYPE1 !== "TIME" ||
    table.TFORM1 !== "D" ||
    table.TFORM8 !== "E" ||
    table.TFORM10 !== "J" ||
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
  console.log(host, sector, time.length, flux[0], time[0])
  writeFileSync(
    "tess-" + tic + (sector === 1 ? "" : "-s" + sector) + ".json",
    JSON.stringify({ host, tic, url, sha, sector, time, flux }),
  )
}
