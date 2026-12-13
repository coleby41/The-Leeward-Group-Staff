-- ============================================================================
-- Project contacts for vendors (2026-12-13)
-- Run once in the Supabase SQL Editor. Safe to re-run.
--
-- Adds a contacts list to project_notes, next to the notes list. Staff edit it
-- on Project Overview (js/project-notes.js, "Project contacts" section); every
-- vendor awarded on the project sees it on their Overview in the Vendor Portal
-- (vendor-api "project" -> notes.contacts).
-- Shape: [{ "role": "Superintendent", "name": "Jane Smith", "reach": "910-555-0100" }, …]
-- ============================================================================

alter table public.project_notes
  add column if not exists contacts jsonb not null default '[]'::jsonb;

alter table public.project_notes drop constraint if exists project_notes_contacts_is_array;
alter table public.project_notes
  add constraint project_notes_contacts_is_array check (jsonb_typeof(contacts) = 'array');

-- Check: should return one row, data_type jsonb
--   select column_name, data_type from information_schema.columns
--   where table_name = 'project_notes' and column_name = 'contacts';
