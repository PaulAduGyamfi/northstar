-- Profile scans and findings are append-only (NS-530 slice 5, ADR-0012): a new run is a new scan
-- row. Reuses the Approval Gate's reject function (migration 0016), then grants the app role by the
-- NS-212 rule (migration 0065).
CREATE TRIGGER profile_scan_no_update_or_delete
  BEFORE UPDATE OR DELETE ON profile_scan
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER profile_scan_no_truncate
  BEFORE TRUNCATE ON profile_scan
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER profile_finding_no_update_or_delete
  BEFORE UPDATE OR DELETE ON profile_finding
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER profile_finding_no_truncate
  BEFORE TRUNCATE ON profile_finding
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
