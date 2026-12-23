-- Requests: finance (owners/admins of an entity) ask anyone in the company for something they need
-- for the close (a cost report, signed contracts, expense claims). The person answers from an email
-- link without signing in, or in the app. A request can be linked to the checklist task it holds up.
create table if not exists public.requests (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations(id) on delete cascade,
  dept_id      uuid not null references public.departments(id) on delete cascade,   -- the entity asking
  from_member  uuid references public.members(id) on delete set null,
  to_member    uuid not null references public.members(id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 200),
  details      text check (char_length(details) <= 2000),
  due_date     date not null,
  task_id      text,                                  -- optional checklist task it holds up
  task_year    int,
  task_month   int,
  status       text not null default 'open' check (status in ('open','answered','done','cancelled')),
  answer_note  text check (char_length(answer_note) <= 2000),
  answer_link  text check (char_length(answer_link) <= 1000),
  back_note    text check (char_length(back_note) <= 1000),   -- why it was sent back
  answered_at  timestamptz,
  done_at      timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists requests_org_idx on public.requests (org_id, status);
alter table public.requests enable row level security;

-- Who may see a request: the owner, managers of the asking entity, and the person asked.
drop policy if exists requests_read on public.requests;
create policy requests_read on public.requests for select
  using (is_owner(org_id) or manages_dept(org_id, dept_id) or to_member = my_member_id(org_id) or from_member = my_member_id(org_id));
drop policy if exists requests_insert on public.requests;
create policy requests_insert on public.requests for insert
  with check (can_write(org_id) and manages_dept(org_id, dept_id));
drop policy if exists requests_update on public.requests;
create policy requests_update on public.requests for update
  using (can_write(org_id) and (manages_dept(org_id, dept_id) or to_member = my_member_id(org_id)));
drop policy if exists requests_delete on public.requests;
create policy requests_delete on public.requests for delete using (manages_dept(org_id, dept_id));
grant select, insert, update, delete on public.requests to authenticated;

-- The person asked can only answer (note, link, status → answered). Managers can do the rest.
create or replace function public.requests_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare me uuid;
begin
  if auth.uid() is null then new.updated_at := now(); return new; end if;   -- service role (email answers)
  me := my_member_id(new.org_id);
  if not exists (select 1 from members where id = new.to_member and org_id = new.org_id) then
    raise exception 'That person is not part of this company account';
  end if;
  if tg_op = 'INSERT' then
    new.from_member := me; new.status := 'open';
    new.answer_note := null; new.answer_link := null; new.answered_at := null; new.done_at := null;
  elsif not manages_dept(new.org_id, new.dept_id) then
    -- the person asked: only the answer fields, only while it's open
    if old.status <> 'open' then raise exception 'This request has already been answered'; end if;
    if new.status <> 'answered' or new.title is distinct from old.title or new.details is distinct from old.details
       or new.due_date is distinct from old.due_date or new.to_member is distinct from old.to_member
       or new.dept_id is distinct from old.dept_id or new.task_id is distinct from old.task_id then
      raise exception 'You can only answer this request';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'answered' then new.answered_at := now(); end if;
    if new.status = 'done' then new.done_at := now(); end if;
    if new.status = 'open' then new.answered_at := null; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists requests_guard on public.requests;
create trigger requests_guard before insert or update on public.requests for each row execute function public.requests_guard();
