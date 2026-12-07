# kero-mail-inbound

Cloudflare Email Worker for `@example.com`. Design: `docs/mail/SPEC.md`.

For each incoming message it:
1. pushes the parsed message to `KERO_URL/api/mail/ingest`, signed with HMAC-SHA256;
2. only if Kero Office does not accept it (down, error, timeout), forwards it to `BACKUP_TO` (Gmail), so mail is never lost and Gmail gets no duplicates otherwise;
3. optionally stores the raw message in R2 (uncomment `MAIL_RAW` in wrangler.toml).

## Deploy

```bash
cd workers/mail-inbound
npm install
npx wrangler secret put MAIL_INBOUND_SECRET   # same value as MAIL_INBOUND_SECRET on Vercel, >= 32 chars
npx wrangler deploy
```

Then in Cloudflare → Email Routing → Routing rules, change `support@` and `social@` from "Send to an email" to "Send to a Worker" → `kero-mail-inbound`. (Until then they forward straight to Gmail.)
