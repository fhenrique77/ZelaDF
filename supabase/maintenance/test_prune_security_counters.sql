-- Run via psql -X -v ON_ERROR_STOP=1 -f this-file against an isolated test DB only.
-- Local demo reports are permitted; real accounts and existing counters are not.
-- All fixtures and maintenance changes roll back. Never run against production.
BEGIN;
SET LOCAL statement_timeout='5s';
SET LOCAL lock_timeout='1s';
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM auth.users)
 OR EXISTS(SELECT 1 FROM zeladf_private.report_vote_quota_events)
 OR EXISTS(SELECT 1 FROM zeladf_rate_limit.buckets) THEN
  RAISE EXCEPTION 'Retention test requires an isolated database without accounts or counters';
 END IF;
END $$;
INSERT INTO auth.users(id,email) VALUES('97530000-0000-4000-8000-000000000001','retention-9753@example.invalid');
INSERT INTO zeladf_private.report_vote_quota_events(user_id,created_at)
SELECT '97530000-0000-4000-8000-000000000001',clock_timestamp()-interval '2 hours' FROM generate_series(1,1001);
INSERT INTO zeladf_private.report_vote_quota_events(user_id,created_at) VALUES ('97530000-0000-4000-8000-000000000001',clock_timestamp()-interval '59 minutes'),('97530000-0000-4000-8000-000000000001',clock_timestamp()-interval '62 minutes');
INSERT INTO zeladf_rate_limit.buckets(scope,subject_hash,window_start,hits) VALUES ('account_write',repeat('c',64),date_trunc('minute',clock_timestamp())-interval '5 minutes',30),('account_write',repeat('d',64),date_trunc('minute',clock_timestamp()),29),('account_write',repeat('e',64),date_trunc('minute',clock_timestamp())-interval '2 minutes',30);
\ir prune_security_counters.sql
DO $$ BEGIN
 IF (SELECT count(*) FROM zeladf_private.report_vote_quota_events WHERE user_id='97530000-0000-4000-8000-000000000001')<>3 THEN RAISE EXCEPTION 'Batch bound or retention failed'; END IF;
 IF EXISTS (SELECT 1 FROM zeladf_rate_limit.buckets WHERE subject_hash=repeat('c',64)) OR (SELECT count(*) FROM zeladf_rate_limit.buckets WHERE subject_hash IN(repeat('d',64),repeat('e',64)))<>2 THEN RAISE EXCEPTION 'Bucket cleanup incorrect'; END IF;
END $$;
\ir prune_security_counters.sql
DO $$ BEGIN
 IF (SELECT count(*) FROM zeladf_private.report_vote_quota_events WHERE user_id='97530000-0000-4000-8000-000000000001')<>2 OR NOT EXISTS(SELECT 1 FROM zeladf_rate_limit.buckets WHERE subject_hash=repeat('d',64) AND hits=29) THEN RAISE EXCEPTION 'Active quota not preserved'; END IF;
END $$;
SELECT 'bounded retention regression passed' AS result;
ROLLBACK;
