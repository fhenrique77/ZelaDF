-- Security audit 2026-12-12: least-privilege tightening.
-- Audit the remote baseline before applying (see supabase/README.md).
--
-- 1) report_status_history: operators could read changed_by (the internal
--    operator UUID) through PostgREST, although neither the UI nor the API
--    ever selects it. Restrict the grant to the columns actually consumed;
--    changed_by remains recorded for administrative audit only.
REVOKE SELECT ON TABLE public.report_status_history FROM authenticated;
GRANT SELECT (id, report_id, from_status, to_status, reason, changed_at)
  ON TABLE public.report_status_history TO authenticated;

-- 2) push_tokens: revoke PUBLIC for consistency with the other private
--    tables and bound registrations per account. Direct PostgREST writes
--    bypass the API rate limiter, so the quota belongs in the database.
REVOKE ALL ON TABLE public.push_tokens FROM PUBLIC;

CREATE OR REPLACE FUNCTION zeladf_private.enforce_push_token_quota()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- AFTER INSERT: an upsert refreshing an existing token does not grow
  -- the quota. For privileged ownership changes, check the destination.
  IF TG_OP = 'UPDATE' THEN
    IF OLD.user_id = NEW.user_id THEN RETURN NEW; END IF;
  END IF;
  -- Serialize growth per account; the subsequent VOLATILE function query
  -- obtains a fresh READ COMMITTED snapshot after acquiring the lock.
  -- Reject stronger snapshot isolation rather than count stale rows.
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE SQLSTATE '40001' USING MESSAGE = 'Push token registration requires read committed';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('zeladf:push-quota:' || NEW.user_id::text, 0));
  IF (SELECT count(*) FROM public.push_tokens WHERE user_id = NEW.user_id) > 10 THEN
    RAISE SQLSTATE 'PT429' USING MESSAGE = 'Push token quota exceeded';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION zeladf_private.enforce_push_token_quota()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_enforce_push_token_quota ON public.push_tokens;
CREATE TRIGGER zz_enforce_push_token_quota
  AFTER INSERT OR UPDATE OF user_id ON public.push_tokens
  FOR EACH ROW
  EXECUTE FUNCTION zeladf_private.enforce_push_token_quota();
