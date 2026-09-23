-- ═════════════════════════════════════════════════════════════════════════════
--  MonthWise v2 — Departments
--  One company account (organization) holds several departments. Each department
--  has its own checklist, categories and people. Owners/admins see every
--  department; members see the departments they belong to (or all, if none set).
--  Already applied to the live project. For a brand-new project run schema.sql
--  first, then this file.
-- ═════════════════════════════════════════════════════════════════════════════
create table public.departments (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 80),
  color      text,
  sort_order int  not null default 0,
  created_at timestamptz not null default now()
);
create index departments_org on public.departments (org_id);
alter table public.departments enable row level security;
create policy dept_read   on public.departments for select using (is_member(org_id));
create policy dept_insert on public.departments for insert with check (is_admin(org_id));
create policy dept_update on public.departments for update using (is_admin(org_id)) with check (is_admin(org_id));
create policy dept_delete on public.departments for delete using (is_admin(org_id));

-- Which departments a member belongs to (empty = all departments).
alter table public.members add column departments uuid[] not null default '{}';
grant select (departments), insert (departments), update (departments) on public.members to authenticated;

-- Tasks and statuses belong to a department.
alter table public.month_tasks   add column dept_id uuid references public.departments(id) on delete cascade;
alter table public.task_statuses add column dept_id uuid references public.departments(id) on delete cascade;

-- Backfill: give any existing company a "General" department and move its data there.
insert into public.departments (org_id, name, color)
  select o.id, 'General', '#1170F3' from public.organizations o
  where not exists (select 1 from public.departments d where d.org_id = o.id);
update public.month_tasks t   set dept_id = d.id from public.departments d where d.org_id = t.org_id and t.dept_id is null;
update public.task_statuses t set dept_id = d.id from public.departments d where d.org_id = t.org_id and t.dept_id is null;
update public.org_config c set key = c.key || ':' || d.id
  from public.departments d where d.org_id = c.org_id and c.key in ('cats', 'template');

alter table public.month_tasks   alter column dept_id set not null;
alter table public.task_statuses alter column dept_id set not null;
create index month_tasks_dept   on public.month_tasks (dept_id);
create index task_statuses_dept on public.task_statuses (dept_id);

-- Can the caller see this department's tasks?
create or replace function public.in_dept(o uuid, d uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from departments where id = d and org_id = o)
     and exists (select 1 from members
                 where org_id = o and user_id = auth.uid()
                   and (role in ('owner','admin') or cardinality(departments) = 0 or d = any(departments)));
$$;
revoke execute on function public.in_dept(uuid, uuid) from public, anon;
grant  execute on function public.in_dept(uuid, uuid) to authenticated, service_role;

drop policy tasks_read  on public.month_tasks;
drop policy tasks_write on public.month_tasks;
drop policy st_read     on public.task_statuses;
drop policy st_write    on public.task_statuses;
create policy tasks_read  on public.month_tasks   for select using (is_member(org_id) and in_dept(org_id, dept_id));
create policy tasks_write on public.month_tasks   for all    using (can_write(org_id) and in_dept(org_id, dept_id)) with check (can_write(org_id) and in_dept(org_id, dept_id));
create policy st_read     on public.task_statuses for select using (is_member(org_id) and in_dept(org_id, dept_id));
create policy st_write    on public.task_statuses for all    using (can_write(org_id) and in_dept(org_id, dept_id)) with check (can_write(org_id) and in_dept(org_id, dept_id));

-- Company creation now also creates the first department.
drop function public.create_organization(text, text, text, text, text, text);
create function public.create_organization(
  p_name text, p_use_case text, p_deadline_mode text, p_owner_name text, p_initials text, p_color text, p_dept_name text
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
  insert into departments (org_id, name, color)
    values (o, coalesce(nullif(trim(p_dept_name),''), 'General'), '#1170F3');
  return o;
end $$;
revoke execute on function public.create_organization(text,text,text,text,text,text,text) from public, anon;
grant  execute on function public.create_organization(text,text,text,text,text,text,text) to authenticated, service_role;

alter publication supabase_realtime add table public.departments;
