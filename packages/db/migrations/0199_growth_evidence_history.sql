CREATE TABLE "growth_evidence_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "growth_evidence_history_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"candidate_id" uuid NOT NULL,
	"source_kind" text NOT NULL,
	"external_id" text NOT NULL,
	"body" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "growth_evidence_shape" CHECK ((
 jsonb_typeof("growth_evidence_history"."body")='object' AND
 "growth_evidence_history"."body"->>'candidateId'="growth_evidence_history"."candidate_id"::text AND
 "growth_evidence_history"."body"->>'sourceKind'="growth_evidence_history"."source_kind" AND
 "growth_evidence_history"."body"->>'externalId'="growth_evidence_history"."external_id" AND
 length("growth_evidence_history"."external_id") between 1 and 160 AND
 length("growth_evidence_history"."source_kind") between 1 and 40 AND
 "growth_evidence_history"."body"->>'contentHash' ~ '^[a-f0-9]{64}$' AND
 "growth_evidence_history"."body"->>'evidenceTier' IN ('learning','coursework','applied_project','production','verified_credential') AND
 jsonb_typeof("growth_evidence_history"."body"->'skills')='array' AND
 jsonb_typeof("growth_evidence_history"."body"->'confirmedSkills')='array' AND
 "growth_evidence_history"."body"->'skills' @> ("growth_evidence_history"."body"->'confirmedSkills') AND
 "growth_evidence_history"."body"->>'confirmationState' IN ('pending','confirmed','rejected') AND
 (("growth_evidence_history"."body"->>'confirmationState'='confirmed')=(jsonb_array_length("growth_evidence_history"."body"->'confirmedSkills')>0))
 ) IS TRUE)
);
--> statement-breakpoint
ALTER TABLE "growth_evidence_history" ADD CONSTRAINT "growth_evidence_history_candidate_id_candidate_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "growth_evidence_latest" ON "growth_evidence_history" USING btree ("candidate_id","source_kind","external_id","position");
--> statement-breakpoint
CREATE TRIGGER growth_evidence_no_update_or_delete
 BEFORE UPDATE OR DELETE ON growth_evidence_history
 FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER growth_evidence_no_truncate
 BEFORE TRUNCATE ON growth_evidence_history
 FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
