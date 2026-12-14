CREATE TABLE pilots (
  name text PRIMARY KEY,
  salt text,
  passhash text,
  team text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX pilot_names ON pilots(lower(name));
CREATE TABLE logins (
  digest text PRIMARY KEY,
  pilot text NOT NULL REFERENCES pilots(name),
  expires bigint NOT NULL
);
CREATE TABLE windows (
  id integer PRIMARY KEY,
  host text NOT NULL
);
INSERT INTO windows SELECT i,'HIP 35136' FROM generate_series(0,255) AS i;
INSERT INTO windows SELECT i,(ARRAY['51 Peg','Gl 49','HIP 3821','HIP 23311','HIP 83591','HIP 83599','HIP 69673','HIP 70865','HIP 68682','HIP 83601','HIP 69414','HIP 4454','HIP 24454','HIP 83000','HIP 5521','HIP 70400'])[1+(i-256)/9] FROM generate_series(256,399) AS i;
CREATE TABLE reservations (
  id integer REFERENCES windows(id),
  player text REFERENCES pilots(name),
  expires bigint NOT NULL,
  probe text NOT NULL,
  PRIMARY KEY(id,player)
);
CREATE INDEX pilot_leases ON reservations(player,expires);
CREATE TABLE measurements (
  id integer REFERENCES windows(id),
  player text REFERENCES pilots(name),
  probe text NOT NULL,
  team text,
  at bigint NOT NULL,
  points integer NOT NULL CHECK(points IN (10,25)),
  result jsonb NOT NULL,
  PRIMARY KEY(id,player)
);
CREATE UNIQUE INDEX first_pass ON measurements(id) WHERE points=10;
CREATE TABLE suggestions (
  id integer,
  player text,
  provider text NOT NULL,
  model text NOT NULL,
  followup text NOT NULL,
  at bigint NOT NULL,
  PRIMARY KEY(id,player),
  FOREIGN KEY(id,player) REFERENCES measurements(id,player)
);
CREATE TABLE request_limits (
  bucket text PRIMARY KEY,
  requests integer NOT NULL,
  expires bigint NOT NULL
);
