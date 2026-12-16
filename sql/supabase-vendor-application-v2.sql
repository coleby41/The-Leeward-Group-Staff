alter table public.vendor_applications
  add column if not exists business_type      text,
  add column if not exists company_phone      text,
  add column if not exists company_email      text,
  add column if not exists website            text,
  add column if not exists suite              text,
  add column if not exists mail_to_business   boolean not null default true,
  add column if not exists mail_street        text,
  add column if not exists mail_city          text,
  add column if not exists mail_state         text,
  add column if not exists mail_zip           text,
  add column if not exists contact_first_name text,
  add column if not exists contact_last_name  text,
  add column if not exists contact_office_phone text,
  add column if not exists attest_authorized  boolean not null default false,
  add column if not exists attest_accurate    boolean not null default false;

alter table public."Companies"
  add column if not exists "BusinessType" text,
  add column if not exists "Phone"        text,
  add column if not exists "Email"        text,
  add column if not exists "Website"      text,
  add column if not exists "Suite"        text,
  add column if not exists "MailStreet"   text,
  add column if not exists "MailCity"     text,
  add column if not exists "MailState"    text,
  add column if not exists "MailZip"      text;

select table_name, column_name from information_schema.columns
where table_schema = 'public'
  and ((table_name = 'vendor_applications' and column_name in ('business_type','company_phone','company_email','website','suite','mail_to_business','mail_street','contact_first_name','contact_office_phone','attest_authorized','attest_accurate'))
    or (table_name = 'Companies' and column_name in ('BusinessType','Phone','Email','Website','Suite','MailStreet')))
order by table_name, column_name;
