CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  username text UNIQUE NOT NULL,
  display_name text NOT NULL,
  password_hash text NOT NULL,
  email text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT 'medianet_edit',
  active boolean NOT NULL DEFAULT true,
  permissions jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS networks (
  id serial PRIMARY KEY,
  name text NOT NULL,
  designation text,
  version text,
  boundary jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS features (
  id serial PRIMARY KEY,
  network_id integer NOT NULL REFERENCES networks(id) ON DELETE CASCADE,
  x_type text NOT NULL,
  source_id integer,
  name text NOT NULL DEFAULT '',
  geometry jsonb NOT NULL,
  properties jsonb NOT NULL DEFAULT '{}',
  style jsonb NOT NULL DEFAULT '{}',
  min_lng double precision,
  min_lat double precision,
  max_lng double precision,
  max_lat double precision,
  centroid_lng double precision,
  centroid_lat double precision,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS features_source_uidx
  ON features(network_id, x_type, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS features_bbox_idx
  ON features(network_id, min_lng, max_lng, min_lat, max_lat);
CREATE INDEX IF NOT EXISTS features_name_idx ON features(network_id, lower(name));

CREATE TABLE IF NOT EXISTS field_defs (
  id serial PRIMARY KEY,
  x_type text NOT NULL,
  fieldname text NOT NULL,
  caption text NOT NULL,
  fieldorder integer NOT NULL DEFAULT 0,
  visible boolean NOT NULL DEFAULT true,
  required boolean NOT NULL DEFAULT false,
  UNIQUE (x_type, fieldname)
);

CREATE TABLE IF NOT EXISTS catalog_items (
  id serial PRIMARY KEY,
  network_id integer REFERENCES networks(id) ON DELETE CASCADE,
  category text NOT NULL,
  object_type text NOT NULL,
  name text NOT NULL,
  properties jsonb NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS field_notes (
  id serial PRIMARY KEY,
  network_id integer REFERENCES networks(id) ON DELETE CASCADE,
  feature_id integer REFERENCES features(id) ON DELETE SET NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open',
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS alarms (
  id serial PRIMARY KEY,
  network_id integer REFERENCES networks(id) ON DELETE CASCADE,
  feature_id integer REFERENCES features(id) ON DELETE SET NULL,
  severity text NOT NULL DEFAULT 'warning',
  message text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bookmarks (
  id serial PRIMARY KEY,
  network_id integer REFERENCES networks(id) ON DELETE CASCADE,
  name text NOT NULL,
  lng double precision NOT NULL,
  lat double precision NOT NULL,
  zoom integer NOT NULL DEFAULT 16,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id serial PRIMARY KEY,
  username text,
  action text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS splice_pairs (
  id serial PRIMARY KEY,
  splice_id integer NOT NULL REFERENCES features(id) ON DELETE CASCADE,
  a_cable_id integer REFERENCES features(id) ON DELETE CASCADE,
  a_fiber integer NOT NULL,
  b_cable_id integer REFERENCES features(id) ON DELETE CASCADE,
  b_fiber integer NOT NULL,
  kind text NOT NULL DEFAULT 'splice',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS splice_pairs_splice_idx ON splice_pairs(splice_id);

CREATE TABLE IF NOT EXISTS object_files (
  id serial PRIMARY KEY,
  feature_id integer NOT NULL REFERENCES features(id) ON DELETE CASCADE,
  name text NOT NULL,
  note text NOT NULL DEFAULT '',
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS work_orders (
  id serial PRIMARY KEY,
  feature_id integer REFERENCES features(id) ON DELETE SET NULL,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS splice_diagrams (
  feature_id integer PRIMARY KEY REFERENCES features(id) ON DELETE CASCADE,
  x_type text NOT NULL,
  source_id integer NOT NULL,
  diagram jsonb NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS span_details (
  span_id integer PRIMARY KEY,
  properties jsonb NOT NULL DEFAULT '{}',
  length_detail jsonb NOT NULL DEFAULT '{}',
  fetched_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS strands (
  strand_id integer PRIMARY KEY,
  span_id integer NOT NULL,
  num integer,
  properties jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS strands_span_idx ON strands(span_id);

CREATE TABLE IF NOT EXISTS patches (
  id serial PRIMARY KEY,
  network_id integer NOT NULL REFERENCES networks(id) ON DELETE CASCADE,
  host_id integer NOT NULL REFERENCES features(id) ON DELETE CASCADE,
  patchid integer NOT NULL,
  patch_type text NOT NULL DEFAULT '',
  length numeric,
  units text NOT NULL DEFAULT 'unk',
  from_feature_id integer REFERENCES features(id) ON DELETE SET NULL,
  from_x_type text,
  from_source_id integer,
  from_port integer,
  from_port_id integer,
  from_group text,
  from_fiber text,
  from_label text,
  to_feature_id integer REFERENCES features(id) ON DELETE SET NULL,
  to_x_type text,
  to_source_id integer,
  to_port integer,
  to_port_id integer,
  to_group text,
  to_fiber text,
  to_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (network_id, patchid)
);
CREATE INDEX IF NOT EXISTS patches_host_idx ON patches(host_id);
