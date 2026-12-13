BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(1);
INSERT INTO auth.users(id,email) VALUES
  ('98670000-0000-4000-8000-000000000001','least-privilege@example.invalid');
INSERT INTO public.push_tokens(user_id,token,platform)
SELECT '98670000-0000-4000-8000-000000000001',
       'synthetic-token-' || lpad(g::text, 8, '0'), 'android'
FROM generate_series(1,10) AS g;
INSERT INTO public.push_tokens(user_id,token,platform)
VALUES ('98670000-0000-4000-8000-000000000001','synthetic-token-00000001','android')
ON CONFLICT(token) DO UPDATE SET updated_at=now();
DO $$ BEGIN
  IF (SELECT count(*) FROM public.push_tokens WHERE user_id='98670000-0000-4000-8000-000000000001') <> 10 THEN
    RAISE EXCEPTION 'Refreshing existing token must not increase quota';
  END IF;
  IF has_column_privilege('authenticated','public.report_status_history','changed_by','SELECT')
     OR NOT has_column_privilege('authenticated','public.report_status_history','reason','SELECT') THEN
    RAISE EXCEPTION 'History column grants are not least-privilege';
  END IF;
  IF has_table_privilege('public','public.push_tokens','SELECT') THEN
    RAISE EXCEPTION 'PUBLIC still has push_tokens access';
  END IF;
  BEGIN
    INSERT INTO public.push_tokens(user_id,token,platform) VALUES
      ('98670000-0000-4000-8000-000000000001','synthetic-token-overflow','android');
    RAISE EXCEPTION 'Eleventh push token was accepted';
  EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL;
  END;
END $$;
SELECT pass('history changed_by is not client-readable and push tokens are quota-bounded');
SELECT * FROM finish();
ROLLBACK;
