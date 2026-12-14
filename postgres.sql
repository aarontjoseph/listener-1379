BEGIN;
CREATE SCHEMA listener;
REVOKE ALL ON SCHEMA listener FROM PUBLIC;
CREATE TABLE listener.pilots (
  name text PRIMARY KEY,
  salt text,
  passhash text,
  team text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX pilot_names ON listener.pilots(lower(name));
CREATE TABLE listener.logins (
  digest text PRIMARY KEY,
  pilot text NOT NULL REFERENCES listener.pilots(name),
  expires bigint NOT NULL
);
CREATE TABLE listener.windows (
  id integer PRIMARY KEY,
  host text NOT NULL
);
INSERT INTO listener.windows SELECT i,'HIP 35136' FROM generate_series(0,255) AS i;
INSERT INTO listener.windows SELECT i,(ARRAY['51 Peg','Gl 49','HIP 3821','HIP 23311','HIP 83591','HIP 83599','HIP 69673','HIP 70865','HIP 68682','HIP 83601','HIP 69414','HIP 4454','HIP 24454','HIP 83000','HIP 5521','HIP 70400'])[1+(i-256)/9] FROM generate_series(256,399) AS i;
CREATE TABLE listener.reservations (
  id integer REFERENCES listener.windows(id),
  player text REFERENCES listener.pilots(name),
  expires bigint NOT NULL,
  probe text NOT NULL,
  PRIMARY KEY(id,player)
);
CREATE INDEX pilot_leases ON listener.reservations(player,expires);
CREATE TABLE listener.measurements (
  id integer REFERENCES listener.windows(id),
  player text REFERENCES listener.pilots(name),
  probe text NOT NULL,
  team text,
  at bigint NOT NULL,
  points integer NOT NULL CHECK(points IN (10,25)),
  result jsonb NOT NULL,
  PRIMARY KEY(id,player)
);
CREATE UNIQUE INDEX first_pass ON listener.measurements(id) WHERE points=10;
CREATE TABLE listener.suggestions (
  id integer,
  player text,
  provider text NOT NULL,
  model text NOT NULL,
  followup text NOT NULL,
  at bigint NOT NULL,
  PRIMARY KEY(id,player),
  FOREIGN KEY(id,player) REFERENCES listener.measurements(id,player)
);
CREATE TABLE listener.request_limits (
  bucket text PRIMARY KEY,
  requests integer NOT NULL,
  expires bigint NOT NULL
);
REVOKE ALL ON ALL TABLES IN SCHEMA listener FROM PUBLIC;
ALTER TABLE listener.pilots ENABLE ROW LEVEL SECURITY;
ALTER TABLE listener.logins ENABLE ROW LEVEL SECURITY;
ALTER TABLE listener.windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE listener.reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE listener.measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE listener.suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE listener.request_limits ENABLE ROW LEVEL SECURITY;
DO $guard$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA listener FROM %I',role_name);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA listener FROM %I',role_name);
    END IF;
  END LOOP;
END $guard$;
COMMIT;
