CREATE TABLE "board_discovery" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"ats" text NOT NULL,
	"board" text NOT NULL,
	"added" boolean NOT NULL,
	"discovered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_discovery_once" UNIQUE("candidate_id","ats","board"),
	CONSTRAINT "board_discovery_ats_valid" CHECK ("board_discovery"."ats" in ('greenhouse', 'lever', 'ashby', 'workday', 'smartrecruiters', 'workable')),
	CONSTRAINT "board_discovery_board_shape" CHECK (char_length("board_discovery"."board") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "company_watch" ADD COLUMN "origin" text DEFAULT 'paul' NOT NULL;--> statement-breakpoint
ALTER TABLE "board_discovery" ADD CONSTRAINT "board_discovery_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_watch" ADD CONSTRAINT "company_watch_origin_valid" CHECK ("company_watch"."origin" in ('paul', 'northstar'));
