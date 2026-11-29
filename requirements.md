# Training and motivation app: first requirements

From a 3.5 minute talk with my sister, 2026-11-29. Constraint added afterwards: **secure, but really cheap to run.**

## What it is

A training and motivation app. Strength training first, with room to grow into more later.

## Roles

| Role | Can do |
|---|---|
| **Performer** (utfører) | See the program shared with them, check off each exercise when done, get a motivation message when they hit a goal. |
| **Instructor** (instruktør) | Invite performers with a sign-up link, set up the weekly session, set how many weeks in a row make a level, react to finished sessions, send personal messages. |
| **Co-instructor** | An instructor invited by another instructor to share the same performers, with the same rights over them (added 2026-11-29). Not a separate role in `user_roles`: it is an instructor linked to the program in `program_instructors`. |
| **Admin** | Manage users and roles, invite instructors. A separate role from instructor. Two admins for now. |

Decided mid-talk: instructor and admin are separate roles, even if the same people hold both at the start.

## Core flow (revised 2026-11-29)

**The point is motivation to keep training, not training that gets harder and harder.**

1. The instructor sets up a weekly session with a suggested day. At the start it is the same session every week.
2. The performer does it any day that week, ticking exercises or just tapping «Økt gjennomført».
3. Each completed week grows the streak. After N weeks in a row comes a new level: a celebration of consistency, not harder exercises.
4. Notifications go both ways: a reminder when the week is running out, the instructor's reaction to a session, and personal messages from the instructor.

Full detail: [user-flows.md](user-flows.md).

## Other requirements

- **Private:** login required.
- **Mobile only, for every role** (decided 2026-11-29). Performer, instructor and admin all use the phone. No desktop layout, no big dashboard: one column, thumb-sized buttons, one task per screen. The first users are Mom and Dad, both on Android.
- **Design:** funky and playful («litt løye»). Look chosen 2026-11-29: **retro trimrom**, with tomato red, mustard and teal on warm paper, Alfa Slab One headings over Work Sans, and cards with a dark outline and a hard shadow.

## Open questions

- How do we measure strength, and how should a program be structured? Both said "we need to figure this out".
- Who owns a program after it is shared: can the performer change it?
- ~~What counts as a milestone?~~ Settled 2026-11-29: weeks in a row make a level. Streak and level are computed from `completions`, never stored.
- Unclear in the recording: «det trenger ikke å være fysisk», about a format. Possibly that nothing physical (paper, device) is needed.

## Stack: Cloudflare + PWA (decided 2026-11-29)

Four users on Android don't need an app store. Running cost: $0.

- **Installable web app (PWA).** Installs to the Android home screen, works offline, can send Web Push notifications for milestones. No Play Store fee, no review, and the same code works on iPhone later.
- **One Cloudflare Worker** serves both the app's static files and the `/api` routes. Simpler than Pages plus a separate Worker.
- **D1** (SQLite) for users, roles, programs, check-offs.
- **Passkey login, built into the Worker** (changed 2026-11-29, replacing Cloudflare Access). The invitation link makes a passkey on the phone (fingerprint, face or PIN), and the app logs the person in with it after that. No passwords and no email anywhere. Access was dropped because it needs a Zero Trust account and sends an email code each month. A new phone gets a one-time *new-phone link* from an admin or the person's instructor. The first admin gets a link from `npm run admin-invite`.

Rejected: Supabase free tier. It's just as cheap, but free projects pause after a week with no traffic, which a family app can easily hit.

### Security rules

- **Invitation links** (decided 2026-11-29): instructors invite participants, and admins invite instructors, with a sign-up link that is valid for a set number of hours. Opening it is the only way in. Anyone can load the app shell and the login screen, but no data.
- An invitation code is 128 bits of randomness, and only its hash is stored. It works once and expires. An invitation can't carry a role higher than the inviter's own: instructors invite performers only.
- Rate-limit the redeem endpoint so codes can't be guessed.
- Every API call is authorised from D1 by the login session, never by anything else the client sends.
- A performer sees only programs assigned to them. An instructor edits only their own programs. Only an admin manages users and roles.
- Login sessions last 180 days and are extended while the app is in use, so Mom and Dad rarely log in again.

### Data model (first cut)

```
users        (id, email UNIQUE, name)
user_roles   (user_id, role)          -- role: performer | instructor | admin; a user can hold several
programs     (id, owner_id → users, title, weeks_per_level DEFAULT 8, created_at)
program_instructors (program_id, instructor_id, kind)   -- kind: owner | co
assignments  (program_id, performer_id)
photos       (id, owner_id → users, r2_key, width, height, created_at)
sessions     (id, program_id, position, name, suggested_weekday)
exercises    (id, session_id, position, name, sets, reps, weight, how_to)
completions  (id, session_id, performer_id, week_start, completed_at, photo_id NULL)   -- UNIQUE (session_id, performer_id, week_start)
checkoffs    (id, exercise_id, performer_id, week_start, done_at, reps_done NULL, weight_done NULL)
reactions    (id, completion_id, instructor_id, kind, comment NULL, photo_id NULL, created_at)
messages     (id, from_id → users, text, photo_id NULL, created_at)
message_recipients (message_id, to_id → users, read_at NULL)   -- one message, several recipients
push_subs    (id, user_id, endpoint UNIQUE, p256dh, auth, created_at)
invitations  (id, code_hash UNIQUE, role, invited_by → users, expires_at, used_by → users NULL, used_at NULL, revoked_at NULL)
```

### Photos (added 2026-11-29)

Performers can attach a photo to a finished session. Instructors can attach one to a reaction or a message.

- **Storage:** in D1 for now (as built 2026-11-29: R2 isn't enabled on the account). Move to a private R2 bucket (10 GB free) if it grows.
- **Shrink on the phone before upload:** at most 1600 px on the long side, as JPEG at around 300 KB. That keeps storage and data use low on Mom and Dad's plans.
- **Strip EXIF before upload,** above all GPS. A photo taken at home otherwise carries the home address.
- **Never a public URL.** The Worker serves each photo only after checking that the viewer is the owner, the performer, or one of that performer's instructors.
- Only image types are accepted, with a size limit checked in the Worker as well as on the phone.

### Email from the app (later)

Cloudflare Email Service can send from the Worker (`env.EMAIL.send()`), but sending to any recipient needs the **Workers Paid plan ($5/month, 3,000 emails included)** and **our own domain on Cloudflare DNS**. The free plan only sends to addresses verified in advance, which doesn't work for invitations. Until then, invitations go through the inviter's own email app. Login needs no email: it uses passkeys.

### Gotchas to handle when building

- **Service worker:** cache the app files only, never `/api` responses, so a phone never shows another person's data after a re-login.
- **Web Push:** generate VAPID keys and store them as Worker secrets (`wrangler secret put`), never in the repo.

### Setup, in order

1. Cloudflare account, Zero Trust enabled on the free plan (pick a team name).
2. `npm create cloudflare` → a Worker with static assets; `wrangler d1 create` and add the binding.
3. Deploy to `workers.dev` (`npm run deploy`).
4. `npm run admin-invite -- "Navn"` for the first admin; invite the rest from the app.
