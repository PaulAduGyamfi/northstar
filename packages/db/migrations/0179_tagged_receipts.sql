CREATE TABLE "mail_receipt_check" (
	"link_id" uuid PRIMARY KEY NOT NULL,
	"matched" boolean NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "handoff_receipt_scan" (
	"handoff_id" uuid NOT NULL,
	"through" text NOT NULL,
	"scanned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "handoff_receipt_scan_handoff_id_through_pk" PRIMARY KEY("handoff_id","through"),
	CONSTRAINT "handoff_receipt_scan_progress" CHECK ("handoff_receipt_scan"."through" = 'done' or "handoff_receipt_scan"."through" ~ '^[0-9a-f]{1,32}$')
);
--> statement-breakpoint
ALTER TABLE "mail_receipt_check" ADD CONSTRAINT "mail_receipt_check_link_id_mail_link_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."mail_link"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoff_receipt_scan" ADD CONSTRAINT "handoff_receipt_scan_handoff_id_apply_handoff_id_fk" FOREIGN KEY ("handoff_id") REFERENCES "public"."apply_handoff"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TRIGGER handoff_receipt_scan_no_update_or_delete
  BEFORE UPDATE OR DELETE ON handoff_receipt_scan
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER handoff_receipt_scan_no_truncate
  BEFORE TRUNCATE ON handoff_receipt_scan
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER mail_receipt_check_no_update_or_delete
  BEFORE UPDATE OR DELETE ON mail_receipt_check
  FOR EACH ROW EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
CREATE TRIGGER mail_receipt_check_no_truncate
  BEFORE TRUNCATE ON mail_receipt_check
  FOR EACH STATEMENT EXECUTE FUNCTION approval_reject_change();
--> statement-breakpoint
SELECT northstar_grant_app_role();
--> statement-breakpoint
-- Post-submit challenges can also leave a real application behind. They require the extra
-- receipt check against the application's own tag and a message newer than its last press.
CREATE OR REPLACE FUNCTION apply_handoff_done_mail_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  eligible boolean;
BEGIN
  IF NEW.outcome <> 'mail_confirmed' THEN
    RETURN NEW;
  END IF;
  SELECT h.stage = 'form' AND s.status = 'needs_human'
    AND EXISTS (SELECT 1 FROM apply_submission_press p WHERE p.submission_id = s.id)
    AND (s.reason IN ('no_confirmation', 'driver_error', 'outcome_unknown')
      OR (s.reason IN ('captcha', 'mfa') AND EXISTS (
        SELECT 1 FROM mail_link l
        JOIN mail_receipt_check r ON r.link_id = l.id AND r.matched
        JOIN mail_tag t ON t.candidate_id = l.candidate_id AND t.application_id = l.application_id
        WHERE l.candidate_id = s.candidate_id AND l.application_id = s.application_id
          AND l.step = 'tag' AND l.sender_verified AND l.verified_by IN ('company', 'ats')
          AND l.received_at > (SELECT max(p.pressed_at) FROM apply_submission_press p WHERE p.submission_id = s.id)
      )))
    INTO eligible
    FROM apply_handoff h
    JOIN apply_submission s ON s.id = h.submission_id AND s.candidate_id = h.candidate_id
    WHERE h.id = NEW.handoff_id AND h.candidate_id = NEW.candidate_id
    FOR UPDATE OF h;
  IF eligible IS NOT TRUE THEN
    RAISE EXCEPTION 'apply_handoff_done: an email clears only a pressed form stop that may have gone out'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
