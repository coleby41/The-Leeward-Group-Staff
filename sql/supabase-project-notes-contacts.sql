alter table public.project_notes
  add column if not exists contacts jsonb not null default '[]'::jsonb;

alter table public.project_notes drop constraint if exists project_notes_contacts_is_array;
alter table public.project_notes
  add constraint project_notes_contacts_is_array check (jsonb_typeof(contacts) = 'array');
