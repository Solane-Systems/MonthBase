-- MonthWise: new plans — Solo / Team / Firm, priced by entities (departments) and people.
--   solo  →  5 people,  1 entity      team → 25 people, 3 entities      firm → 75 people, 15 entities
-- Old plan names still work: starter → solo limits, business → firm limits. The free trial uses Firm.
-- Keep in sync with config.js → plans.  Applied to project wglpkcargnkkanuddhdj on 2026-10-09.

create or replace function public.plan_limits(o uuid, out seats int, out depts int)
language sql stable security definer set search_path = public as $$
  select case when p in ('solo','starter') then 5  when p = 'team' then 25 else 75 end,
         case when p in ('solo','starter') then 1  when p = 'team' then 3  else 15 end
  from (
    select case when subscription_status in ('active','past_due')
                  or (subscription_status = 'canceled' and current_period_end > now())
                then plan else 'firm' end as p
    from organizations where id = o
  ) x;
$$;

create or replace function public.enforce_dept_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare lim int; used int;
begin
  select depts into lim from plan_limits(new.org_id);
  select count(*) into used from departments where org_id = new.org_id;
  if used >= lim then
    raise exception 'Your plan includes % %. Upgrade to add more.', lim, case when lim = 1 then 'entity (department)' else 'entities (departments)' end;
  end if;
  return new;
end $$;
