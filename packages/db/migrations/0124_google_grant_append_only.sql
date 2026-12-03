-- What happened to a stored Google grant is append-only (NS-320, ADR-0040, ADR-0012). Reuses the
-- Approval Gate's reject function (migration 0016).
CREATE TRIGGER google_grant_event_no_update_or_delete
  BEFORE UPDATE OR DELETE ON google_grant_event
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER google_grant_event_no_truncate
  BEFORE TRUNCATE ON google_grant_event
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
-- The grant itself allows exactly two writes: an insert (Connect) and a delete of one row
-- (Disconnect, which must really remove the sealed copy, #566). Never an update, which could swap
-- sealed bytes in place, and never a truncate. The function is deliberately not named
-- *_reject_change: the table is not append-only, so the app role keeps DELETE (migration 0065's
-- rule) while this trigger refuses the update that grant also carries.
CREATE FUNCTION google_grant_refuse_update() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'google_grant is never updated: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER google_grant_no_update
  BEFORE UPDATE ON google_grant
  FOR EACH ROW EXECUTE FUNCTION google_grant_refuse_update();
--> statement-breakpoint
CREATE TRIGGER google_grant_no_truncate
  BEFORE TRUNCATE ON google_grant
  FOR EACH STATEMENT EXECUTE FUNCTION google_grant_refuse_update();
--> statement-breakpoint
SELECT northstar_grant_app_role();
