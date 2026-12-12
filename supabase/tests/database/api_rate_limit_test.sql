BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(1);
DO $$ BEGIN
 IF has_schema_privilege('anon','zeladf_rate_limit','USAGE') OR has_schema_privilege('authenticated','zeladf_rate_limit','USAGE')
 OR has_function_privilege('anon','zeladf_rate_limit.consume(text,text)','EXECUTE')
 OR has_function_privilege('authenticated','zeladf_rate_limit.consume(text,text)','EXECUTE')
 OR has_table_privilege('zeladf_api_limiter','zeladf_rate_limit.buckets','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('zeladf_api_limiter','public.reports','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'Unsafe limiter privileges'; END IF;
END $$;
-- Membership change only in this rolled-back test transaction.
GRANT zeladf_api_limiter TO postgres WITH SET TRUE;
SET LOCAL ROLE zeladf_api_limiter;
DO $$ DECLARE retry integer; BEGIN
 FOR i IN 1..30 LOOP
  IF zeladf_rate_limit.consume('account_write',repeat('a',64))<>0 THEN RAISE EXCEPTION 'Early limit'; END IF;
 END LOOP;
 retry:=zeladf_rate_limit.consume('account_write',repeat('a',64));
 IF retry NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'Missing retry'; END IF;
 IF zeladf_rate_limit.consume('account_write',repeat('b',64))<>0 OR zeladf_rate_limit.consume('account_read',repeat('a',64))<>0 THEN RAISE EXCEPTION 'Buckets not isolated'; END IF;
 BEGIN PERFORM zeladf_rate_limit.consume('bad',repeat('a',64)); RAISE EXCEPTION 'Invalid scope accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 BEGIN PERFORM zeladf_rate_limit.consume('ip','not-a-hash'); RAISE EXCEPTION 'Invalid key accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT hits FROM zeladf_rate_limit.buckets WHERE scope='account_write' AND subject_hash=repeat('a',64))<>30 THEN RAISE EXCEPTION 'Denied request changed counter'; END IF;
END $$;
UPDATE zeladf_rate_limit.buckets SET window_start=pg_catalog.clock_timestamp()-interval '5 minutes' WHERE scope='account_write' AND subject_hash=repeat('a',64);
SET LOCAL ROLE zeladf_api_limiter;
DO $$ BEGIN
 IF zeladf_rate_limit.consume('account_write',repeat('a',64))<>0 THEN RAISE EXCEPTION 'Window did not renew'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT hits FROM zeladf_rate_limit.buckets WHERE scope='account_write' AND subject_hash=repeat('a',64))<>1 THEN RAISE EXCEPTION 'Wrong renewed count'; END IF;
END $$;

SELECT pass('private shared API rate limit contract');
SELECT * FROM finish();
ROLLBACK;
