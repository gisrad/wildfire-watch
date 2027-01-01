CREATE TABLE IF NOT EXISTS detections (
  id TEXT PRIMARY KEY,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  frp REAL,
  conf TEXT,
  sat TEXT NOT NULL,
  daynight TEXT,
  acq_ts INTEGER NOT NULL,
  ti4 REAL,
  ti5 REAL,
  scan REAL,
  track REAL
);
CREATE INDEX IF NOT EXISTS detections_acq_ts ON detections (acq_ts);

CREATE TABLE IF NOT EXISTS daily_stats (
  day TEXT NOT NULL,
  province TEXT NOT NULL,
  kind TEXT NOT NULL,
  detections INTEGER NOT NULL,
  unique_cells INTEGER NOT NULL,
  peat_n INTEGER NOT NULL DEFAULT 0,
  night_n INTEGER NOT NULL DEFAULT 0,
  frp_max REAL,
  ti4_max REAL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (day, province, kind)
);
CREATE INDEX IF NOT EXISTS daily_stats_day ON daily_stats (day);

CREATE TABLE IF NOT EXISTS records (
  key TEXT PRIMARY KEY,
  value_num REAL NOT NULL,
  label TEXT,
  province TEXT,
  lat REAL,
  lon REAL,
  recorded_at INTEGER NOT NULL,
  meta_json TEXT
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
