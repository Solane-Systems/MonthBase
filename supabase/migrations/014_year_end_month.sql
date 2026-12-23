-- The company's financial year end (0 = January … 11 = December). Quarter ends are every third month back from it.
alter table public.organizations add column if not exists year_end_month smallint not null default 11 check (year_end_month between 0 and 11);
