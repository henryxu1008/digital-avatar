-- Keys, ownership and digests are immutable. The externally visible file
-- identifier is unrelated to the user-supplied name, digest or folder.
CREATE TABLE teaching.resource_files (
  iss text NOT NULL,
  id uuid NOT NULL,
  owner_id text NOT NULL,
  owner_role text NOT NULL CHECK (owner_role IN ('学生端','教师端','管理端')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 500000000),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  purpose text NOT NULL CHECK (purpose IN ('knowledge','skill','workspace','avatar')),
  request_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','ready','cancelled','expired')),
  backend text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz DEFAULT now() + interval '24 hours',
  PRIMARY KEY (iss,id),
  UNIQUE (iss,owner_id,owner_role,request_id),
  FOREIGN KEY (iss,owner_id) REFERENCES teaching.accounts,
  CHECK ((status <> 'ready' OR expires_at IS NULL) AND (status <> 'uploading' OR expires_at IS NOT NULL))
);
CREATE INDEX resource_upload_expiry ON teaching.resource_files(iss,expires_at) WHERE expires_at IS NOT NULL;

-- A 4 MiB part is a separately verified immutable object. The database
-- profile stores the part itself. S3 stores only the matching object there.
CREATE TABLE teaching.resource_file_parts (
  iss text NOT NULL,
  file_id uuid NOT NULL,
  part_index integer NOT NULL CHECK (part_index BETWEEN 0 AND 119),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  bytes bytea CHECK (octet_length(bytes) BETWEEN 1 AND 4194304),
  PRIMARY KEY (iss,file_id,part_index),
  FOREIGN KEY (iss,file_id) REFERENCES teaching.resource_files
);

CREATE FUNCTION teaching.protect_resource_upload() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status='ready' OR (OLD.status IN ('expired','cancelled') AND
       (NEW.status<>OLD.status OR OLD.expires_at IS NULL)) THEN
    RAISE EXCEPTION 'Closed resource upload';
  END IF;
  RETURN NEW;
END;
$$;
-- The ordinary web grant is limited to these two columns. An offline restore
-- can move verified bytes into a separate database without changing the state.
CREATE TRIGGER resource_upload_state BEFORE UPDATE OF status,expires_at ON teaching.resource_files
  FOR EACH ROW EXECUTE FUNCTION teaching.protect_resource_upload();

CREATE FUNCTION teaching.protect_resource_part() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM teaching.resource_files f
     WHERE f.iss=OLD.iss AND f.id=OLD.file_id AND f.status IN ('expired','cancelled')) THEN
    RAISE EXCEPTION 'Retained resource part';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER retain_resource_part BEFORE DELETE ON teaching.resource_file_parts
  FOR EACH ROW EXECUTE FUNCTION teaching.protect_resource_part();
