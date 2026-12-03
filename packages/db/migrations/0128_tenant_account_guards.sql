ALTER TABLE "kill_switch" DROP CONSTRAINT "kill_switch_subsystem_valid";--> statement-breakpoint
ALTER TABLE "tenant_account_status" ADD COLUMN "claim_id" uuid;--> statement-breakpoint
ALTER TABLE "tenant_account_status" ADD CONSTRAINT "tenant_account_status_claim_id_apply_submission_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."apply_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kill_switch" ADD CONSTRAINT "kill_switch_subsystem_valid" CHECK ("kill_switch"."subsystem" ~ '^(auto_apply|outreach_send|inbox_auto_label|vault|push|google_reads|account_create|(source|adapter|agent):[a-z0-9]+([_.-][a-z0-9]+)*)$');--> statement-breakpoint
ALTER TABLE "tenant_account_status" ADD CONSTRAINT "tenant_account_status_claim_only_on_start" CHECK ("tenant_account_status"."claim_id" is null or ("tenant_account_status"."from_status" = 'none' and "tenant_account_status"."to_status" = 'creating'));--> statement-breakpoint
-- Paul's "I already have an account here" mark (NS-322, ADR-0039 item 3), enforced where no code
-- path can skip it: tenant_account_status is append-only, so a wrong row would be permanent.
-- moveAccount (tenant-write.ts) checks the same rules first, as values.
CREATE FUNCTION tenant_account_status_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  -- The paul_owned reason belongs to Paul's own mark alone.
  IF NEW.reason = 'paul_owned'
     AND NOT (NEW.from_status = 'none' AND NEW.to_status = 'needs_human' AND NEW.actor = 'user') THEN
    RAISE EXCEPTION 'paul_owned is only Paul''s own mark' USING ERRCODE = 'check_violation';
  END IF;
  -- Straight from none to needs_human is only that mark.
  IF NEW.from_status = 'none' AND NEW.to_status = 'needs_human'
     AND NOT (NEW.reason = 'paul_owned' AND NEW.actor = 'user') THEN
    RAISE EXCEPTION 'none to needs_human is only Paul''s own mark' USING ERRCODE = 'check_violation';
  END IF;
  -- A tenant Paul ever marked his own never goes back to none, so no account starts beside his.
  IF NEW.to_status = 'none' AND EXISTS (
       SELECT 1 FROM tenant_account_status
       WHERE tenant_id = NEW.tenant_id AND reason = 'paul_owned'
     ) THEN
    RAISE EXCEPTION 'a tenant Paul marked his own never goes back to none'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER tenant_account_status_guard
  BEFORE INSERT ON tenant_account_status
  FOR EACH ROW EXECUTE FUNCTION tenant_account_status_guard();
--> statement-breakpoint
SELECT northstar_grant_app_role();
