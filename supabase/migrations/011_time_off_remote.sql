-- Time off: add "remote" (working remotely). Applied Dec 2026.
alter table public.time_off drop constraint if exists time_off_kind_check;
alter table public.time_off add constraint time_off_kind_check check (kind = any (array['vacation','sick','personal','remote','other']));
