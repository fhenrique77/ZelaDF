-- Read-only aggregate data preflight; no rows, IDs, URLs, tokens or media are exported.
-- Optional: set the exact HTTPS origin for the target project in the same
-- session, e.g. SET LOCAL zeladf.audit.photo_origin = 'https://<project-ref>.supabase.co';
-- Leave unset to return NULL for the noncanonical-reference count.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '3s';

WITH config AS (
  SELECT NULLIF(current_setting('zeladf.audit.photo_origin', true), '') AS origin
)
SELECT
  (SELECT count(*) FROM auth.users) AS auth_accounts,
  (SELECT count(*) FROM public.reports) AS reports,
  (SELECT count(*) FROM public.votes) AS votes,
  (SELECT count(*) FROM public.account_deletion_requests) AS deletion_requests,
  (SELECT count(*) FROM public.reports r LEFT JOIN auth.users u ON u.id=r.author_id
    WHERE r.author_id IS NOT NULL AND u.id IS NULL) AS orphan_report_auth,
  (SELECT count(*) FROM public.votes v LEFT JOIN auth.users u ON u.id=v.user_id
    WHERE v.user_id IS NOT NULL AND u.id IS NULL) AS orphan_vote_auth,
  (SELECT count(*) FROM public.reports WHERE author_id IS NULL) AS reports_no_author,
  (SELECT count(*) FROM public.votes WHERE user_id IS NULL) AS votes_no_user,
  (SELECT count(*) FROM public.reports r
    WHERE r.confirmations IS DISTINCT FROM
      (SELECT count(*) FROM public.votes v WHERE v.report_id=r.id)) AS confirmation_mismatches,
  (SELECT count(*) FROM public.reports WHERE nullif(photo_url,'') IS NOT NULL) AS reports_with_photo,
  CASE WHEN origin IS NOT NULL THEN
    (SELECT count(*) FROM public.reports WHERE nullif(photo_url,'') IS NOT NULL
      AND NOT starts_with(photo_url, origin || '/storage/v1/object/public/report-photos/'))
  ELSE NULL END AS photo_refs_outside_project_prefix,
  (SELECT count(*) FROM storage.objects WHERE bucket_id='report-photos') AS photo_objects,
  (SELECT public FROM storage.buckets WHERE id='report-photos') AS photo_bucket_public,
  (SELECT count(*) FROM storage.objects o WHERE o.bucket_id='report-photos'
    AND (o.owner_id IS NULL OR NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id::text=o.owner_id))) AS photos_missing_valid_owner,
  (SELECT count(*) FROM storage.objects WHERE bucket_id='report-photos'
    AND split_part(name,'/',1) IS DISTINCT FROM owner_id) AS photo_owner_path_mismatches,
  (SELECT count(*) FROM public.reports r JOIN zeladf_private.community_hidden_reports h ON h.report_id=r.id
    WHERE nullif(r.photo_url,'') IS NOT NULL) AS hidden_reports_with_photo,
  to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS migration_history_present
FROM config;
ROLLBACK;
