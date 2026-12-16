alter table public.form_templates
  add column if not exists default_project_id uuid references public.projects(id) on delete set null;

comment on column public.form_templates.default_project_id is
  'Optional. When set, every submission of this form is locked to this project — no project picker shown when filling it out. Only meaningful when default_category/default_subfolder are also set; ignored for org-wide forms.';
