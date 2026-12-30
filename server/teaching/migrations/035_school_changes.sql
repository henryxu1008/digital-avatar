-- PostgreSQL delivers only committed changes, including changes made by
-- the directory importer or another web process. Never broadcast row data.
CREATE FUNCTION teaching.signal_school_change() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE scope text;
BEGIN
  IF TG_TABLE_NAME='school_sessions' THEN
    PERFORM pg_notify('teaching_scope_changed',encode(sha256(OLD.session_digest),'hex'));
    RETURN NULL;
  ELSIF TG_TABLE_NAME='school_audit' THEN
    scope := 'account:' || NEW.account_id || chr(10) || NEW.iss;
  ELSIF TG_TABLE_NAME='graph_pending' THEN
    scope := 'teacher:' || CASE WHEN TG_OP='DELETE' THEN OLD.course_id ELSE NEW.course_id END;
  ELSIF TG_TABLE_NAME='graph_revocations' THEN
    scope := CASE WHEN NEW.kind='material' THEN 'course:' ELSE 'teacher:' END || NEW.course_id;
  ELSE
    scope := 'course:' || NEW.course_id;
  END IF;
  PERFORM pg_notify('teaching_scope_changed',encode(sha256(convert_to(scope,'UTF8')),'hex'));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION teaching.signal_school_change() FROM PUBLIC;
CREATE TRIGGER session_change AFTER DELETE ON teaching.school_sessions
  FOR EACH ROW WHEN (OLD.expires_at>now()) EXECUTE FUNCTION teaching.signal_school_change();
CREATE TRIGGER identity_change AFTER INSERT ON teaching.school_audit
  FOR EACH ROW WHEN (NEW.action='identity.changed' AND NEW.account_id IS NOT NULL)
  EXECUTE FUNCTION teaching.signal_school_change();
CREATE TRIGGER proposal_change AFTER INSERT OR UPDATE OR DELETE ON teaching.graph_pending
  FOR EACH ROW EXECUTE FUNCTION teaching.signal_school_change();
CREATE TRIGGER grant_change AFTER INSERT ON teaching.graph_revocations
  FOR EACH ROW EXECUTE FUNCTION teaching.signal_school_change();
CREATE TRIGGER publication_change AFTER INSERT ON teaching.graph_versions
  FOR EACH ROW EXECUTE FUNCTION teaching.signal_school_change();
