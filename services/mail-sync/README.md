# mail-sync

Mirrors Gmail and Yahoo into Kero Office and writes Kero Office's changes back. Runs on the NAS in Docker. Design: `docs/mail/SPEC.md`.

- **Folders**: Inbox, Sent and Junk. New inbox mail arrives within seconds (IMAP IDLE); Sent and Junk are checked every 5 minutes.
- **Full history**: on first start it backfills everything, newest first, in batches of 100, while new mail keeps flowing. Mail from the last `BODY_DAYS` days (default 365) comes with its text body; older mail is headers only and its body is fetched when you open it in Kero Office. Attachments are never downloaded. A big Gmail can take a few hours; progress is in the logs and resumes after a restart (`data/state.json`).
- **Two-way**: read and star changes made in Gmail / Yahoo show up in Kero Office; read, star, delete (→ Trash) and archive done in Kero Office are written back. Gmail stars are IMAP `\Flagged`, so they map to Kero Office's star.
- **Outbound only**: it pushes mail to `KERO_URL/api/mail/ingest`. Every 10 s it asks `RELAY_URL` (workers/mail-relay) whether Kero Office queued any changes and only then calls `KERO_URL/api/mail/commands`, so Kero Office's Neon database can sleep when nothing happens. All requests are HMAC-SHA256 signed; no port is opened on the NAS.
- Logs never contain subjects or bodies. Every 5 minutes it posts a heartbeat (with each mailbox's last error) to the relay, which emails you if it stops.

Gmail: make sure IMAP is on (Gmail settings → Forwarding and POP/IMAP) and that Sent, Spam and Trash are shown in IMAP (Labels tab → "Show in IMAP").

## Setup


1. Turn on 2-Step Verification on both accounts, then create an **app password**:
   - Gmail: Google Account → Security → App passwords.
   - Yahoo: Account security → Generate app password.
2. On the NAS, in this folder, create `secrets/` (git-ignored):
   - `secrets/mail_sync_secret.txt`: a random string of at least 32 characters (`openssl rand -hex 32`). Put the same value in Vercel as `MAIL_SYNC_SECRET`.
   - `secrets/mail_accounts.json`:
     ```json
     [
       { "kind": "gmail", "address": "you@gmail.com", "host": "imap.gmail.com", "pass": "<gmail app password>" },
       { "kind": "yahoo", "address": "you@yahoo.com", "host": "imap.mail.yahoo.com", "pass": "<yahoo app password>" }
     ]
     ```
   - `chmod 600 secrets/*`
3. Deploy `workers/mail-relay` first, then set `KERO_URL` and `RELAY_URL` in `docker-compose.yml`, then `docker compose up -d`.
4. `docker compose logs -f` should show `connected` for each mailbox.

## Updating

The code is not copied to the NAS any more: GitHub builds `ghcr.io/<github-user>/kero-mail-sync:latest` whenever `services/mail-sync` changes on main (`.github/workflows/mail-sync-image.yml`). To update, redeploy the project in the NAS Docker app (or `docker compose up -d` — `pull_policy: always` pulls the newest image). The NAS only needs `docker-compose.yml` and `secrets/`.

The package on GitHub must be public (Packages → kero-mail-sync → Package settings → Change visibility), since the NAS pulls without logging in. The image holds only `index.mjs` and its dependency; no secrets.

To revoke one mailbox, delete its app password in Google / Yahoo; the others keep working.
