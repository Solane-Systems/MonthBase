-- Email updates: each person chooses daily (weekday mornings), weekly (Mondays) or monthly
-- (the first working day of the month). "reminders = false" still means off.
alter table public.members add column if not exists remind_every text not null default 'daily'
  check (remind_every in ('daily','weekly','monthly'));

drop function if exists public.set_my_email_prefs(uuid, boolean, boolean);
create or replace function public.set_my_email_prefs(p_org uuid, p_reminders boolean, p_digest boolean, p_every text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if p_every is not null and p_every not in ('daily','weekly','monthly') then raise exception 'Choose daily, weekly or monthly'; end if;
  update members set reminders = coalesce(p_reminders, reminders), digest = coalesce(p_digest, digest), remind_every = coalesce(p_every, remind_every)
   where org_id = p_org and user_id = auth.uid();
  if not found then raise exception 'You are not part of this company account'; end if;
end $$;
revoke all on function public.set_my_email_prefs(uuid, boolean, boolean, text) from public, anon;
grant execute on function public.set_my_email_prefs(uuid, boolean, boolean, text) to authenticated;
