-- A term is an opaque school key. Never infer a reporting year from its name.
ALTER TABLE teaching.courses ADD COLUMN academic_year text
 CHECK (academic_year ~ '^[0-9]{4}–[0-9]{4}$' AND
        right(academic_year,4)::integer=left(academic_year,4)::integer+1);
