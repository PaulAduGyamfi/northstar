CREATE TABLE github_project_snapshot (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  position bigserial NOT NULL UNIQUE,
  candidate_id uuid NOT NULL REFERENCES candidate(id),
  repository_url text NOT NULL CHECK (repository_url ~ '^https://github[.]com/[a-z0-9-]+/[a-z0-9_.-]+$'),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX github_snapshot_latest ON github_project_snapshot(candidate_id, repository_url, position DESC);
--> statement-breakpoint
CREATE TRIGGER github_snapshot_no_change BEFORE UPDATE OR DELETE ON github_project_snapshot
FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER github_snapshot_no_truncate BEFORE TRUNCATE ON github_project_snapshot
FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
