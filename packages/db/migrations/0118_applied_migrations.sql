-- How many migrations are applied (NS-295): `beta:check` compares it with the committed journal
-- to tell Paul whether database updates are waiting. The app role can't read Drizzle's own table
-- (NS-212: it owns nothing outside public), so this owner-defined function answers with the count
-- only: no rows, hashes or timestamps. A database without the function is older than this
-- migration, which the check reads as "updates are waiting".
-- SECURITY DEFINER runs as the owner, so its search path is pinned and its one table is named in
-- full: nothing the caller puts on its own path can stand in for either.
CREATE FUNCTION northstar_applied_migrations() RETURNS integer
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT count(*)::int FROM drizzle.__drizzle_migrations $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION northstar_applied_migrations() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION northstar_applied_migrations() TO northstar_app;
