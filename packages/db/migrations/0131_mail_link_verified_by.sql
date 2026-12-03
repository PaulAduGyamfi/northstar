ALTER TABLE "mail_link" ADD COLUMN "verified_by" text;--> statement-breakpoint
ALTER TABLE "mail_link" ADD CONSTRAINT "mail_link_verified_by" CHECK ("mail_link"."verified_by" is null or ("mail_link"."verified_by" in ('company', 'ats') and "mail_link"."sender_verified"));
