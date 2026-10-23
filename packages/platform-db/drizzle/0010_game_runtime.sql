CREATE TABLE platform_runtime_services (
 game_id text PRIMARY KEY, owner_id text NOT NULL, active_version_id text, previous_version_id text,
 mode text NOT NULL DEFAULT 'auto', encrypted_secrets text, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE platform_runtime_nodes (id text PRIMARY KEY, public_url text NOT NULL DEFAULT '', capacity integer NOT NULL DEFAULT 6 CHECK(capacity >= 2), last_seen_at timestamptz);
CREATE TABLE platform_runtime_versions (
 id text PRIMARY KEY, game_id text NOT NULL, generation integer NOT NULL,
 artifact_url text NOT NULL, artifact_prefix text NOT NULL, bundle_key text, bundle_sha256 text,
 start_command text, health_path text NOT NULL DEFAULT '/health', node_id text,
 desired text NOT NULL DEFAULT 'stopped', state text NOT NULL DEFAULT 'stopped', serving boolean NOT NULL DEFAULT false,
 restart_nonce integer NOT NULL DEFAULT 0, wake_requested_at timestamptz NOT NULL DEFAULT now(), reported_at timestamptz,
 error text, logs text NOT NULL DEFAULT '', metrics jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_runtime_version_game_idx ON platform_runtime_versions(game_id);
CREATE INDEX platform_runtime_version_node_idx ON platform_runtime_versions(node_id);
CREATE UNIQUE INDEX platform_runtime_version_generation_idx ON platform_runtime_versions(game_id, generation);
