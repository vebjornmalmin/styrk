# Features and user flows

Draft, updated 2026-11-29. Built on [requirements.md](requirements.md). Features marked *(proposal)* weren't decided by us and are suggestions to accept or cut.

## The principle

**The point is motivation to keep training, not training that gets harder and harder.** Showing up every week is what counts and what gets celebrated. Nothing in the app pushes for more.

## The whole thing, in order

First the **admin** sends an instructor a sign-up link, and the **instructor** does the same for each participant. The link is valid for a set number of hours. The person opens it, types their email, gets a code by email, types in their name, and the app creates their user. Then they put the app on their home screen.

Then the **instructor** sets up the week's session: a handful of exercises and a suggested day, say Tuesday. In the beginning it is the same session every week. Later the instructor can vary it or add a second session a week.

The **performer** opens the app and sees this week's session and the suggested day, but they can do it any day that week, whenever it suits. They tick off the exercises as they go if they like, or just tap **Økt gjennomført** at the end. If the week is running out, they get a friendly reminder.

When the session is done, the week counts and the **streak** grows. The **instructor** is notified, can react to the session or write a short comment, and the performer gets a notification about it. At any time the instructor can also send a personal message as a notification, like «Husk hvorfor du gjør dette: …».

After a set number of weeks in a row (the instructor decides, 8 by default), the performer reaches a new **level**. It is a celebration of what they have achieved, not a key to harder exercises. The session stays the same unless the instructor chooses to change it.

An instructor can bring in a **co-instructor**, who then follows the same performers with the same rights: reacting, sending messages and changing the session.

The **admin** only steps in to add or remove people and change roles.

## Program structure (decided 2026-11-29)

```
Program            owned by an instructor, assigned to one or more performers
└─ Weekly session  1 a week to start, with a suggested weekday
   └─ Exercise     name, sets × reps, weight or "body weight", short how-to
```

- A week runs Monday to Sunday. Doing the session on any day counts for that week. The suggested day is a nudge, not a deadline.
- The same session repeats every week at the start. The instructor can edit it or add more sessions later.
- **Streak:** weeks in a row where the week's sessions were all done.
- **Level:** reached after N weeks in a row (N set per program by the instructor, default 8). A level is recognition. It never unlocks or demands anything, and it never goes back down *(proposal)*.

## Features

### Performer (MVP)

- **Log in** with an invitation link and an email code, and stay logged in for about a month.
- **Home:** this week's session, the suggested day, how long is left in the week, the streak, weeks to the next level, and the latest message from the instructor.
- **Check off** exercises as they go, if they want. Optionally note what they actually did (reps, weight).
- **Økt gjennomført:** one tap finishes the whole session.
- **Add a photo** to the session if they want (decided 2026-11-29).
- **Level celebration:** «Nivå 2!» plus what they have achieved, and the instructor's message.
- **Progress:** weeks trained, streak, level, the last weeks at a glance.
- **Notifications:** a weekly reminder, the instructor's reaction to a session, and personal messages.

### Instructor (MVP)

- **Invite** participants with a link.
- **Set up the weekly session:** exercises and a suggested day. Change it, or add a second session, whenever they like.
- **Set the level rule:** how many weeks in a row make a level.
- **Follow up:** who has done this week's session, each person's streak and level.
- **React or comment** on a finished session, optionally with a photo. The performer gets a notification.
- **Send a personal message** as a notification, to one performer or to several at once (e.g. both Mom and Dad), optionally with a photo.
- **Co-instructor** (decided 2026-11-29): invite another instructor to share the same performers. Both see the same overview and get the same notifications, and either can react, send messages and change the session.

### Admin (MVP)

- **Invite instructors**, remove people, change roles.

### Later

- Exercise library with pictures or short videos, reused across programs.
- Copy a program as a template for the next performer.
- Other kinds of training beyond strength.
- Log other things if the performer wants to, outside the program: a walk, a swim, how they felt (asked 2026-11-29, longer term).

## Notifications (MVP)

Web Push from the installed app, which costs nothing. The app asks for permission after the first login, with a line explaining why, never on the very first screen.

| When | To | Example |
|---|---|---|
| Session not done yet, e.g. Thursday and Sunday morning *(proposal)* | Performer | «Ukens økt venter på deg. Du har til søndag.» |
| Session done | Instructor and co-instructors | «Mamma har gjennomført ukens økt.» |
| Instructor reacts or comments | Performer | «Instruktøren din reagerte på økta: Sterkt!» |
| Personal message from the instructor | Performer | «Husk hvorfor du gjør dette: for å orke turene med barnebarna.» |
| New level reached | Performer and instructor | «Nivå 2! 8 uker på rad.» |

## User flows

### 1. Getting someone in (admin → instructor → performer)

Who can invite whom: the **admin** invites instructors and admins, and the **instructor** invites performers. Nobody can give someone a role higher than their own.

Invitation links (decided 2026-11-29):

1. The instructor taps **Invite participant**. The app makes a sign-up link with a one-time code (`…/invite/K7P2-9XQM`), valid for a set number of hours (48 by default, to be confirmed). The admin invites instructors the same way.
2. The instructor shares the link however they like. **Share** opens the phone's share sheet (`navigator.share`), with SMS (`sms:`) and email (`mailto:`) as fallbacks. It costs nothing and needs no email service. Automatic sending from the app is possible later, see [requirements.md](requirements.md#email-from-the-app-later).
3. The person opens the link, types their email and gets a login code from Access by email. That code proves the email is theirs.
4. The app checks the invitation is unused and not expired, asks for their name, creates the user with the role the invitation carries, and marks the invitation as used. The instructor sees "accepted".
5. An expired or used link shows "ask your instructor for a new link". The instructor can withdraw an invitation that hasn't been used yet.
6. First visit: a short welcome, "Legg til på hjemskjermen" with one-tap install on Android, then the notification permission.
7. With no session set up yet, they see a friendly waiting screen rather than an empty list.

### 2. Setting up the weekly session (instructor)

1. New program for a performer: title, suggested weekday, weeks per level (default 8).
2. Add the exercises: name, sets × reps, weight, a one-line how-to.
3. Assign it. The performer sees it as this week's session the next time they open the app.
4. Later: edit the session, or add a second one a week. Changes apply from the next week.

### 3. Doing this week's session (performer, the core loop)

```mermaid
flowchart LR
  A[Open app] --> B[This week's session]
  B --> C[Tick exercises, optional]
  C --> D[Økt gjennomført]
  B --> D
  D --> E[Week counted, streak +1]
  E -->|N weeks in a row| F[New level: celebration]
  E --> G[Instructor notified]
  G --> H[Reaction or comment]
  H --> I[Performer notified]
```

Checking off is per **exercise**, never per set, and optional (decided 2026-11-29: per set is too much). Tapping **Økt gjennomført** counts the whole session as done. Adjusting reps or weight is a small edit, never required.

### 4. Following up (instructor)

1. Overview: one row per performer, showing whether this week's session is done, the streak and the level.
2. A finished session shows up with a quick reaction button and a comment field.
3. **Send a message** opens a short text field. The performer gets it as a notification and sees it on their home screen.

### 5. New level (system)

1. Finishing the week's session checks whether the streak has reached the next level.
2. If it has: a full-screen celebration («Nivå 2!»), what they have achieved (8 weeks in a row, 8 sessions), and the instructor's message.
3. Nothing about the training changes. The next week looks like this one, unless the instructor changes it.

### 6. Adding a co-instructor (instructor)

1. **Inviter** → choose **Koinstruktør** instead of **Deltaker**, type the name, and share the link as usual.
2. When they accept, they become co-instructor on all of the inviting instructor's performers *(proposal: per performer selection can come later)*.
3. Each performer's page shows who follows them up: «Følges opp av deg og Kari».

### 7. One message to several (instructor)

1. **Send melding** → tap one, several or **Alle**.
2. Write the message or pick a suggestion, and optionally attach a photo.
3. Each recipient gets it as their own notification. Nobody sees who else got it.

## To decide together

1. A missed week: does the streak reset, or is there one free week *(proposal: one free week per level, so a cold doesn't wipe out two months)*?
2. Reminder days: Thursday and Sunday morning, or something else?
3. Weeks per level by default: 8?
4. Does the performer see all the instructor's comments as a list, or only the latest?

Settled 2026-11-29: the session is done any day of the week, check-off is per exercise, and levels are recognition only.
