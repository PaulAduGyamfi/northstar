CREATE TABLE growth_ai_project_removal (
  candidate_id uuid NOT NULL REFERENCES candidate(id),
  project_url text NOT NULL,
  PRIMARY KEY (candidate_id, project_url)
);
--> statement-breakpoint
SELECT northstar_grant_app_role();
