-- What happened to a stored Google grant is append-only (NS-320, ADR-0040, ADR-0012). The grant
-- row itself is not: Disconnect deletes the sealed copy. Reuses the Approval Gate's reject
-- function (migration 0016), then grants the app role by the NS-212 rule (migration 0065).
CREATE TRIGGER google_grant_event_no_update_or_delete
  BEFORE UPDATE OR DELETE ON google_grant_event
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER google_grant_event_no_truncate
  BEFORE TRUNCATE ON google_grant_event
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
