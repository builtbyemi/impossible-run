# Deploying IMPOSSIBLE RUN (Vercel + Supabase)

The game is a static Vite build served by Vercel. The competition backend is 4 Vercel Serverless Functions in `api/`:

- `player.js`
- `run.js`
- `leaderboard.js`
- `admin.js`

They talk to a Supabase PostgreSQL database. The browser never talks to the database directly.

```
browser ──► /api/*  (Vercel functions, Node 20+) ──► Supabase Postgres  (DATABASE_URL, server-only)
```

## 1. Create the database (Supabase): about 5 minutes

1. Create a project at <https://supabase.com> and wait until it is ready.
2. Open **SQL Editor → New query**, paste the whole of [`supabase/schema.sql`](supabase/schema.sql) and click **Run**.
   - The script creates all tables, indexes, constraints and the leaderboard view.
   - It enables Row Level Security on every table and revokes all access from the public `anon`/`authenticated` roles.
   - It seeds the first tournament: **IMPOSSIBLE RUN ₦5,000 CHALLENGE**, from **3 Dec 2026 00:00 WAT** to **10 Dec 2026 12:00 WAT**.
   - The script is idempotent. Run it again after every update of this repository; it only adds what is missing and never deletes data.
3. Get the connection string. Click **Connect** (top bar), choose **Transaction pooler**, and copy the URI. It looks like `postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres`. Put your database password in place of `[YOUR-PASSWORD]`.
   - Use the pooler (port **6543**), not the direct connection, because serverless functions open many short connections.
4. Optional check: **Table Editor** should list `players`, `runs`, `competitions`, `competition_entries`, `rate_events`, `admin_audit`, each with "RLS enabled".

> You do **not** need the Supabase anon key or service-role key for this project. Nothing in the frontend uses Supabase, so no key can leak from it.

## 2. Environment variables (Vercel → Project → Settings → Environment Variables)

| Name | Value | Notes |
|---|---|---|
| `DATABASE_URL` | the pooler URI from step 1.3 | **Secret.** Server-only. |
| `ADMIN_PASSWORD` | a long passphrase, 12+ characters | Used to sign in at `/admin`. Never stored in frontend code. |
| `ADMIN_SESSION_SECRET` | 48 random characters | Signs the admin session cookie. Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `IP_HASH_SALT` | any random string | IPs are stored only as salted hashes (rate limiting / multi-account checks). |

Set all four for the **Production** environment. Add them to **Preview** too if you want preview deployments to work. None of them uses the `VITE_` prefix, so Vite never bundles them into the browser code.

## 3. Deploy on Vercel

The repository already contains `vercel.json`, which sets:

- framework Vite, `npm run build`, output `dist`
- function time limits
- `cleanUrls` (so `/admin` serves `admin.html`)
- security headers, including a strict Content-Security-Policy

Steps:

1. Push the branch to GitHub.
2. In Vercel, import the repository, or open your existing project. Make sure the **Root Directory** is the repository root and **Node.js version** is 20 or later.
3. Add the environment variables from step 2.
4. Deploy, or redeploy after adding the variables, because environment variables are read at deploy time.
5. Smoke test:
   - `https://<your-domain>/api/leaderboard?view=competition` should return the ₦5,000 challenge as `UPCOMING` or `ACTIVE`.
   - Open the game. You should see the registration screen, then a competition card with a countdown.
   - Open `https://<your-domain>/admin` and sign in with `ADMIN_PASSWORD`.

> If an API call answers `Server is not configured yet.`, `DATABASE_URL` or `ADMIN_SESSION_SECRET` is missing. Fix the variables and redeploy.

## 4. Running locally

```bash
npm install
cp .env.example .env.local     # put ADMIN_PASSWORD / ADMIN_SESSION_SECRET in it
npm run dev                    # http://localhost:5173  and  http://localhost:5173/admin.html
```

Without a `DATABASE_URL`, local dev uses an embedded PostgreSQL (PGlite) stored in `.data/`, built from the same `supabase/schema.sql`. To develop against Supabase instead, put the pooler `DATABASE_URL` in `.env.local`. After editing files in `api/` or `server/`, restart `npm run dev`.

### Tests

```bash
npm test            # simulation determinism, difficulty curve, escape lanes, day/night cycle, weather
npm run dev         # in another terminal, then:
npm run test:api    # API security + competition lifecycle (uses the local dev server)
```

## 5. Running the competition (organiser checklist)

| When | Do |
|---|---|
| Before 3 Dec | Deploy and run the schema. Register a test player yourself and play one run to check verification works. |
| During | Watch **/admin → Runs** with "Suspicious only" ticked, and **High-score review**. Open flagged runs and approve (mark verified) or reject them. Standings update immediately. |
| 10 Dec 12:00 WAT | Nothing to do. Submissions stop automatically. Runs started before 12:00 have a 5-minute grace period to be submitted, then the final standings are frozen automatically. |
| After | **/admin → Competition**: inspect the winning run, contact the winner via the WhatsApp/Telegram shown, click **Confirm winner**, pay, then **Mark prize paid**. Add a note (for example a transfer reference). Every action is written to the audit log. |
| Next week | **/admin → Competition → Schedule a new competition** (times are in WAT). Only one competition can run at a time. |

If a player loses their browser data, they use **Restore my account** with their recovery code. If they lost the code too, verify them through the contact on file, then use **Players → New code** and send them the new code privately.
