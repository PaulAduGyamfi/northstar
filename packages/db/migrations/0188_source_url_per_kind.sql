ALTER TABLE "job_source" DROP CONSTRAINT "job_source_url_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "job_source_url_unique" ON "job_source" USING btree ("candidate_id","url") WHERE "job_source"."method" <> 'provider';--> statement-breakpoint
CREATE UNIQUE INDEX "job_source_provider_url_unique" ON "job_source" USING btree ("candidate_id","url") WHERE "job_source"."method" = 'provider';
