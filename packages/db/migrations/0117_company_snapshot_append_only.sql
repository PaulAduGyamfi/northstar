-- Company snapshots are append-only (NS-283 slice 2, ADR-0012): a changed snapshot is a new
-- version row. Reuses the Approval Gate's reject function (migration 0016), then grants the app
-- role by the NS-212 rule (migration 0065).
CREATE TRIGGER company_snapshot_no_update_or_delete
  BEFORE UPDATE OR DELETE ON company_snapshot
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER company_snapshot_no_truncate
  BEFORE TRUNCATE ON company_snapshot
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
