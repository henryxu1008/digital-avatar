-- Append-only operational history. No source payloads, identity claims,
-- permission tokens or free-text error messages belong in this table.
CREATE TABLE teaching.school_audit (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  iss text NOT NULL,
  occurred_at timestamptz NOT NULL,
  actor name NOT NULL,
  action text NOT NULL CHECK (action ~ '^[a-z][a-z0-9_.:-]{0,63}$'),
  account_id text CHECK (account_id ~ '^[-A-Za-z0-9_.:]{1,128}$'),
  revision integer CHECK (revision > 0),
  ticket text CHECK (ticket ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$'),
  affected_count integer CHECK (affected_count >= 0),
  changes text[] NOT NULL DEFAULT '{}' CHECK (cardinality(changes) <= 64)
);
CREATE INDEX school_audit_issuer ON teaching.school_audit (iss,event_id DESC);
CREATE INDEX school_audit_account ON teaching.school_audit (iss,account_id,event_id DESC);
-- A released hold cannot be re-created with its old ticket. A late resume
-- for that ticket must never authorize lifting a different, newer hold.
CREATE UNIQUE INDEX school_audit_hold_ticket ON teaching.school_audit (iss,coalesce(account_id,''),ticket)
  WHERE action='emergency.suspend';

CREATE FUNCTION teaching.protect_school_audit() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'School audit history is immutable' USING ERRCODE='55000';
  END IF;
  -- A roster or model writer cannot reserve an incident ticket by adding
  -- a synthetic emergency event. Only an authorized hold transition emits it.
  IF NEW.action LIKE 'emergency.%' AND (pg_trigger_depth()<>2 OR NOT
     has_function_privilege(session_user,'teaching.control_school(text,text,boolean,text,text)','EXECUTE')) THEN
    RAISE EXCEPTION 'Emergency audit requires a hold transition' USING ERRCODE='42501';
  END IF;
  NEW.occurred_at := clock_timestamp();
  NEW.actor := session_user;
  IF EXISTS (SELECT 1 FROM unnest(NEW.changes) v WHERE v IS NULL OR v !~ '^[a-z][a-z0-9_.:-]{0,63}$') THEN
    RAISE EXCEPTION 'Invalid school audit codes' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER append_school_audit BEFORE INSERT ON teaching.school_audit
  FOR EACH ROW EXECUTE FUNCTION teaching.protect_school_audit();
CREATE TRIGGER immutable_school_audit BEFORE UPDATE OR DELETE OR TRUNCATE ON teaching.school_audit
  FOR EACH STATEMENT EXECUTE FUNCTION teaching.protect_school_audit();

-- A separate local gate, deliberately outside of school directory ownership.
-- The empty target is school-wide. Real account IDs are always non-empty.
CREATE TABLE teaching.school_holds (
  iss text NOT NULL REFERENCES teaching.schools,
  target text NOT NULL,
  account_id text GENERATED ALWAYS AS (nullif(target,'')) STORED,
  active boolean NOT NULL,
  ticket text NOT NULL CHECK (ticket ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$'),
  previous_ticket text,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (iss,target),
  FOREIGN KEY (iss,account_id) REFERENCES teaching.accounts
);

-- Force session retirement and the audit event into the same transaction
-- even for an operator working in SQL while the identity provider is down.
CREATE FUNCTION teaching.apply_school_hold() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  version integer;
  revoked integer;
BEGIN
  IF TG_OP NOT IN ('INSERT','UPDATE') THEN
    RAISE EXCEPTION 'Release a school hold explicitly' USING ERRCODE='55000';
  END IF;
  IF (TG_OP='INSERT' AND NOT NEW.active) OR
     (TG_OP='UPDATE' AND (NEW.iss<>OLD.iss OR NEW.target<>OLD.target OR NEW.active=OLD.active)) OR
     (NEW.active AND NEW.previous_ticket IS NOT NULL) OR
     (NOT NEW.active AND NEW.previous_ticket IS DISTINCT FROM OLD.ticket) THEN
    RAISE EXCEPTION 'Invalid emergency transition' USING ERRCODE='22023';
  END IF;
  SELECT revision INTO STRICT version FROM teaching.schools WHERE iss=NEW.iss FOR UPDATE;
  DELETE FROM teaching.school_sessions WHERE iss=NEW.iss AND (NEW.target='' OR account_id=NEW.target);
  GET DIAGNOSTICS revoked = ROW_COUNT;
  INSERT INTO teaching.school_audit(iss,action,account_id,revision,ticket,affected_count)
    VALUES (NEW.iss,CASE WHEN NEW.active THEN 'emergency.suspend' ELSE 'emergency.resume' END,
      nullif(NEW.target,''),version,NEW.ticket,revoked);
  RETURN NEW;
END;
$$;
CREATE TRIGGER enforce_school_hold AFTER INSERT OR UPDATE ON teaching.school_holds
  FOR EACH ROW EXECUTE FUNCTION teaching.apply_school_hold();
CREATE TRIGGER retain_school_hold BEFORE DELETE OR TRUNCATE ON teaching.school_holds
  FOR EACH STATEMENT EXECUTE FUNCTION teaching.apply_school_hold();

-- An on-call operator only needs EXECUTE on this routine. Do not give
-- them roster write access, application cookies or an identity-provider key.
CREATE FUNCTION teaching.control_school(school text, subject text, suspend boolean, reference text, previous text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  old_hold teaching.school_holds%ROWTYPE;
  revoked integer;
BEGIN
  IF suspend IS NULL OR reference IS NULL OR (subject IS NOT NULL AND subject !~ '^[-A-Za-z0-9_.:]{1,128}$')
     OR suspend<>(previous IS NULL) THEN
    RAISE EXCEPTION 'Invalid school hold' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM teaching.schools WHERE iss=school FOR UPDATE;
  IF NOT FOUND OR (subject IS NOT NULL AND NOT EXISTS (
    SELECT FROM teaching.accounts WHERE iss=school AND id=subject)) THEN
    RAISE EXCEPTION 'Unknown school hold target' USING ERRCODE='P0002';
  END IF;
  SELECT * INTO old_hold FROM teaching.school_holds WHERE iss=school AND target=coalesce(subject,'');
  IF FOUND AND old_hold.active=suspend AND old_hold.ticket=reference
     AND old_hold.previous_ticket IS NOT DISTINCT FROM previous THEN
    RETURN jsonb_build_object('active',suspend,'changed',false,'revoked',0);
  END IF;
  IF coalesce(old_hold.active,false)=suspend OR (NOT suspend AND previous IS DISTINCT FROM old_hold.ticket) THEN
    RAISE EXCEPTION 'School hold changed' USING ERRCODE='55000';
  END IF;
  INSERT INTO teaching.school_holds(iss,target,active,ticket,previous_ticket)
    VALUES(school,coalesce(subject,''),suspend,reference,previous)
    ON CONFLICT (iss,target) DO UPDATE SET active=excluded.active,ticket=excluded.ticket,
      previous_ticket=excluded.previous_ticket,changed_at=clock_timestamp();
  SELECT affected_count INTO STRICT revoked FROM teaching.school_audit
    WHERE iss=school AND account_id IS NOT DISTINCT FROM subject AND ticket=reference
      AND action=CASE WHEN suspend THEN 'emergency.suspend' ELSE 'emergency.resume' END
    ORDER BY event_id DESC LIMIT 1;
  RETURN jsonb_build_object('active',suspend,'changed',true,'revoked',revoked);
END;
$$;
REVOKE ALL ON FUNCTION teaching.control_school(text,text,boolean,text,text) FROM PUBLIC;
