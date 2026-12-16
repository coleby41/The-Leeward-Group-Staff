alter table public.bid_lines
  add column if not exists winner_invite_id uuid references public.bid_invites(id) on delete set null;

create index if not exists bid_lines_winner_invite_id_idx on public.bid_lines (winner_invite_id);
