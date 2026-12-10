CREATE SCHEMA IF NOT EXISTS tryon_compare;
SET LOCAL search_path TO tryon_compare, pg_catalog;

CREATE TABLE IF NOT EXISTS assets (
  id uuid PRIMARY KEY,
  owner text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('person', 'garment', 'result')),
  source text NOT NULL,
  object_key text NOT NULL UNIQUE,
  content_type text NOT NULL,
  digest text NOT NULL,
  subject_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('staged', 'ready', 'revoked')),
  staged_until timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  purged_at timestamptz
);

CREATE INDEX IF NOT EXISTS assets_subject ON assets(subject_id);
CREATE INDEX IF NOT EXISTS assets_cleanup ON assets(expires_at) WHERE purged_at IS NULL;

CREATE TABLE IF NOT EXISTS comparisons (
  id uuid PRIMARY KEY,
  owner text NOT NULL,
  product_name text NOT NULL,
  person_id uuid NOT NULL REFERENCES assets(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS comparisons_owner ON comparisons(owner, created_at DESC);

CREATE TABLE IF NOT EXISTS colors (
  id uuid PRIMARY KEY,
  comparison_id uuid NOT NULL REFERENCES comparisons(id),
  position smallint NOT NULL CHECK (position IN (1, 2)),
  label text NOT NULL,
  normalized_label text NOT NULL,
  garment_id uuid NOT NULL REFERENCES assets(id),
  current_attempt uuid NOT NULL,
  UNIQUE (comparison_id, position),
  UNIQUE (comparison_id, normalized_label)
);

CREATE TABLE IF NOT EXISTS attempts (
  id uuid PRIMARY KEY,
  color_id uuid NOT NULL REFERENCES colors(id),
  status text NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'unknown', 'cancelled')),
  result_id uuid REFERENCES assets(id),
  error text,
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  lease_until timestamptz,
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS attempts_queue ON attempts(created_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS attempts_lease ON attempts(lease_until) WHERE status = 'running';

CREATE TABLE IF NOT EXISTS grants (
  digest text PRIMARY KEY,
  attempt_id uuid NOT NULL REFERENCES attempts(id),
  asset_id uuid NOT NULL REFERENCES assets(id),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS grants_expiry ON grants(expires_at);
