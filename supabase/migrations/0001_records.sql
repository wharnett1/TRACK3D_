-- Track3d sync schema. Run this once in the Supabase SQL editor (or via `supabase db push`).
--
-- One generic table holds every synced row as JSON. The client is the source of
-- truth; the server only does last-write-wins per row and hands out a
-- monotonically increasing `rev` used as the pull cursor.

create sequence if not exists public.records_rev_seq;

create table if not exists public.records (
  user_id    uuid    not null default auth.uid() references auth.users (id) on delete cascade,
  tbl        text    not null,
  id         text    not null,
  data       jsonb   not null,
  updated_at bigint  not null,          -- client ms timestamp of the last edit (LWW)
  deleted    boolean not null default false,
  rev        bigint  not null,          -- server sequence, assigned by trigger
  primary key (user_id, tbl, id)
);

create index if not exists records_user_rev_idx on public.records (user_id, rev);

alter table public.records enable row level security;

drop policy if exists "records: read own" on public.records;
create policy "records: read own" on public.records
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "records: insert own" on public.records;
create policy "records: insert own" on public.records
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "records: update own" on public.records;
create policy "records: update own" on public.records
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Every insert/update gets a fresh rev so pullers see it after their cursor.
create or replace function public.records_set_rev() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.rev := nextval('public.records_rev_seq');
  return new;
end $$;

drop trigger if exists records_set_rev on public.records;
create trigger records_set_rev before insert or update on public.records
  for each row execute function public.records_set_rev();

-- Batch upsert with last-write-wins. Runs as the caller, so RLS applies.
create or replace function public.push_records(payload jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  n integer;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  -- Serialize each user's pushes so revs commit in order; otherwise a puller
  -- could see a later rev commit first and move its cursor past rows from a
  -- slower concurrent push.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
  insert into public.records (user_id, tbl, id, data, updated_at, deleted, rev)
  select auth.uid(), r->>'tbl', r->>'id', r->'data', (r->>'updated_at')::bigint,
         coalesce((r->>'deleted')::boolean, false), 0
  from jsonb_array_elements(payload) as r
  on conflict (user_id, tbl, id) do update
    set data = excluded.data,
        updated_at = excluded.updated_at,
        deleted = excluded.deleted
    where public.records.updated_at < excluded.updated_at;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.push_records(jsonb) from public, anon;
grant execute on function public.push_records(jsonb) to authenticated;
grant select, insert, update on public.records to authenticated;
