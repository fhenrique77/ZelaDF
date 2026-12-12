-- Synthetic contract. Assertions raise on failure; no persistent fixtures.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(1);
INSERT INTO auth.users(id,email) VALUES
('91000000-0000-0000-0000-000000000001','vote-quota-one@example.invalid'),
('91000000-0000-0000-0000-000000000002','vote-quota-two@example.invalid');
INSERT INTO public.reports(id,category,title,description,ra,address,lat,lng,status,confirmations,author_id,author_name) VALUES
('92000000-0000-0000-0000-000000000001','buraco','Vote quota synthetic','Synthetic','Plano Piloto','Synthetic',-15.79,-47.88,'aberto',0,'91000000-0000-0000-0000-000000000001','Cidadão');
SELECT set_config('request.jwt.claim.sub','91000000-0000-0000-0000-000000000001',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
SELECT public.accept_community_terms('2026-09-13');
DO $$ BEGIN
 FOR i IN 1..60 LOOP PERFORM public.set_report_vote('92000000-0000-0000-0000-000000000001',i%2=1,'synthetic'); END LOOP;
 PERFORM public.set_report_vote('92000000-0000-0000-0000-000000000001',false,'synthetic');
 BEGIN
  PERFORM public.set_report_vote('92000000-0000-0000-0000-000000000001',true,'synthetic');
  RAISE EXCEPTION 'Expected PT429 on vote change 61';
 EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL; END;
 IF (SELECT confirmations FROM public.reports WHERE id='92000000-0000-0000-0000-000000000001')<>0 THEN
  RAISE EXCEPTION 'Rejected vote changed confirmations'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM zeladf_private.report_vote_quota_events WHERE user_id='91000000-0000-0000-0000-000000000001')<>60 THEN RAISE EXCEPTION 'Wrong quota usage'; END IF;
 IF has_table_privilege('authenticated','zeladf_private.report_vote_quota_events','SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('anon','zeladf_private.report_vote_quota_events','SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Quota grants unsafe'; END IF;
 IF has_function_privilege('authenticated','zeladf_private.set_report_vote(uuid,boolean,text)','EXECUTE') OR has_function_privilege('anon','public.set_report_vote(uuid,boolean,text)','EXECUTE') THEN RAISE EXCEPTION 'RPC grants unsafe'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','91000000-0000-0000-0000-000000000002',true);
SET LOCAL ROLE authenticated;
SELECT public.accept_community_terms('2026-09-13');
SELECT * FROM public.set_report_vote('92000000-0000-0000-0000-000000000001',true,'synthetic-two');
RESET ROLE;
UPDATE zeladf_private.report_vote_quota_events SET created_at=pg_catalog.clock_timestamp()-interval '61 minutes' WHERE user_id='91000000-0000-0000-0000-000000000001';
SELECT set_config('request.jwt.claim.sub','91000000-0000-0000-0000-000000000001',true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.set_report_vote('92000000-0000-0000-0000-000000000001',true,'synthetic');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM zeladf_private.report_vote_quota_events WHERE user_id='91000000-0000-0000-0000-000000000001')<>1 THEN RAISE EXCEPTION 'Expired quota not renewed'; END IF;
 IF (SELECT confirmations FROM public.reports WHERE id='92000000-0000-0000-0000-000000000001')<>2 THEN RAISE EXCEPTION 'Wrong final counter'; END IF;
END $$;

SELECT pass('rolling vote quota: limit, idempotency, isolation, grants and expiration');
SELECT * FROM finish();
ROLLBACK;
