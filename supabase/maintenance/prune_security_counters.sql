-- Administrative maintenance only. Run against the explicitly selected environment.
-- Delete only expired security counters, never active quota or application data.
-- Keep a safety margin beyond the enforcement windows and bound each batch.
WITH expired_votes AS MATERIALIZED (
  SELECT id FROM zeladf_private.report_vote_quota_events
  WHERE created_at < pg_catalog.statement_timestamp() - interval '65 minutes'
  ORDER BY created_at,id LIMIT 1000 FOR UPDATE SKIP LOCKED
), pruned_votes AS (
  DELETE FROM zeladf_private.report_vote_quota_events v USING expired_votes e
  WHERE v.id=e.id RETURNING v.id
), expired_buckets AS MATERIALIZED (
  SELECT scope,subject_hash FROM zeladf_rate_limit.buckets
  WHERE window_start < pg_catalog.date_trunc('minute',pg_catalog.statement_timestamp()) - interval '3 minutes'
  ORDER BY window_start,scope,subject_hash LIMIT 1000 FOR UPDATE SKIP LOCKED
), pruned_buckets AS (
  DELETE FROM zeladf_rate_limit.buckets b USING expired_buckets e
  WHERE b.scope=e.scope AND b.subject_hash=e.subject_hash RETURNING b.scope
)
SELECT (SELECT count(*) FROM pruned_votes) AS pruned_votes,
       (SELECT count(*) FROM pruned_buckets) AS pruned_buckets;
