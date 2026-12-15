ALTER TABLE "linkedin_alert_lead" ADD COLUMN "employer_url" text;--> statement-breakpoint
ALTER TABLE "linkedin_alert_lead" ADD CONSTRAINT "linkedin_lead_employer_url_valid" CHECK ("linkedin_alert_lead"."employer_url" is null or ("linkedin_alert_lead"."employer_url" like 'https://_%' and length("linkedin_alert_lead"."employer_url") <= 2048));
