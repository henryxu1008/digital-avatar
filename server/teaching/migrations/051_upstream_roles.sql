-- These are independent operator grants, never implicit product, teaching or wallet rights.
ALTER TABLE teaching.school_identities
 DROP CONSTRAINT school_identities_permissions_check,
 ADD CONSTRAINT school_identities_permissions_check CHECK (permissions <@ ARRAY[
 'knowledge:manage','experiments:manage','experiments:finalize','credits:manage','products:manage',
 'products:operate','ops:read','safety:manage','content:review','models:manage','open:manage','directory:read']);
