CREATE TABLE events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slide_count INTEGER NOT NULL,
  delay_seconds INTEGER NOT NULL,
  mode TEXT NOT NULL,
  content_filter TEXT NOT NULL,
  ai_provider TEXT,
  topics TEXT NOT NULL,
  intro TEXT NOT NULL,
  logo BLOB,
  logo_type TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE presenters (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  played_at TEXT
);
CREATE INDEX presenters_event ON presenters(event_id, position);

CREATE TABLE talks (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  presenter_id TEXT REFERENCES presenters(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  search_terms TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(presenter_id)
);
CREATE INDEX talks_event ON talks(event_id);

CREATE TABLE photos (
  talk_id TEXT NOT NULL REFERENCES talks(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  position INTEGER NOT NULL,
  unsplash_id TEXT NOT NULL,
  url TEXT NOT NULL,
  photographer_name TEXT NOT NULL,
  photographer_url TEXT NOT NULL,
  download_location TEXT NOT NULL,
  alt TEXT,
  PRIMARY KEY (talk_id, kind, position)
);
