alter table public."Contacts" enable row level security;

drop policy if exists "Contacts_authenticated" on public."Contacts";

create policy "Contacts_authenticated"
  on public."Contacts"
  for all
  to authenticated
  using (true)
  with check (true);

grant select, insert, update, delete on public."Contacts" to authenticated;
