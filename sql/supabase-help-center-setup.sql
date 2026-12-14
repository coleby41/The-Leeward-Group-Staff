-- Vendor Help Center builder (Coleby, 2026-12-14). Staff portal › IT Tools ›
-- Help Center (pages/help-center-builder.html) writes the articles the
-- Vendor Portal's Help Center shows (help.html and article.html there).
--
--   help_topics    one row per topic (Getting started, Bidding, ...), in order
--   help_articles  one row per article: English + Spanish title and body,
--                  status draft | soon | published, order inside its topic
--   help-center    public storage bucket for screenshots in articles
--
--   Staff with help.manage (new permission, IT + Super Admin to start) read
--   and change everything. Vendors never read the tables: the Vendor Portal
--   asks vendor-auth { action: "help" } / { action: "help_article" }, which
--   return only "soon" and "published" articles.
--
-- Safe to re-run. Run in Supabase -> SQL Editor, then redeploy vendor-auth:
--   supabase functions deploy vendor-auth --no-verify-jwt

-- 1. Permission ------------------------------------------------------------------

insert into public.permissions (key, category, page_label, label, description, governed_by, sort_order) values
  ('help.manage', 'Vendors & Companies', 'Vendor Help Center', 'Manage Vendor Help Center',
   'See the Help Center builder under IT Tools, and write, publish and remove Vendor Portal Help Center articles and topics', 'workgroup', 95)
on conflict (key) do update set
  category = excluded.category, page_label = excluded.page_label, label = excluded.label,
  description = excluded.description, governed_by = excluded.governed_by, sort_order = excluded.sort_order;

insert into public.workgroup_permissions (workgroup_id, permission_key)
select id, 'help.manage' from public.workgroups where name in ('IT', 'Super Admin')
on conflict (workgroup_id, permission_key) do nothing;


-- 2. Topics ----------------------------------------------------------------------

create table if not exists public.help_topics (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  name_es text,
  summary text not null default '',
  summary_es text,
  icon text not null default 'start',          -- start | bid | paper | pay | proj | help
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);


-- 3. Articles --------------------------------------------------------------------

create table if not exists public.help_articles (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references public.help_topics(id) on delete restrict,
  slug text not null unique,
  title text not null,
  title_es text,
  summary text not null default '',             -- one line, shown in search
  body_html text not null default '',
  body_es_html text not null default '',
  auto_translate boolean not null default true, -- Spanish re-made from English on save
  status text not null default 'draft' check (status in ('draft', 'soon', 'published')),
  sort_order int not null default 0,
  author_id uuid,
  author_name text,
  author_avatar_url text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by_name text
);
create index if not exists help_articles_topic_idx on public.help_articles (topic_id, sort_order);

alter table public.help_topics enable row level security;
alter table public.help_articles enable row level security;
revoke all on public.help_topics, public.help_articles from anon;
grant select, insert, update, delete on public.help_topics, public.help_articles to authenticated;
grant all on public.help_topics, public.help_articles to service_role;

drop policy if exists help_topics_staff on public.help_topics;
create policy help_topics_staff on public.help_topics
  for all to authenticated
  using (public.has_permission('help.manage'))
  with check (public.has_permission('help.manage'));

drop policy if exists help_articles_staff on public.help_articles;
create policy help_articles_staff on public.help_articles
  for all to authenticated
  using (public.has_permission('help.manage'))
  with check (public.has_permission('help.manage'));


-- 4. Screenshot bucket (public: vendors see the pictures without signing in) ------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
select 'help-center', 'help-center', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
where not exists (select 1 from storage.buckets where id = 'help-center');

drop policy if exists help_center_insert on storage.objects;
create policy help_center_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'help-center' and public.has_permission('help.manage'));
drop policy if exists help_center_update on storage.objects;
create policy help_center_update on storage.objects
  for update to authenticated
  using (bucket_id = 'help-center' and public.has_permission('help.manage'));
drop policy if exists help_center_delete on storage.objects;
create policy help_center_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'help-center' and public.has_permission('help.manage'));


-- 5. Starting topics and "Coming soon" articles (today's Help Center) ------------
-- Only added once; edits made in the builder are never overwritten.

insert into public.help_topics (slug, name, name_es, summary, summary_es, icon, sort_order) values
  ('getting-started', 'Getting started', 'Primeros pasos', 'Sign in without a password, add your team and switch the portal to Spanish.', 'Inicie sesión sin contraseña, agregue a su equipo y use el portal en español.', 'start', 1),
  ('bidding', 'Bidding', 'Cotizaciones', 'Answer a bid invite, price it by cost code and building, and see what happens after an award.', 'Responda una invitación, cotice por código de costo y edificio, y vea qué pasa después de una adjudicación.', 'bid', 2),
  ('paperwork', 'Paperwork', 'Documentos', 'Get the right COI for each project, renew it, sign your contract and keep your W-9 current.', 'Obtenga el COI correcto para cada proyecto, renuévelo, firme su contrato y mantenga su W-9 al día.', 'paper', 3),
  ('billing', 'Billing and payments', 'Facturación y pagos', 'Review your schedule of values, submit pay requests against your PO and track your checks.', 'Revise su desglose de valores, envíe solicitudes de pago contra su orden de compra y siga sus cheques.', 'pay', 4),
  ('projects', 'Your projects', 'Sus proyectos', 'Find plans and project files, check your schedule and see who to call.', 'Encuentre planos y archivos, revise su calendario y vea a quién llamar.', 'proj', 5)
on conflict (slug) do nothing;

insert into public.help_articles (topic_id, slug, title, title_es, status, sort_order)
select t.id, a.slug, a.title, a.title_es, 'soon', a.ord
from (values
  ('getting-started', 'signing-in', 'Signing in without a password', 'Iniciar sesión sin contraseña', 1),
  ('getting-started', 'team-logins', 'Adding and removing team logins', 'Agregar y quitar accesos del equipo', 2),
  ('getting-started', 'spanish', 'Using the portal in Spanish', 'Usar el portal en español', 3),
  ('bidding', 'respond-to-invite', 'Responding to a bid invite', 'Responder a una invitación a cotizar', 1),
  ('bidding', 'pricing-a-bid', 'Pricing a bid by cost code and building', 'Cotizar por código de costo y edificio', 2),
  ('bidding', 'after-an-award', 'What happens after an award', 'Qué pasa después de una adjudicación', 3),
  ('paperwork', 'right-coi', 'Getting the right COI for a project', 'Obtener el COI correcto para un proyecto', 1),
  ('paperwork', 'renew-coi', 'Renewing your COI', 'Renovar su COI', 2),
  ('paperwork', 'sign-contract', 'Signing your contract', 'Firmar su contrato', 3),
  ('paperwork', 'update-w9', 'Updating your W-9', 'Actualizar su W-9', 4),
  ('billing', 'review-sov', 'Reviewing your schedule of values', 'Revisar su desglose de valores', 1),
  ('billing', 'submit-pay-request', 'Submitting a pay request', 'Enviar una solicitud de pago', 2),
  ('billing', 'retainage', 'Retainage and the retention draw', 'La retención y el pago de retención', 3),
  ('billing', 'change-orders', 'Change orders and back charges', 'Órdenes de cambio y cargos', 4),
  ('billing', 'getting-paid', 'When and how you get paid', 'Cuándo y cómo se le paga', 5),
  ('projects', 'plans-and-files', 'Finding plans and project files', 'Encontrar planos y archivos del proyecto', 1),
  ('projects', 'schedule-contacts', 'Your schedule and who to call', 'Su calendario y a quién llamar', 2)
) as a(topic_slug, slug, title, title_es, ord)
join public.help_topics t on t.slug = a.topic_slug
on conflict (slug) do nothing;


-- Sanity check
select t.sort_order, t.name, count(a.id) as articles,
       count(a.id) filter (where a.status = 'published') as published
from public.help_topics t left join public.help_articles a on a.topic_id = t.id
group by t.id order by t.sort_order;
