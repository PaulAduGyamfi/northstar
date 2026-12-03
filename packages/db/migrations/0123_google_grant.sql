CREATE TABLE "google_grant" (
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
	CONSTRAINT "google_grant_one_per_candidate" UNIQUE("candidate_id"),
	CONSTRAINT "google_grant_master_key_id_valid" CHECK ("google_grant"."master_key_id" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "google_grant_sizes" CHECK (octet_length("google_grant"."wrapped_key_iv") = 12 and octet_length("google_grant"."iv") = 12
        and octet_length("google_grant"."wrapped_key_tag") = 16 and octet_length("google_grant"."tag") = 16
        and octet_length("google_grant"."wrapped_key") = 32
        and octet_length("google_grant"."ciphertext") between 1 and 2048)
);
--> statement-breakpoint
CREATE TABLE "google_grant_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_grant_event_kind_valid" CHECK ("google_grant_event"."kind" in ('connected', 'disconnected', 'revoke_failed', 'broken'))
);
--> statement-breakpoint
ALTER TABLE "kill_switch" DROP CONSTRAINT "kill_switch_subsystem_valid";--> statement-breakpoint
ALTER TABLE "google_grant" ADD CONSTRAINT "google_grant_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_grant_event" ADD CONSTRAINT "google_grant_event_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kill_switch" ADD CONSTRAINT "kill_switch_subsystem_valid" CHECK ("kill_switch"."subsystem" ~ '^(auto_apply|outreach_send|inbox_auto_label|vault|push|google_reads|(source|adapter|agent):[a-z0-9]+([_.-][a-z0-9]+)*)$');
