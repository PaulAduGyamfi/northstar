CREATE TABLE "profile_address" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "profile_address_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"candidate_id" uuid NOT NULL,
	"country" text NOT NULL,
	"address_line_1" text NOT NULL,
	"address_line_2" text,
	"city" text NOT NULL,
	"region" text NOT NULL,
	"postal_code" text NOT NULL,
	"county" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profile_address_position_unique" UNIQUE("position"),
	CONSTRAINT "profile_address_country_shape" CHECK (char_length("profile_address"."country") BETWEEN 1 AND 100),
	CONSTRAINT "profile_address_line_1_shape" CHECK (char_length("profile_address"."address_line_1") BETWEEN 1 AND 200),
	CONSTRAINT "profile_address_line_2_shape" CHECK ("profile_address"."address_line_2" IS NULL OR char_length("profile_address"."address_line_2") BETWEEN 1 AND 200),
	CONSTRAINT "profile_address_city_shape" CHECK (char_length("profile_address"."city") BETWEEN 1 AND 100),
	CONSTRAINT "profile_address_region_shape" CHECK (char_length("profile_address"."region") BETWEEN 1 AND 100),
	CONSTRAINT "profile_address_postal_code_shape" CHECK (char_length("profile_address"."postal_code") BETWEEN 1 AND 20),
	CONSTRAINT "profile_address_county_shape" CHECK ("profile_address"."county" IS NULL OR char_length("profile_address"."county") BETWEEN 1 AND 100),
	CONSTRAINT "profile_address_no_control_chars" CHECK (("profile_address"."country" || "profile_address"."address_line_1" || coalesce("profile_address"."address_line_2", '') || "profile_address"."city" || "profile_address"."region" || "profile_address"."postal_code" || coalesce("profile_address"."county", '')) !~ '[[:cntrl:]]')
);
--> statement-breakpoint
ALTER TABLE "profile_address" ADD CONSTRAINT "profile_address_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Paul's postal address is append-only (NS-391, ADR-0012): a change is a new row, never an edit.
-- Reuses the Approval Gate's reject function (migration 0016), then grants the app role by the
-- NS-212 rule (migration 0065).
CREATE TRIGGER profile_address_no_update_or_delete
  BEFORE UPDATE OR DELETE ON profile_address
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER profile_address_no_truncate
  BEFORE TRUNCATE ON profile_address
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
