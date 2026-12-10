-- Supabase / PostgreSQL hardening for Optical Community.
-- Run as the database owner / migration role, not as app_runtime.
-- Replace REPLACE_WITH_STRONG_PASSWORD before running.

-- 1. Create a dedicated non-superuser runtime role.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    EXECUTE 'CREATE ROLE app_runtime LOGIN PASSWORD ''REPLACE_WITH_STRONG_PASSWORD'' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT';
  END IF;
END $$;

-- 2. Grant schema and table access to the runtime role only.
GRANT USAGE ON SCHEMA public TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_runtime;

-- 3. Revoke direct table access from Supabase public roles.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;

-- 4. Enable RLS on every application table.
DO $$
DECLARE table_name text;
BEGIN
  FOR table_name IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
  END LOOP;
END $$;

-- 5. Allow the runtime role to operate while leaving anon/authenticated with no policy.
--    schema_migrations is migration metadata: the runtime role never reads or
--    writes it, so it is excluded and has no runtime access.
DO $$
DECLARE table_name text;
BEGIN
  FOR table_name IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> 'schema_migrations'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS app_runtime_full_access ON public.%I', table_name);
    EXECUTE format(
      'CREATE POLICY app_runtime_full_access ON public.%I FOR ALL TO app_runtime USING (true) WITH CHECK (true)',
      table_name
    );
  END LOOP;
END $$;

REVOKE ALL ON TABLE schema_migrations FROM app_runtime;

-- 6. Use DATABASE_URL for app_runtime and DATABASE_MIGRATION_URL for schema/admin changes.
--    Do not expose DATABASE_MIGRATION_URL to the browser.