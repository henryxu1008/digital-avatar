-- Metadata travels with the specific immutable version, never with the
-- account or the mutable asset head. Unannotated P2 records remain valid.
ALTER TABLE teaching.asset_versions ADD COLUMN private_meta jsonb
 CHECK (private_meta IS NULL OR jsonb_typeof(private_meta)='object');
-- Only a verified private rename may retain the previous original links.
ALTER TABLE teaching.library_versions ADD COLUMN original_since integer
 CHECK (original_since IS NULL OR original_since BETWEEN 1 AND revision);
