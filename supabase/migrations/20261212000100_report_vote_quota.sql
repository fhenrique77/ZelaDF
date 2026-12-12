-- Rolling vote-change quota shared by PostgREST and FastAPI.
CREATE TABLE zeladf_private.report_vote_quota_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
CREATE INDEX report_vote_quota_events_recent
  ON zeladf_private.report_vote_quota_events(user_id,created_at);
ALTER TABLE zeladf_private.report_vote_quota_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON zeladf_private.report_vote_quota_events FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE zeladf_private.report_vote_quota_events_id_seq FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.set_report_vote(p_report_id uuid,p_voted boolean,p_device_id text)
RETURNS TABLE(voted boolean,confirmations integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid := auth.uid();
  was_voted boolean;
  result_voted boolean;
  result_count integer;
  cutoff timestamptz;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  IF p_voted AND NOT public.community_report_visible(p_report_id)
    THEN RAISE EXCEPTION 'Report unavailable' USING ERRCODE='P0002'; END IF;
  -- Take the existing account-deletion fence before the report row lock.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('zeladf-account-'||actor::text,0));
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id=actor)
    OR EXISTS (SELECT 1 FROM zeladf_private.account_deletion_jobs WHERE target_user_id=actor)
    THEN RAISE EXCEPTION 'Account deletion in progress' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.reports WHERE id=p_report_id FOR UPDATE;
  SELECT EXISTS(SELECT 1 FROM public.votes v WHERE v.report_id=p_report_id AND v.user_id=actor) INTO was_voted;
  SELECT v.voted,v.confirmations INTO STRICT result_voted,result_count
    FROM zeladf_private.set_report_vote(p_report_id,p_voted,p_device_id) v;
  IF result_voted IS DISTINCT FROM was_voted THEN
    cutoff := pg_catalog.clock_timestamp()-interval '1 hour';
    DELETE FROM zeladf_private.report_vote_quota_events e WHERE e.user_id=actor AND e.created_at<=cutoff;
    IF (SELECT count(*) FROM zeladf_private.report_vote_quota_events e WHERE e.user_id=actor)>=60
      THEN RAISE SQLSTATE 'PT429' USING MESSAGE='Vote change quota exceeded'; END IF;
    INSERT INTO zeladf_private.report_vote_quota_events(user_id) VALUES(actor);
  END IF;
  RETURN QUERY SELECT result_voted,result_count;
END $$;
REVOKE ALL ON FUNCTION public.set_report_vote(uuid,boolean,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_report_vote(uuid,boolean,text) TO authenticated;
