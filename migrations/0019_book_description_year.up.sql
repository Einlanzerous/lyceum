-- LYCM-148: a book's description (plain text) and publication year, read from the
-- EPUB's dc:description and dc:date at ingest.
--
-- Both are nullable: plenty of EPUBs declare neither, and an unknown year must
-- not read back as year 0. Existing rows stay NULL until `lyceum backfill-metadata`
-- re-reads their EPUBs (it only fills rows where both are still NULL, so it is
-- safe to run repeatedly).
ALTER TABLE books ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE books ADD COLUMN IF NOT EXISTS published_year INTEGER;
