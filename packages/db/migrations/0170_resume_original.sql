ALTER TABLE "stored_file" DROP CONSTRAINT "stored_file_content_type";
--> statement-breakpoint
ALTER TABLE "stored_file" ADD CONSTRAINT "stored_file_content_type" CHECK ("content_type" IN ('application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'));
--> statement-breakpoint
ALTER TABLE "profile_source" ADD COLUMN "original_sha256" text;
--> statement-breakpoint
ALTER TABLE "profile_source" ADD CONSTRAINT "profile_source_original_fk" FOREIGN KEY ("candidate_id", "original_sha256") REFERENCES "stored_file" ("candidate_id", "sha256");
