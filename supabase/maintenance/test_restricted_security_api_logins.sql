-- Verify actual role behavior on the isolated staging database; no persistent fixtures or grants.
BEGIN;
GRANT zeladf_api_limiter_login,zeladf_photo_attester_login TO postgres WITH SET TRUE;
SET LOCAL ROLE zeladf_api_limiter_login;
DO $$ BEGIN
 IF zeladf_rate_limit.consume('account_write',repeat('f',64))<>0 THEN RAISE EXCEPTION 'Limiter failed'; END IF;
 BEGIN PERFORM zeladf_photo_security.has_attestation('synthetic','synthetic',NULL); RAISE EXCEPTION 'Photo scope leaked'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM count(*) FROM public.reports; RAISE EXCEPTION 'Table access leaked'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE zeladf_photo_attester_login;
DO $$ BEGIN
 IF zeladf_photo_security.has_attestation('synthetic','synthetic',NULL) THEN RAISE EXCEPTION 'Unexpected attestation'; END IF;
 BEGIN PERFORM zeladf_rate_limit.consume('account_write',repeat('f',64)); RAISE EXCEPTION 'Rate scope leaked'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM count(*) FROM auth.users; RAISE EXCEPTION 'Auth access leaked'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT 'restricted execution and denial passed' AS result;
ROLLBACK;
