do $$
begin
  if to_regclass('public."Companies"') is not null then
    execute 'alter table public."Companies" add column if not exists "COIFilePath" text';
    execute 'alter table public."Companies" add column if not exists "COIExpiresOn" date';
    execute 'alter table public."Companies" add column if not exists "W9UpdatedAt" timestamptz';
  end if;
end $$;

insert into storage.buckets (id, name, public)
select 'company-cois', 'company-cois', false
where not exists (select 1 from storage.buckets where id = 'company-cois');

do $$
begin
  if exists (select 1 from storage.buckets where id = 'company-cois') then
    execute 'drop policy if exists "company_cois_bucket_anon_all" on storage.objects';
    execute 'drop policy if exists "company_cois_authenticated" on storage.objects';
    execute $p$create policy "company_cois_authenticated" on storage.objects for all to authenticated
      using (bucket_id = 'company-cois')
      with check (bucket_id = 'company-cois')$p$;
  end if;
end $$;
