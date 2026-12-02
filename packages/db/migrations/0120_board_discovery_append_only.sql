-- Board discovery's log is append-only (NS-317 slice 1, ADR-0012): a board found once stays found,
-- so discovery never adds a board Paul removed. Reuses the Approval Gate's reject function
-- (migration 0016), then grants the app role by the NS-212 rule (migration 0065).
CREATE TRIGGER board_discovery_no_update_or_delete
  BEFORE UPDATE OR DELETE ON board_discovery
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER board_discovery_no_truncate
  BEFORE TRUNCATE ON board_discovery
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
