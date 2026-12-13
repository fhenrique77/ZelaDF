-- Count only the caller's own community blocks, for the profile empty
-- state. No blocked account id is exposed to the client.
CREATE FUNCTION public.my_community_block_count() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); total integer;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  SELECT count(*)::integer INTO total
    FROM zeladf_private.community_blocks WHERE user_id=actor;
  RETURN total;
END $$;
REVOKE ALL ON FUNCTION public.my_community_block_count() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.my_community_block_count() TO authenticated;
