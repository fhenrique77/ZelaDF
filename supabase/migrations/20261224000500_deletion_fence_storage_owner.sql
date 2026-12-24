-- Security audit 2026-12-24 (A3): the account-deletion write fence returns
-- early for service_role, but the Storage API performs object inserts and
-- updates in a service context (see 20261003000500), so an account frozen
-- for deletion could still upload a new photo through the Storage API. The
-- orphan would block the purge inventory and, while the documented public
-- bucket state lasts, would be born publishable.
--
-- PREPARED ONLY. Do not apply before the remote baseline audit (issue #44)
-- and an HTTP staging confirmation that a frozen account's upload is refused
-- while the deletion executor can still delete objects through the Storage
-- API. If another 2026-12-24 migration lands first, renumber this prefix so
-- ordering stays unambiguous.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Storage-specific fence: judge INSERT/UPDATE by the object owner recorded
-- by Storage (and by the owner folder in the path), regardless of the SQL
-- role, instead of trusting the request role. DELETE stays available to the
-- service context so the deletion executor and photo cleanup can purge;
-- a frozen account acting with its own JWT remains fenced as before.
CREATE FUNCTION zeladf_private.deny_deleting_account_storage_write()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  candidate text;
  owners uuid[] := '{}';
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF actor IS NULL
       OR current_setting('request.jwt.claim.role', true) = 'service_role' THEN
      RETURN OLD;
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('zeladf-account-' || actor::text, 0));
    IF EXISTS (SELECT 1 FROM zeladf_private.account_deletion_jobs
               WHERE target_user_id = actor) THEN
      RAISE EXCEPTION 'Account deletion in progress' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  -- Candidate owners: the actor, the recorded owner before/after, and the
  -- owner folder of the path before/after (legacy rows may lack owner_id).
  FOREACH candidate IN ARRAY ARRAY[
    actor::text,
    NEW.owner_id,
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.owner_id END,
    pg_catalog.split_part(NEW.name, '/', 1),
    CASE WHEN TG_OP = 'UPDATE'
         THEN pg_catalog.split_part(OLD.name, '/', 1) END
  ] LOOP
    IF candidate ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       AND NOT (candidate::uuid = ANY (owners)) THEN
      owners := owners || candidate::uuid;
    END IF;
  END LOOP;

  -- Same per-account lock as begin_account_deletion, in a stable order, so
  -- an upload already in progress finishes before freezing and a later one
  -- observes the job.
  SELECT COALESCE(pg_catalog.array_agg(owner ORDER BY owner), '{}')
    INTO owners FROM pg_catalog.unnest(owners) AS owner;
  FOREACH candidate IN ARRAY
    COALESCE((SELECT pg_catalog.array_agg(owner::text ORDER BY owner)
              FROM pg_catalog.unnest(owners) AS owner), '{}')
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('zeladf-account-' || candidate, 0));
  END LOOP;

  IF EXISTS (SELECT 1 FROM zeladf_private.account_deletion_jobs
             WHERE target_user_id = ANY (owners)) THEN
    RAISE EXCEPTION 'Account deletion in progress' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION zeladf_private.deny_deleting_account_storage_write()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER account_deletion_write_fence ON storage.objects;
CREATE TRIGGER account_deletion_write_fence
  BEFORE INSERT OR UPDATE OR DELETE ON storage.objects
  FOR EACH ROW
  EXECUTE FUNCTION zeladf_private.deny_deleting_account_storage_write();

COMMIT;
