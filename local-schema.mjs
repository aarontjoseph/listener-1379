// Sessions, provider registrations and leases are intentionally transient.
export const durableTables = `
CREATE TABLE IF NOT EXISTS memberships(player TEXT PRIMARY KEY,team TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS team_runs(player TEXT,id INTEGER,team TEXT NOT NULL,PRIMARY KEY(player,id));
CREATE TABLE IF NOT EXISTS players(name TEXT PRIMARY KEY COLLATE NOCASE,salt TEXT,hash BLOB);
CREATE TABLE IF NOT EXISTS reviews(id INTEGER,player TEXT,provider TEXT,model TEXT,followup TEXT,at INTEGER,PRIMARY KEY(id,player));
CREATE TABLE IF NOT EXISTS runs(id INTEGER,player TEXT,probe TEXT,at INTEGER,points INTEGER,result TEXT,PRIMARY KEY(id,player));`
