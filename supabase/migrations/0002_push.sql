-- Web Push subscriptions for the weekly weigh-in nudge (optional feature).
-- The weigh-in-nudge Edge Function reads these with the service role key.

create table if not exists public.push_subscriptions (
  endpoint       text primary key,
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  p256dh         text not null,
  auth           text not null,
  tz             text not null default 'UTC',  -- IANA zone, e.g. America/New_York
  week_starts_on smallint not null default 1 check (week_starts_on in (0, 1)),
  hour           smallint not null default 18 check (hour between 0 and 23),
  enabled        boolean not null default true,
  last_sent_on   date,
  created_at     timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists "push: own rows" on public.push_subscriptions;
create policy "push: own rows" on public.push_subscriptions
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.push_subscriptions to authenticated;
