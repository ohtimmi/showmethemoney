-- ============================================================================
-- showmethemoney: trips / people / splits migration
-- Safe to run more than once (all steps are guarded / idempotent).
-- Run in the Supabase SQL editor (executes as postgres, bypasses RLS).
-- ============================================================================

begin;

-- gen_random_uuid() is built into Postgres 13+; this is a no-op safeguard.
create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. New tables
-- ----------------------------------------------------------------------------

create table if not exists public.people (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  created_at timestamptz not null default now()
);

-- Enforce the app's case-insensitive duplicate-name rule at the DB level so
-- two devices/tabs can't create a second 'Timmy', which would corrupt the
-- name-based backfill in section 5 if the migration is ever re-run.
create unique index if not exists people_name_lower_key
  on public.people (lower(name));

create table if not exists public.trips (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.trip_participants (
  trip_id   uuid not null
            constraint trip_participants_trip_id_fkey
            references public.trips (id) on delete cascade,
  person_id uuid not null
            constraint trip_participants_person_id_fkey
            references public.people (id) on delete cascade,
  primary key (trip_id, person_id)
);

-- expense_splits.expense_id must match the type of expenses.id, which was
-- created via the Supabase dashboard and may be uuid OR bigint. Resolve the
-- actual type at runtime instead of guessing.
do $$
declare
  v_id_type text;
begin
  select format_type(a.atttypid, a.atttypmod)
    into v_id_type
    from pg_attribute a
   where a.attrelid = 'public.expenses'::regclass
     and a.attname  = 'id'
     and not a.attisdropped;

  if v_id_type is null then
    raise exception 'Could not determine type of public.expenses.id';
  end if;

  execute format($sql$
    create table if not exists public.expense_splits (
      expense_id %s not null
                 constraint expense_splits_expense_id_fkey
                 references public.expenses (id) on delete cascade,
      person_id  uuid not null
                 constraint expense_splits_person_id_fkey
                 references public.people (id) on delete cascade,
      primary key (expense_id, person_id)
    )
  $sql$, v_id_type);
end $$;

-- ----------------------------------------------------------------------------
-- 2. Extend expenses (paid_by TEXT is intentionally KEPT, nullable, for safety)
--    Delete-a-trip cascade chain:
--      trips -> expenses (trip_id CASCADE) -> expense_splits (expense_id CASCADE)
--      trips -> trip_participants (trip_id CASCADE)
--    paid_by_id has NO cascade (default NO ACTION): you cannot delete a person
--    who has paid for expenses, which protects historical data.
-- ----------------------------------------------------------------------------

alter table public.expenses
  add column if not exists trip_id uuid
    constraint expenses_trip_id_fkey
    references public.trips (id) on delete cascade;

alter table public.expenses
  add column if not exists paid_by_id uuid
    constraint expenses_paid_by_id_fkey
    references public.people (id);

-- The new frontend inserts expenses WITHOUT the legacy paid_by TEXT (it uses
-- paid_by_id). If the dashboard created paid_by as NOT NULL, those inserts
-- would fail silently. Guarantee it is nullable (no-op if already nullable).
alter table public.expenses alter column paid_by drop not null;

-- ----------------------------------------------------------------------------
-- 3. Indexes for the query patterns the UI uses
--    (PKs already cover trip_participants(trip_id,...) and expense_splits(expense_id,...))
-- ----------------------------------------------------------------------------

create index if not exists expenses_trip_id_idx            on public.expenses (trip_id);
create index if not exists expenses_paid_by_id_idx         on public.expenses (paid_by_id);
create index if not exists trip_participants_person_id_idx on public.trip_participants (person_id);
create index if not exists expense_splits_person_id_idx    on public.expense_splits (person_id);

-- ----------------------------------------------------------------------------
-- 4. RLS / grants — match the app's open, no-auth posture.
--    "expenses" is deliberately NOT touched: whatever posture lets the browser
--    anon client and the keep-alive cron work today keeps working unchanged.
--    New tables get RLS ENABLED with fully-open permissive policies, which is
--    behaviorally identical to disabled RLS for the anon client.
-- ----------------------------------------------------------------------------

alter table public.people            enable row level security;
alter table public.trips             enable row level security;
alter table public.trip_participants enable row level security;
alter table public.expense_splits    enable row level security;

drop policy if exists people_open_all            on public.people;
drop policy if exists trips_open_all             on public.trips;
drop policy if exists trip_participants_open_all on public.trip_participants;
drop policy if exists expense_splits_open_all    on public.expense_splits;

create policy people_open_all on public.people
  for all to anon, authenticated using (true) with check (true);

create policy trips_open_all on public.trips
  for all to anon, authenticated using (true) with check (true);

create policy trip_participants_open_all on public.trip_participants
  for all to anon, authenticated using (true) with check (true);

create policy expense_splits_open_all on public.expense_splits
  for all to anon, authenticated using (true) with check (true);

-- Supabase default privileges usually cover this already; explicit for safety.
grant select, insert, update, delete
  on table public.people, public.trips, public.trip_participants, public.expense_splits
  to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. BACKFILL (idempotent) — preserve the live Puerto Rico data
-- ----------------------------------------------------------------------------

-- 5a. People
insert into public.people (name)
select 'Timmy'
where not exists (select 1 from public.people where name = 'Timmy');

insert into public.people (name)
select 'Hao'
where not exists (select 1 from public.people where name = 'Hao');

-- 5b. Trip
insert into public.trips (name)
select 'Puerto Rico trip'
where not exists (select 1 from public.trips where name = 'Puerto Rico trip');

-- 5c. Participants: Timmy + Hao on the Puerto Rico trip
insert into public.trip_participants (trip_id, person_id)
select t.id, p.id
from public.trips t
cross join public.people p
where t.name = 'Puerto Rico trip'
  and p.name in ('Timmy', 'Hao')
on conflict (trip_id, person_id) do nothing;

-- 5d. Attach every existing (trip-less) expense to the Puerto Rico trip
update public.expenses e
set trip_id = t.id
from public.trips t
where t.name = 'Puerto Rico trip'
  and e.trip_id is null;

-- 5e. Map legacy paid_by TEXT ('Timmy'/'Hao') to people rows
update public.expenses e
set paid_by_id = p.id
from public.people p
where e.paid_by_id is null
  and e.paid_by = p.name
  and p.name in ('Timmy', 'Hao');

-- 5f. Record every LEGACY expense as split between BOTH Timmy and Hao
--     (reproduces today's 50/50). Legacy rows are identified by paid_by IS NOT
--     NULL — the new frontend must leave paid_by null and write its own splits,
--     so re-running this never touches app-created expenses.
insert into public.expense_splits (expense_id, person_id)
select e.id, p.id
from public.expenses e
cross join public.people p
where p.name in ('Timmy', 'Hao')
  and e.paid_by is not null
  and not exists (select 1 from public.expense_splits s where s.expense_id = e.id)
on conflict (expense_id, person_id) do nothing;

-- Ask PostgREST to reload its schema cache so nested selects work immediately
-- (Supabase also auto-reloads on DDL; this is belt-and-suspenders).
notify pgrst, 'reload schema';

commit;
