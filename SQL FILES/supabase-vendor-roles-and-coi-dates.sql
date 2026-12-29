-- =====================================================================
-- Vendor Portal roles + COI dates for four coverages (2026-12-29)
-- Run this once in Supabase > SQL Editor BEFORE deploying. Safe to re-run.
-- Needs supabase-vendor-multi-company.sql to have been run first.
-- =====================================================================

-- 1) COI: start and expiration for each coverage. General Liability keeps
--    its gl_ columns. COIs already on file have no dates in the new
--    columns: they keep counting on General Liability alone until the
--    vendor's next upload (or until staff use "Fix dates").
alter table public.vendor_cois
  add column if not exists auto_effective_on date,
  add column if not exists auto_expires_on date,
  add column if not exists umb_effective_on date,
  add column if not exists umb_expires_on date,
  add column if not exists wc_effective_on date,
  add column if not exists wc_expires_on date;

alter table public.vendor_cois drop constraint if exists vendor_cois_more_dates_ck;
alter table public.vendor_cois add constraint vendor_cois_more_dates_ck check (
  (auto_expires_on is null or auto_effective_on is null or auto_expires_on > auto_effective_on)
  and (umb_expires_on is null or umb_effective_on is null or umb_expires_on > umb_effective_on)
  and (wc_expires_on is null or wc_effective_on is null or wc_expires_on > wc_effective_on)
);

-- The vendor's one "COI expires" date (reminder emails, calendar, Vendors
-- page): the day the FIRST of a certificate's coverages runs out.
-- least() skips the blank dates on older COIs.
create or replace function public.sync_company_coi_date(p_company_id bigint)
returns void language sql security definer set search_path = public as $$
  update public."Companies" c
     set "COIExpiresOn" = x.latest
    from (select max(least(gl_expires_on, auto_expires_on, umb_expires_on, wc_expires_on)) as latest
            from public.vendor_cois
           where company_id = p_company_id and status = 'verified') x
   where c.id = p_company_id and x.latest is not null
     and c."COIExpiresOn" is distinct from x.latest;
$$;

drop trigger if exists vendor_cois_sync_company on public.vendor_cois;
create trigger vendor_cois_sync_company
  after insert or update of status, gl_expires_on, auto_expires_on, umb_expires_on, wc_expires_on on public.vendor_cois
  for each row execute function public.vendor_cois_after_change();

-- 2) Vendor Portal roles. "role" stays holder / member. A member has ONE
--    access role; blank = not chosen yet, treated as field (files only).
alter table public.vendor_users
  add column if not exists access text,
  add column if not exists contact_for_all boolean not null default false,  -- "I am the contact information for all listed below"
  add column if not exists setup_done_at timestamptz,
  add column if not exists setup_snoozed_at timestamptz,                    -- skipped; asked again after 14 days
  add column if not exists notes_seen_at timestamptz;                       -- unread markers on Notifications

alter table public.vendor_users drop constraint if exists vendor_users_access_ck;
alter table public.vendor_users add constraint vendor_users_access_ck
  check (access is null or access in ('company', 'bidding', 'accounting', 'field'));

-- People Leeward itself invited to bid keep being able to bid.
update public.vendor_users set access = 'bidding'
 where role = 'member' and access is null and added_by = 'invite';

-- 3) Vendor Help Center: "Paperwork" is now "Documentation", and the article
--    the COI upload links to. Edit it any time in IT Tools > Vendor Help Center.
update public.help_topics set name = 'Documentation' where slug = 'paperwork' and name = 'Paperwork';
update public.help_articles
   set body_html = replace(replace(body_html, 'paperwork', 'documentation'), 'Paperwork', 'Documentation')
 where slug = 'vendor-faq' and body_html ilike '%paperwork%' and body_html not like '%=paperwork%';

insert into public.help_articles (topic_id, slug, title, title_es, summary, body_html, body_es_html, auto_translate, status, sort_order, published_at, updated_by_name)
select t.id, 'coi-coverages', 'The four coverages your COI needs', 'Las cuatro coberturas que necesita su COI',
  'What each coverage is, where to find its dates, and what to do if you are missing one.',
  $en$<p>Every COI you send The Leeward Group has to show four coverages, each with its own start and expiration date.</p>
<h2>The four coverages</h2>
<ul>
<li><strong>Commercial General Liability:</strong> injuries or property damage caused by your work.</li>
<li><strong>Auto:</strong> accidents with vehicles used for your business.</li>
<li><strong>Umbrella:</strong> extra coverage once one of your other policies reaches its limit.</li>
<li><strong>Workers' Comp:</strong> employees who are hurt on the job.</li>
</ul>
<h2>Where to find the dates</h2>
<p>On a standard ACORD 25 certificate, each coverage has its own line. Use the dates in the <strong>Policy Eff</strong> and <strong>Policy Exp</strong> columns. If all four lines show the same dates, check <strong>My dates are the same for all coverages</strong> and enter them once.</p>
<h2>If you're missing a coverage</h2>
<ol>
<li>Open the project's COI template from the <a href="coi.html">COI page</a> and send it to your insurance agent.</li>
<li>Ask your agent to add the coverage and send you an updated COI that shows all four.</li>
<li>Upload the new COI on the <a href="coi.html">COI page</a>. The Leeward Group checks the dates.</li>
</ol>
<div class="hc-callout hc-callout--warn"><p>If your agent says you can't get one of these coverages, contact your Leeward Group project contact before you start work.</p></div>
<h2>When one coverage expires first</h2>
<p>Your COI counts as current only while all four coverages are. When one renews, upload the new certificate. You don't have to wait for the others.</p>$en$,
  $es$<p>Cada COI que envíe a The Leeward Group debe mostrar cuatro coberturas, cada una con su propia fecha de inicio y de vencimiento.</p>
<h2>Las cuatro coberturas</h2>
<ul>
<li><strong>Responsabilidad Civil General (Commercial General Liability):</strong> lesiones o daños a la propiedad causados por su trabajo.</li>
<li><strong>Auto:</strong> accidentes con vehículos usados en su empresa.</li>
<li><strong>Umbrella:</strong> cobertura adicional cuando otra de sus pólizas llega a su límite.</li>
<li><strong>Compensación laboral (Workers' Comp):</strong> empleados que se lesionan en el trabajo.</li>
</ul>
<h2>Dónde encontrar las fechas</h2>
<p>En un certificado ACORD 25 estándar, cada cobertura tiene su propia línea. Use las fechas de las columnas <strong>Policy Eff</strong> y <strong>Policy Exp</strong>. Si las cuatro líneas tienen las mismas fechas, marque <strong>Mis fechas son las mismas para todas las coberturas</strong> y escríbalas una sola vez.</p>
<h2>Si le falta una cobertura</h2>
<ol>
<li>Abra la plantilla de COI del proyecto en la <a href="coi.html">página COI</a> y envíela a su agente de seguros.</li>
<li>Pida a su agente que agregue la cobertura y le envíe un COI actualizado con las cuatro.</li>
<li>Suba el COI nuevo en la <a href="coi.html">página COI</a>. The Leeward Group revisa las fechas.</li>
</ol>
<div class="hc-callout hc-callout--warn"><p>Si su agente le dice que no puede obtener una de estas coberturas, comuníquese con su contacto de The Leeward Group antes de comenzar el trabajo.</p></div>
<h2>Cuando una cobertura vence primero</h2>
<p>Su COI está vigente solo mientras lo estén las cuatro coberturas. Cuando una se renueve, suba el certificado nuevo. No tiene que esperar a las demás.</p>$es$,
  false, 'published', 0, now(), 'Setup'
from public.help_topics t where t.slug = 'paperwork'
on conflict (slug) do nothing;

-- Check (should list 6 COI columns, 5 login columns and 1 article):
select 'column' as what, table_name || '.' || column_name as name from information_schema.columns
 where table_schema = 'public' and ((table_name = 'vendor_cois' and column_name ~ '^(auto|umb|wc)_')
    or (table_name = 'vendor_users' and column_name in ('access', 'contact_for_all', 'setup_done_at', 'setup_snoozed_at', 'notes_seen_at')))
union all select 'article', slug from public.help_articles where slug = 'coi-coverages'
order by 1, 2;
