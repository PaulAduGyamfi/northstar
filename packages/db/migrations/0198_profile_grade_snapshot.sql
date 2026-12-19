CREATE TABLE "profile_grade_snapshot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"scan_id" uuid NOT NULL,
	"score" integer NOT NULL,
	"letter" text NOT NULL,
	"discoverability" integer NOT NULL,
	"credibility" integer NOT NULL,
	"consistency" integer NOT NULL,
	"freshness" integer NOT NULL,
	"alignment" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profile_grade_snapshot_scan_unique" UNIQUE("scan_id"),
	CONSTRAINT "profile_grade_snapshot_letter_shape" CHECK ("profile_grade_snapshot"."letter" in ('A', 'B', 'C', 'D', 'F')),
	CONSTRAINT "profile_grade_snapshot_parts_shape" CHECK ("profile_grade_snapshot"."discoverability" between 0 and 25 and "profile_grade_snapshot"."credibility" between 0 and 25 and "profile_grade_snapshot"."consistency" between 0 and 20 and "profile_grade_snapshot"."freshness" between 0 and 10 and "profile_grade_snapshot"."alignment" between 0 and 20),
	CONSTRAINT "profile_grade_snapshot_score_shape" CHECK ("profile_grade_snapshot"."score" = "profile_grade_snapshot"."discoverability" + "profile_grade_snapshot"."credibility" + "profile_grade_snapshot"."consistency" + "profile_grade_snapshot"."freshness" + "profile_grade_snapshot"."alignment")
);
--> statement-breakpoint
ALTER TABLE "profile_grade_snapshot" ADD CONSTRAINT "profile_grade_snapshot_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_grade_snapshot" ADD CONSTRAINT "profile_grade_snapshot_scan_same_candidate_fk" FOREIGN KEY ("scan_id","candidate_id") REFERENCES "public"."profile_scan"("id","candidate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "profile_grade_snapshot_candidate_idx" ON "profile_grade_snapshot" USING btree ("candidate_id","created_at");--> statement-breakpoint
-- Grade snapshots are append-only (NS-556, ADR-0012): each scan adds one. Reuses the Approval
-- Gate's reject function (migration 0016), then grants the app role by the NS-212 rule.
CREATE TRIGGER profile_grade_snapshot_no_update_or_delete
  BEFORE UPDATE OR DELETE ON profile_grade_snapshot
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER profile_grade_snapshot_no_truncate
  BEFORE TRUNCATE ON profile_grade_snapshot
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
