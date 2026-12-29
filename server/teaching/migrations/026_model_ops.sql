-- A named, short-lived duty assignment is separate from all school accounts.
-- Only the approval procedure writes this table. Use a new row on renewal.
CREATE TABLE teaching.model_duties (
  duty uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  iss text NOT NULL REFERENCES teaching.schools,
  principal name NOT NULL,
  principal_oid oid NOT NULL,
  permission text NOT NULL CHECK (permission IN ('view','pause','resume')),
  ticket text NOT NULL CHECK (ticket ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$'),
  granted_by name NOT NULL DEFAULT session_user,
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  until_at timestamptz NOT NULL,
  instance_started timestamptz NOT NULL DEFAULT pg_postmaster_start_time(),
  database_oid oid NOT NULL,
  relation_oid oid NOT NULL,
  revoked_at timestamptz,
  revoked_by name,
  CHECK (until_at>granted_at AND until_at<=granted_at+interval '8 hours'),
  CHECK ((revoked_at IS NULL)=(revoked_by IS NULL)),
  CHECK (principal<>granted_by)
);
CREATE UNIQUE INDEX model_duties_current ON teaching.model_duties(iss,principal,permission) WHERE revoked_at IS NULL;

CREATE TABLE teaching.model_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  duty uuid NOT NULL REFERENCES teaching.model_duties,
  ticket text NOT NULL CHECK (ticket ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$'),
  model_id bigint CHECK (model_id BETWEEN 1 AND 9007199254740991),
  revision bigint CHECK (revision BETWEEN 1 AND 9007199254740990),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  processed_by name,
  result jsonb,
  CHECK ((model_id IS NULL)=(revision IS NULL)),
  CHECK ((result IS NULL)=(completed_at IS NULL) AND (result IS NULL)=(processed_by IS NULL))
);
CREATE INDEX model_orders_pending ON teaching.model_orders(created_at,id) WHERE result IS NULL;

-- No SET ROLE or same-name account may inherit another operator's approval.
-- Lock against revocation until commit. Only the trusted worker may call
-- this helper directly. Operators never need access to any table.
CREATE FUNCTION teaching.model_permit(requested uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT true FROM teaching.model_duties d
 JOIN pg_roles r ON r.oid=d.principal_oid AND r.rolname=d.principal
 WHERE d.duty=requested AND d.revoked_at IS NULL AND d.until_at>clock_timestamp()
 AND d.instance_started=pg_postmaster_start_time()
 AND d.database_oid=(SELECT oid FROM pg_database WHERE datname=current_database())
 AND d.relation_oid='teaching.model_duties'::regclass::oid
 AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
 AND (r.rolvaliduntil IS NULL OR r.rolvaliduntil>clock_timestamp())
 AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
 AND NOT EXISTS (SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='teaching' AND p.proname IN ('control_school','model_approval')
    AND has_function_privilege(r.oid,p.oid,'EXECUTE'))
 AND NOT has_schema_privilege(r.oid,'teaching','CREATE')
 AND NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='teaching' AND c.relkind IN ('r','p','v','m')
  AND (has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
    OR has_table_privilege(r.oid,c.oid,'DELETE,TRUNCATE,TRIGGER')))
 FOR SHARE OF d
$$;
REVOKE ALL ON FUNCTION teaching.model_permit(uuid) FROM PUBLIC;

-- The issuer and the duty are checked in SQL, even for a direct SQL client.
CREATE FUNCTION teaching.model_request(school text,action text,reference text,model bigint,version bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 approval uuid;
 request_id uuid;
BEGIN
 SELECT duty INTO approval FROM teaching.model_duties
 WHERE iss=school AND principal=session_user AND permission=action AND revoked_at IS NULL;
 IF approval IS NULL OR teaching.model_permit(approval) IS NOT TRUE
  OR ((action='view')<>(model IS NULL)) THEN
  RAISE EXCEPTION 'Model operation not authorized';
 END IF;
 INSERT INTO teaching.model_orders(duty,ticket,model_id,revision)
 VALUES(approval,reference,model,version) RETURNING id INTO request_id;
 RETURN request_id;
END
$$;
REVOKE ALL ON FUNCTION teaching.model_request(text,text,text,bigint,bigint) FROM PUBLIC;

CREATE FUNCTION teaching.model_result(school text,request_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(o.result,'{"status":"queued"}'::jsonb)
 FROM teaching.model_orders o JOIN teaching.model_duties d ON d.duty=o.duty
 WHERE o.id=request_id AND d.iss=school AND d.principal=session_user AND teaching.model_permit(d.duty)
$$;
REVOKE ALL ON FUNCTION teaching.model_result(text,uuid) FROM PUBLIC;

-- Approvers may call this routine but cannot edit duties, stamp a different
-- requester, revive a revoked duty or omit its audit record.
CREATE FUNCTION teaching.model_approval(school text,reference text,recipient text,action text,minutes integer,previous uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 approval uuid;
 granted text;
BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles r JOIN pg_database db ON db.datname=current_database()
   WHERE r.rolname=session_user AND r.rolcanlogin AND NOT
    (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
   AND NOT pg_has_role(r.oid,db.datdba,'MEMBER')) THEN
  RAISE EXCEPTION 'Separate model approver required';
 END IF;
 IF previous IS NULL THEN
  IF recipient !~ '^[a-z][a-z0-9_]{0,62}$' OR minutes NOT BETWEEN 1 AND 480 THEN
   RAISE EXCEPTION 'Invalid approval';
  END IF;
  INSERT INTO teaching.model_duties(iss,principal,principal_oid,permission,ticket,until_at,database_oid,relation_oid)
  SELECT school,rolname,oid,action,reference,clock_timestamp()+minutes*interval '1 minute',
   (SELECT oid FROM pg_database WHERE datname=current_database()),'teaching.model_duties'::regclass::oid
   FROM pg_roles WHERE rolname=recipient RETURNING duty,permission INTO STRICT approval,granted;
  IF teaching.model_permit(approval) IS NOT TRUE THEN
   RAISE EXCEPTION 'Model duty unavailable';
  END IF;
 ELSE
  IF recipient IS NOT NULL OR action IS NOT NULL OR minutes IS NOT NULL THEN
   RAISE EXCEPTION 'Invalid revocation';
  END IF;
  UPDATE teaching.model_duties SET revoked_by=session_user,revoked_at=clock_timestamp()
   WHERE iss=school AND duty=previous AND revoked_at IS NULL
   RETURNING duty,permission INTO STRICT approval,granted;
 END IF;
 INSERT INTO teaching.school_audit(iss,action,ticket,changes)
 VALUES(school,CASE WHEN previous IS NULL THEN 'models.grant' ELSE 'models.revoke' END,
        reference,ARRAY['duty:'||approval,granted]);
 RETURN approval;
END
$$;
REVOKE ALL ON FUNCTION teaching.model_approval(text,text,text,text,integer,uuid) FROM PUBLIC;
