-- Operational provisioning only; run once in the explicitly verified staging project.
-- Do NOT add passwords to this file or run in production before backup/reconciliation.
CREATE ROLE zeladf_api_limiter_login NOLOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 4 PASSWORD NULL;
CREATE ROLE zeladf_photo_attester_login NOLOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 4 PASSWORD NULL;
GRANT zeladf_api_limiter TO zeladf_api_limiter_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
GRANT zeladf_photo_attester TO zeladf_photo_attester_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
