-- MonthWise: email reminders (daily) and the Monday summary.
-- The emails are built and sent by supabase/functions/daily-reminders (needs the RESEND_API_KEY secret).
-- Applied to project wglpkcargnkkanuddhdj on 2026-10-08.

-- Per-person, per-company email settings (default on).
alter table public.members add column if not exists reminders boolean not null default true;
alter table public.members add column if not exists digest    boolean not null default true;
grant select (reminders, digest) on public.members to authenticated;

-- Each person changes only their own settings.
create or replace function public.set_my_email_prefs(p_org uuid, p_reminders boolean, p_digest boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  update members set reminders = coalesce(p_reminders, reminders), digest = coalesce(p_digest, digest)
   where org_id = p_org and user_id = auth.uid();
  if not found then raise exception 'You are not part of this company account'; end if;
end $$;
revoke execute on function public.set_my_email_prefs(uuid,boolean,boolean) from public, anon;
grant  execute on function public.set_my_email_prefs(uuid,boolean,boolean) to authenticated;

-- At most one email of each kind per person per day (the function may run more than once).
create table if not exists public.email_log (
  member_id  uuid not null references public.members(id) on delete cascade,
  kind       text not null,             -- 'daily' | 'digest'
  sent_on    date not null,
  org_id     uuid not null references public.organizations(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (member_id, kind, sent_on)
);
alter table public.email_log enable row level security;   -- no policies: only the server reads/writes it
revoke all on public.email_log from anon, authenticated;

-- Every weekday at 11:00 UTC (7:00 New York). The function sends the Monday summary on Mondays.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
select cron.schedule('monthwise-daily-reminders', '0 11 * * 1-5',
  $$select net.http_post(url := 'https://wglpkcargnkkanuddhdj.supabase.co/functions/v1/daily-reminders',
      headers := '{"Content-Type":"application/json"}'::jsonb, body := '{}'::jsonb, timeout_milliseconds := 120000)$$);
