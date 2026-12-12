-- Shared fixed-window counters. No login or credential is provisioned.
CREATE ROLE zeladf_api_limiter NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE SCHEMA zeladf_rate_limit;
REVOKE ALL ON SCHEMA zeladf_rate_limit FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE zeladf_rate_limit.buckets (
  scope text NOT NULL CHECK (scope IN ('ip','account_read','account_write')),
  subject_hash text NOT NULL CHECK (subject_hash ~ '^[0-9a-f]{64}$'),
  window_start timestamptz NOT NULL,
  hits integer NOT NULL CHECK (hits BETWEEN 1 AND 240),
  PRIMARY KEY(scope,subject_hash)
);
CREATE INDEX rate_limit_expiry ON zeladf_rate_limit.buckets(window_start);
ALTER TABLE zeladf_rate_limit.buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON zeladf_rate_limit.buckets FROM PUBLIC,anon,authenticated,service_role,zeladf_api_limiter;

CREATE FUNCTION zeladf_rate_limit.consume(p_scope text,p_subject text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  ceiling integer;
  bucket_start timestamptz;
  stamp timestamptz;
  accepted integer;
BEGIN
  ceiling := CASE p_scope WHEN 'ip' THEN 240 WHEN 'account_read' THEN 120 WHEN 'account_write' THEN 30 END;
  IF ceiling IS NULL OR p_subject IS NULL OR p_subject !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid rate limit key' USING ERRCODE='22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('zeladf-rate:'||p_scope||':'||p_subject,0));
  stamp := pg_catalog.clock_timestamp();
  bucket_start := pg_catalog.date_trunc('minute',stamp);
  INSERT INTO zeladf_rate_limit.buckets AS b(scope,subject_hash,window_start,hits)
    VALUES(p_scope,p_subject,bucket_start,1)
    ON CONFLICT(scope,subject_hash) DO UPDATE
    SET window_start=excluded.window_start,
        hits=CASE WHEN b.window_start<excluded.window_start THEN 1 ELSE b.hits+1 END
    WHERE b.window_start<excluded.window_start OR (b.window_start=excluded.window_start AND b.hits<ceiling)
    RETURNING hits INTO accepted;
  DELETE FROM zeladf_rate_limit.buckets b WHERE (b.scope,b.subject_hash) IN
    (SELECT e.scope,e.subject_hash FROM zeladf_rate_limit.buckets e
     WHERE e.window_start<bucket_start-interval '2 minutes'
     ORDER BY e.window_start LIMIT 32 FOR UPDATE SKIP LOCKED);
  IF accepted IS NOT NULL THEN RETURN 0; END IF;
  RETURN greatest(1,least(60,ceil(extract(epoch FROM bucket_start+interval '1 minute'-stamp))::integer));
END $$;
REVOKE ALL ON FUNCTION zeladf_rate_limit.consume(text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA zeladf_rate_limit TO zeladf_api_limiter;
GRANT EXECUTE ON FUNCTION zeladf_rate_limit.consume(text,text) TO zeladf_api_limiter;
