create table if not exists public.siri_tokens (
  id            uuid primary key default gen_random_uuid(),
  staff_user_id uuid not null references public.staff_users(id) on delete cascade,
  staff_name    text,
  token_hash    text not null unique,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  revoked       boolean not null default false
);
create index if not exists siri_tokens_staff_idx on public.siri_tokens (staff_user_id);

alter table public.siri_tokens enable row level security;

drop policy if exists "siri_tokens_all_anon" on public.siri_tokens;
drop policy if exists "siri_tokens_insert_own" on public.siri_tokens;
create policy "siri_tokens_insert_own" on public.siri_tokens
  for insert to authenticated
  with check (staff_user_id = public.current_staff_id());

revoke all on public.siri_tokens from anon;
grant insert on public.siri_tokens to authenticated;

create table if not exists public.timeline_voice_log (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  batch_id    uuid not null,
  project_id  uuid,
  item_id     uuid not null,
  command     text not null,
  before      jsonb not null,
  after       jsonb not null,
  undone      boolean not null default false
);
alter table public.timeline_voice_log add column if not exists item_table text not null default 'schedule_tasks';
alter table public.timeline_voice_log add column if not exists staff_user_id uuid references public.staff_users(id);

create index if not exists timeline_voice_log_batch_idx on public.timeline_voice_log (batch_id);
create index if not exists timeline_voice_log_staff_idx on public.timeline_voice_log (staff_user_id, created_at desc);

alter table public.timeline_voice_log enable row level security;
revoke all on public.timeline_voice_log from anon, authenticated;

select count(*) as siri_tokens from public.siri_tokens;
select count(*) as voice_log_rows from public.timeline_voice_log;
