-- Marks each company as a Vendor, a Utility or a Supplier. Empty means nobody has sorted it yet.
-- Safe to run again.

alter table public."Companies" add column if not exists "CompanyType" text;
alter table public."Companies" drop constraint if exists companies_type_check;
alter table public."Companies" add constraint companies_type_check check ("CompanyType" is null or "CompanyType" in ('Vendor', 'Utility', 'Supplier'));

-- Companies that come in through the vendor portal are vendors. Ones staff add get picked on the form.
create or replace function public.trg_company_type_default()
returns trigger
language plpgsql set search_path = public as $$
begin
  if new."CompanyType" is null and auth.uid() is null then new."CompanyType" := 'Vendor'; end if;
  return new;
end $$;
drop trigger if exists companies_type_default on public."Companies";
create trigger companies_type_default before insert on public."Companies" for each row execute function public.trg_company_type_default();

notify pgrst, 'reload schema';

-- Check: how many of each.
select coalesce("CompanyType", 'Not sorted') as type, count(*) as companies from public."Companies" group by 1 order by 1;
