# Track3d

**Live app: [track3d.pages.dev](https://track3d.pages.dev)**. No account needed: tap **Try it with sample data** on the first screen to explore 8 weeks of example training.

An offline-first lift tracker built around **progressive overload**: double progression per exercise, A1 / P / A2 / P rotation by session order, weekly sets per muscle, joint-flag tracking, and bodyweight with weekly averages. It is a PWA (installable web app), so it runs from your phone's home screen, works with no signal in the gym, and syncs to Supabase when you're back online.

Anyone can create an account to sync across devices. Row Level Security in Postgres keeps each account's data separate, and sample data never leaves the device.

## Features

**Logging (one-handed)**
- Start A1, A2 or P. The app suggests the next type from the rotation (A1 → P → A2 → P → …), tracked by session order, not weekdays.
- Exercises are pre-filled in program order. The current exercise is expanded, and the rest collapse into a checklist.
- A bottom bar shows a **rest timer** since the last logged set and a **Log next set** button in thumb reach.
- Each set uses big −/+ steppers for weight (by the exercise's increment) and reps, plus optional RIR. After you log a set, the sheet moves to the next one and carries the weight forward.
- Each exercise card shows last time's sets, the setup note (editable in place), and the target:
  - **↑ Increase weight** when every working set last time reached the top of the rep range.
  - **Beat last time** otherwise: same weight, +1 rep on at least one set. A ✓ appears once you've done it.
- Each exercise has **one progression history**: "last time" is the last *non-deload* session where you did it, whatever the session type (lateral raises on A1 count on P). A slot can be narrowed to its day type (A days / P) or session type (A1 only) in the program editor.
- Mixed loads (e.g. 35×6, 35×6, 30×10) are compared weight by weight: more reps at a weight you used last time, a heavier weight for at least as many reps, or an extra set at the top weight all count as beating last time.
- You can add or remove sets, skip an exercise, swap to a defined fallback or any other exercise (or create one on the spot), and add extra exercises. Swaps are recorded.
- **Reorder or remove exercises for today only** (⋯ on an exercise, or *Reorder / remove* at the bottom). The program isn't changed.
- Optional 0–3 joint flags when you finish a session, for up to 3 joints you name in Settings (Shoulder, Knee and Lower back by default). Renaming a joint keeps its history; with no joints set, the step is skipped.
- The screen stays awake during a session where the Wake Lock API is supported.

**Progress**
- Per-exercise line chart with top-set weight + estimated 1RM (from the best set, so different weight/rep combos share one scale), or total volume. It shows every session type by default and can be filtered by A1/A2/P, with a joint-flag strip on the same timeline, PR markers, a **best reps at each weight** table, and the full session history.
- Weekly sets per muscle, counted as 1 per primary and ½ per secondary with warm-ups excluded, with a 6-week trend table shown next to joint flags. Muscle groups can carry priority tiers (stored per account); when more than one tier is in use, muscles are grouped by tier with a tier-average check. New accounts start with a single tier, so the list stays plain.
- **Muscle map**: front and back body views shaded by the week's sets per muscle (tap a muscle for its count).
- **Insights** tab:
  - Lift status: ready to increase, progressing, or stalled (no gain in 2+ comparisons in the same A1/A2/P context).
  - e1RM trend in %/week for the block or all time (Tier 1 lifts highlighted when tiers are in use).
  - **Effort check:** lifts averaging RIR ≥3, which catches sets that stop well short of failure.
  - **Rep-range fit:** shows when loads are landing above or below the range.
  - **Joint watch:** for each configured joint, the average flag in sessions with vs. without each exercise.
  - **Recovery vs performance** when WHOOP data is imported.
  - Consistency, median rest between sets (with a warning for short rest on shoulder-loading lifts), and recent PRs.

**Program**
- Edit the A1/A2/P templates: reorder, change min/max sets, mark exercises optional, set the comparison mode, add, replace, or remove.
- Exercise library with create, edit, archive, and delete. Deleting an exercise that has history asks whether to **archive** (history kept, hidden from programs) or **delete permanently**. New exercises require at least one primary muscle.
- Blocks and deloads: block number and calendar-aligned block week, a deload reminder at weeks 6–8 (or earlier when any configured joint is flagged ≥2 in 2 of the last 3 sessions, naming the joint), a one-tap deload week (those sessions are never used as targets), and **Start new block**, which copies the program into a new block while keeping all history.

**Bodyweight**
- Quick entry from Today or the Body tab, with one entry per day.
- Daily points with a weekly-average line, a week-over-week delta, and a reminder when the week is ending with fewer than 3 weigh-ins.

**WHOOP (import)**
- Settings → WHOOP → import `physiological_cycles.csv` from WHOOP's data export (WHOOP app → Profile → Data export). Recovery, HRV, resting HR, strain and sleep are stored per day in a synced `metrics` table. Recovery is mapped to the wake-up day.
- Recovery chips appear on Today, in History and on the session screen. Insights compares progression rate and joint flags across WHOOP's green, yellow and red recovery bands.
- A live WHOOP API integration (OAuth) could later write into the same `metrics` rows (`id = whoop:YYYY-MM-DD`) from a Supabase Edge Function. The app wouldn't need to change.

**Data**
- Everything is stored on the device in IndexedDB. It works fully offline, and the app shell is precached by a service worker.
- Export a full JSON backup, sets as CSV, or bodyweight as CSV. Import a JSON backup, which merges by last-edit time.
- Optional Supabase sync across devices, with automatic retries when back online.

## Run it

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173. On a fresh device the first screen offers **Try it with sample data** (8 weeks of realistic history, dated up to today). A banner stays up while it's loaded, with one tap to erase it and start fresh. Sync is off while sample data is loaded, and signing in asks you to erase it first.

```bash
npm test
```

```bash
npm run build
```

`npm run build` writes a static site to `dist/`, including the service worker.

## Deploy (free)

The build is a static site with hash routing, so any static host works without rewrite rules:

- **Cloudflare Pages from this folder (what this project uses):** run `npm run deploy:setup` once to log in and create the `track3d` project, then `npm run deploy` each time. It runs the tests, builds, and uploads `dist/` with Wrangler. Anything in `.env.local` is baked into the build.
- **Vercel / Cloudflare Pages from git:** build command `npm run build`, output directory `dist`.
- Avoid Netlify's free plan for this app: it injects a badge that can't be hidden into the bottom-right corner, right over the tab bar and the session bar.
- Then on iPhone: open the URL in Safari → Share → **Add to Home Screen**. Installed, it opens full-screen, works offline, and iOS doesn't evict its storage.

## Sync with Supabase (optional)

The phone is always the source of truth, and the server is a backup and sync point.

1. Create a free project at [supabase.com](https://supabase.com).
2. In **SQL Editor**, paste and run [supabase/migrations/0001_records.sql](supabase/migrations/0001_records.sql).
3. In **Authentication → Sign In / Providers → Email**, keep email + password enabled. Leave **Confirm email** on for a public deployment (new users confirm via the emailed link, then sign in inside the app). Turning it off is simpler for a private, single-user project.
4. In **Project Settings → API**, copy the **Project URL** and the **publishable** (or legacy `anon`) key.
5. Either paste both into **Settings → Sync → Connect** in the app (stored on that device), or bake them into the build:

   ```bash
   cp .env.example .env.local
   ```

   Then fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
6. Create an account or sign in from **Settings → Sync**. Do the same on each device.

The publishable key is designed to be public. Row Level Security limits every row to its owner.

**Free-tier note:** Supabase pauses free projects after about a week with no activity. Logging keeps working offline either way. Resume the project from the dashboard and the app catches up automatically.

### Weigh-in push reminders (optional)

A PWA can't schedule its own notifications, so the "week ending with fewer than 3 weigh-ins" nudge is sent by a small Edge Function that runs hourly. It needs the Supabase CLI.

1. Run [supabase/migrations/0002_push.sql](supabase/migrations/0002_push.sql) in the SQL editor.
2. Generate VAPID keys:

   ```bash
   npx web-push generate-vapid-keys
   ```

3. Set the function's secrets and deploy it. `CRON_SECRET` is any long random string.

   ```bash
   supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:you@example.com CRON_SECRET=...
   ```

   ```bash
   supabase functions deploy weigh-in-nudge --no-verify-jwt
   ```

4. Schedule it hourly. In the SQL editor, enable the `pg_cron` and `pg_net` extensions, then run:

   ```sql
   select cron.schedule('weigh-in-nudge', '0 * * * *', $$
     select net.http_post(
       url := 'https://<project-ref>.supabase.co/functions/v1/weigh-in-nudge',
       headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>')
     );
   $$);
   ```

5. In the app (the installed Home Screen app on iPhone, iOS 16.4+): Settings → Sync → **Weigh-in reminders**. Paste the VAPID *public* key, or set `VITE_VAPID_PUBLIC_KEY` at build time, pick an hour, and tap **Turn on**.

The function sends a reminder at your chosen local hour on the last days of the week when you still need weigh-ins and haven't logged one that day. You can test it with `?force=1` on the function URL. The decision logic is unit-tested (`supabase/nudge.test.ts`), but the deployed function hasn't been run end to end yet, so verify it once after setup.

### How sync works

- Every write goes to IndexedDB first, is stamped with `updatedAt`, and is marked `dirty`.
- When online (on app open, on reconnect, after edits, and every minute while visible), the app **pushes** dirty rows through the `push_records` RPC. The server keeps a row only if its `updatedAt` is newer (last write wins per row). Deletes are tombstones.
- It then **pulls** rows with `rev > cursor`. `rev` is a server-side sequence, so clock skew between devices can't hide a change. Remote rows win unless the local copy has a newer unpushed edit.
- Timestamps come from a small hybrid logical clock: they never go backwards, every edit is stamped later than the version it was made from, and the clock moves past any timestamp pulled from another device. An edit made after syncing therefore always wins.
- Settings follow one extra rule: a fresh device never writes default settings. Defaults are derived while no settings row exists, so a new device can't overwrite an account's synced settings.
- The server stores everything in one generic `records` table (`tbl`, `id`, `data jsonb`). Adding fields never needs a server migration.

`supabase/migration.test.ts` runs the real migration in Postgres (PGlite) and checks last-write-wins, tombstones, rev ordering, and per-user RLS isolation.

## Project layout

```
src/
  db/          types, Dexie schema + seed program, actions, live-query hooks
  lib/         pure logic: training.ts (rotation, progression, volume, deload), analytics, settings defaults, bodyweight, dates, export
  sync/        sync engine (backend-agnostic) + Supabase adapter
  screens/     Today, Session, History, Progress (+ Insights), ExerciseDetail/Edit, Program, Bodyweight, Settings
  components/  UI kit, pickers, charts
  dev/         sample-data generator
supabase/      SQL migrations + Postgres tests, weigh-in-nudge Edge Function
```

## Data model notes

- **Exercise:** name, primary/secondary muscle tags, emphasis, rep range, increment, unit (`lb` / `kg` / `plate`), setup note, fallbacks, warm-up flag, archived flag.
- **Block:** number, start/end date, and its own copy of the A1/A2/P templates (slots: exercise, min/max sets, optional, comparison mode), so old blocks keep the program they were run with.
- **Settings:** units, week start, deload window, and per-account joints (`{ id, label }`, up to 3) and muscle tiers. Flags are stored under joint ids, so renaming a joint keeps its history.
- **Session:** type, date, block, deload, joint flags, notes. **Entry:** one exercise in a session with its sets embedded (`weight`, `reps`, `rir`, `done`, `at`), plus swap info.
- **Bodyweight:** one row per day (`bw:YYYY-MM-DD`).
- **Metric:** one row per day per wearable source (`whoop:YYYY-MM-DD`): recovery, HRV, RHR, strain, sleep.
- Muscle tags drive weekly volume, the muscle map and the insights. The optional `emphasis` field (e.g. "long head") is kept for a more detailed map later.

## How this was built

Built with Claude Code.

<!-- TODO(you): replace this placeholder with what you designed, reviewed and decided yourself. -->
_[Placeholder: describe what you designed and reviewed yourself.]_
