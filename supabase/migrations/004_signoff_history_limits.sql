-- MonthWise: real sign-off, change history and plan limits enforced by the database.
--
--  • Only a task's owner sets its owner status; only its reviewer approves or sends it back.
--    Nobody reviews their own task. Owners/admins may override — every override is logged.
--  • "Sent back" (reviewer_status = 'SENT_BACK') needs a reason in review_note and reopens the task.
--  • status_history records every status change: who, when, old → new.
--  • Seat and department limits of the company's plan are checked on insert.
--
-- Applied to project wglpkcargnkkanuddhdj on 2026-10-08 (statement by statement via the SQL API).

alter table public.task_statuses add column if not exists review_note text;

-- ── Owner and reviewer must be different people ─────────────────────────────
create or replace function public.check_task_members() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.owner_id is not null and not exists (select 1 from members where id = new.owner_id and org_id = new.org_id) then
    raise exception 'Owner is not part of this workspace';
  end if;
  if new.reviewer_id is not null and not exists (select 1 from members where id = new.reviewer_id and org_id = new.org_id) then
    raise exception 'Reviewer is not part of this workspace';
  end if;
  if new.reviewer_id is not null and new.reviewer_id = new.owner_id then
    raise exception 'The reviewer has to be a different person from the owner';
  end if;
  return new;
end $$;

-- ── Change history ──────────────────────────────────────────────────────────
create table if not exists public.status_history (
  id         bigint generated always as identity primary key,
  org_id     uuid not null references public.organizations(id) on delete cascade,
  dept_id    uuid,
  year       int  not null,
  month      int  not null,
  task_id    text not null,
  field      text not null,           -- owner_status | reviewer_status | completion_date | adjusted_deadline | notes | review_note
  old_value  text,
  new_value  text,
  user_id    uuid,
  member_id  uuid,
  override   boolean not null default false,   -- an owner/admin changed someone else's part
  created_at timestamptz not null default now()
);
create index if not exists status_history_task on public.status_history (org_id, year, month, task_id, created_at);
alter table public.status_history enable row level security;
drop policy if exists hist_read on public.status_history;
create policy hist_read on public.status_history for select
  using (is_member(org_id) and (dept_id is null or in_dept(org_id, dept_id)));
revoke insert, update, delete on public.status_history from anon, authenticated;
grant select on public.status_history to authenticated;

-- ── Sign-off rules ──────────────────────────────────────────────────────────
create or replace function public.task_status_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  me_id uuid; me_role text; t_owner uuid; t_rev uuid; adm boolean;
  o_own text; o_rev text; n_own text; n_rev text;
  own_done_old boolean; own_done_new boolean; sending_back boolean;
begin
  if auth.uid() is null then return new; end if;            -- service role (webhooks, maintenance)
  -- An upsert first fires the INSERT trigger with the proposed row; if the row already exists
  -- the UPDATE trigger does the real check, so skip here.
  if tg_op = 'INSERT' and exists (select 1 from task_statuses where org_id = new.org_id and year = new.year and month = new.month and task_id = new.task_id) then
    return new;
  end if;
  select id, role into me_id, me_role from members where org_id = new.org_id and user_id = auth.uid();
  if not found then raise exception 'You are not part of this company account'; end if;
  adm := me_role in ('owner','admin');
  select owner_id, reviewer_id into t_owner, t_rev from month_tasks
    where org_id = new.org_id and year = new.year and month = new.month and task_id = new.task_id;

  o_own := coalesce(case when tg_op = 'UPDATE' then old.owner_status end, '');
  o_rev := coalesce(case when tg_op = 'UPDATE' then old.reviewer_status end, '');
  n_own := coalesce(new.owner_status, '');
  n_rev := coalesce(new.reviewer_status, '');
  own_done_old := o_own in ('DONE','N/A');
  own_done_new := n_own in ('DONE','N/A');
  sending_back := n_rev = 'SENT_BACK' and o_rev <> 'SENT_BACK';

  -- Owner part: the assigned owner (anyone in the department if unassigned), an admin,
  -- or the reviewer reopening the task as part of sending it back.
  if n_own <> o_own then
    if not (t_owner is null or me_id = t_owner or adm
            or (sending_back and me_id = t_rev and not own_done_new)) then
      raise exception 'Only the task owner can change its status';
    end if;
  end if;

  -- Reviewer part.
  if n_rev <> o_rev then
    if t_rev is null then
      if n_rev <> '' then raise exception 'This task has no reviewer'; end if;
    else
      if me_id = t_owner and n_rev <> '' then raise exception 'You can''t review your own task'; end if;
      if not (me_id = t_rev or adm) then raise exception 'Only the reviewer can approve or send back this task'; end if;
      if n_rev in ('DONE','N/A') and not own_done_new then
        raise exception 'The owner has to mark the task done before it can be approved';
      end if;
      if sending_back then
        if not own_done_old then raise exception 'There is nothing to send back until the owner marks the task done'; end if;
        if coalesce(btrim(new.review_note), '') = '' then raise exception 'Add a reason when sending a task back'; end if;
        if own_done_new then new.owner_status := 'PENDING'; new.completion_date := null; end if;  -- reopen for the owner
      end if;
    end if;
  end if;

  -- Side effects (applied after the checks): reopening clears the review; finishing again
  -- after a send-back puts the task back in the reviewer's queue.
  if own_done_old and not own_done_new and o_rev in ('DONE','N/A') and n_rev = o_rev then
    new.reviewer_status := null;
  elsif own_done_new and not own_done_old and o_rev = 'SENT_BACK' and n_rev = o_rev then
    new.reviewer_status := null;
  end if;

  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists task_statuses_guard on public.task_statuses;
create trigger task_statuses_guard before insert or update on public.task_statuses
  for each row execute function public.task_status_guard();

create or replace function public.task_status_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  me_id uuid; me_role text; t_owner uuid; t_rev uuid; adm boolean; f text; ov text; nv text;
  fields text[] := array['owner_status','reviewer_status','completion_date','adjusted_deadline','notes','review_note'];
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  n jsonb := to_jsonb(new);
begin
  select id, role into me_id, me_role from members where org_id = new.org_id and user_id = auth.uid();
  adm := coalesce(me_role in ('owner','admin'), false);
  select owner_id, reviewer_id into t_owner, t_rev from month_tasks
    where org_id = new.org_id and year = new.year and month = new.month and task_id = new.task_id;
  foreach f in array fields loop
    ov := nullif(o ->> f, ''); nv := nullif(n ->> f, '');
    if ov is distinct from nv then
      insert into status_history (org_id, dept_id, year, month, task_id, field, old_value, new_value, user_id, member_id, override)
      values (new.org_id, new.dept_id, new.year, new.month, new.task_id, f, ov, nv, auth.uid(), me_id,
              adm and ((f = 'owner_status'    and t_owner    is not null and me_id is distinct from t_owner)
                    or (f = 'reviewer_status' and t_rev is not null and me_id is distinct from t_rev)));
    end if;
  end loop;
  return null;
end $$;

drop trigger if exists task_statuses_log on public.task_statuses;
create trigger task_statuses_log after insert or update on public.task_statuses
  for each row execute function public.task_status_log();

-- ── Plan limits (keep in sync with config.js → plans; the trial uses Business) ─
create or replace function public.plan_limits(o uuid, out seats int, out depts int)
language sql stable security definer set search_path = public as $$
  select case p when 'starter' then 10 when 'team' then 30 else 150 end,
         case p when 'starter' then 1  when 'team' then 3  else 10  end
  from (
    select case when subscription_status in ('active','past_due')
                  or (subscription_status = 'canceled' and current_period_end > now())
                then plan else 'business' end as p
    from organizations where id = o
  ) x;
$$;

create or replace function public.enforce_seat_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare lim int; used int;
begin
  if new.email is null or (tg_op = 'UPDATE' and old.email is not null) then return new; end if;
  select seats into lim from plan_limits(new.org_id);
  select count(*) into used from members where org_id = new.org_id and email is not null and id <> new.id;
  if used >= lim then
    raise exception 'Your plan includes % people with a login. Upgrade to invite more, or add them without an email.', lim;
  end if;
  return new;
end $$;
drop trigger if exists members_seat_limit on public.members;
create trigger members_seat_limit before insert or update of email on public.members
  for each row execute function public.enforce_seat_limit();

create or replace function public.enforce_dept_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare lim int; used int;
begin
  select depts into lim from plan_limits(new.org_id);
  select count(*) into used from departments where org_id = new.org_id;
  if used >= lim then
    raise exception 'Your plan includes % department%. Upgrade to add more.', lim, case when lim = 1 then '' else 's' end;
  end if;
  return new;
end $$;
drop trigger if exists departments_limit on public.departments;
create trigger departments_limit before insert on public.departments
  for each row execute function public.enforce_dept_limit();

revoke execute on function public.task_status_guard(), public.task_status_log(),
  public.enforce_seat_limit(), public.enforce_dept_limit() from public, anon, authenticated;
revoke execute on function public.plan_limits(uuid) from public, anon;

