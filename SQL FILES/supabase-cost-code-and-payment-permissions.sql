-- Adds 12 switches to Workgroups. Run it once: running it again turns the starting switches back on.

insert into public.permissions (key, category, page_label, label, description, governed_by, sort_order) values
  ('cost_codes.view',         'Cost Codes', 'Cost Codes', 'View Cost Codes',              'See the Cost Codes page. Takes effect when that page goes live.', 'workgroup', 200),
  ('cost_codes.add',          'Cost Codes', 'Cost Codes', 'Add Cost Codes',               'Add a new cost code. Takes effect when the Cost Codes page goes live.', 'workgroup', 201),
  ('cost_codes.edit',         'Cost Codes', 'Cost Codes', 'Edit Number and Name',         'Change a cost code''s number or name. Takes effect when the Cost Codes page goes live.', 'workgroup', 202),
  ('cost_codes.link',         'Cost Codes', 'Cost Codes', 'Change What Brings a Code In', 'Set the building types, question and answer that add a cost code to a new project. Takes effect when the Cost Codes page goes live.', 'workgroup', 203),
  ('cost_codes.turn_off',     'Cost Codes', 'Cost Codes', 'Turn Codes Off or On',         'Stop a cost code from being used on new projects, or bring it back. Takes effect when the Cost Codes page goes live.', 'workgroup', 204),
  ('bids.accept',             'Bids', 'Project Overview', 'Accept or Split Bids',         'Accept a bid, split a cost code, or pick turn-key or labor + material. Takes effect when the new bid sheet goes live.', 'workgroup', 210),
  ('bids.own_number',         'Bids', 'Project Overview', 'Type Our Own Number',          'Enter Leeward''s number for a cost code with no accepted bid. Takes effect when the new bid sheet goes live.', 'workgroup', 211),
  ('bids.send_back',          'Bids', 'Project Overview', 'Send a Bid Back',              'Return a bid to the vendor with a comment. Takes effect when the new bid sheet goes live.', 'workgroup', 212),
  ('budget.add_cost_code',    'Budget', 'Accounting', 'Add a Cost Code Mid-Project',      'Add a cost code to a project that has already started, paid from hard cost contingency. Takes effect when the new Budget goes live.', 'workgroup', 220),
  ('po.make_vpo',             'Purchase Orders', 'Accounting', 'Make a VPO on a PO',      'Add a VPO to one building''s PO, paid from hard cost contingency. Takes effect when the new POs go live.', 'workgroup', 94),
  ('po.mark_paid',            'Purchase Orders', 'Accounting', 'Mark Draws Paid',         'Enter the check number and mark an approved draw paid. Takes effect when the new POs go live.', 'workgroup', 95),
  ('po.override_insurance',   'Purchase Orders', 'Accounting', 'Override Expired Insurance', 'Pay a vendor whose insurance has expired. Takes effect when the new POs go live.', 'workgroup', 96)
on conflict (key) do update set
  category = excluded.category, page_label = excluded.page_label, label = excluded.label,
  description = excluded.description, governed_by = excluded.governed_by, sort_order = excluded.sort_order;

-- Starting switches: all 12 for IT and Super Admin.
insert into public.workgroup_permissions (workgroup_id, permission_key)
select w.id, p.key
from public.workgroups w
cross join public.permissions p
where w.name in ('IT', 'Super Admin')
  and p.key in ('cost_codes.view', 'cost_codes.add', 'cost_codes.edit', 'cost_codes.link', 'cost_codes.turn_off',
                'bids.accept', 'bids.own_number', 'bids.send_back',
                'budget.add_cost_code', 'po.make_vpo', 'po.mark_paid', 'po.override_insurance')
on conflict (workgroup_id, permission_key) do nothing;

-- Groups that can already do these today keep them.
insert into public.workgroup_permissions (workgroup_id, permission_key)
select wp.workgroup_id, m.new_key
from public.workgroup_permissions wp
join (values
  ('projects.manage_bid_invites', 'bids.accept'),
  ('projects.manage_bid_invites', 'bids.own_number'),
  ('projects.manage_bid_invites', 'bids.send_back'),
  ('po.manage',                   'po.make_vpo'),
  ('po.approve',                  'po.mark_paid')
) as m(old_key, new_key) on m.old_key = wp.permission_key
on conflict (workgroup_id, permission_key) do nothing;

-- Check: 12 rows, with the groups that have each one.
select p.key, p.label, string_agg(w.name, ', ' order by w.name) as groups
from public.permissions p
left join public.workgroup_permissions wp on wp.permission_key = p.key
left join public.workgroups w on w.id = wp.workgroup_id
where p.key like 'cost\_codes.%' or p.key like 'bids.%'
   or p.key in ('budget.add_cost_code', 'po.make_vpo', 'po.mark_paid', 'po.override_insurance')
group by p.key, p.label, p.sort_order
order by p.sort_order;
