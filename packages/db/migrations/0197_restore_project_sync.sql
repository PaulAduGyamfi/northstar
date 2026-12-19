-- Reconcile the project tables from 0166, 0167 and 0175. A database can have
-- later journal entries even though an earlier table was never created.
-- Keep every existing table, including manual edits and removal decisions.
DO $repair$
DECLARE
  restored boolean := false;
BEGIN
  IF to_regclass('public.growth_ai_project') IS NULL THEN
    CREATE TABLE public.growth_ai_project (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "candidate_id" uuid NOT NULL,
      "provider" text NOT NULL,
      "project_url" text NOT NULL,
      "title" text NOT NULL,
      "track_key" text NOT NULL,
      "status" text DEFAULT 'active' NOT NULL,
      "percent" integer DEFAULT 0 NOT NULL,
      "completed_items" integer,
      "total_items" integer,
      "notes" text,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
      CONSTRAINT "growth_ai_project_url_unique" UNIQUE("candidate_id","project_url"),
      CONSTRAINT "growth_ai_project_provider_valid" CHECK ("growth_ai_project"."provider" in ('claude', 'chatgpt', 'gemini', 'v0', 'bolt', 'lovable', 'replit', 'github', 'other')),
      CONSTRAINT "growth_ai_project_url_format" CHECK ("growth_ai_project"."project_url" ~ '^https://' and length("growth_ai_project"."project_url") <= 500 and "growth_ai_project"."project_url" !~ '[[:cntrl:]]'),
      CONSTRAINT "growth_ai_project_title_shape" CHECK (length(trim("growth_ai_project"."title")) between 1 and 120 and "growth_ai_project"."title" !~ '[[:cntrl:]]'),
      CONSTRAINT "growth_ai_project_track_key_format" CHECK ("growth_ai_project"."track_key" ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
      CONSTRAINT "growth_ai_project_status_valid" CHECK ("growth_ai_project"."status" in ('active', 'paused', 'done')),
      CONSTRAINT "growth_ai_project_percent_range" CHECK ("growth_ai_project"."percent" between 0 and 100),
      CONSTRAINT "growth_ai_project_items_valid" CHECK (("growth_ai_project"."completed_items" is null and "growth_ai_project"."total_items" is null) or ("growth_ai_project"."completed_items" is not null and "growth_ai_project"."total_items" is not null and "growth_ai_project"."completed_items" >= 0 and "growth_ai_project"."total_items" >= 1 and "growth_ai_project"."completed_items" <= "growth_ai_project"."total_items")),
      CONSTRAINT "growth_ai_project_notes_shape" CHECK ("growth_ai_project"."notes" is null or (length(trim("growth_ai_project"."notes")) between 1 and 300 and "growth_ai_project"."notes" !~ '[[:cntrl:]]'))
    );
    ALTER TABLE public.growth_ai_project ADD CONSTRAINT "growth_ai_project_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;
    restored := true;
  END IF;

  IF to_regclass('public.growth_ai_project_removal') IS NULL THEN
    CREATE TABLE public.growth_ai_project_removal (
      candidate_id uuid NOT NULL REFERENCES public.candidate(id),
      project_url text NOT NULL,
      PRIMARY KEY (candidate_id, project_url)
    );
    restored := true;
  END IF;

  IF to_regclass('public.github_project_snapshot') IS NULL THEN
    CREATE TABLE public.github_project_snapshot (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      position bigserial NOT NULL UNIQUE,
      candidate_id uuid NOT NULL REFERENCES public.candidate(id),
      repository_url text NOT NULL CHECK (repository_url ~ '^https://github[.]com/[a-z0-9-]+/[a-z0-9_.-]+$'),
      content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
      snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX github_snapshot_latest ON public.github_project_snapshot(candidate_id, repository_url, position DESC);
    CREATE TRIGGER github_snapshot_no_change BEFORE UPDATE OR DELETE ON public.github_project_snapshot
    FOR EACH ROW EXECUTE FUNCTION public.approval_reject_change();
    CREATE TRIGGER github_snapshot_no_truncate BEFORE TRUNCATE ON public.github_project_snapshot
    FOR EACH STATEMENT EXECUTE FUNCTION public.approval_reject_change();
    restored := true;
  END IF;

  -- This helper derives the app role's write permissions from the triggers.
  IF restored THEN
    PERFORM public.northstar_grant_app_role();
  END IF;
END
$repair$;
