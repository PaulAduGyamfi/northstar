-- Paul's feature settings are append-only (NS-319, ADR-0035, ADR-0012): a change is a new row,
-- never an edit. Reuses the Approval Gate's reject function (migration 0016), then grants the app
-- role by the NS-212 rule (migration 0065).
CREATE TRIGGER feature_setting_no_update_or_delete
  BEFORE UPDATE OR DELETE ON feature_setting
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER feature_setting_no_truncate
  BEFORE TRUNCATE ON feature_setting
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
