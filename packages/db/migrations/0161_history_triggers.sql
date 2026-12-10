-- History the database now guards too (NS-423). Search preferences (one row per version), fit
-- scores (one per job, preference version, resume import and fingerprint) and a job's sources (a
-- merge adds a row) are written only by inserts, but until now only by convention: nothing stopped
-- an UPDATE or DELETE that would rewrite why a job was scored or where it came from.
CREATE FUNCTION history_reject_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER search_preference_no_update_or_delete
  BEFORE UPDATE OR DELETE ON search_preference
  FOR EACH ROW EXECUTE FUNCTION history_reject_change();
--> statement-breakpoint
CREATE TRIGGER search_preference_no_truncate
  BEFORE TRUNCATE ON search_preference
  FOR EACH STATEMENT EXECUTE FUNCTION history_reject_change();
--> statement-breakpoint
CREATE TRIGGER fit_score_no_update_or_delete
  BEFORE UPDATE OR DELETE ON fit_score
  FOR EACH ROW EXECUTE FUNCTION history_reject_change();
--> statement-breakpoint
CREATE TRIGGER fit_score_no_truncate
  BEFORE TRUNCATE ON fit_score
  FOR EACH STATEMENT EXECUTE FUNCTION history_reject_change();
--> statement-breakpoint
CREATE TRIGGER job_source_no_update_or_delete
  BEFORE UPDATE OR DELETE ON job_source
  FOR EACH ROW EXECUTE FUNCTION history_reject_change();
--> statement-breakpoint
CREATE TRIGGER job_source_no_truncate
  BEFORE TRUNCATE ON job_source
  FOR EACH STATEMENT EXECUTE FUNCTION history_reject_change();
--> statement-breakpoint
-- The app role keeps SELECT and INSERT only on them (migration 0065's rule for *_reject_change).
SELECT northstar_grant_app_role();
