ALTER TABLE job ADD COLUMN backlog boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE company_watch ADD COLUMN unmatched_polls integer NOT NULL DEFAULT 0 CHECK (unmatched_polls >= 0),
ADD COLUMN dropped_postings integer NOT NULL DEFAULT 0 CHECK (dropped_postings >= 0),
ADD COLUMN thread_started_at timestamptz;
