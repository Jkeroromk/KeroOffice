# kero-mail-relay

Keeps Kero Office's Neon database asleep. Neon bills (and on the free plan, caps) the hours the database is awake, and it sleeps after 5 idle minutes. mail-sync used to hit Kero Office every 10 s, which would have kept it awake around the clock (~180 compute-hours a month against the free plan's 100).

Now:
- mail-sync's heartbeat (every 5 min) and its "anything to do?" check (every 10 s) go to this Worker's KV, not to Kero Office.
- Kero Office pokes the relay only when you do something (read, star, delete, archive, open an old message); mail-sync then fetches the work from Kero Office.
- A cron (every 5 min) watches the heartbeat from outside the NAS. The NAS may sleep (e.g. overnight), so silence alone is not an alert: it emails `ALERT_TO` when a mailbox keeps failing for `ERROR_MINUTES` while mail-sync runs (and when it recovers), or when nothing has synced for `QUIET_HOURS`.

KV usage stays inside the free plan: ~288 heartbeat writes a day plus one per Kero Office action; ~8,640 reads a day.

## Deploy

```bash
cd workers/mail-relay
npm install
npx wrangler kv namespace create kero-mail-relay   # put the id in wrangler.toml
npx wrangler secret put MAIL_SYNC_SECRET           # same value as on the NAS and Vercel
npx wrangler secret put KERO_RELAY_SECRET          # new, >= 32 chars; same value as KERO_RELAY_SECRET on Vercel
npx wrangler deploy
```

Then set `RELAY_URL` (the `*.workers.dev` URL wrangler prints) on Vercel and in `services/mail-sync/docker-compose.yml`. Alerts are sent from `alerts@example.com` through Email Routing, so `ALERT_TO` must be a verified destination address.
