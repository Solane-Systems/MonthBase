-- MonthWise: working-day deadlines and task frequency.
--
--  • due_mode 'day' (default): deadline_day is a calendar day (0 = end of month), pushed past
--    weekends/holidays.  'wd': deadline_day is the Nth working day of the month (0 = last one).
--  • months: the closing months (0 = January … 11 = December) a task belongs to.
--    NULL = every month. Quarterly = {2,5,8,11}; once a year = a single month.
--
-- Applied to project wglpkcargnkkanuddhdj on 2026-10-08.

alter table public.month_tasks
  add column if not exists due_mode text not null default 'day' check (due_mode in ('day','wd')),
  add column if not exists months smallint[] check (months is null or months <@ array[0,1,2,3,4,5,6,7,8,9,10,11]::smallint[]);
