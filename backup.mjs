import { DatabaseSync } from "node:sqlite"
import { createHash } from "node:crypto"
import {
  createReadStream,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs"
import { basename, dirname, join, sep } from "node:path"
import { durableTables } from "./local-schema.mjs"

const tables = ["players", "memberships", "runs", "team_runs", "reviews"]
const file = "listener.sqlite"
function checkIntegrity(db) {
  if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
    throw Error()
}
async function checksum(path) {
  const hash = createHash("sha256")
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return hash.digest("hex")
}

function copy(source, path) {
  writeFileSync(path, "", { flag: "wx", mode: 0o600 })
  const target = new DatabaseSync(path)
  try {
    target.exec("BEGIN;" + durableTables)
    // One WAL read snapshot across all tables. Never copy database pages,
    // deleted content, schema SQL or extra columns from the source.
    for (const table of tables) {
      const columns = target
        .prepare("PRAGMA table_info(" + table + ")")
        .all()
        .map((c) => c.name)
      const insert = target.prepare(
        "INSERT INTO " +
          table +
          " VALUES(" +
          columns.map(() => "?").join(",") +
          ")",
      )
      const rows = source.prepare(
        "SELECT " + columns.join(",") + " FROM " + table,
      )
      rows.setReadBigInts(true)
      for (const row of rows.iterate())
        insert.run(...columns.map((key) => row[key]))
    }
    target.exec("COMMIT")
  } finally {
    target.close()
  }
}

async function verify(folder) {
  const path = join(folder, file)
  if (["-wal", "-shm", "-journal"].some((s) => existsSync(path + s)))
    throw Error()
  if (readFileSync(path + ".sha256", "utf8").trim() !== (await checksum(path)))
    throw Error()
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    checkIntegrity(db)
    const names = db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
      .all()
    if (
      names.length !== tables.length ||
      names.some((row) => !tables.includes(row.name))
    )
      throw Error()
    return Object.fromEntries(
      tables.map((t) => [
        t,
        db.prepare("SELECT count(*) AS n FROM " + t).get().n,
      ]),
    )
  } finally {
    db.close()
  }
}

async function save() {
  const path = realpathSync(process.env.LISTENER_DB || file)
  const parent = dirname(path)
  if (
    parent
      .toLowerCase()
      .split(sep)
      .some((name) => ["dist", "public", ".netlify"].includes(name))
  )
    throw Error()
  const source = new DatabaseSync(path, { readOnly: true })
  let folder
  try {
    source.exec("PRAGMA trusted_schema=OFF; BEGIN")
    checkIntegrity(source)
    const names = source
      .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
      .all()
    if (!tables.every((t) => names.some((row) => row.name === t))) throw Error()
    folder = mkdtempSync(join(parent, "listener-backup-" + Date.now() + "-"))
    copy(source, join(folder, file))
  } finally {
    source.close()
  }
  const output = join(folder, file)
  writeFileSync(output + ".sha256", (await checksum(output)) + "\n", {
    flag: "wx",
    mode: 0o600,
  })
  const stats = await verify(folder)
  console.log(
    "Verified private backup beside the source database in " + basename(folder),
  )
  console.log(JSON.stringify(stats))
  console.log(
    "Keep private. Includes password hashes, pilot records and review text.",
  )
}

try {
  if (process.argv.length === 2) await save()
  else if (process.argv.length === 4 && process.argv[2] === "--check")
    console.log(
      "Backup verified",
      JSON.stringify(await verify(process.argv[3])),
    )
  else {
    console.error("Usage: node backup.mjs [--check BACKUP_FOLDER]")
    process.exitCode = 2
  }
} catch {
  console.error(
    "Backup failed verification or could not be created. Check the database, permissions and available space. Keep any incomplete folder private.",
  )
  process.exitCode = 1
}
