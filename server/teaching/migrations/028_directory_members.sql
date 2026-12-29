-- A retained foreign-key target is not proof that the school still lists it.
-- The first automated snapshot establishes the delta base for this site.
ALTER TABLE teaching.accounts ADD COLUMN directory_current boolean NOT NULL DEFAULT false;
ALTER TABLE teaching.classes ADD COLUMN directory_current boolean NOT NULL DEFAULT false;
ALTER TABLE teaching.courses ADD COLUMN directory_current boolean NOT NULL DEFAULT false;
