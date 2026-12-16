-- New plan limits (Dec 2026). Entities can be departments, companies or clients.
--   Solo: 1 entity, 10 people · Team: 3 entities, 30 people · Firm: 5 entities, 50 people
-- The free trial gets Firm limits.
create or replace function public.plan_limits(o uuid, out seats integer, out depts integer)
 returns record language sql stable security definer set search_path to 'public'
as $function$
  select case when p in ('solo','starter') then 10 when p = 'team' then 30 else 50 end,
         case when p in ('solo','starter') then 1  when p = 'team' then 3  else 5 end
  from (
    select case when subscription_status in ('active','past_due')
                  or (subscription_status = 'canceled' and current_period_end > now())
                then plan else 'firm' end as p
    from organizations where id = o
  ) x;
$function$;
