CREATE TABLE "google_write_grant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"master_key_id" text NOT NULL,
	"wrapped_key_iv" "bytea" NOT NULL,
	"wrapped_key" "bytea" NOT NULL,
	"wrapped_key_tag" "bytea" NOT NULL,
	"iv" "bytea" NOT NULL,
	"ciphertext" "bytea" NOT NULL,
	"tag" "bytea" NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_write_grant_one_per_candidate" UNIQUE("candidate_id"),
	CONSTRAINT "google_write_grant_master_key_id_valid" CHECK ("google_write_grant"."master_key_id" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "google_write_grant_sizes" CHECK (octet_length("google_write_grant"."wrapped_key_iv") = 12 and octet_length("google_write_grant"."iv") = 12
        and octet_length("google_write_grant"."wrapped_key_tag") = 16 and octet_length("google_write_grant"."tag") = 16
        and octet_length("google_write_grant"."wrapped_key") = 32
        and octet_length("google_write_grant"."ciphertext") between 1 and 2048)
);
--> statement-breakpoint
CREATE TABLE "google_write_grant_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_write_grant_event_kind_valid" CHECK ("google_write_grant_event"."kind" in ('connected', 'disconnected', 'revoke_failed', 'broken'))
);
--> statement-breakpoint
ALTER TABLE "kill_switch" DROP CONSTRAINT "kill_switch_subsystem_valid";--> statement-breakpoint
ALTER TABLE "google_write_grant" ADD CONSTRAINT "google_write_grant_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_write_grant_event" ADD CONSTRAINT "google_write_grant_event_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kill_switch" ADD CONSTRAINT "kill_switch_subsystem_valid" CHECK ("kill_switch"."subsystem" ~ '^(auto_apply|outreach_send|inbox_auto_label|vault|push|google_reads|google_writes|gmail_drafts|calendar_writes|account_create|(source|adapter|agent):[a-z0-9]+([_.-][a-z0-9]+)*)$');--> statement-breakpoint
-- What happened to the stored Google write grant is append-only (NS-415, ADR-0052), like the read
-- grant's history (migration 0124).
CREATE TRIGGER google_write_grant_event_no_update_or_delete
  BEFORE UPDATE OR DELETE ON google_write_grant_event
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER google_write_grant_event_no_truncate
  BEFORE TRUNCATE ON google_write_grant_event
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
-- The write grant allows exactly an insert (Connect) and a delete of one row (Disconnect), as the
-- read grant does: never an update, which could swap sealed bytes in place, and never a truncate.
-- Not named *_reject_change, so the app role keeps DELETE (migration 0065's rule).
CREATE FUNCTION google_write_grant_refuse_update() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'google_write_grant is never updated: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER google_write_grant_no_update
  BEFORE UPDATE ON google_write_grant
  FOR EACH ROW EXECUTE FUNCTION google_write_grant_refuse_update();
--> statement-breakpoint
CREATE TRIGGER google_write_grant_no_truncate
  BEFORE TRUNCATE ON google_write_grant
  FOR EACH STATEMENT EXECUTE FUNCTION google_write_grant_refuse_update();
--> statement-breakpoint
SELECT northstar_grant_app_role();
