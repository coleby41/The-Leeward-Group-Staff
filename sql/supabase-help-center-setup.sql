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


-- 6. The Vendor FAQ as an article (2026-12-14) -----------------------------------
-- The 17 questions from the Vendor Portal's old faq.html, as dropdowns, in
-- English and Spanish. First article under Getting started; edit it in the
-- builder like any other article. faq.html now opens this article (with the
-- same #q1–#q17 links). Only added once.

insert into public.help_articles (topic_id, slug, title, title_es, summary, body_html, body_es_html, auto_translate, status, sort_order, published_at, updated_by_name)
select t.id, 'vendor-faq', 'Vendor FAQ', 'Preguntas frecuentes',
  '17 common questions about signing in, bidding, paperwork and your account.',
  $faq$<p>How bid invites, bids, paperwork and your account work. Tap a question to see the answer.</p><h2>Getting started</h2><details class="hc-dropdown" id="q1"><summary>Does each person need to be approved by The Leeward Group?</summary><div class="hc-dropdown__body"><p><b>Short answer: No, not every user needs to be approved by The Leeward Group.</b></p><p>When setting up the initial vendor account, both the vendor account and the first staff account must be approved by The Leeward Group. Any additional users you choose to add afterward will not require approval.</p><p>We recommend inviting only personnel who are part of your staff. Also, remove accounts for anyone who has parted ways with the vendor. The vendor account holder is the only person who can add, edit, or remove users.</p></div></details><details class="hc-dropdown" id="q2"><summary>Who is the vendor account holder?</summary><div class="hc-dropdown__body"><p><b>Short answer: The vendor account holder is the person whose information is provided when the vendor account is first created.</b></p><p>When submitting your vendor registration, you will be asked to provide a name and email address. This information is used to establish the vendor account holder. The email address provided will be used to log in and invite other members of your staff.</p><p>If you cannot remember the account holder's information, please contact The Leeward Group, and we will do our best to assist you.</p></div></details><details class="hc-dropdown" id="q3"><summary>It's my first time logging in. What should I do?</summary><div class="hc-dropdown__body"><p>If your <b>vendor has been approved,</b> then please log in with the account holder information, or if your account has been set up by the vendor, log in using that email — we'll email you a sign-in link, so no password is needed.</p><p>If your <b>vendor account has not been approved,</b> please allow 24–48 hours after submitting your application for a response. You will be notified by email with the next steps. If you have not received an email after 48 hours, please contact The Leeward Group for assistance.</p><p>If you <b>have not submitted a vendor account application,</b> please start the process <a href="apply.html" class="auth-link">here</a>. Once your application has been submitted and approved, the vendor account holder can add other staff members to the account.</p></div></details><details class="hc-dropdown" id="q4"><summary>What can I do in my vendor portal?</summary><div class="hc-dropdown__body"><p><b>Short answer: It's your hub for bid invites, paperwork and billing with The Leeward Group.</b></p><p>Answer bid invites, sign contracts, upload your W-9 and COIs, review purchase orders and submit pay requests, all in one place. Your Home page shows what needs your attention right now.</p><p>Our goal is to reduce email for items such as Certificates of Insurance (COIs), invoices and bids, while keeping everything organized in one central location. We understand that this is a significant change, and we appreciate your understanding, patience, and continued partnership as we make this transition.</p></div></details><details class="hc-dropdown" id="q5"><summary>Can someone else at my company sign in?</summary><div class="hc-dropdown__body"><p><b>Short answer: Yes, you can invite your entire team to use it!</b></p><p>The vendor account holder is the only person authorized to add or remove users. To manage your staff, open your name at the top right of the portal (or tap <b>Account</b> on a phone) and choose <b>Team logins</b>. If you have any trouble adding or managing staff, please contact The Leeward Group for assistance.</p><p>We recommend inviting only personnel who are part of your staff. Also, remove accounts for anyone who has parted ways with the vendor.</p></div></details><details class="hc-dropdown" id="q6"><summary>Can I still email The Leeward Group?</summary><div class="hc-dropdown__body"><p><b>Short answer: Yes, you can still email members of The Leeward Group, and we encourage open communication with our vendors. However, please use the Vendor Portal for all company and vendor information updates.</b></p><p>Through the portal, you can upload Certificates of Insurance (COIs), W-9 forms, bids, and other documents required for your company and job sites when performing services for The Leeward Group.* To keep information organized and up to date, please avoid emailing members of The Leeward Group, <b>including</b> the general company email address, regarding vendor-related updates or document submissions. Instead, please submit this information through the Vendor Portal. Our team will be updated when there is a change.</p><p class="faq-note">* Indicates that some vendors may be exempt from COI submission requirements. Any exemptions applicable to your company will be clearly indicated in your Vendor Portal.</p></div></details><h2>Signing in</h2><details class="hc-dropdown" id="q7"><summary>Why don't I have a password?</summary><div class="hc-dropdown__body"><p><b>Short answer: The portal emails you a one-time sign-in link instead.</b></p><p>Enter your work email on the sign-in page and we'll email you a link. Each link works once and expires after 60 minutes. Links in approval and team-invite emails last 72 hours. Once you're signed in, you stay signed in for 30 days on that device.</p></div></details><details class="hc-dropdown" id="q8"><summary>My sign-in link doesn't work. What should I do?</summary><div class="hc-dropdown__body"><p><b>Short answer: The link was probably already used or has expired. Request a new one.</b></p><p>Go to the <a href="index.html" class="auth-link">sign-in page</a> and enter your email again. If you still don't receive an email, check your spam or junk folder, then contact The Leeward Group for assistance.</p></div></details><h2>Bidding</h2><details class="hc-dropdown" id="q9"><summary>How do I respond to a bid invite?</summary><div class="hc-dropdown__body"><p><b>Short answer: Open the invite, choose Bidding or Not Bidding, then submit your bid amount and proposal PDF before the due date.</b></p><p>Your open invites are listed on your Invites page with a countdown to the due date. You can change your bid until the due date. Late bids can't be submitted.</p></div></details><details class="hc-dropdown" id="q10"><summary>Will I be told if I don't win the bid?</summary><div class="hc-dropdown__body"><p><b>Short answer: In most cases, yes.</b></p><p>When a bid is awarded, The Leeward Group usually emails every vendor who submitted a bid, whether or not they were selected. The result also shows under Past invitations on your Invites page.</p></div></details><h2>After you win a job</h2><details class="hc-dropdown" id="q11"><summary>I was awarded a job, but the project is locked. Why?</summary><div class="hc-dropdown__body"><p><b>Short answer: The project opens once your contract, W-9 and project COI are on file and approved by The Leeward Group.</b></p><p>Your Projects page shows each project's progress and your next step. If it says <b>Waiting on Leeward,</b> nothing is needed from you right now; we'll email you when there's something to do or when your paperwork is approved.</p></div></details><details class="hc-dropdown" id="q12"><summary>How do I get the right COI for a project?</summary><div class="hc-dropdown__body"><p><b>Short answer: Download the project's COI template, send it to your insurance agent, and upload the COI they send back.</b></p><p>Each project has its own COI template that shows the coverage and wording The Leeward Group needs. You can't upload a COI until the template is posted. If it's missing, the project page will say so. When you upload, you'll be asked for the General Liability policy dates printed on the certificate.</p></div></details><details class="hc-dropdown" id="q13"><summary>What does "Returned by The Leeward Group" mean?</summary><div class="hc-dropdown__body"><p><b>Short answer: Something on that document needs to be corrected. The note tells you what.</b></p><p>Correct it, then upload or sign it again in the project's folder. It goes back to The Leeward Group for review automatically.</p></div></details><details class="hc-dropdown" id="q14"><summary>Do I need a new W-9 for every project?</summary><div class="hc-dropdown__body"><p><b>Short answer: No. One W-9 on file counts for every project.</b></p><p>If your tax information changes, open your name at the top right (or tap <b>Account</b> on a phone), choose <b>Company profile</b>, and upload a new W-9 under Documents.</p></div></details><details class="hc-dropdown" id="q15"><summary>How do I sign my contract?</summary><div class="hc-dropdown__body"><p><b>Short answer: Open the project, read the contract, and tap Review &amp; Sign. You sign right in the portal.</b></p><p>You'll initial each page, then sign at the end. The signed copy is saved to the project's folder, where you can view and download it at any time.</p></div></details><h2>Your account</h2><details class="hc-dropdown" id="q16"><summary>My insurance renewed. What do I update?</summary><div class="hc-dropdown__body"><p><b>Short answer: Upload your renewed COI on each project you're still working on.</b></p><p>Open the project and choose <b>Upload a renewed COI</b>, then enter the General Liability policy dates from the new certificate. Once The Leeward Group checks it, your company's COI date updates on its own. There's no date to type in on your Company profile.</p></div></details><details class="hc-dropdown" id="q17"><summary>Can I use the portal in Spanish?</summary><div class="hc-dropdown__body"><p><b>Short answer: Yes. Tap the EN/ES button on any page.</b></p><p>Emails from the portal will also come to you in the language you choose.</p></div></details>$faq$,
  $faq$<p>Cómo funcionan las invitaciones, las cotizaciones, los documentos y su cuenta. Toque una pregunta para ver la respuesta.</p><h2>Primeros pasos</h2><details class="hc-dropdown" id="q1"><summary>¿The Leeward Group debe aprobar a cada persona?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: No, The Leeward Group no necesita aprobar a cada usuario.</b></p><p>Al crear la cuenta inicial del proveedor, The Leeward Group debe aprobar tanto la cuenta del proveedor como la primera cuenta de personal. Los usuarios adicionales que decida agregar después no requieren aprobación.</p><p>Le recomendamos invitar solo a personas que formen parte de su personal y, además, quitar las cuentas de quienes ya no trabajen con el proveedor. El titular de la cuenta del proveedor es la única persona que puede agregar, editar o quitar usuarios.</p></div></details><details class="hc-dropdown" id="q2"><summary>¿Quién es el titular de la cuenta del proveedor?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: El titular de la cuenta del proveedor es la persona cuyos datos se proporcionan cuando se crea la cuenta del proveedor por primera vez.</b></p><p>Al enviar su registro como proveedor, se le pedirá un nombre y un correo electrónico. Esa información se usa para establecer al titular de la cuenta del proveedor. El correo electrónico proporcionado se usará para iniciar sesión e invitar a otros miembros de su personal.</p><p>Si no recuerda los datos del titular de la cuenta, comuníquese con The Leeward Group y haremos todo lo posible por ayudarle.</p></div></details><details class="hc-dropdown" id="q3"><summary>Es la primera vez que inicio sesión. ¿Qué debo hacer?</summary><div class="hc-dropdown__body"><p>Si su <b>empresa ya fue aprobada como proveedor,</b> inicie sesión con los datos del titular de la cuenta o, si el proveedor le creó un acceso, inicie sesión con ese correo; le enviaremos un enlace de inicio de sesión, así que no se necesita contraseña.</p><p>Si su <b>cuenta de proveedor todavía no ha sido aprobada,</b> espere de 24 a 48 horas después de enviar su solicitud para recibir una respuesta. Le avisaremos por correo electrónico con los próximos pasos. Si no ha recibido un correo después de 48 horas, comuníquese con The Leeward Group para recibir ayuda.</p><p>Si <b>todavía no ha enviado una solicitud de cuenta de proveedor,</b> comience el proceso <a href="apply.html" class="auth-link">aquí</a>. Una vez que su solicitud sea enviada y aprobada, el titular de la cuenta del proveedor podrá agregar a otros miembros del personal.</p></div></details><details class="hc-dropdown" id="q4"><summary>¿Qué puedo hacer en mi portal de proveedores?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: Es su centro para invitaciones a cotizar, documentos y facturación con The Leeward Group.</b></p><p>Responda invitaciones, firme contratos, suba su W-9 y sus COI, revise órdenes de compra y envíe solicitudes de pago, todo en un solo lugar. Su página de Inicio muestra lo que necesita su atención en este momento.</p><p>Nuestro objetivo es reducir el intercambio de correos para documentos como Certificados de Seguro (COI), facturas y cotizaciones, y mantener todo organizado en un solo lugar. Entendemos que es un cambio importante y agradecemos su comprensión, su paciencia y su colaboración continua durante esta transición.</p></div></details><details class="hc-dropdown" id="q5"><summary>¿Puede iniciar sesión otra persona de mi empresa?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: ¡Sí, puede invitar a todo su equipo!</b></p><p>El titular de la cuenta del proveedor es la única persona autorizada para agregar o quitar usuarios. Para administrar a su personal, abra su nombre en la parte superior derecha del portal (o toque <b>Cuenta</b> en un teléfono) y elija <b>Accesos del equipo</b>. Si tiene algún problema para agregar o administrar a su personal, comuníquese con The Leeward Group para recibir ayuda.</p><p>Le recomendamos invitar solo a personas que formen parte de su personal y, además, quitar las cuentas de quienes ya no trabajen con el proveedor.</p></div></details><details class="hc-dropdown" id="q6"><summary>¿Todavía puedo enviar correos a The Leeward Group?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: Sí, todavía puede escribir a los miembros de The Leeward Group, y promovemos la comunicación abierta con nuestros proveedores. Sin embargo, use el Portal de Proveedores para todas las actualizaciones de información de la empresa y del proveedor.</b></p><p>A través del portal puede subir Certificados de Seguro (COI), formularios W-9, cotizaciones y otros documentos requeridos para su empresa y para las obras cuando presta servicios a The Leeward Group.* Para mantener la información organizada y al día, evite enviar correos a los miembros de The Leeward Group, <b>incluida</b> la dirección de correo general de la empresa, con actualizaciones del proveedor o envíos de documentos. En su lugar, envíe esa información por el Portal de Proveedores. Nuestro equipo recibirá un aviso cuando haya un cambio.</p><p class="faq-note">* Indica que algunos proveedores pueden estar exentos de presentar el COI. Cualquier exención que aplique a su empresa se indicará claramente en su Portal de Proveedores.</p></div></details><h2>Inicio de sesión</h2><details class="hc-dropdown" id="q7"><summary>¿Por qué no tengo contraseña?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: El portal le envía por correo un enlace de inicio de sesión de un solo uso.</b></p><p>Escriba su correo de trabajo en la página de inicio de sesión y le enviaremos un enlace. Cada enlace funciona una sola vez y vence a los 60 minutos. Los enlaces de los correos de aprobación y de invitación al equipo duran 72 horas. Una vez que inicie sesión, seguirá conectado durante 30 días en ese dispositivo.</p></div></details><details class="hc-dropdown" id="q8"><summary>Mi enlace de inicio de sesión no funciona. ¿Qué hago?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: Es probable que el enlace ya se haya usado o que haya vencido. Solicite uno nuevo.</b></p><p>Vaya a la <a href="index.html" class="auth-link">página de inicio de sesión</a> y escriba su correo de nuevo. Si aún no recibe el correo, revise su carpeta de correo no deseado y luego comuníquese con The Leeward Group para recibir ayuda.</p></div></details><h2>Cotizaciones</h2><details class="hc-dropdown" id="q9"><summary>¿Cómo respondo a una invitación a cotizar?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: Abra la invitación, elija Sí, cotizaré o No cotizaré y luego envíe el monto de su cotización y su propuesta en PDF antes de la fecha límite.</b></p><p>Sus invitaciones abiertas aparecen en la página Invitaciones con una cuenta regresiva hasta la fecha límite. Puede cambiar su cotización hasta la fecha límite. No se pueden enviar cotizaciones tarde.</p></div></details><details class="hc-dropdown" id="q10"><summary>¿Me avisarán si no gano la cotización?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: En la mayoría de los casos, sí.</b></p><p>Cuando se adjudica una cotización, The Leeward Group normalmente envía un correo a todos los proveedores que cotizaron, hayan sido seleccionados o no. El resultado también aparece en Invitaciones anteriores, en su página Invitaciones.</p></div></details><h2>Después de ganar un trabajo</h2><details class="hc-dropdown" id="q11"><summary>Me adjudicaron un trabajo, pero el proyecto está bloqueado. ¿Por qué?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: El proyecto se habilita cuando su contrato, su W-9 y el COI del proyecto están registrados y aprobados por The Leeward Group.</b></p><p>Su página Proyectos muestra el avance de cada proyecto y su próximo paso. Si dice <b>En espera de Leeward,</b> por ahora no se necesita nada de su parte; le enviaremos un correo cuando haya algo que hacer o cuando se aprueben sus documentos.</p></div></details><details class="hc-dropdown" id="q12"><summary>¿Cómo obtengo el COI correcto para un proyecto?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: Descargue la plantilla del COI del proyecto, envíela a su agente de seguros y suba el COI que le devuelva.</b></p><p>Cada proyecto tiene su propia plantilla de COI con la cobertura y la redacción que necesita The Leeward Group. No puede subir un COI hasta que se publique la plantilla. Si falta, la página del proyecto lo indicará. Al subirlo, se le pedirán las fechas de la póliza de Responsabilidad Civil General que aparecen en el certificado.</p></div></details><details class="hc-dropdown" id="q13"><summary>¿Qué significa "Devuelto por The Leeward Group"?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: Hay algo en ese documento que debe corregirse. La nota le indica qué.</b></p><p>Corríjalo y luego vuelva a subirlo o firmarlo en la carpeta del proyecto. Regresará automáticamente a The Leeward Group para su revisión.</p></div></details><details class="hc-dropdown" id="q14"><summary>¿Necesito un W-9 nuevo para cada proyecto?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: No. Un W-9 registrado cuenta para todos los proyectos.</b></p><p>Si cambia su información fiscal, abra su nombre en la parte superior derecha (o toque <b>Cuenta</b> en un teléfono), elija <b>Perfil de la empresa</b> y suba un W-9 nuevo en Documentos.</p></div></details><details class="hc-dropdown" id="q15"><summary>¿Cómo firmo mi contrato?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: Abra el proyecto, lea el contrato y toque Revisar y firmar. Lo firma directamente en el portal.</b></p><p>Pondrá sus iniciales en cada página y firmará al final. La copia firmada se guarda en la carpeta del proyecto, donde puede verla y descargarla en cualquier momento.</p></div></details><h2>Su cuenta</h2><details class="hc-dropdown" id="q16"><summary>Mi seguro se renovó. ¿Qué debo actualizar?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: Suba su COI renovado en cada proyecto en el que todavía esté trabajando.</b></p><p>Abra el proyecto y elija <b>Subir un COI renovado</b>; luego escriba las fechas de la póliza de Responsabilidad Civil General del certificado nuevo. Cuando The Leeward Group lo revise, la fecha del COI de su empresa se actualizará sola. No hay que escribir ninguna fecha en el Perfil de la empresa.</p></div></details><details class="hc-dropdown" id="q17"><summary>¿Puedo usar el portal en español?</summary><div class="hc-dropdown__body"><p><b>Respuesta corta: Sí. Toque el botón EN/ES en cualquier página.</b></p><p>Los correos del portal también le llegarán en el idioma que elija.</p></div></details>$faq$,
  false, 'published', 0, now(), 'The Leeward Group'
from public.help_topics t where t.slug = 'getting-started'
on conflict (slug) do nothing;

-- Sanity check
select t.sort_order, t.name, count(a.id) as articles,
       count(a.id) filter (where a.status = 'published') as published
from public.help_topics t left join public.help_articles a on a.topic_id = t.id
group by t.id order by t.sort_order;
