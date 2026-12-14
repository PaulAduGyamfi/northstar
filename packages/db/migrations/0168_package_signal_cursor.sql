CREATE TABLE "package_signal_cursor" (
  "candidate_id" uuid PRIMARY KEY REFERENCES "candidate"("id"),
  "last_request_id" uuid
);
--> statement-breakpoint
SELECT northstar_grant_app_role();
