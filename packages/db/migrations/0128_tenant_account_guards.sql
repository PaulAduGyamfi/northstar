ALTER TABLE "kill_switch" DROP CONSTRAINT "kill_switch_subsystem_valid";--> statement-breakpoint
ALTER TABLE "tenant_account_status" ADD COLUMN "claim_id" uuid;--> statement-breakpoint
ALTER TABLE "apply_submission" ADD CONSTRAINT "apply_submission_id_candidate_unique" UNIQUE("id","candidate_id");--> statement-breakpoint
ALTER TABLE "tenant_account_status" ADD CONSTRAINT "tenant_account_status_claim_same_candidate_fk" FOREIGN KEY ("claim_id","candidate_id") REFERENCES "public"."apply_submission"("id","candidate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kill_switch" ADD CONSTRAINT "kill_switch_subsystem_valid" CHECK ("kill_switch"."subsystem" ~ '^(auto_apply|outreach_send|inbox_auto_label|vault|push|google_reads|account_create|(source|adapter|agent):[a-z0-9]+([_.-][a-z0-9]+)*)$');--> statement-breakpoint
ALTER TABLE "tenant_account_status" ADD CONSTRAINT "tenant_account_status_claim_only_on_start" CHECK ("tenant_account_status"."claim_id" is null or ("tenant_account_status"."from_status" = 'none' and "tenant_account_status"."to_status" = 'creating'));--> statement-breakpoint
-- The account moves' own rules (NS-322, ADR-0039 item 3), enforced where no code path can skip
-- them: tenant_account_status is append-only, so a wrong row would be permanent. moveAccount
-- (tenant-write.ts) checks the same rules first, as values, and nextAccountStatus
-- (packages/domain, tenant-account.ts) is the move table copied below.
CREATE FUNCTION tenant_account_status_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  current_status text;
BEGIN
  -- One move at a time per tenant: the lock moveAccount and beginAccountCreation already take,
  -- so the status read below can't change before this row commits (ACC-006 in the database).
  PERFORM 1 FROM employer_tenant WHERE id = NEW.tenant_id FOR UPDATE;
  SELECT to_status INTO current_status FROM tenant_account_status
    WHERE tenant_id = NEW.tenant_id ORDER BY position DESC LIMIT 1;
  -- A move starts from the tenant's current status (none until its first move).
  IF NEW.from_status <> coalesce(current_status, 'none') THEN
    RAISE EXCEPTION 'an account move must start from the current status'
      USING ERRCODE = 'check_violation';
  END IF;
  -- Only the moves nextAccountStatus allows.
  IF NOT (
       (NEW.from_status = 'none' AND NEW.to_status IN ('creating', 'needs_human'))
    OR (NEW.from_status = 'creating' AND NEW.to_status IN ('verifying', 'active', 'needs_human'))
    OR (NEW.from_status = 'verifying' AND NEW.to_status IN ('active', 'needs_human'))
    OR (NEW.from_status = 'active' AND NEW.to_status IN ('locked', 'needs_human'))
    OR (NEW.from_status = 'locked' AND NEW.to_status IN ('active', 'needs_human'))
    OR (NEW.from_status = 'needs_human' AND NEW.to_status IN ('active', 'none'))
  ) THEN
    RAISE EXCEPTION 'that account move isn''t allowed' USING ERRCODE = 'check_violation';
  END IF;
  -- Only Paul takes an account out of needs_human.
  IF NEW.from_status = 'needs_human' AND NEW.actor <> 'user' THEN
    RAISE EXCEPTION 'only Paul moves an account out of needs_human'
      USING ERRCODE = 'check_violation';
  END IF;
  -- The paul_owned reason belongs to Paul's own mark alone, and that move needs it.
  IF (NEW.reason = 'paul_owned' OR (NEW.from_status = 'none' AND NEW.to_status = 'needs_human'))
     AND NOT (NEW.from_status = 'none' AND NEW.to_status = 'needs_human'
              AND NEW.reason = 'paul_owned' AND NEW.actor = 'user') THEN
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
-- No new table or append-only trigger: this re-grant changes nothing today, and is kept so the app
-- role's grants are rebuilt after every migration, as the others do.
SELECT northstar_grant_app_role();
