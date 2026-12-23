# Styrk

The training app from [../requirements.md](../requirements.md) and [../user-flows.md](../user-flows.md). A phone web app (PWA) on one Cloudflare Worker with D1. People log in with a passkey (fingerprint, face or PIN on the phone): no passwords, no email. Running cost: $0 on the free plans.

Live: https://styrk.atlas-memory.workers.dev

## How it fits together

- `worker/`: the Worker. `api.ts` has every endpoint, its role checks and the SQL, passkey sign-up and login included; `auth.ts` is login sessions; `index.ts` handles security headers and serving the app; `push.ts` is Web Push; `week.ts` is Oslo weeks.
- `web/`: the Preact app. One file per role: `performer.tsx`, `instructor.tsx`, `admin.tsx`.
- `migrations/`: the D1 schema.
- `scripts/embed.mjs` builds the app into the Worker.
- `scripts/admin-invite.mjs` makes a one-time admin link straight in D1. That is how the first admin gets in.

## Decisions made while building

- **Photos are stored in D1, not R2.** R2 is not enabled on the account and needs a dashboard step. Photos are shrunk to about 300 KB on the phone, which is fine for a family. Move them to R2 if it grows.
- **Push carries no content.** It only wakes the phone, and the app then fetches the text itself. That means no encryption code, and nothing personal goes through Google's or Apple's push servers.
- **Login is passkeys, built in.** We tried Cloudflare Access first, but it needs a Zero Trust account and sends a code by email every month. Now:
  - Joining: the invitation link → the phone makes a passkey → logged in. The invitation decides the role.
  - Logging in: one tap, then fingerprint, face or PIN.
  - New phone or lost passkey: an admin, or the person's instructor, makes a *new-phone link* (on the person's page). It adds a passkey to the same person, so nothing is lost.
  - Sessions are a random token in an HttpOnly cookie, with only its hash in D1. They last 180 days and are extended while the app is in use. Removing a person ends all their sessions.
  - Do **not** turn on Cloudflare Access for this Worker. It would block everyone who isn't on its list.
- **`DEV_AUTH=1`** (in `.dev.vars`, never deployed) turns on `/dev/login?name=…` locally, so you can be anyone without a passkey.
- **Fonts are served locally.** Work Sans and Alfa Slab One are cached for offline use. Their licenses are in `web/public/`.

The daily job removes unattached photos after eight days. Workout completions, reactions, messages and notifications all retain their attachments.

## Weekly plans

One workout is the default. Trainers can add up to seven recurring workouts per participant. Changes apply this week. Earlier weeks keep their original requirements. Removing a workout retires it and keeps completion history.

Participants can also log an activity and an optional note from home. These entries count towards the total in progress, independently of the weekly goal. Only the participant and the one trainer they optionally notify can see the entry. The latest twelve are shown.

## Developing

```bash
npm install --legacy-peer-deps
npm run admin-invite -- "Navn" --local   # first admin link for local dev
npm run dev        # http://localhost:8787
npm test           # integration tests against a real local Worker + D1, with a software passkey
npm run typecheck
npx playwright-core install chromium webkit  # once for browser tests
npm run test:mobile  # both engines, throwaway local D1 on port 8797
```

The production build tests limit signed-in JavaScript (including on-demand exercise search) to 30,000 compressed bytes, the separate sign-in module to 5,500 bytes and CSS to 3,600 bytes. The mobile suite checks that cached workouts appear within 500 ms of tapping and require no additional workout download.

The mobile suite covers portrait and landscape layouts, a shortened viewport for keyboard space, large text, draft conflicts, retries and offline restarts. It uses browser emulation. Check native keyboard and installed PWA behavior on a phone.

`.dev.vars` (not in git):

```
DEV_AUTH=1
```

## Deploying

```bash
npm run deploy     # build, apply migrations to D1, deploy
```

Secrets, set once with `npx wrangler secret put <NAME>`:

| Secret | What |
|---|---|
| `VAPID_PRIVATE_JWK` | Private push key, from `npm run vapid` (the public key goes in `wrangler.jsonc`) |
| `VAPID_SUBJECT` | The app URL |

## The first admin

```bash
npm run admin-invite -- "Navn"
```

This prints a link that is valid for 48 hours and works once. Open it on your phone and tap «Bli med». After that, invite everyone else from the app. Only someone who can reach the Cloudflare account can run the script.
