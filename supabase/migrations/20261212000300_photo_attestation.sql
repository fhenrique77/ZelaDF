-- ZDF-06: private server-attested publication gate, disabled by default.
CREATE ROLE zeladf_photo_attester NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE SCHEMA zeladf_photo_security;
REVOKE ALL ON SCHEMA zeladf_photo_security FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE zeladf_photo_security.settings (
  singleton boolean PRIMARY KEY CHECK (singleton), enforced boolean NOT NULL DEFAULT false
);
INSERT INTO zeladf_photo_security.settings(singleton,enforced) VALUES(true,false);
CREATE TABLE zeladf_photo_security.attestations (
  photo_path text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  object_id uuid NOT NULL,
  object_version text NOT NULL,
  input_sha256 text NOT NULL CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
  attested_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
ALTER TABLE zeladf_photo_security.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE zeladf_photo_security.attestations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA zeladf_photo_security FROM PUBLIC,anon,authenticated,service_role,zeladf_photo_attester;

CREATE FUNCTION zeladf_photo_security.has_attestation(p_path text,p_owner text,p_input_sha text DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(
    SELECT 1 FROM zeladf_photo_security.attestations a
    JOIN storage.objects o ON o.id=a.object_id AND o.version=a.object_version
      AND o.name=a.photo_path AND o.owner_id=a.user_id::text AND o.bucket_id='report-photos'
    JOIN storage.buckets b ON b.id=o.bucket_id AND b.public=false
    WHERE a.photo_path=p_path AND a.user_id::text=p_owner
      AND (p_input_sha IS NULL OR a.input_sha256=p_input_sha)
  );
$$;

-- The trusted processor may attest only a successful fresh Storage upload.
CREATE FUNCTION zeladf_photo_security.attest(p_path text,p_owner uuid,p_object uuid,p_input_sha text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_version text;
BEGIN
  IF p_path IS NULL OR p_owner IS NULL OR p_object IS NULL OR p_input_sha IS NULL
     OR p_path !~ '^[0-9a-f-]{36}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]jpg$'
     OR split_part(p_path,'/',1)<>p_owner::text OR p_input_sha !~ '^[0-9a-f]{64}$'
    THEN RAISE EXCEPTION 'Invalid photo attestation' USING ERRCODE='22023'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('zeladf-account-'||p_owner::text,0));
  IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_owner)
     OR EXISTS(SELECT 1 FROM zeladf_private.account_deletion_jobs WHERE target_user_id=p_owner)
    THEN RETURN false; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_path,240925));
  IF EXISTS(SELECT 1 FROM zeladf_private.report_photo_cleanup_claims WHERE photo_path=p_path)
    THEN RETURN false; END IF;
  SELECT o.version INTO v_version FROM storage.objects o JOIN storage.buckets b ON b.id=o.bucket_id AND b.public=false
    WHERE o.bucket_id='report-photos' AND o.name=p_path AND o.id=p_object AND o.owner_id=p_owner::text;
  IF v_version IS NULL THEN RETURN false; END IF;
  INSERT INTO zeladf_photo_security.attestations AS a(photo_path,user_id,object_id,object_version,input_sha256)
    VALUES(p_path,p_owner,p_object,v_version,p_input_sha)
    ON CONFLICT(photo_path) DO UPDATE SET user_id=excluded.user_id,object_id=excluded.object_id,
      object_version=excluded.object_version,input_sha256=excluded.input_sha256,attested_at=pg_catalog.clock_timestamp()
    WHERE a.object_id<>excluded.object_id OR a.object_version<>excluded.object_version;
  RETURN zeladf_photo_security.has_attestation(p_path,p_owner::text,p_input_sha);
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA zeladf_photo_security FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA zeladf_photo_security TO zeladf_photo_attester;
GRANT EXECUTE ON FUNCTION zeladf_photo_security.has_attestation(text,text,text),zeladf_photo_security.attest(text,uuid,uuid,text) TO zeladf_photo_attester;

-- INSERT remains quota/owner guarded. Unattested objects cannot be published
-- when the gate is active. Deny client overwrites regardless of gate.
CREATE POLICY report_photos_no_client_overwrite ON storage.objects AS RESTRICTIVE
  FOR UPDATE TO anon,authenticated
  USING(bucket_id<>'report-photos') WITH CHECK(bucket_id<>'report-photos');

CREATE FUNCTION zeladf_photo_security.guard_report_photo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p_path text;
BEGIN
  IF NOT (SELECT enforced FROM zeladf_photo_security.settings WHERE singleton)
    OR coalesce(NEW.photo_url,'')='' THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND NEW.photo_url IS NOT DISTINCT FROM OLD.photo_url THEN RETURN NEW; END IF;
  p_path:=zeladf_private.managed_report_photo_path(NEW.photo_url);
  IF NOT zeladf_photo_security.has_attestation(p_path,NEW.author_id::text)
    THEN RAISE EXCEPTION 'Photo must be sanitized before publication' USING ERRCODE='22023'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION zeladf_photo_security.guard_report_photo() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_report_photo_sanitized BEFORE INSERT OR UPDATE OF photo_url ON public.reports
  FOR EACH ROW EXECUTE FUNCTION zeladf_photo_security.guard_report_photo();

CREATE OR REPLACE FUNCTION public.report_photo_downloadable(p_path text,p_owner_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT p_owner_id IS NOT NULL
    AND p_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
    AND (NOT (SELECT enforced FROM zeladf_photo_security.settings WHERE singleton)
      OR zeladf_photo_security.has_attestation(p_path,p_owner_id))
    AND pg_catalog.split_part(p_path,'/',1)=p_owner_id
    AND EXISTS(SELECT 1 FROM auth.users u WHERE u.id::text=p_owner_id)
    AND NOT EXISTS(SELECT 1 FROM zeladf_private.report_photo_cleanup_claims c
      WHERE c.photo_path=p_path)
    AND EXISTS(SELECT 1 FROM public.reports r
      WHERE (r.author_id::text=p_owner_id OR r.author_id IS NULL)
        AND zeladf_private.managed_report_photo_path(r.photo_url)=p_path
        AND public.community_report_visible(r.id)
        AND NOT EXISTS(SELECT 1 FROM zeladf_private.community_hidden_reports h
          WHERE h.report_id=r.id))
    AND NOT EXISTS(SELECT 1 FROM public.reports r
      JOIN zeladf_private.community_hidden_reports h ON h.report_id=r.id
      WHERE (r.author_id::text=p_owner_id OR r.author_id IS NULL)
        AND zeladf_private.managed_report_photo_path(r.photo_url)=p_path);
$$;
