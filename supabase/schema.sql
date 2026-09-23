-- ═════════════════════════════════════════════════════════════════════════════
--  MonthWise — Supabase schema (multi-tenant, one row set per workspace)
--  Run this once in Supabase → SQL Editor on a NEW project,
--  then run migrations/002_departments.sql.
--  Every table is protected by Row Level Security: people only ever see the
--  workspaces they belong to.
-- ═════════════════════════════════════════════════════════════════════════════
create extension if not exists pgcrypto;

-- ── Workspaces ───────────────────────────────────────────────────────────────
create table public.organizations (
  id                     uuid primary key default gen_random_uuid(),
  name                   text not null check (char_length(name) between 1 and 120),
  use_case               text not null default 'other',
  deadline_mode          text not null default 'same' check (deadline_mode in ('same','next')),
  skip_weekends          boolean not null default true,
  plan                   text not null default 'trial',
  subscription_status    text not null default 'trialing'
                         check (subscription_status in ('trialing','active','past_due','canceled','incomplete','unpaid')),
  trial_ends_at          timestamptz not null default (now() + interval '30 days'),
  current_period_end     timestamptz,
  stripe_customer_id     text,
  stripe_subscription_id text,
  created_by             uuid references auth.users(id) on delete set null,
  created_at             timestamptz not null default now()
);

-- ── Team members (with or without a login) ───────────────────────────────────
create table public.members (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations(id) on delete cascade,
  user_id      uuid references auth.users(id) on delete set null,   -- null until they sign in
  name         text not null check (char_length(name) between 1 and 120),
  email        text,
  initials     text,
  color        text,
  role         text not null default 'member' check (role in ('owner','admin','member')),
  invite_token uuid not null default gen_random_uuid(),
  created_at   timestamptz not null default now()
);
create unique index members_org_email on public.members (org_id, lower(email)) where email is not null;
create unique index members_org_user  on public.members (org_id, user_id)      where user_id is not null;
create index members_user on public.members (user_id);
create index members_email on public.members (lower(email)) where user_id is null;

-- ── Workspace settings: categories, task template, holidays ──────────────────
create table public.org_config (
  org_id     uuid not null references public.organizations(id) on delete cascade,
  key        text not null,
  value      jsonb,
  updated_at timestamptz not null default now(),
  primary key (org_id, key)
);

-- ── Each month's own copy of the task list ───────────────────────────────────
create table public.month_tasks (
  org_id       uuid not null references public.organizations(id) on delete cascade,
  year         int  not null,
  month        int  not null check (month between 0 and 11),     -- 0 = January
  task_id      text not null,
  name         text not null,
  category     text not null default '',
  owner_id     uuid references public.members(id) on delete set null,
  reviewer_id  uuid references public.members(id) on delete set null,
  start_day    int,
  deadline_day int  check (deadline_day between 0 and 31),       -- 0 = end of month
  sort_order   int,
  updated_at   timestamptz not null default now(),
  primary key (org_id, year, month, task_id)
);

-- ── Status of each task in each month ────────────────────────────────────────
create table public.task_statuses (
  org_id            uuid not null references public.organizations(id) on delete cascade,
  year              int  not null,
  month             int  not null check (month between 0 and 11),
  task_id           text not null,
  owner_status      text,
  reviewer_status   text,
  completion_date   date,
  adjusted_deadline int check (adjusted_deadline between 0 and 31),
  notes             text,
  updated_by        uuid default auth.uid(),
  updated_at        timestamptz not null default now(),
  primary key (org_id, year, month, task_id)
);

-- ═════════════════════════════════════════════════════════════════════════════
--  Helper functions
-- ═════════════════════════════════════════════════════════════════════════════
create or replace function public.is_member(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where org_id = o and user_id = auth.uid());
$$;

create or replace function public.is_admin(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where org_id = o and user_id = auth.uid() and role in ('owner','admin'));
$$;

-- Writes are allowed while the trial is running or the subscription is in good standing.
-- After the trial ends the workspace stays readable (and exportable) but read-only.
create or replace function public.can_write(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_member(o) and exists (
    select 1 from organizations
    where id = o and (
      subscription_status in ('active','past_due')
      or (subscription_status = 'trialing' and trial_ends_at > now())
      or (subscription_status = 'canceled' and current_period_end > now())
    )
  );
$$;

-- ═════════════════════════════════════════════════════════════════════════════
--  Row Level Security
-- ═════════════════════════════════════════════════════════════════════════════
alter table public.organizations enable row level security;
alter table public.members       enable row level security;
alter table public.org_config    enable row level security;
alter table public.month_tasks   enable row level security;
alter table public.task_statuses enable row level security;

-- organizations: members read; admins may edit ONLY the harmless columns below.
create policy org_read   on public.organizations for select using (is_member(id));
create policy org_update on public.organizations for update using (is_admin(id)) with check (is_admin(id));
revoke insert, update, delete on public.organizations from anon, authenticated;
grant  update (name, use_case, deadline_mode, skip_weekends) on public.organizations to authenticated;
-- (plan / subscription / trial columns are only changed by the Stripe webhook using the service role)

-- members: everyone in the workspace can see the team; admins manage it.
create policy members_read   on public.members for select using (is_member(org_id));
create policy members_insert on public.members for insert with check (is_admin(org_id) and role <> 'owner');
create policy members_update on public.members for update using (is_admin(org_id)) with check (is_admin(org_id));
create policy members_delete on public.members for delete using (is_admin(org_id) and role <> 'owner');
-- Invite tokens are secret: never selectable directly (admins fetch them via get_invite_token()).
revoke select on public.members from anon, authenticated;
grant  select (id, org_id, user_id, name, email, initials, color, role, created_at) on public.members to authenticated;
revoke insert, update on public.members from anon, authenticated;
grant  insert (org_id, name, email, initials, color, role) on public.members to authenticated;
grant  update (name, email, initials, color, role) on public.members to authenticated;

-- config / tasks / statuses: any member can work while the workspace is active.
create policy cfg_read    on public.org_config    for select using (is_member(org_id));
create policy cfg_write   on public.org_config    for all    using (can_write(org_id)) with check (can_write(org_id));
create policy tasks_read  on public.month_tasks   for select using (is_member(org_id));
create policy tasks_write on public.month_tasks   for all    using (can_write(org_id)) with check (can_write(org_id));
create policy st_read     on public.task_statuses for select using (is_member(org_id));
create policy st_write    on public.task_statuses for all    using (can_write(org_id)) with check (can_write(org_id));

-- Task owner/reviewer must belong to the same workspace.
create or replace function public.check_task_members() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.owner_id is not null and not exists (select 1 from members where id = new.owner_id and org_id = new.org_id) then
    raise exception 'Owner is not part of this workspace';
  end if;
  if new.reviewer_id is not null and not exists (select 1 from members where id = new.reviewer_id and org_id = new.org_id) then
    raise exception 'Reviewer is not part of this workspace';
  end if;
  return new;
end $$;
create trigger month_tasks_members before insert or update on public.month_tasks
  for each row execute function public.check_task_members();

-- The owner row cannot be demoted, and nobody can be promoted to owner.
create or replace function public.protect_owner() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.role = 'owner' and new.role <> 'owner' then raise exception 'The workspace owner cannot be demoted'; end if;
  if new.role = 'owner' and old.role <> 'owner' then raise exception 'There can only be one owner'; end if;
  if old.user_id is not null and new.email is distinct from old.email then raise exception 'Email of a signed-in member cannot be changed'; end if;
  return new;
end $$;
create trigger members_protect_owner before update on public.members
  for each row execute function public.protect_owner();

-- ═════════════════════════════════════════════════════════════════════════════
--  RPCs called by the app
-- ═════════════════════════════════════════════════════════════════════════════
-- Create a workspace and make the caller its owner (one transaction).
create or replace function public.create_organization(
  p_name text, p_use_case text, p_deadline_mode text, p_owner_name text, p_initials text, p_color text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare o uuid; em text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select email into em from auth.users where id = auth.uid();
  insert into organizations (name, use_case, deadline_mode, created_by)
    values (trim(p_name), coalesce(p_use_case,'other'), coalesce(p_deadline_mode,'same'), auth.uid())
    returning id into o;
  insert into members (org_id, user_id, name, email, initials, color, role)
    values (o, auth.uid(), coalesce(nullif(trim(p_owner_name),''), split_part(em,'@',1)), em, p_initials, p_color, 'owner');
  return o;
end $$;

-- Join every workspace that invited the caller's (confirmed) email address.
create or replace function public.claim_invites() returns int
language plpgsql security definer set search_path = public as $$
declare em text; n int;
begin
  select email into em from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if em is null then return 0; end if;
  update members m set user_id = auth.uid()
    where m.user_id is null and lower(m.email) = lower(em)
      and not exists (select 1 from members x where x.org_id = m.org_id and x.user_id = auth.uid());
  get diagnostics n = row_count;
  return n;
end $$;

-- Join a workspace through an invite link.
create or replace function public.accept_invite(p_token uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare m members%rowtype; em text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into m from members where invite_token = p_token;
  if not found then raise exception 'This invite link is no longer valid.'; end if;
  if exists (select 1 from members where org_id = m.org_id and user_id = auth.uid()) then return m.org_id; end if;
  if m.user_id is not null then raise exception 'This invite has already been used.'; end if;
  select email into em from auth.users where id = auth.uid();
  update members set user_id = auth.uid(), email = coalesce(email, em), invite_token = gen_random_uuid() where id = m.id;
  return m.org_id;
end $$;

-- Admins read a member's invite token to build the invite link.
create or replace function public.get_invite_token(p_member uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid; o uuid;
begin
  select org_id, invite_token into o, t from members where id = p_member;
  if o is null or not is_admin(o) then raise exception 'Not allowed'; end if;
  return t;
end $$;

-- Owner deletes a workspace and everything in it.
create or replace function public.delete_organization(p_org uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from members where org_id = p_org and user_id = auth.uid() and role = 'owner') then
    raise exception 'Only the owner can delete this workspace';
  end if;
  delete from organizations where id = p_org;
end $$;

-- In-app account deletion (required by the App Store): removes owned workspaces and the login.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  delete from organizations where id in (select org_id from members where user_id = auth.uid() and role = 'owner');
  delete from members where user_id = auth.uid();
  delete from auth.users where id = auth.uid();
end $$;

revoke execute on all functions in schema public from public, anon;
grant  execute on function public.is_member(uuid), public.is_admin(uuid), public.can_write(uuid),
       public.create_organization(text,text,text,text,text,text), public.claim_invites(),
       public.accept_invite(uuid), public.get_invite_token(uuid), public.delete_organization(uuid),
       public.delete_my_account() to authenticated, service_role;
-- Trigger helpers are never callable through the API.
revoke execute on function public.protect_owner(), public.check_task_members() from authenticated;

-- ═════════════════════════════════════════════════════════════════════════════
--  Real-time: push changes to everyone viewing the workspace
-- ═════════════════════════════════════════════════════════════════════════════
-- (members is left out on purpose: its secret invite_token column is not selectable.)
alter publication supabase_realtime add table public.task_statuses, public.month_tasks, public.org_config, public.organizations;
