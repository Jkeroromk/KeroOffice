<p align="center">
  <img src="docs/readme/hero.jpg" alt="The ten Kero Office coworkers over the rooftop office" width="720" />
</p>

<h1 align="center">Kero Office</h1>

<p align="center">
  <b>A tiny AI office for one person.</b><br />
  Ten animal coworkers sort your mail, watch your school deadlines and keep an eye on your projects —<br />
  in a cozy 3D rooftop office, and they only call you when something actually needs you.
</p>

<p align="center">
  <b>English</b> · <a href="README.zh-CN.md">中文</a>
</p>

---

## Meet the team

| | Who | Room | What they do today |
| :---: | --- | --- | --- |
| <img src="docs/readme/bee-idle.png" width="64" /> | **Miyou 蜜柚** · the bee | Mail desk | Syncs Gmail, Yahoo and mail on your own domain, labels and summarizes it with AI, drafts replies (nothing is sent until you approve), cleans up subscriptions |
| <img src="docs/readme/fox-idle.png" width="64" /> | **Xiaoju 小橘** · the fox | Manager | Hosts the meeting room, writes your morning brief, and only passes on what needs your decision |
| <img src="docs/readme/hedgehog-idle.png" width="64" /> | **Qiuqiu 球球** · the hedgehog | On duty | Watches mail sync and server heartbeats, and raises the alarm when one stops |
| <img src="docs/readme/owl-idle.png" width="64" /> | **Mobai 墨白** · the owl | School | Reads your Canvas assignments and quizzes (read-only) and reminds you when something is due within 24 hours |
| <img src="docs/readme/beaver-idle.png" width="64" /> | **Amu 阿木** · the beaver | Projects | Your home Claude Code on the NAS; nightly PR / CI summaries and repo health are on the way |
| <img src="docs/readme/panda-idle.png" width="64" /> | **Tuanzi 团子** · the panda | Art | Concept art, icons and scenes for the office |
| <img src="docs/readme/penguin-idle.png" width="64" /> | **Bobo 波波** · the penguin | Leads | Finds freelance leads every day and picks the ones worth chasing |
| <img src="docs/readme/bichon-idle.png" width="64" /> | **Doudou 豆豆** · the bichon | Home | Gathers home-related mail; Home Assistant and NAS checks are on the way |
| <img src="docs/readme/frog-idle.png" width="64" /> | **Qingning 青柠** · the frog | Your product | Gathers user and app-review mail; crash and revenue watching are on the way |
| <img src="docs/readme/squirrel-idle.png" width="64" /> | **Lizi 栗子** · the squirrel | Money & car | Takes bills and appointments from Miyou's sorting: due dates in the calendar, a reminder before each one; car care is on the way |

You can hand any of them a small task in plain words. For now they can **read** (your mail, your deadlines) but never act on their own, and they think with the AI model you choose.

Doudou is the author's real bichon — think of her as Kero Office's watermark. 🐶

## <img src="docs/readme/bee-done.png" width="36" align="top" /> Download

- **Desktop (Windows)** — `Kero Office_x.y.z_x64-setup.exe` from [Releases](../../releases/latest). The installer is not code-signed yet: when Windows says "unknown publisher", click **More info → Run anyway**.
- **Claude Code plugin** — your own Claude Code work moves the animals: every tool call, subagent and "waiting for you", live, with no model tokens. `/plugin install kero-office --marketplace jkeroromk/kerooffice`, then add your events key. See [`claude-plugin/README.md`](claude-plugin/README.md).
- **KeroDeck (Stream Deck plugin)** — download it from your Kero Office's home page, or pack it from `deck/`. One key per animal, their face shows their mood. See [`deck/README.md`](deck/README.md).
- **Phone** — open your Kero Office in the phone's browser, **Add to Home Screen**, then turn on notifications inside the office.

## <img src="docs/readme/beaver-working.png" width="36" align="top" /> Run your own

Today Kero Office is **self-hosted**: everything lives in your own accounts, nobody else ever sees your mail.

```
Desktop app / phone ──▶ Next.js (Vercel) ──▶ Postgres (Neon)
                              ▲     ▲
   mail-sync on your NAS ─────┘     └── Cloudflare Workers (mail-inbound: mail on your domain,
                                                              mail-relay: heartbeat and alerts)
```

| Part | Folder | Runs on |
| --- | --- | --- |
| Office, inbox and API | `app/`, `lib/`, `components/` | Vercel — Next.js 16, Clerk sign-in, Prisma 7 + Postgres |
| Mail sync | `services/mail-sync/` | Your NAS or any Docker host (outbound only, no open ports) |
| Mail on your own domain, alerts | `workers/` | Cloudflare Workers |
| Desktop shell | `desktop/` | Tauri 2 |
| Stream Deck plugin | `deck/` | Stream Deck's built-in Node.js |

**Steps**

1. **Web app** — fork or clone this repo and create a Vercel project. Fill in the variables from [`.env.example`](.env.example): the database, Clerk, `ALLOWED_USER_ID` (the only account that can sign in — Kero Office is single-user), and optionally `OWNER_NAME` / `OWNER_ABOUT` so the AI knows who it works for. Then **turn off public sign-ups** in Clerk.
2. **Mail sync** — follow [`services/mail-sync/README.md`](services/mail-sync/README.md): copy `docker-compose.example.yml` to `docker-compose.yml`, fill in your addresses, and `docker compose up -d` on the NAS. Mailboxes connect with app passwords.
3. **Cloudflare Workers** *(optional, only for mail on your own domain)* — add the repository secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `KERO_OFFICE_URL`, `ALERT_FROM`, `ALERT_TO`, `BACKUP_TO` and `RELAY_KV_ID`; every push to `main` deploys them (`.github/workflows/workers-deploy.yml`).
4. **Kero Engine** — the animals think with your own Claude, through Kero Engine on a computer or NAS that stays on. Follow [`engine/README.md`](engine/README.md) (Docker on a NAS, or `node engine/kero-engine.mjs` on a PC). Without it, tasks wait in line and the morning brief is facts only.
5. **Desktop app** — on first start, enter the address of your Kero Office.

Local development: `cp .env.example .env.local`, fill it in, then `npm install && npx prisma db push && npm run dev`.

## <img src="docs/readme/owl-working.png" width="36" align="top" /> What's next

- **A local-first desktop app.** The office and its 3D models ship inside the app, and your mail and deadlines stay on your own computer (SQLite, passwords in the system keychain). No server needed.
- **Onboarding.** On first launch, the animals walk you through connecting your mailboxes, your school and an AI model — a free open-source model that runs on your computer, or your own API key. Each animal starts working as soon as its part is connected.
- **An iOS app** for notifications, end-to-end encrypted from your computer to your phone.

## <img src="docs/readme/frog-waiting.png" width="36" align="top" /> Security

- Every API needs a signed-in owner or an HMAC signature — one secret per machine, and each signed request is accepted only once.
- Mail bodies render in a sandboxed iframe. Remote images go through Kero Office's own proxy, which checks the address every host really resolves to and refuses anything inside a private network.
- The AI can read and draft, never send: replies go out only when you approve them, and mail that tries to give the AI instructions gets flagged.
- No personal data in the code: it lives in environment variables, Actions secrets and local files on your own machines.

Found a vulnerability? Please see [`SECURITY.md`](SECURITY.md) instead of opening a public issue.

## <img src="docs/readme/squirrel-done.png" width="36" align="top" /> License

[AGPL-3.0](LICENSE). Use it, change it and run it for free. If you share a modified version or offer it as a service, your changes must be open-source too, and the credits stay.

3D furniture by [KayKit](public/live/furniture/LICENSE-KayKit.txt) (CC0).

<p align="center">
  <img src="docs/readme/team-done.png" alt="The team, happy" width="640" /><br />
  <sub>Made with care by Jason and ten small coworkers.</sub>
</p>
