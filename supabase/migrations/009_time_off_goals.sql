-- MonthBase: team time off (vacation planner) and weekly / monthly goals.
--
-- time_off: everyone in the company sees the team calendar. People add their own requests,
--   which start as 'pending'; owners and admins approve or decline them, and anything an admin
--   adds is approved straight away. Once decided, only an admin can change it (the person can
--   still cancel/delete their own). An optional backup covers their tasks while they're away.
-- goals:   each person keeps weekly and monthly goals. They see and edit their own; owners and
--   admins see everyone's (the manager overview) and can add or edit goals for anyone.
--
-- Applied to project wglpkcargnkkanuddhdj on 2026-12-13 (statement by statement via the SQL API).

create or replace function public.my_member_id(o uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from members where org_id = o and user_id = auth.uid();
$$;
revoke execute on function public.my_member_id(uuid) from public, anon;

-- ── Time off ────────────────────────────────────────────────────────────────
create table if not exists public.time_off (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  member_id   uuid not null references public.members(id) on delete cascade,
  kind        text not null default 'vacation' check (kind in ('vacation','sick','personal','other')),
  start_date  date not null,
  end_date    date not null,
  note        text check (char_length(note) <= 500),
  status      text not null default 'pending' check (status in ('pending','approved','declined')),
  backup_id   uuid references public.members(id) on delete set null,
  created_by  uuid default auth.uid(),
  decided_by  uuid,
  decided_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (end_date >= start_date and end_date - start_date <= 366)
);
create index if not exists time_off_org_dates on public.time_off (org_id, start_date, end_date);
alter table public.time_off enable row level security;

create or replace function public.time_off_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare me uuid; adm boolean;
begin
  if auth.uid() is null then return new; end if;            -- service role
  me := my_member_id(new.org_id); adm := is_admin(new.org_id);
  if me is null then raise exception 'You are not part of this company account'; end if;
  if not exists (select 1 from members where id = new.member_id and org_id = new.org_id) then
    raise exception 'That person is not part of this company account';
  end if;
  if new.backup_id is not null then
    if new.backup_id = new.member_id then raise exception 'The backup has to be someone else'; end if;
    if not exists (select 1 from members where id = new.backup_id and org_id = new.org_id) then
      raise exception 'The backup is not part of this company account';
    end if;
  end if;
  if not adm then
    if new.member_id <> me then raise exception 'You can only request time off for yourself'; end if;
    if tg_op = 'UPDATE' then
      if old.member_id <> me then raise exception 'You can only change your own time off'; end if;
      if old.status <> 'pending' then raise exception 'This time off has already been decided. Ask an admin to change it, or cancel it.'; end if;
    end if;
    new.status := 'pending';
  end if;
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'pending' then new.decided_by := null; new.decided_at := null;
    else new.decided_by := auth.uid(); new.decided_at := now(); end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists time_off_guard on public.time_off;
create trigger time_off_guard before insert or update on public.time_off
  for each row execute function public.time_off_guard();

drop policy if exists time_off_read on public.time_off;
create policy time_off_read on public.time_off for select using (is_member(org_id));
drop policy if exists time_off_insert on public.time_off;
create policy time_off_insert on public.time_off for insert with check (is_admin(org_id) or member_id = my_member_id(org_id));
drop policy if exists time_off_update on public.time_off;
create policy time_off_update on public.time_off for update using (is_admin(org_id) or member_id = my_member_id(org_id));
drop policy if exists time_off_delete on public.time_off;
create policy time_off_delete on public.time_off for delete using (is_admin(org_id) or member_id = my_member_id(org_id));
grant select, insert, update, delete on public.time_off to authenticated;

-- ── Goals ───────────────────────────────────────────────────────────────────
create table if not exists public.goals (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations(id) on delete cascade,
  member_id     uuid not null references public.members(id) on delete cascade,
  period        text not null check (period in ('week','month')),
  period_start  date not null,
  title         text not null check (char_length(btrim(title)) between 1 and 300),
  done          boolean not null default false,
  done_at       timestamptz,
  note          text check (char_length(note) <= 1000),
  sort_order    int not null default 0,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists goals_org_period on public.goals (org_id, period, period_start);
alter table public.goals enable row level security;

create or replace function public.goals_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from members where id = new.member_id and org_id = new.org_id) then
    raise exception 'That person is not part of this company account';
  end if;
  if new.period = 'week' and extract(isodow from new.period_start) <> 1 then raise exception 'A weekly goal starts on a Monday'; end if;
  if new.period = 'month' and extract(day from new.period_start) <> 1 then raise exception 'A monthly goal starts on the 1st'; end if;
  if tg_op = 'INSERT' or new.done is distinct from old.done then
    new.done_at := case when new.done then now() end;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists goals_guard on public.goals;
create trigger goals_guard before insert or update on public.goals
  for each row execute function public.goals_guard();

drop policy if exists goals_read on public.goals;
create policy goals_read on public.goals for select using (is_admin(org_id) or member_id = my_member_id(org_id));
drop policy if exists goals_insert on public.goals;
create policy goals_insert on public.goals for insert with check (is_admin(org_id) or member_id = my_member_id(org_id));
drop policy if exists goals_update on public.goals;
create policy goals_update on public.goals for update using (is_admin(org_id) or member_id = my_member_id(org_id))
  with check (is_admin(org_id) or member_id = my_member_id(org_id));
drop policy if exists goals_delete on public.goals;
create policy goals_delete on public.goals for delete using (is_admin(org_id) or member_id = my_member_id(org_id));
grant select, insert, update, delete on public.goals to authenticated;

revoke execute on function public.time_off_guard(), public.goals_guard() from public, anon, authenticated;
