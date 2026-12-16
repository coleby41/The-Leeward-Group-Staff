do $$
begin
  if to_regclass('public."Companies"') is not null then
    execute 'alter table public."Companies" add column if not exists "COIExempt" boolean not null default false';
  end if;
end $$;
