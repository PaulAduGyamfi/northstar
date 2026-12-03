-- The starter's record of started rounds is append-only (NS-286, ADR-0012): a round is recorded
-- once and never edited or removed. Reuses the Approval Gate's reject function (migration 0016),
-- then grants the app role by the NS-212 rule (migration 0065).
CREATE TRIGGER submission_run_start_no_update_or_delete
  BEFORE UPDATE OR DELETE ON submission_run_start
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER submission_run_start_no_truncate
  BEFORE TRUNCATE ON submission_run_start
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
