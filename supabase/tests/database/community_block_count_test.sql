BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(1);
INSERT INTO auth.users(id,email) VALUES ('98660000-0000-4000-8000-000000000001','block-count-0@example.invalid'),('98660000-0000-4000-8000-000000000002','block-count-1@example.invalid'),('98660000-0000-4000-8000-000000000003','block-count-2@example.invalid');
INSERT INTO zeladf_private.community_blocks(user_id,blocked_user_id) VALUES ('98660000-0000-4000-8000-000000000001','98660000-0000-4000-8000-000000000002'),('98660000-0000-4000-8000-000000000001','98660000-0000-4000-8000-000000000003'),('98660000-0000-4000-8000-000000000002','98660000-0000-4000-8000-000000000003');
DO $$ BEGIN
 IF has_function_privilege('anon','public.my_community_block_count()','EXECUTE') OR NOT has_function_privilege('authenticated','public.my_community_block_count()','EXECUTE') THEN RAISE EXCEPTION 'Incorrect count grants'; END IF;
END $$;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','98660000-0000-4000-8000-000000000001',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.my_community_block_count()<>2 THEN RAISE EXCEPTION 'Wrong count for first account'; END IF;
 PERFORM set_config('request.jwt.claim.sub','98660000-0000-4000-8000-000000000002',true);
 IF public.my_community_block_count()<>1 THEN RAISE EXCEPTION 'Wrong count for second account'; END IF;
 PERFORM set_config('request.jwt.claim.sub','98660000-0000-4000-8000-000000000003',true);
 IF public.my_community_block_count()<>0 THEN RAISE EXCEPTION 'Unrelated blocks leaked'; END IF;
 PERFORM set_config('request.jwt.claim.sub','98660000-0000-4000-8000-000000000001',true);
 PERFORM public.clear_my_community_blocks();
 IF public.my_community_block_count()<>0 THEN RAISE EXCEPTION 'Count not cleared'; END IF;
 PERFORM set_config('request.jwt.claim.sub','98660000-0000-4000-8000-000000000002',true);
 IF public.my_community_block_count()<>1 THEN RAISE EXCEPTION 'Other account changed'; END IF;
END $$;
RESET ROLE;

SELECT pass('community block count is isolated per account and follows clear');
SELECT * FROM finish();
ROLLBACK;
