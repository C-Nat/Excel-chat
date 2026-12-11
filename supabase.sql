-- Run this once in Supabase SQL Editor.
create table if not exists public.messages (
  id bigint generated always as identity primary key,
  room_code text not null,
  room text not null default 'Lobby',
  author text not null check (char_length(author) between 1 and 24),
  body text not null check (char_length(body) between 1 and 500),
  kind text not null default 'message' check (kind in ('message','system')),
  likes integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.presence (
  room_code text not null,
  room text not null,
  name text not null check (char_length(name) between 1 and 24),
  last_seen timestamptz not null default now(),
  primary key (room_code, room, name)
);

alter table public.messages enable row level security;
alter table public.presence enable row level security;

-- Friends-only-by-room-code prototype policies.
-- Anyone with the anon key can technically query the API, so use a long random room code
-- and do not store sensitive chat here. For real privacy, add Supabase Auth + allowlist RLS.
drop policy if exists "anon read messages" on public.messages;
drop policy if exists "anon insert messages" on public.messages;
drop policy if exists "anon update likes" on public.messages;
create policy "anon read messages" on public.messages for select to anon using (true);
create policy "anon insert messages" on public.messages for insert to anon with check (true);
create policy "anon update likes" on public.messages for update to anon using (true) with check (true);

drop policy if exists "anon read presence" on public.presence;
drop policy if exists "anon write presence" on public.presence;
drop policy if exists "anon update presence" on public.presence;
create policy "anon read presence" on public.presence for select to anon using (true);
create policy "anon write presence" on public.presence for insert to anon with check (true);
create policy "anon update presence" on public.presence for update to anon using (true) with check (true);

-- Enable realtime for both tables.
alter publication supabase_realtime add table public.messages;
alter publication supabase_realtime add table public.presence;
