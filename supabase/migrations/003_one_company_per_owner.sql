-- MonthWise: one company account per owner.
-- A login can own only one company. It can still be invited into other companies as a member.

create unique index if not exists members_one_owned_company
  on public.members (user_id) where role = 'owner' and user_id is not null;

create or replace function public.create_organization(
  p_name text, p_use_case text, p_deadline_mode text, p_owner_name text, p_initials text, p_color text, p_dept_name text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare o uuid; em text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if exists (select 1 from members where user_id = auth.uid() and role = 'owner') then
    raise exception 'You already own a company account. Each login can own one company.';
  end if;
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
