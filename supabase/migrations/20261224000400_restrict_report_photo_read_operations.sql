-- Security audit 2026-12-24 (A4): a signed URL must not outlive moderation.
--
-- 20261003000400 dropped the operation filter from both downloadable-photo
-- SELECT branches so the object.get_authenticated_info pre-check that
-- Storage performs before serving bytes would pass for visible photos.
-- That also lets anyone who can download a currently visible photo (anon
-- included) run every other SELECT operation on it: object.sign and
-- object.sign_many mint a signed URL with a caller-chosen expiry, and a
-- signed URL is served without re-checking these policies, so it keeps
-- working after the report is hidden by moderation. object.list/list_v2
-- likewise expose visible-photo metadata to non-owners.
--
-- Restrict the downloadable branch to the read operations a download
-- actually performs (bytes plus the info/head pre-checks). Signing and
-- listing a report photo are denied to everyone, owner included; the
-- owner keeps list/delete through the owner branch of the gate. The app
-- displays managed photos with storage download() only (no signed URLs,
-- no image transforms), so legitimate display is unaffected.
--
-- PREPARED, NOT APPLIED. Do not apply before the remote-baseline audit
-- (issue #44) confirms the live policies match this chain, and confirm
-- over HTTP in staging first: visible photo downloads (anon and
-- authenticated), createSignedUrl/createSignedUrls/list are refused, and
-- a moderated photo stays refused. This only has effect while the
-- report-photos bucket is private; a public bucket serves bytes without
-- checking these policies. Rollback by restoring the two policies from
-- 20261003000400, never by making the bucket public.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM storage.buckets
    WHERE id='report-photos' AND public=false) THEN
    RAISE EXCEPTION 'private report-photos bucket required';
  END IF;
  IF pg_catalog.to_regprocedure('public.report_photo_downloadable(text,text)') IS NULL THEN
    RAISE EXCEPTION 'report-photo visibility predicate required';
  END IF;
  IF pg_catalog.to_regprocedure('storage.allow_any_operation(text[])') IS NULL THEN
    RAISE EXCEPTION 'Storage operation-aware policies are required';
  END IF;
END $$;

ALTER POLICY report_photos_visibility_gate ON storage.objects
  USING (
    bucket_id<>'report-photos'
    OR (owner_id=(SELECT auth.uid()::text)
      AND storage.allow_any_operation(ARRAY[
        'object.list','object.list_v2','object.delete','object.delete_many'
      ]))
    OR (storage.allow_any_operation(ARRAY[
          'object.get_authenticated','object.get_authenticated_info',
          'object.head_authenticated_info','object.info_authenticated'
        ])
      AND public.report_photo_downloadable(name,owner_id))
  );
ALTER POLICY report_photos_download_visible ON storage.objects
  USING (
    bucket_id='report-photos'
    AND storage.allow_any_operation(ARRAY[
      'object.get_authenticated','object.get_authenticated_info',
      'object.head_authenticated_info','object.info_authenticated'
    ])
    AND public.report_photo_downloadable(name,owner_id)
  );

COMMIT;
