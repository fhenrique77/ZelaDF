BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(1);
INSERT INTO auth.users(id,email) VALUES ('94000000-0000-0000-0000-000000000001','photo-attestation@example.invalid');
INSERT INTO storage.objects(id,bucket_id,name,owner_id,version) VALUES
('95000000-0000-0000-0000-000000000001','report-photos','94000000-0000-0000-0000-000000000001/96000000-0000-0000-0000-000000000001.jpg','94000000-0000-0000-0000-000000000001','synthetic-v1');
DO $$ BEGIN
 IF has_schema_privilege('authenticated','zeladf_photo_security','USAGE')
 OR has_function_privilege('authenticated','zeladf_photo_security.attest(text,uuid,uuid,text)','EXECUTE')
 OR has_function_privilege('anon','zeladf_photo_security.attest(text,uuid,uuid,text)','EXECUTE')
 OR has_table_privilege('zeladf_photo_attester','zeladf_photo_security.attestations','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('zeladf_photo_attester','public.reports','SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Unsafe attestation privileges'; END IF;
 IF zeladf_photo_security.has_attestation('94000000-0000-0000-0000-000000000001/96000000-0000-0000-0000-000000000001.jpg','94000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'Raw object accepted'; END IF;
END $$;
UPDATE zeladf_photo_security.settings SET enforced=true WHERE singleton;
SELECT set_config('request.jwt.claim.sub','94000000-0000-0000-0000-000000000001',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claims','{"iss":"https://staging.invalid/auth/v1"}',true);
SET LOCAL ROLE authenticated;
SELECT public.accept_community_terms('2026-09-13');
DO $$ BEGIN
 BEGIN
 INSERT INTO public.reports(category,title,ra,address,lat,lng,photo_url)
 VALUES('buraco','Raw photo','Plano Piloto','Synthetic',-15.79,-47.88,'https://staging.invalid/storage/v1/object/public/report-photos/94000000-0000-0000-0000-000000000001/96000000-0000-0000-0000-000000000001.jpg');
 RAISE EXCEPTION 'Raw attachment was accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
END $$;
RESET ROLE;
GRANT zeladf_photo_attester TO postgres WITH SET TRUE;
SET LOCAL ROLE zeladf_photo_attester;
DO $$ BEGIN
 IF zeladf_photo_security.attest('94000000-0000-0000-0000-000000000001/96000000-0000-0000-0000-000000000001.jpg','94000000-0000-0000-0000-000000000001','95000000-0000-0000-0000-000000000002',repeat('a',64))
 THEN RAISE EXCEPTION 'Wrong object accepted'; END IF;
 IF NOT zeladf_photo_security.attest('94000000-0000-0000-0000-000000000001/96000000-0000-0000-0000-000000000001.jpg','94000000-0000-0000-0000-000000000001','95000000-0000-0000-0000-000000000001',repeat('a',64))
 THEN RAISE EXCEPTION 'Attestation failed'; END IF;
 IF zeladf_photo_security.has_attestation('94000000-0000-0000-0000-000000000001/96000000-0000-0000-0000-000000000001.jpg','94000000-0000-0000-0000-000000000001',repeat('b',64))
 THEN RAISE EXCEPTION 'Different input accepted'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
INSERT INTO public.reports(category,title,ra,address,lat,lng,photo_url)
 VALUES('buraco','Sanitized photo','Plano Piloto','Synthetic',-15.79,-47.88,'https://staging.invalid/storage/v1/object/public/report-photos/94000000-0000-0000-0000-000000000001/96000000-0000-0000-0000-000000000001.jpg');
DO $$ BEGIN
 IF NOT public.report_photo_downloadable('94000000-0000-0000-0000-000000000001/96000000-0000-0000-0000-000000000001.jpg','94000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'Attested object not downloadable'; END IF;
END $$;
RESET ROLE;
UPDATE storage.objects SET version='synthetic-v2' WHERE id='95000000-0000-0000-0000-000000000001';
DO $$ BEGIN
 IF zeladf_photo_security.has_attestation('94000000-0000-0000-0000-000000000001/96000000-0000-0000-0000-000000000001.jpg','94000000-0000-0000-0000-000000000001')
 OR public.report_photo_downloadable('94000000-0000-0000-0000-000000000001/96000000-0000-0000-0000-000000000001.jpg','94000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'Modified object retained attestation'; END IF;
END $$;

SELECT pass('photo publication requires private version-bound attestation');
SELECT * FROM finish();
ROLLBACK;
