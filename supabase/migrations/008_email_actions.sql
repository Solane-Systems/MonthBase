-- MonthBase: act on a task straight from a reminder email (no login).
--
-- The daily-reminders edge function signs each button link (HMAC, with an expiry) and, once the
-- person confirms on monthbase.org/action.html, calls this function with the service role.
-- It runs the change AS that person: auth.uid() is set to their user id for this transaction,
-- so task_status_guard enforces exactly the same rules as in the app (only the owner marks
-- done, only the reviewer approves or sends back, no self-review, a reason is required) and
-- task_status_log records who did it.
--
-- Applied to project wglpkcargnkkanuddhdj on 2026-12-08.

create or replace function public.email_task_action(
  p_member uuid, p_org uuid, p_dept uuid, p_year int, p_month int, p_task text,
  p_action text, p_note text default null, p_peek boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid; v_name text; v_owner uuid; v_rev uuid; v_tpl jsonb;
  s task_statuses%rowtype; v_done boolean; v_rdone boolean;
begin
  if p_action not in ('done','approve','sendback') then raise exception 'Unknown action'; end if;
  select user_id into v_uid from members where id = p_member and org_id = p_org;
  if v_uid is null then raise exception 'This link is no longer valid.'; end if;

  -- A month nobody has opened yet only exists as the entity's template: create it, like the app does.
  if not exists (select 1 from month_tasks where org_id = p_org and year = p_year and month = p_month and task_id = p_task) then
    select value into v_tpl from org_config where org_id = p_org and key = 'template:' || p_dept;
    if v_tpl is not null and jsonb_typeof(v_tpl) = 'array' then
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
    end if;
  end if;

  select name, owner_id, reviewer_id into v_name, v_owner, v_rev from month_tasks
   where org_id = p_org and year = p_year and month = p_month and task_id = p_task;
  if v_name is null then raise exception 'This task no longer exists.'; end if;
  select * into s from task_statuses where org_id = p_org and year = p_year and month = p_month and task_id = p_task;
  v_done := coalesce(s.owner_status, '') in ('DONE','N/A');
  v_rdone := coalesce(s.reviewer_status, '') in ('DONE','N/A');

  if p_action = 'done' then
    if v_owner is distinct from p_member then raise exception 'Only the task owner can mark it done.'; end if;
    if v_done then return jsonb_build_object('task', v_name, 'state', 'already'); end if;
  else
    if v_rev is distinct from p_member then raise exception 'Only the reviewer can approve or send back this task.'; end if;
    if v_rdone then return jsonb_build_object('task', v_name, 'state', 'already'); end if;
    if coalesce(s.reviewer_status, '') = 'SENT_BACK' then return jsonb_build_object('task', v_name, 'state', 'sent_back'); end if;
    if not v_done then return jsonb_build_object('task', v_name, 'state', 'not_ready'); end if;
    if p_action = 'sendback' and not p_peek and coalesce(btrim(p_note), '') = '' then raise exception 'Add a reason when sending a task back.'; end if;
  end if;
  if p_peek then return jsonb_build_object('task', v_name, 'state', 'ready'); end if;

  -- Act as this person for the rest of the transaction: the guard and the history see them.
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  if p_action = 'done' then
    insert into task_statuses (org_id, dept_id, year, month, task_id, owner_status, completion_date)
    values (p_org, p_dept, p_year, p_month, p_task, 'DONE', current_date)
    on conflict (org_id, year, month, task_id) do update set owner_status = 'DONE', completion_date = excluded.completion_date;
  elsif p_action = 'approve' then
    update task_statuses set reviewer_status = 'DONE'
     where org_id = p_org and year = p_year and month = p_month and task_id = p_task;
  else
    update task_statuses set reviewer_status = 'SENT_BACK', review_note = btrim(p_note)
     where org_id = p_org and year = p_year and month = p_month and task_id = p_task;
  end if;
  return jsonb_build_object('task', v_name, 'state', 'done');
end $$;

revoke execute on function public.email_task_action(uuid, uuid, uuid, int, int, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.email_task_action(uuid, uuid, uuid, int, int, text, text, text, boolean) to service_role;
