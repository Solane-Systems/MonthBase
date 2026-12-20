-- Roles (Dec 2026)
--   Owner:  every entity, company settings, entities, holidays, billing, roles.
--   Admin:  manages only the entities they're given (none given = all): tasks, categories,
--           members of those entities, and their time off. No billing or company settings.
--   Member: sees their entities, works on their own tasks and reviews. No task editing.

create or replace function public.is_owner(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where org_id = o and user_id = auth.uid() and role = 'owner');
$$;

-- Can see an entity: the owner always; everyone else when they have no entity list or it includes it.
create or replace function public.in_dept(o uuid, d uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from departments where id = d and org_id = o)
     and exists (select 1 from members where org_id = o and user_id = auth.uid()
                 and (role = 'owner' or cardinality(departments) = 0 or d = any(departments)));
$$;

-- Can change an entity's tasks and categories: the owner, or an admin who can see it.
create or replace function public.manages_dept(o uuid, d uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select in_dept(o, d) and is_admin(o);
$$;

-- Can manage a person (their membership and time off): the owner, or an admin who shares an entity with them.
create or replace function public.manages_member(o uuid, target uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_owner(o) or exists (
    select 1 from members a, members t
     where a.org_id = o and a.user_id = auth.uid() and a.role = 'admin'
       and t.id = target and t.org_id = o
       and (cardinality(a.departments) = 0 or cardinality(t.departments) = 0 or a.departments && t.departments));
$$;

-- Tasks: only owners and admins of the entity change them.
drop policy if exists tasks_write on public.month_tasks;
create policy tasks_write on public.month_tasks for all
  using (can_write(org_id) and manages_dept(org_id, dept_id))
  with check (can_write(org_id) and manages_dept(org_id, dept_id));

-- Opening a month nobody has opened yet copies the entity's template. Anyone who can see the entity may do this.
create or replace function public.ensure_month(p_org uuid, p_dept uuid, p_year int, p_month int)
returns void language plpgsql security definer set search_path = public as $$
declare v_tpl jsonb;
begin
  if not (can_write(p_org) and in_dept(p_org, p_dept)) then return; end if;
  if exists (select 1 from month_tasks where org_id = p_org and dept_id = p_dept and year = p_year and month = p_month) then return; end if;
  select value into v_tpl from org_config where org_id = p_org and key = 'template:' || p_dept;
  if v_tpl is null or jsonb_typeof(v_tpl) <> 'array' then return; end if;
  insert into month_tasks (org_id, dept_id, year, month, task_id, name, category, owner_id, reviewer_id,
                           start_day, deadline_day, due_mode, months, sort_order, updated_at)
  select p_org, p_dept, p_year, p_month, t->>'id', t->>'name', coalesce(t->>'category', ''),
         nullif(t->>'ownerId', '')::uuid, nullif(t->>'reviewerId', '')::uuid,
         coalesce((t->>'startDay')::int, 1), coalesce((t->>'deadlineDay')::int, 0),
         case when t->>'dueMode' = 'wd' then 'wd' else 'day' end,
         case when jsonb_typeof(t->'months') = 'array' and jsonb_array_length(t->'months') > 0
              then array(select jsonb_array_elements_text(t->'months')::smallint) end,
         i, now()
  from jsonb_array_elements(v_tpl) with ordinality as x(t, i)
  on conflict (org_id, year, month, task_id) do nothing;
end $$;
revoke all on function public.ensure_month(uuid, uuid, int, int) from public, anon;
grant execute on function public.ensure_month(uuid, uuid, int, int) to authenticated;

-- Settings: an entity's categories and template belong to its admins; everything else (holidays…) to the owner.
create or replace function public.can_edit_config(o uuid, k text) returns boolean
language sql stable security definer set search_path = public as $$
  select can_write(o) and case
    when k ~ '^(cats|template):[0-9a-f-]{36}$' then manages_dept(o, substring(k from position(':' in k) + 1)::uuid)
    else is_owner(o) end;
$$;
drop policy if exists cfg_write on public.org_config;
create policy cfg_write on public.org_config for all using (can_edit_config(org_id, key)) with check (can_edit_config(org_id, key));

-- Company and entities: owner only.
drop policy if exists org_update on public.organizations;
create policy org_update on public.organizations for update using (is_owner(id)) with check (is_owner(id));
drop policy if exists dept_insert on public.departments;
create policy dept_insert on public.departments for insert with check (is_owner(org_id));
drop policy if exists dept_update on public.departments;
create policy dept_update on public.departments for update using (is_owner(org_id)) with check (is_owner(org_id));
drop policy if exists dept_delete on public.departments;
create policy dept_delete on public.departments for delete using (is_owner(org_id));

-- People: the owner manages everyone but themselves; an admin manages members of their own entities only.
drop policy if exists members_insert on public.members;
create policy members_insert on public.members for insert with check (is_admin(org_id) and role <> 'owner');
drop policy if exists members_update on public.members;
create policy members_update on public.members for update using (is_owner(org_id) or (is_admin(org_id) and role = 'member' and manages_member(org_id, id))) with check (is_admin(org_id));
drop policy if exists members_delete on public.members;
create policy members_delete on public.members for delete using (role <> 'owner' and (is_owner(org_id) or (role = 'member' and manages_member(org_id, id))));

create or replace function public.members_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare a members;
begin
  if auth.uid() is null or is_owner(new.org_id) then return new; end if;   -- service role / owner
  select * into a from members where org_id = new.org_id and user_id = auth.uid();
  if a.role is distinct from 'admin' then return new; end if;              -- members, invite acceptance: policies decide
  if new.role <> 'member' then raise exception 'Only the owner can make someone an admin'; end if;
  if cardinality(a.departments) > 0 then
    if cardinality(new.departments) = 0 or not (new.departments <@ a.departments) then
      raise exception 'You can only give people access to the entities you manage';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists members_guard on public.members;
create trigger members_guard before insert or update on public.members for each row execute function public.members_guard();

-- Time off: approving and editing someone else's needs the owner or an admin who shares an entity with them.
create or replace function public.time_off_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare me uuid; adm boolean;
begin
  if auth.uid() is null then return new; end if;
  me := my_member_id(new.org_id); adm := manages_member(new.org_id, new.member_id);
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
      if old.status <> 'pending' then raise exception 'This time off has already been decided. Ask a manager to change it, or cancel it.'; end if;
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
drop policy if exists time_off_insert on public.time_off;
create policy time_off_insert on public.time_off for insert with check (manages_member(org_id, member_id) or member_id = my_member_id(org_id));
drop policy if exists time_off_update on public.time_off;
create policy time_off_update on public.time_off for update using (manages_member(org_id, member_id) or member_id = my_member_id(org_id));
drop policy if exists time_off_delete on public.time_off;
create policy time_off_delete on public.time_off for delete using (manages_member(org_id, member_id) or member_id = my_member_id(org_id));
