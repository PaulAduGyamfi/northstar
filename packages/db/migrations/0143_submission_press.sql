CREATE TABLE "apply_submission_press" (
	"submission_id" uuid PRIMARY KEY NOT NULL,
	"candidate_id" uuid NOT NULL,
	"pressed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "apply_submission_press" ADD CONSTRAINT "apply_submission_press_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_submission_press" ADD CONSTRAINT "apply_submission_press_submission_same_candidate_fk" FOREIGN KEY ("submission_id","candidate_id") REFERENCES "public"."apply_submission"("id","candidate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- A press is append-only (NS-389, ADR-0012): written once, right before the driver presses
-- submit, never edited or removed, so a crash mid-press still counts toward APPLY-007's pacing.
-- Reuses the Approval Gate's reject function (migration 0016).
CREATE TRIGGER apply_submission_press_no_update_or_delete
  BEFORE UPDATE OR DELETE ON apply_submission_press
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER apply_submission_press_no_truncate
  BEFORE TRUNCATE ON apply_submission_press
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
-- Submissions before this migration never recorded a press, so each may have pressed: doubt
-- counts, and the deploy frees no daily slot or gap.
INSERT INTO apply_submission_press (submission_id, candidate_id, pressed_at)
  SELECT id, candidate_id, started_at FROM apply_submission;
--> statement-breakpoint
SELECT northstar_grant_app_role();
