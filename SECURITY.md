# Score integrity and security: what is and isn't guaranteed

This competition pays real money, so this document is deliberately candid.

## How a score becomes "VERIFIED"

1. **Run ticket.** When a run starts, the server creates the run record. It generates the **run ID** and a **random 32-bit seed** (`crypto.randomBytes`), and stores the **start time** from the database clock. It also records which competition the run belongs to, using the database clock, never the device clock.
2. **Deterministic game.** All gameplay that affects the score lives in `js/sim/`: speed curve, movement, jump physics, obstacle layout, collisions, coins, multiplier and score.
   - It runs at a fixed 120 ticks per second.
   - It uses a seeded PRNG.
   - It uses only IEEE-754 basic arithmetic. Inside the simulation, `Math.exp`, `sin` and `random` are replaced or banned.
   - The result is bit-identical in every browser and in Node.
   - Rendering only interpolates between simulation ticks.
3. **Input log.** The browser records every action as `[tick, L|R|U|D]`.
4. **Server replay.** On submission, `api/run.js` replays the entire run from the **server's** seed and the input log, using the same simulation code as the browser. The **score stored and shown is the replayed one**. The browser's claimed numbers are only compared against it.
5. **Hard checks.** Any failure here means **REJECTED**:
   - The replay must end exactly where the client says (crash tick, or alive at the quit tick).
   - The claimed score, distance and coins must match the replay.
   - Inputs must not continue after the end.
   - The payload must have a valid structure and size, and the current simulation version.
   - The run can't be submitted faster than it could be played: the server checks wall-clock time since the ticket against simulated time.
   - The ticket expires after 24 hours.
   - Each run can be submitted once: an atomic `started → processing` claim means a second submission gets 409.
   - A player can only submit runs from their own tickets.
6. **Heuristics.** Any of these means **FLAGGED**, which sends the run to manual review and keeps it off the leaderboard:
   - jump/slide reaction timing that is unnaturally consistent (scripted reactions at a fixed distance)
   - reactions faster than humanly plausible
   - sustained input rates above 8 per second, or bursts above 16 in one second
   - a long gap between ticket and submission
   - a score more than 5× the player's previous best
   - any score of 500,000 or more
7. **Leaderboards** (weekly, all-time, history) only ever include **VERIFIED** runs. Admin status changes recompute competition standings immediately.

Statuses: **PENDING** (ticket issued, not yet submitted or still processing), **VERIFIED**, **FLAGGED**, **REJECTED**.

## What this defeats

- Editing the score in DevTools, or calling the API with a fake score.
- Tampering with speed, gravity, collisions, invincibility or the obstacle layout in the browser. The replay uses the server's code and seed, so the edited run simply doesn't reproduce.
- Replaying another run's inputs, re-submitting a run, submitting for another player.
- Fast-forwarding a run offline and submitting it immediately.
- Brute-force on admin login: 5 attempts per 15 minutes per network.
- Spam: rate limits on registration, run starts, submissions and recovery.

## What it does NOT defeat (remaining limitations)

- **Bots and tool-assisted play.** The replay proves that the input log achieves the score under the real rules. It cannot prove a human produced that log. The game code and the seed are necessarily in the browser, so someone skilled can write a bot that plays in real time, or plan inputs from the seed, then wait the real duration before submitting.
  - The reaction-timing heuristics catch naive bots.
  - A bot that adds human-like noise can still pass.
  - Mitigation: **every prize is paid only after you manually confirm the winner** in `/admin`. Look at the flags, the reaction statistics, the player's history and runs on the same network. Ask the winner to play live (a video call or screen recording) if in doubt.
- **Multiple accounts.** Identity is a secret token stored on the device, plus a recovery code. Contact details and hashed IPs help spot duplicates. Nothing guarantees one human per account.
- **Shared devices.** Anyone with access to a player's browser can play as them.
- **Hiding code.** JavaScript can always be read. The production build is minified, which only deters casual reading. Security does not depend on hiding the code, and there is deliberately no "anti-DevTools" trick.
- **Rate limits** use the client IP reported by Vercel. People behind the same mobile carrier IP (CGNAT) share a limit. The limits are generous for normal play.
- **Ties** go to the player who reached the score first (server time of the verified submission), then by run ID.

## Other measures

- **Secrets.** All secrets are server-only environment variables. The frontend contains no keys or passwords.
- **Database exposure.** Row Level Security is on for every table, with no public policies, and privileges are revoked from Supabase's `anon` and `authenticated` roles.
- **SQL injection.** Every query is parameterised. Admin sort columns and filters are allow-listed.
- **Player tokens.** Stored only as SHA-256 hashes. Recovery codes are hashed and rotated on use.
- **Admin sessions.** HMAC-signed `HttpOnly; Secure; SameSite=Strict` cookies, valid for 8 hours. POST requests must come from the same origin.
- **Contact privacy.** WhatsApp, Telegram and other links are never returned by public endpoints. They are visible only to the signed-in admin and to the player themself.
- **Rendering player text.** All player-supplied text is rendered with `textContent`, never as HTML. A strict CSP is set in `vercel.json`.
