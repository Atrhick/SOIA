# Conference and meeting planning: build spec

Status: Phase 1 in build (2026-12-09). Sources, all in this folder:
- `mockups/*.dc.html`: the 11 QA'd screens. They are the visual reference.
- `BRIEF.md` and `FIXES.md`: the product decisions. FIXES wins where the two differ.
- `research.md`: the research behind them.
- `qa-*.md`: the QA reports on the mock-ups.

The product decisions are settled. This spec only says how we build them.

## 0. Principles

- **Build on what exists.** A plan is a `Project`, so its tasks are ordinary `Task` rows. They show up in My tasks, in admin Tasks and in the timer, and they use the existing comments and "Waiting on someone".
  - Milestones are `ProjectMilestone` rows.
  - Channels are `CollaborationChannel` rows: one adults-only plan channel plus one channel per team (QA review, 2026-12-09).
  - Files are `SharedDocument` rows with `category = "plan:<planId>"`.
- **Additive schema only.** Production runs `prisma db push --accept-data-loss` at start-up, so we add new models and nullable or defaulted columns and never rename or drop anything.
- **Feature flag.** The new `FeatureConfig` row `EVENT_PLANNING` defaults to `isEnabled: false`, which hides the feature from everyone on live.
  - Turning it on shows it to admins.
  - Coaches and ambassadors see a plan only when they are on its teams (plan membership decides access, not the role toggles).
  - The local seed turns it on.
- **Safeguarding rules live in one pure module** (`src/lib/event-plans/safeguarding.ts`) with unit tests. Every loader and action calls it, and screens never decide access on their own.
- **Words and look** follow the mock-ups exactly:
  - status is always colour + shape + word;
  - buttons are 44px;
  - say "team", never "workstream";
  - use "My tasks", "Waiting on someone", "Team channel" and "Files";
  - American spelling.

## 1. Data model (Phase 1)

### New enums
- `PlanKind`: CONFERENCE, MEETING, BLANK
- `PlanTeamStatus`: ON_TRACK, AT_RISK, BEHIND

### New models

**`EventPlan`**, table `event_plans`
- `eventId` (@unique) and `projectId` (@unique). The project's `ownerType` is "ADMIN".
- `kind`
- `eventLeadId`: an adult.
- `safeguardingLeadId`: an adult, nullable until set.
- `channelId`: nullable.
- `checkInWeekday` (Int, default 2 = Tuesday), `checkInTime` (String "18:00"), `checkInLink` (String?).
- `createdById`, `archivedAt`, timestamps.
- `templateId?`: the saved template it was made from (Phase 3).

**`PlanTeam`**, table `plan_teams`
- `planId`, `name`, `owns` (Text?), `doesntOwn` (Text?), `leadId`, `sortOrder`.
- `adultsOnly` (Boolean, default false). This is set for teams that hold contacts or money.
- `status` (PlanTeamStatus?): null until a lead first sets it.
- `statusNote` (Text?), `statusSetAt?`, `statusSetById?`.

**`PlanTeamMember`**, table `plan_team_members`
- `teamId`, `userId`, @@unique([teamId, userId]). The lead is also a member row.
- Under-18 fields, used only when the member is a minor:
  - `supervisorId?`: an adult named for the day;
  - `consentOnFile` (Boolean, default false), `consentRecordedAt?`, `consentRecordedById?`;
  - `dayRole?` (Text): e.g. "Youth showcase, with Chris Moore".

**`PlanStatusUpdate`**, table `plan_status_updates`: the history of the weekly check-in.
- `teamId`, `checkInOn` (Date key "yyyy-mm-dd").
- `status`, `suggested`.
- `done` (Text?), `next` (Text?), `needsHelp` (Text?).
- `setById`, `createdAt`.
- @@unique([teamId, checkInOn]).

**`PlanDecision`**, table `plan_decisions`
- `planId`, `teamId?`.
- `decision` (Text), `decidedById`, `decidedOn` (Date).
- `createdById`, `createdAt`.

**`PlanCheckIn`**, table `plan_check_ins`
- `planId`, `heldOn` (Date key).
- `notes` (Text?), `channelPostId?`, `postedAt?`, `createdById`.
- @@unique([planId, heldOn]).

### New columns on existing models (all nullable)
- **`Task`:**
  - `planTeamId String?` → PlanTeam, SetNull;
  - `dueOffsetDays Int?`: days relative to the event day (−84 = 12 weeks before; 0 = the day);
  - `waitingOnTaskId String?`: the blocking task (shown as a handoff);
  - `waitingOnUserId String?`: the person being waited on.

  The existing `waitingOn` note and `waitingSince` stay the source of "is waiting". The two new ids add the structure.
- **`ProjectMilestone`:**
  - `dueOffsetDays Int?`;
  - `planTeamId String?`;
  - `fixedKind String?`: one of `RUN_OF_SHOW_LOCK` (−2), `FINAL_BRIEFING` (−1), `EVENT_DAY` (0) or `DEBRIEF` (+2). Fixed milestones can't be deleted.

### Relative dates (`src/lib/event-plans/dates.ts`, pure)
- `dueFromOffset(eventDayKey, offset)` gives a day key (midnight UTC, as tasks use).
- `offsetLabel(offset)`:
  - "12 weeks before" when divisible by 7;
  - "3 days before";
  - "The day before";
  - "Event day";
  - "2 days after".
- `moveEventDate(old, new)`: every open plan task and milestone that has `dueOffsetDays` gets a new `dueDate`. Done tasks and completed milestones keep their dates.
  - The move returns, per owner, the list of what moved, and each owner gets one notice.
  - It runs inside `updateEvent` when `startDate` changes on an event that has a plan.
- `phaseOf(offset)`, matching the timeline buckets:
  - 4+ months before (≤ −120);
  - 1–4 months before;
  - Last month (−30 to −8);
  - Final week (−7 to −2);
  - Day before;
  - Event day;
  - After.
- `daysToGo(eventDayKey, todayKey)`.

### Status suggestion (`src/lib/event-plans/status.ts`, pure)
- `suggestStatus({ overdueTasks, overdueMilestones })`:
  - BEHIND if a team milestone is overdue;
  - else AT_RISK if a team task is overdue;
  - else ON_TRACK.
- `STATUS_META` gives the word, the shape and the colours, as listed below. These are the only styles used anywhere.

| Status | Word | Shape | Text colour | Background |
|---|---|---|---|---|
| On track | On track | ● | #15803D | #F0FDF4 |
| At risk | At risk | ◆ | #B45309 | #FFFBEB |
| Behind | Behind | ▲ | #B91C1C | #FEF2F2 |
| Done | Done | n/a | #4B5563 | #F3F4F6 |

- **Check-in agenda builder** `buildAgenda(plan)` returns three lists:
  - overdue tasks;
  - waiting items, the longest first;
  - decisions needed, which are team updates whose "needs help" isn't empty.
- **Next check-in date:** `nextCheckIn(weekday, time, todayKey)`.
- **Update deadline:** the day before, at 9 pm.

### Templates (`src/lib/event-plans/templates.ts`, data)
- **CONFERENCE:** the 7 teams from BRIEF, each with its owns and doesn't-own text and `adultsOnly` set for Sponsors, Budget and Venue. It also has the 14 milestones as offsets and the task lists with offsets.
  - The template doesn't have to reach the mock-up's 112 tasks: about 60–110 real tasks is fine.
  - The counts in PlanSetup come from the template data, not hard-coded numbers.
- **MEETING:** 1 team ("Meeting") and about 10 tasks (agenda, room, invitations, notes), with the milestones "Agenda sent", "Event day" and "Notes shared".
- **BLANK:** no teams, plus the fixed milestones Event day and Debrief.

## 2. Permissions

Who counts as a viewer of a plan:
- **Admin** (ADMIN, or an extra role ADMIN): sees and edits everything.
- **Event lead:** everything except creating or deleting the plan.
- **Safeguarding lead:** everything, plus the under-18 consent and supervisor fields.
- **Team lead:** sees the whole plan and edits their own team: tasks, members, status, team decisions, and assigning tasks to their members.
- **Adult member:** sees the whole plan, edits their own tasks, posts in the channel, uses Files, and logs decisions only as a lead.
- **Under-18 member** (via `isMinor` on their Ambassador record):
  - sees only their own tasks, their team lead's name, their supervisor and the team channel;
  - can't see the overview, the other teams, people, contact details, budget or Files lists, or any email or phone anywhere;
  - their routes redirect to their own "My event" phone page.
- **Not on the plan:** a 404.

Enforced rules (each one has a unit test in `safeguarding.test.ts`):
1. Leads, the event lead and the safeguarding lead must be adults. Minors can't be added to `adultsOnly` teams.
2. A minor can be added to a team only once their adult supervisor is set. The safeguarding lead must be set before any minor joins.
3. Channel membership is synced from the plan (QA review 2026-12-09):
   - The **plan channel** is ADULTS ONLY: adult members, the event lead and the safeguarding lead. Check-in notes and decisions post here.
   - Each **team channel** holds that team's members, its lead and the safeguarding lead.
   - A team channel with any minor always contains the safeguarding lead and at least 2 adults; otherwise adding the minor fails with a plain message.
   - Every plan and team channel is `isPrivate`, and nobody joins or leaves one by hand.
   - A minor can read only their own team's channel. A test proves they can't read the plan channel or another team's channel.
4. No one-to-one adult–youth path is created. The plan never creates DMs, and the existing minor-DM rule still applies everywhere else.
5. Anything a minor gets back from the server is put through `forMinorViewer()`, which strips email, phone and contact fields at the data layer, not in the UI.
6. Under-18s never own a contact (Phase 2) and never appear as a budget approver.

## 3. Routes and screens

The pages are shared components in `src/components/event-plans/`. They use thin role pages (the KB pattern) so that each role keeps its own sidebar.

| Screen (mock-up) | Admin route | Coach / ambassador route |
|---|---|---|
| Plan set-up (`PlanSetup`) | `/admin/events/[eventId]/plan/new` | n/a |
| Plan list | `/admin/plans` | `/coach/plans`, `/ambassador/plans` |
| Overview (`Main`) | `/admin/plans/[planId]` | `/coach/plans/[planId]`, `/ambassador/plans/[planId]` |
| Check-in + channel (`CheckIn`) | `.../[planId]/check-in` | same |
| Teams & tasks (`Workstream`) | `.../[planId]/teams?team=` | same |
| Timeline (`Timeline`) | `.../[planId]/timeline` | same |
| Under-18 phone (`PhoneMember`) | n/a | `/ambassador/plans/[planId]` when the viewer is a minor |

- The Phase 2 and 3 tabs (People, Run of show, Budget, Debrief) appear only when built. Until then they are left out of the tab bar.
- "Team channel" opens the existing channel page.
- "Files" opens the existing Files page, filtered to the plan's category.
- "Add task" opens the existing task form with the plan, team and offset fields.
- **Entry points:**
  - On `/admin/events`, each event row gets "Plan this event", or "Open plan" if it already has one. This only shows when the flag is on.
  - The sidebar gets "Event plans" under Events for admins, and for any coach or ambassador who is on a plan. This is flag-gated.
- **Loaders** live in `src/lib/event-plans/server.ts`: `getPlanForViewer(planId, viewer)` returns a role-shaped DTO, and a minor gets the minor DTO only.

## 4. Server actions (`src/lib/actions/event-plans.ts`)

Each action uses Zod, `auth()`, the flag check, a `safeguarding.ts` check and `revalidatePath`. Impersonating admins are blocked from deletes.

- **Plan:**
  - `createPlanFromEvent({ eventId, kind, eventLeadId, safeguardingLeadId?, teams: [{ key, include, leadId }] })` creates the Project, plan, teams, lead member rows, tasks (assigned to the team lead, with offsets), milestones, the channel and the Files category, all in one transaction.
  - `updatePlan`, `archivePlan`.
- **Teams:**
  - `addTeam`, `updateTeam` (name, owns, lead);
  - `addTeamMember` (with supervisor and consent for a minor), `removeTeamMember`;
  - `setMinorDayDetails`.
- **Status:** `setTeamStatus({ teamId, status, done, next, needsHelp })` upserts this week's `PlanStatusUpdate` and stores the suggestion alongside it.
- **Tasks:**
  - `addPlanTask({ teamId, title, assigneeId, dueOffsetDays, description? })`;
  - `updatePlanTask` (offset, owner);
  - `setTaskBlocker({ taskId, waitingOnTaskId?, waitingOnUserId?, note })`.
  - Status, comments and waiting changes reuse `src/lib/actions/tasks.ts`.
- **Milestones:** `addMilestone`, `updateMilestone`, `completeMilestone`.
- **Decisions:** `logDecision({ planId, teamId?, decision, decidedById, decidedOn })`.
- **Check-in:** `saveCheckInNotes({ planId, heldOn, notes, post: boolean })`. Posting puts a channel post containing the notes and that check-in's decisions.
- **Event date:** `updateEvent` in `actions/events.ts` calls `movePlanDates` when the date changes.

## 5. Notifications

All are in-app via the existing notification rows, plus push where the user has it.
- **Assigned a plan task:** the existing `notifyAssigned`.
- **A blocker is done:** when a task moves to done, every open task with `waitingOnTaskId` = that task notifies its assignee: "Share the floor plan is done. You can carry on with Book the AV supplier." This is hooked into the task status change in `tasks.ts`.
- **Added to a team:** "You're on the Venue & logistics team for Leadership Summit 2027."
- **Event date moved:** one notice per owner, listing the tasks that moved.
- **Check-in reminder:** on Monday morning, leads who haven't updated get a notice. This is Phase 1b and needs the cron that is already planned (tasks step 4).
- **Check-in notes posted:** the channel's existing post notifications.

## 6. Reuse map

| Need | Reuse |
|---|---|
| Tasks, owner, status, comments, history | `Task`, `TaskComment`, `src/lib/actions/tasks.ts`, `src/lib/tasks/core.ts` |
| Waiting on someone | `Task.waitingOn`/`waitingSince`, plus the new ids |
| Milestones | `ProjectMilestone` |
| Team channel | `CollaborationChannel` + `ChannelMember`; the minor rules in `src/lib/messaging/*` |
| Files | `SharedDocument` (`category = plan:<id>`) + `uploadDocument` |
| Event, RSVPs | `Event`, `EventRSVP` (coach-only today, see open questions) |
| Flag | `FeatureConfig` / `isFeatureEnabled` |
| Minor test | `isMinor` in `src/lib/messaging/guardians.ts` |
| Names | `src/lib/messaging/display-name.ts` (no emails shown to the wrong people) |

## 7. Phases

- **Phase 1:**
  - everything above: plan from event, teams, leads and members, relative tasks and milestones, Overview, Check-in, Teams & tasks, Timeline, decisions, waiting-on notices, the channel, Files, safeguarding, the minor phone view;
  - the move-date behavior;
  - a seed script, `scripts/seed-event-plan-sample.ts`, which builds Leadership Summit 2027 locally with Mia (minor) on Marketing.
- **Phase 2:** People and contacts (`PlanContact`: kind, org, person, email, phone, adult owner, missing-info checklist, next step), Budget (`PlanBudgetLine`: planned, committed and spent in cents, contingency, income; `PlanSpendRequest` for over-line approval by the Budget lead), and Run of show (`RunOfShowItem` with times, owner, room and notes; "what if" rows with a decider; version and lock at −2 days; print per role).
- **Phase 3:** Event-day check-in on the phone (search, live count, offline queue in IndexedDB that syncs when back online), Debrief, and Save as template (`PlanTemplate` JSON: teams, tasks with offsets, milestones, the run-of-show structure; no names, contacts or money).

## 8. Tests

- **Unit (vitest):**
  - `dates.test.ts`: offsets, labels, phases, the move-date diff;
  - `status.test.ts`: suggestions, the agenda, the next check-in;
  - `safeguarding.test.ts`: every rule in section 2;
  - `templates.test.ts`: counts and that offsets are sorted;
  - the blocker-done notice recipients.
- **Gate:** `tsc` and `next lint` are clean.
- **Browser:** a local QA pass on localhost:3020 with admin, coach lead, adult ambassador member, Mia (minor) and the parent account. It includes the axe contrast script on the new pages.

## 9. Owner answers (via QA, 2026-12-09)

1. **Event-day guest list = public sign-up (Phase 3).** Each event gets a public sign-up page, built on the program-page and Get Involved patterns.
   - An under-18 guest gives a parent's name, email and consent. The parent gets a confirm-consent email, and consent counts only once confirmed.
   - Admins can also add guests by hand or upload a spreadsheet. Uploaded under-18s show "consent missing" until confirmed.
   - A guest without confirmed consent can't be checked in.
   - Guest contact details follow the same safeguarding rules: never shown to under-18s, and shown to staff only where needed.
2. Plan creation stays admins only, with no setting.
3. Phase 1 ships without the Monday reminder. It comes with the scheduled job.

## 10. Original open questions

1. **Event-day check-in "from the RSVPs":** today `EventRSVP` is coach-only, with no guest records. Phase 3 needs guest rows (name, under 18, consent, checked-in). Should these come from a new public sign-up for the event, or from an import?
2. **Who can create a plan:** this spec says admins only. Should event leads who aren't admins be able to?
3. **Which plan runs the Monday reminder:** the check-in reminder needs the scheduled job from tasks step 4. Until that exists, leads see the deadline on the page but get no reminder.

---

# Phase 3: guest sign-up, event-day check-in, debrief, save as template

Status: spec written 2026-12-09, not built. The build split is in `BUILD-PHASE3.md`. Sections 0 to 8 still apply, and so does Phase 2. Where this part differs from section 7's one-line Phase 3 summary, this part wins.

Mock-ups: `PhoneDay.dc.html` (the event-day phone and check-in desk), `Debrief.dc.html` (the debrief, lessons and the "Save as template" panel), the run-of-show "Check-in" card in `RunOfShow.dc.html`, the guest numbers in `Budget.dc.html` ("Adults pay $25 · under-18 places are free · 41 of 150 registered") and `Main.dc.html` ("Registered 41 of 150 places"), the guest line in the People safeguarding banner (`People.dc.html`), and "From a saved template" in `PlanSetup.dc.html`. The guest sign-up page, the parent consent page and the Guests tab have no mock-up. They follow the existing public pages (`/join`, `/consent/[token]`) and the Phase 2 tab look.

**Words.** The weekly team meeting tab is already called "Check-in". To keep the two apart:
- the event-day screen is the **"Check-in desk"** (route `/desk/...`);
- the people coming to the event are **"guests"**, never "attendees" or "RSVPs";
- "places" is capacity ("150 places"), never "seats" or "tickets";
- an under-18 guest's parent or legal guardian is "parent" in short text and "parent or guardian" on forms.

## P3-1. Scope (owner decisions, fixed)

1. **Guest list = public sign-up.**
   - Every event with a plan can have a public sign-up page. It is off until the event lead or an admin opens it.
   - An under-18 guest gives a parent's name and email. The parent gets a confirm-consent email, and consent counts only once the parent confirms through that link. The link expires after 14 days.
   - Admins, the event lead and the Registration team can add guests by hand or upload a CSV. Uploaded under-18s show "Consent missing ▲" until a parent confirms.
   - A guest without confirmed consent can't be checked in.
   - The event has a set number of places. When it is full, new sign-ups go on a waiting list. "N of M registered" shows on Budget (income), Overview, Run of show and People.
   - Under-18 team members never see guest details.
2. **The Check-in desk works offline** on a phone or tablet. It downloads the day's list, checks guests in without a network, queues the check-ins, syncs them later and handles two desks checking in the same guest. It refuses an under-18 who has no confirmed consent and shows who to call. The run-of-show "Check-in" card left over from Phase 2 is built in this phase.
3. **Debrief** (milestone at +2 days):
   - each team fills in a structured form;
   - a plan-level summary shows goals against results, registered against attended, and budget planned against actual;
   - lessons from the debrief become plan tasks, logged decisions, or notes for the template.
4. **Save as template** (admins only): a finished plan becomes a saved template, and set-up's template picker offers it under "Saved". It holds:
   - teams, tasks with offsets and milestones;
   - the run-of-show outline and the "If something goes wrong" entries;
   - the budget line names, with no amounts unless the admin ticks "Keep planned amounts".

## P3-2. Data model (additive only)

Production runs `prisma db push --accept-data-loss` at start-up. Everything below is a new model, a new enum, or a nullable or defaulted column. Nothing is renamed or dropped.

### New enums
- `GuestStatus`: REGISTERED, WAITLISTED, CANCELLED.
- `GuestConsent`: NOT_NEEDED (adult), PENDING (email sent, waiting), MISSING (under-18 with no parent email, e.g. from an upload), CONFIRMED, DECLINED, EXPIRED.
- `GuestSource`: SIGNUP, ADDED, UPLOAD, WALK_UP.
- `GuestDeskEventKind`: CHECK_IN, UNDO_CHECK_IN, CHECK_OUT, WALK_UP.
- `GuestDeskOutcome`: APPLIED, ALREADY, REFUSED_CONSENT, REFUSED_STATUS, NOT_FOUND, UNDO_STALE.
- `DebriefLessonKind`: TASK_NOTE, NEW_TASK, DECISION.

### New columns on `EventPlan` (all nullable or defaulted)
- `guestCapacity Int?`: the number of places. Null means no limit and no waiting list.
- `signupOpen Boolean @default(false)`.
- `signupSlug String? @unique`: the public link `/event/<slug>`. It is made from the event name the first time sign-up opens.
- `signupClosesOn String?`: a yyyy-mm-dd day. Sign-up closes at the end of that day in the plan's time zone. Null means it closes when the event starts.
- `signupIntro String? @db.Text`: public text, written for guests. The event's own `description` is never shown on the public page, because it may hold internal notes.
- `guestPriceNote String?`: e.g. "Adults $25, paid at the door · under-18 places are free". Display text only; Phase 3 takes no payment.
- `minorsWelcome Boolean @default(true)`.
- `deskPurgeAfterDays Int @default(1)`: how many days after the event day the desk devices wipe their copy of the guest list.

### New column on `PlanTeam`
- `handlesGuests Boolean @default(false)`: this team runs sign-ups and check-in. The CONFERENCE template sets it on Registration, and MEETING on its only team. `isGuestTeam(team)` = `handlesGuests || /registration/i.test(name)`, so existing plans work without a backfill. Like `isBudgetTeam` and `isVenueTeam`, it is a fallback only.

### `EventGuest`, table `event_guests`
- `id`, `planId` → EventPlan (Cascade), `@@index([planId, status])`.
- `firstName`, `lastName` (each up to 60 characters).
- `isMinor Boolean`: from the "Are you 18 or older?" question, or the upload's "Under 18" column.
- `email String?`, `phone String?`: adults only. An under-18 guest's own email and phone are never collected; all contact goes through the parent.
- `needs String? @db.Text`: access or dietary needs (up to 300 characters). Shown only at FULL access, and put through `stripContactText` everywhere else.
- `status GuestStatus @default(REGISTERED)`, `waitlistedAt DateTime?`, `promotedAt DateTime?`, `cancelledAt DateTime?`, `cancelledReason String?` ("Guest cancelled", "Consent expired", "Removed by staff").
- `source GuestSource`, `addedById String?` (null for public sign-ups), `importBatchId String?`.
- `bookedById String?`: the adult guest who signed this under-18 up as "someone coming with me". Their own email confirmed the consent (see P3-4).
- Parent fields, under-18 guests only:
  - `parentName String?`, `parentEmail String?`, `parentPhone String?`, `parentRelationship String?` ("Parent" | "Legal guardian");
  - `consent GuestConsent`;
  - `consentTokenHash String? @unique`: SHA-256 of the token. The raw token lives only in the email;
  - `consentRequestedAt DateTime?`, `consentRemindedAt DateTime?`, `consentRequestCount Int @default(0)`;
  - `consentConfirmedAt DateTime?`, `consentSignature String?`;
  - `pickupName String?`, `pickupPhone String?`: the adult who collects the child at sign-out, given on the consent page;
  - `photoConsent Boolean?`: "May we take photos of [child] at the event?" Null = not asked.
- `manageTokenHash String? @unique`: SHA-256 of the guest's own "my place" link token (view, cancel). For an under-18 the link goes to the parent.
- `dedupeKey String?`: an adult is `lower(email)`; an under-18 is `lower(parentEmail)|lower(firstName)|lower(lastName)`. `@@unique([planId, dedupeKey])` (Postgres allows several nulls, so uploads with no email still load).
- Check-in state, kept up to date from `GuestDeskEvent`:
  - `checkedInAt DateTime?`, `checkedInById String?`, `checkedInOpId String?` (the desk event that did it);
  - `checkedOutAt DateTime?`, `checkedOutById String?`.
- `changeSeq Int @default(0)`, plus a plan-wide sequence (below), so desks can ask for "changes since".
- `createdAt`, `updatedAt`, `@@index([planId, changeSeq])`.

### `GuestDeskEvent`, table `guest_desk_events`
The append-only log of every desk action, applied or not, so two desks can be reconciled and QA can see what happened.
- `id`, `planId`, `guestId` (Cascade), `kind GuestDeskEventKind`.
- `clientOpId String @unique`: made by the device. A retried sync is a no-op.
- `deviceId String`, `byId String`.
- `happenedAt DateTime`: the device clock, shown to people but never used for ordering. `receivedAt DateTime @default(now())`.
- `outcome GuestDeskOutcome`, `undoOfOpId String?`, `note String?`.
- `@@index([planId, receivedAt])`.

### `GuestImportBatch`, table `guest_import_batches`
- `id`, `planId`, `fileName`, `rows Int`, `added Int`, `skipped Int`, `createdById`, `createdAt`.
- The uploaded file itself is not kept.

### Plan-wide change counter
`EventPlan.guestSeq Int @default(0)`. Every guest write runs `UPDATE event_plans SET "guestSeq" = "guestSeq" + 1 ... RETURNING` in the same transaction and stamps the guest's `changeSeq`. A desk's cursor is the last `guestSeq` it saw.

### Debrief
**`PlanDebrief`**, table `plan_debriefs`, one per plan:
- `planId @unique`;
- `heldOn String?` (yyyy-mm-dd), `heldAt String?` ("18:00");
- `facilitatorId String?`: an adult on the plan. The mock-up's advice is "not the event lead", which is a hint, not a rule;
- `goals Json`: `DebriefGoalRow[]`, checked with Zod. New debriefs start with the four automatic rows (Registered, Attended, Under-18 attendance, Budget balance) plus up to 8 rows people add;
- `summary String? @db.Text`;
- `askedAt DateTime?`: when the team forms were sent;
- `snapshot Json?`: the numbers frozen when the event lead presses "Close the debrief" (registered, attended, under-18s attended, the budget totals). Until then the numbers are live;
- `closedAt DateTime?`, `closedById String?`, timestamps.

**`PlanTeamDebrief`**, table `plan_team_debriefs`, one answer per person per team:
- `planId`, `teamId` (Cascade), `userId` (an adult on that team); `@@unique([teamId, userId])`;
- `wentWell`, `toChange`, `toKeep`: Text?, up to 1,500 characters each;
- `numbersNote String? @db.Text`: optional, e.g. "We printed 160 badges; 128 used";
- `submittedAt DateTime?`: null = draft;
- `lastReminderAt DateTime?`;
- the lead's row counts as the team's answer ("in"); other adult members' rows show under it as "Also from the team".

**`PlanLesson`**, table `plan_lessons`:
- `planId`, `teamId String?`, `text` (up to 300 characters), `kind DebriefLessonKind`;
- `taskTitle String?` (TASK_NOTE: the task the note belongs to), `offsetDays Int?` (NEW_TASK);
- `includeInTemplate Boolean @default(true)`;
- `taskId String?` (the plan task made from it, if any), `decisionId String?` (the logged decision, if any);
- `createdById`, `sortOrder`, timestamps.

### Saved templates
**`PlanSavedTemplate`**, table `plan_saved_templates`:
- `id`, `name` (unique among templates that aren't archived; checked in code), `kind PlanKind`;
- `fromPlanId String?` (SetNull if the plan goes), `fromEventName String`, `fromEventDay String`;
- `data Json`: `SavedTemplateData`, versioned `v: 1` and checked with Zod on read and write;
- `teamCount`, `taskCount`, `milestoneCount` (Int), for the picker;
- `report Json?`: goals against results and the lessons, with names removed;
- `createdById`, `archivedAt DateTime?`, timestamps.

`EventPlan.templateId` (already in the schema) is set to the saved template's id when a plan is made from one.

## P3-3. Who sees and does what

### Guest access levels (pure, `guestAccessFor` in `src/lib/event-plans/guests.ts`, tested)

| Viewer | Access | Sees |
|---|---|---|
| Under-18 (role MINOR), whatever team they are on | NONE | Nothing: no Guests tab, no desk, no counts that name anyone. Their phone view is unchanged. |
| Admin, event lead, safeguarding lead | FULL | Every guest: names, adult email and phone, parent name, email and phone, pickup adult, needs, consent, check-in history. |
| Lead of a guest team (`isGuestTeam`) | FULL | Same as above. |
| Adult member of a guest team | DESK | Names, under-18 yes/no, consent state, pickup adult's name, photo consent, needs (stripped), status, check-in. No emails. Parent phone **only on the Check-in desk, only for under-18s** (for sign-out and consent problems). |
| Any other adult on the plan | COUNTS | Counts only: registered, places, waiting list, under-18s, consent confirmed or missing, checked in. No names. |
| Not on the plan | none | 404. |

- Email and phone are removed in the loader, never in the UI. `guestForViewer(row, access)` returns `GuestRowDTO` with `email`, `phone`, `parentEmail` and `parentPhone` set to null below FULL, and `needs` put through `stripContactText` below FULL.
- The rule mirrors `canSeeContactDetails` for plan contacts: by role, never to under-18s.

### Actions and who may call them

| Action | Allowed |
|---|---|
| Open or close sign-up; set places, closing day, intro, price note, under-18s welcome | Admin, event lead |
| Add a guest by hand; edit a guest; resend a consent email; cancel a guest | FULL, or DESK (adult guest-team members) |
| Upload a CSV | Admin, event lead, guest-team lead |
| Erase a guest's details (hard delete) | Admin, event lead |
| Use the Check-in desk (download, check in, undo, sign out, add walk-ups) | FULL or DESK, never a minor, never while viewing as someone else |
| Undo another desk's check-in | FULL only (DESK undoes only its own device's check-ins) |
| Fill in a team debrief | Adult members and the lead of that team; the event lead and admins for any team |
| Plan debrief (goals, summary, facilitator, ask teams, remind, close) | Admin, event lead, the facilitator (all except Close) |
| Add a lesson; make a task or decision from it | Admin, event lead, facilitator, team leads (for their own team) |
| Save as template, rename or archive a saved template | Admins only |
| Pick a saved template at set-up | Admins only (set-up already is) |

Every staff action follows the Phase 2 server rules:
- the flag, the viewer and plan access are checked;
- minors and view-as are refused for writes;
- input is checked with Zod;
- each change writes an audit row (entity types `EventGuest`, `PlanDebrief`, `PlanLesson` and `PlanSavedTemplate`; actions `GUEST_*`, `DEBRIEF_*`, `TEMPLATE_*`);
- `revalidatePath` runs after each change.

## P3-4. Guest sign-up and consent (public)

### Routes, all in `src/app/(public)/`, with no session
| Route | What |
|---|---|
| `/event/[slug]` | The sign-up page. 404 when the flag is off, the plan is archived or the slug is unknown. When sign-up is closed or the event has passed, it shows "Sign-up for this event is closed" with no form. |
| `/event-consent/[token]` | The parent confirms or declines consent. |
| `/event-place/[token]` | "My place": status, date and place, Cancel my place. For an under-18, a parent's view: resend consent, change the pickup adult. |

- `robots: { index: false }` on the consent and place pages; the sign-up page may be indexed.
- Public pages show the existing `BackToAppBar` to signed-in people (it is already in the public layout).
- None of these routes goes in the middleware matcher.

### Sign-up page, top to bottom
1. Event name, date and time in the plan zone ("Sat 24 Apr 2027 · 8:30 am CT"), place, and `signupIntro`. When fewer than 20 places are left: "12 places left". When full: "This event is full. Join the waiting list and we'll email you if a place opens."
2. "Are you 18 or older?" Yes / No, asked first, as in Get Involved.
3. **Adults:**
   - first name, last name, email (with the `email-typo.ts` suggestion), phone (optional, with country code via `PhoneInput`), and "Anything we should know? (access, dietary)", optional;
   - "Bringing someone under 18?" adds up to 5 people (first name, last name). For them the adult ticks "I'm their parent or legal guardian" (then consent is confirmed through the adult's own confirm email, see below) or gives that child's parent's name and email.
4. **Under-18s signing up themselves:**
   - first name, last name, parent's name, parent's email, parent's phone (optional; "so we can reach them on the day"), and a tick: "My parent or guardian knows I'm signing up";
   - no email or phone of their own.
5. The price note, if set. Then the button: "Sign up" (or "Join the waiting list").
6. Fine print: "We use these details only for this event. Under-18s need a parent's OK before their place is confirmed." It links to `/privacy`.

**After submit:**
- An adult sees "You're signed up" (or "You're on the waiting list"), and the confirmation email goes out.
- An under-18 sees "Nearly there. We've emailed [parent first name] to confirm. Your place is held for 14 days."
- An adult who brought their own children gets ONE email to their own address with "Confirm for [names]". Clicking it is the consent, and that adult is the parent; the consent page still asks for the pickup adult and photo consent.

**Spam and abuse guard** (same as `/join`; no captcha):
- a hidden `website` honeypot field: filled = fake success and nothing saved;
- `rateLimited('ev-signup:'+ip, 8, 10 min)`;
- `rateLimited('ev-signup-to:'+email, 3, 1 h)` for each address the form would email (adult email, parent email);
- `rateLimited('ev-consent:'+ip, 20, 10 min)` and `('ev-place:'+ip, 20, 10 min)`;
- the same email signing up again never reveals anything new: the page shows the normal "check your email" result, and the email says "You're already signed up" with the place link.

**Places and waiting list** (`placeFor` in `guests.ts`, pure; the write in `guests-server.ts`):
- The sign-up transaction takes `pg_advisory_xact_lock(hashtext('event-guests:'+planId))`, counts REGISTERED guests and saves REGISTERED or WAITLISTED. Two last-place sign-ups can't both win.
- REGISTERED includes under-18s whose consent is PENDING, so they hold their place for the 14 days.
- When a place frees (cancel, consent declined or expired, staff removal, capacity raised), `promoteWaitlist(tx, planId)` moves the earliest WAITLISTED guests to REGISTERED and emails them. It is automatic.
- Staff "Add guest" can go over the limit only with a tick: "Add even though the event is full".

### Consent
- **Token:** `newToken()` (32 random bytes, hex), stored as SHA-256 in `consentTokenHash`. Valid 14 days from `consentRequestedAt` (`LINK_VALID_DAYS`). "Resend" issues a new token, and the old link dies.
- **Page `/event-consent/[token]`:**
  - shows the event, the child's first name, and how the day works: "Every under-18 has adults from our team with them all day. At the end, we hand [child] only to the adult you name below.";
  - fields: the adult who will collect them (name, phone; with an "I will" shortcut), photo consent (Yes / No), anything we should know (optional), relationship (Parent / Legal guardian), typed full-name signature, and the tick "I am [child]'s parent or legal guardian and I agree to them coming";
  - buttons: "Confirm" / "No, remove [child]'s details". The second deletes the guest row (as `declineParentConsent` does), frees the place and promotes the waiting list.
- **Write:** a guarded `updateMany where { id, consentTokenHash, consent: 'PENDING' }` sets CONFIRMED, `consentConfirmedAt` and `consentSignature` and clears `consentTokenHash`. A second click shows "Already confirmed". An expired link shows "This link has expired. Ask the event team to send a new one", and the event team's reply-to address is shown.
- **Expiry:** the job (below) sets EXPIRED and CANCELLED (reason "Consent expired") 14 days after the last request, emails the parent once, and promotes the waiting list.
- **Uploads and hand-adds:** an under-18 added with a parent email gets PENDING and an email only when staff tick "Send consent requests now" (on by default for hand-adds, off for uploads, so staff can check the list first). With no parent email the guest is MISSING. "Consent missing ▲" shows until it is confirmed.
- **No staff override in Phase 3:** nobody can mark consent confirmed by hand (see open question Q1).
- **Suppression:** if `EmailSuppression` holds the parent's address, nothing is sent. The guest shows "We can't email this parent ▲ Call them", and the Guests tab offers "Copy consent link" to FULL viewers only, to read out or text to the parent.

### Emails
All use `layout(body, cta, after, { audience: 'prospect' })` and `esc()` from `src/lib/get-involved/emails.ts`, `sendEmail` from `src/lib/email.ts`, and `primeEmailFooter()` before sending in a request path. These are transactional, so no prospect stop links (no `prospectId`). The templates go in `src/lib/event-plans/guest-emails.ts`, with every user value through `esc()`. Dates are in the plan zone with the zone label.

| # | To | Subject | Body (plain words; final copy checked by the copy reviewer) |
|---|---|---|---|
| G1 | Adult guest | You're signed up for {Event} | "Hi {First}, you're signed up for {Event} on {Sat 24 Apr 2027}, {8:30 am CT}, at {Place}. {Price note.} If your plans change, please cancel so someone on the waiting list can come." Button: "See or cancel my place". |
| G2 | Adult guest | You're on the waiting list for {Event} | "The event is full right now. You're number {N} on the waiting list. If a place opens, we'll email you straight away, and the place is yours." Button: "See or cancel". |
| G3 | Parent | Please confirm {Child} can come to {Event} | "Hi {Parent}, {Child} signed up for {Event} on {date} at {place}. Because {Child} is under 18, we need your OK before their place is confirmed. It takes about a minute. This link works for 14 days. If you weren't expecting this, open the link and choose 'No, remove {Child}'s details', and we'll delete them." Button: "Confirm for {Child}". |
| G3b | Adult who signed up their own children | Please confirm your place and {names}' places | The same as G3, for several children; one link. |
| G4 | Parent | {Child}'s place at {Event} is confirmed | "Thank you. {Child}'s place is confirmed. At the end of the day we'll hand {Child} only to {Pickup}." Button: "See {Child}'s place". |
| G5 | Parent | Reminder: please confirm {Child}'s place | Sent on day 3 and day 10 if still PENDING. "{Child}'s place is held until {expiry day}." |
| G6 | Parent | {Child}'s place at {Event} has been released | Sent once, at expiry. "We didn't hear back, so we've released the place. If {Child} still wants to come, sign up again: {sign-up link}." |
| G7 | Waiting-list guest (or parent) | A place opened up at {Event} | "Good news: a place opened up and it's yours." For an under-18 it ends: "We still need your OK" plus the G3 button. |
| G8 | Guest (or parent) | Your place at {Event} is cancelled | Sent when staff remove someone. "If you think this is a mistake, reply to this email." |

- **Reply-to:** the event lead's email (not shown on the page).
- **No staff emails.** Staff get in-app notices only: the guest-team lead and the safeguarding lead get one notice per under-18 per day when their consent is declined or expires (race-safe; erased with that guest; QA N7, 2026-12-10) (`guest-notify.ts`).

### Scheduled job
`runGuestJobs(now)` in `src/lib/event-plans/guests-jobs.ts` sends G5 and G6 and expires consent. Every claim is a conditional `updateMany`, as `nudges.ts` does. It is called from the existing `/api/cron/discovery-reminders` route: one added line, the same `CRON_SECRET`, so no new production scheduler entry is needed. It does nothing when the flag is off.

### P3-4a. Wording: a child's place is held, not confirmed (QA addition, 2026-12-09)
- The sign-up success screen and the first email say plainly: "<First name>'s place is held until a parent or guardian confirms. We've emailed <parent email>. If it isn't confirmed by <weekday day month>, the place is released." The date is the link expiry (14 days, or the day before the event if sooner), in the plan's time zone.
- The same line shows on /event-place/[token] while consent is pending, and the reminder emails repeat the release date.

## P3-5. The Guests tab (staff)

Route `/{admin,coach,ambassador}/plans/[planId]/guests`, a thin page plus the shared `guests-page.tsx`. The tab shows for FULL, DESK and COUNTS viewers and never for minors.

- **Top card:** "41 of 150 registered · 3 on the waiting list · 29 under 18 · parent consent: 24 ✓ · 5 missing ▲". On the event day it adds "· 64 checked in".
  - Buttons (by access): "Open check-in desk" (FULL and DESK), "Add guest", "Upload a spreadsheet", "Sign-up settings" (admin and event lead), "Copy sign-up link" (when open).
- **Sign-up settings panel:**
  - fields: open/closed, places, closing day, intro text, price note, under-18s welcome;
  - a "Preview the page" link;
  - the link shown in full for copying.
- **List** (FULL and DESK):
  - search by name; filters: All, Adults, Under 18, Consent missing, Waiting list, Cancelled, Checked in;
  - columns: Name · Under 18 · Consent · Status · Signed up (day) · Checked in. On FULL: Email or Parent, and Phone;
  - below `md` it becomes stacked cards;
  - a row opens a side panel: details, "Resend consent email", "Copy consent link" (FULL only), "Cancel place", "Erase details" (admin and event lead), and the desk history (from `GuestDeskEvent`).
- **COUNTS viewers** see only the top card and "The Registration team looks after the guest list."
- **Add guest:**
  - a dialog with the same fields as the public form, plus source ADDED;
  - field errors show under each field (`aria-describedby`); focus goes to the first wrong field.
- **Upload a spreadsheet:**
  - a CSV of up to 2,000 rows and 1 MB, parsed in the browser for a preview and parsed again on the server;
  - columns are matched by header name, case-insensitive: `First name`, `Last name`, `Email`, `Phone`, `Under 18` (yes/no/true/false/1/0/Y/N), `Parent name`, `Parent email`, `Parent phone`, `Needs`. A sample file is downloadable;
  - the preview lists each row as OK, Duplicate (by `dedupeKey`: skipped) or Error (with the reason and the line number);
  - nothing is saved until "Add 37 guests";
  - the tick "Email parents of under-18s to confirm now" is off by default;
  - capacity: rows over the place limit go on the waiting list, and the preview says how many;
  - cells starting with `=`, `+`, `-` or `@` are stored as text and escaped again on any CSV export (`csvCell`).
- **Export CSV:** FULL only, with the same columns.

## P3-6. Counts on the other tabs

`guestCounts(planId)` in `guests-server.ts` returns `GuestCountsDTO` and is the only source:
- **Overview:** "Registered 41 of 150 places" (`registered.count`, `registered.capacity`). It replaces the current placeholder in `server.ts`.
- **Budget:**
  - the summary line becomes "One-day conference · 150 places · 41 of 150 registered · committed includes spent" (`BudgetSummary.capacity` and a new `registered`);
  - the income line for under-18 places shows "○ 29 registered" when an income line's name matches /under-18|under 18|youth/i;
  - the price note shows under the income heading.
- **People:** the safeguarding banner gets "Under-18 guests: 29 registered · parent consent: 24 ✓ · 5 missing ▲ · adults on duty: 12 (at least 1 for every 10 under-18s). A guest without consent can't be checked in."
- **Run of show:** the new **Check-in card** (as in the mock-up):
  - "Check-in" · "41 of 150 registered";
  - the under-18 line, as on People;
  - "Guest list comes from the event sign-up. The foyer desk opens at {time of the run-of-show row printed for CHECK_IN, else the earliest event-day row}. Works offline, with a live count on every phone.";
  - an "Open check-in" button for FULL and DESK viewers; others see the card without the button. The card is hidden for minors (they never see the run of show anyway).
- **Adults on duty** = the distinct adults on the plan (team leads and members, the event lead, the safeguarding lead). `ratioOk` = adultsOnDuty ≥ ceil(minors / 10). If it is not ok, the shape is ▲ with the words "need at least N".

Every number is a count, with no names, so COUNTS viewers get the same figures.

## P3-7. The Check-in desk (offline)

### Route and shell
- `/desk/[planId]` in a new route group `src/app/(desk)/` with its own minimal layout: no dashboard sidebar, the app header strip only, and full height for phones.
- A full-page link (`<a href>`, not `<Link>`) from the Guests tab, the run-of-show card and the plan header on the event day, so the service worker sees a real navigation.
- **Server checks when online:** the flag, a session (else `/login?callbackUrl=`), plan access, FULL or DESK, not a minor, not view-as. Otherwise the page is a 404.
- **What the server-rendered HTML holds:** only the plan id, the event name and day, the viewer's first name and the safeguarding lead's name. No guest data is in the HTML. Guest data comes only from the JSON API, so the cached page shell holds nothing private.
- **Bottom bar:** Today · Run of show · Check-in · Channel (the team channel; single-line 12px labels) (as in PhoneDay; QA F10, 2026-12-10). Run of show is read-only, comes from the run-of-show loader for that viewer, and is kept in the offline list. Each item is at least 44px, with word and icon. Check-in and sign-out are refused before the event day starts in the plan's zone (server clock; QA N4).

### "Today" view (PhoneDay)
- "Now" and "Next" from the event-day run-of-show rows where the viewer is on point, with "in 50 min" countdowns.
- "My jobs today": those rows with ✓ Done / ■ Now / Next.
- For a supervisor: "You supervise {first name} all day · Safeguarding: {name}" (from `PlanTeamMember.supervisorId`; first names only).
- "Report an issue to {event lead}" opens the plan channel (it needs a network; offline it says so).
- These rows are part of the snapshot, so they also work offline.

### API (route handlers, not server actions)
Route handlers are used because a queued server-action call can fail after a deploy changes the action ids; a fixed URL survives.
- `GET /api/event-plans/[planId]/desk` returns a `DeskSnapshot` (`Cache-Control: no-store`). It has the same checks as the page and answers 404 otherwise, 401 with no session.
- `POST /api/event-plans/[planId]/desk/sync`:
  - body: `DeskSyncRequest { deviceId, cursor, ops: DeskOp[] }`, at most 200 ops, Zod-checked, 64 KB limit;
  - returns `DeskSyncResponse { results, changes, cursor, counts, serverTime }`;
  - rate limit: `desk:${userId}`, 120 per minute.
- Both are in `src/app/api/event-plans/[planId]/desk/`. Neither is cached by the service worker.

### On the device
- IndexedDB database `nt-desk` (a small hand-written wrapper, no new dependency), with three stores:
  - `snapshot`, key `${userId}:${planId}`: guests, counts, myJobs, cursor, downloadedAt, purgeAfter;
  - `queue`: the DeskOps not yet acknowledged, in order;
  - `meta`: `deviceId` (random, made once).
- **Downloading:** on open when online, and every 20 seconds while online (the live count). Each poll is a sync with an empty or real queue, so it returns only the changes since the cursor.
- **Status strip, always visible:**
  - "● Live · 64 of 146 checked in";
  - "◆ Offline: 3 check-ins will sync once you're online";
  - "▲ Couldn't sync: sign in again" (on 401: the queue is kept and the sign-in link returns to `/desk/[planId]`);
  - it uses `role="status"`.
- **Privacy on the device:**
  - only the fields in `DeskGuest`; no emails; parent phone only for under-18s;
  - the snapshot is deleted on open when today is after `purgeAfter` (event day + `deskPurgeAfterDays` in the plan zone), when the user signs out (the sign-out handler calls `clearDeskData()`), and by "Remove the guest list from this phone" on the desk;
  - a different user signing in on the same device never sees another user's snapshot (the key includes userId).

### Service worker (`public/sw.js`)
Today it caches nothing on purpose. The change is narrow, and every other path keeps its current behavior:
- **Navigations under `/desk/`:** network first; on success, store the response in cache `nt-desk-v1`; on failure, serve the cached copy (ignoring the query); with neither, serve a small text page: "You're offline and this phone hasn't opened the check-in desk before. Open it once with a connection."
- **`GET /_next/static/*` requested by a client whose URL starts with `/desk/`:** cache first (these files are hashed and hold no private data).
- `/api/*` is never cached.
- On activate, delete desk caches that aren't the current version.
- The page registers the worker if it isn't registered yet (the same `register('/sw.js')` call as `install-prompt.tsx`).

### Checking in
- **Search:** by first or last name, typed, accent- and case-insensitive, on the local snapshot; results show while typing; 48px rows.
- **Each row:** name; "Under 18" with consent ("Parent consent ✓" or "▲ Consent missing"); pickup adult; "No photos" when `photoConsent === false`; "Waiting list" or "Cancelled"; "✓ Checked in 08:41".
- **The button, by state:**
  - "Check in": an adult, or an under-18 with CONFIRMED consent, and status REGISTERED;
  - an **under-18 with no confirmed consent:** no Check in button. The row shows "▲ Can't check in: no parent consent". "What to do" opens: "Don't let {first name} in yet. Ask {safeguarding lead} (safeguarding lead) to help. Their parent can confirm now from their phone." When online, "Send the consent email again" (it needs a network). FULL viewers also get "Call parent: {phone}".
  - WAITLISTED or CANCELLED: "Not on the list for today", plus "Ask {guest-team lead}". FULL viewers may "Add them anyway", which promotes the guest over the limit and is audited.
  - already checked in: "Checked in 08:41 by Sheila" and "Undo" (see the rules).
- **Walk-ups:** "Add a walk-up guest":
  - an adult: first and last name, plus email optional;
  - an under-18: first and last name, plus the parent's name, email and phone. They are saved with consent PENDING and can't be checked in until the parent confirms, which works on the parent's own phone at the desk once the email arrives. Offline, the request waits in the queue and the screen says so.
  - The device gives the walk-up a client id, and the server keeps that id (a uuid), so later ops for it line up.
- **Sign-out (under-18s, from 15:30 in the sample):** "Sign out" on a checked-in under-18 shows "Hand {first name} only to {pickup name}". The confirm button reads "{pickup name} has collected them".
- After every action, focus returns to the search box, and a polite live region announces "Checked in Jordan Smith".

### Sync rules (pure `applyDeskOp` in `src/lib/event-plans/desk.ts`, tested; the server applies them in one transaction per batch, in order)
1. A `clientOpId` seen before returns its stored outcome (idempotent retries).
2. CHECK_IN for a guest already checked in returns ALREADY, with who and when; the earlier check-in stands. The second desk shows a quiet note: "Already checked in at 08:41 on another desk".
3. CHECK_IN for an under-18 whose consent is not CONFIRMED **on the server** returns REFUSED_CONSENT, whatever the device thought. The device marks the row "▲ Not checked in: consent isn't confirmed" and notifies the safeguarding lead in-app. This should never happen, because the device refuses first; it is the safety net.
4. CHECK_IN for a guest who is not REGISTERED returns REFUSED_STATUS.
5. UNDO_CHECK_IN applies only if `undoOfOpId` is the op that is currently the guest's check-in (`checkedInOpId`) and the caller made that op or has FULL access. Otherwise UNDO_STALE ("Someone else checked them in again").
6. CHECK_OUT needs a check-in and an under-18 guest; adults don't sign out.
7. WALK_UP creates the guest (source WALK_UP) or, if the `dedupeKey` matches someone, returns that guest with ALREADY so the desk can check them in.
8. Ordering comes from the order the server receives ops, never from device clocks. `happenedAt` is shown, not trusted.
9. Every op writes a `GuestDeskEvent`, and every applied op bumps `guestSeq`.

### P3-7a. Server-ordered wipe (QA addition, 2026-12-09)
- The device clock is not trusted for the wipe. Every desk sync and every list download answers with `purge: true` once the server's today (plan time zone) is past event day + `deskPurgeAfterDays`, or when the plan is archived, the viewer has lost desk access, or the sign-up is deleted. On `purge: true` the desk deletes its IndexedDB store, its queue and any cached list before doing anything else, and shows "This event's guest list has been removed from this device."
- A desk that comes back online after the wipe day therefore holds nothing after its first contact with the server. Queued check-ins from the event day are still sent first. The server clamps each op's time to between the guest's sign-up and the moment it receives the op (the device clock is never trusted), and refuses ops that arrive after the purge time, except within a 15-minute grace period for an op whose clamped time is before the cut-off (QA S1, 2026-12-10). A sign-out to the pickup adult can't be undone at the desk.
- The local clock-based wipe stays as a second safety net.
- Tests: purge decision (pure, time-zone edges); sync after purge day returns `purge: true` and no guest data.

## P3-8. Debrief

Route `/{role}/plans/[planId]/debrief` (tab "Debrief", after Budget), plus `/debrief/print` (the "Share summary with funders (PDF)" button = a print page, as run of show does). Adults only; minors are redirected as on other Phase 2 pages.

- **Before the event day:** the page shows "The debrief opens on {event day}. It's held on {DEBRIEF milestone day}." with the facilitator and date fields (event lead, admin) and nothing else.
- **From the event day on**, the sections follow the mock-up:
  1. **Goals vs results:**
     - the automatic rows fill themselves: Registered (REGISTERED guests), Attended (checked in), Under-18 attendance, Budget balance (`budgetTotals`);
     - the people with debrief rights type the goals and the other rows;
     - status by `goalStatus(goal, result)`: ● Met (result ≥ goal), ◆ Close (within 10% below), ▲ Short (below that), — when not numeric.
     - **Decisions log**: the plan's `PlanDecision` rows, newest first, 5 shown, "Open the full log →".
  2. **Timeline & logistics:**
     - the milestones with due day against completed day, using the run-of-show lock and FINAL_BRIEFING. Lateness: ● On time, ◆ 1–3 days late, ▲ more than 3 days late;
     - "108 of 112 tasks done · 4 closed as not needed".
  3. **Budget:**
     - costs, income and balance, planned against actual, plus the line table, inside `overflow-x-auto`;
     - "Biggest differences": the 4 lines with the largest absolute difference, each with its `note`;
     - it reuses `budgetTotals` and only shows what `seesFullBudget` allows.
  4. **Feedback from each team:**
     - one card per team: lead, "✓ In · sent Sun 25 Apr" or "◷ Waiting on {lead}", and the three answers;
     - "Ask teams for feedback" (once): an in-app notice to each lead and adult member: "Tell us how {Event} went for {Team}: 3 short questions.";
     - "Send {lead} a reminder" at most once a day, showing "Last reminder {day}";
     - the form: What went well · What to change · What to keep, plus an optional numbers note. "Save draft" and "Send". A sent form can be edited until the debrief is closed.
  5. **What to change: lessons for next time:**
     - add a lesson (text, team, kind);
     - TASK_NOTE picks one of the plan's tasks (it stores the title, so it survives into the template);
     - NEW_TASK asks for an offset ("1 day after"), and "Make it a task now" creates a plan task (owner = the team lead, offset as given, via the same code as `addPlanTask`) for follow-ups like "Call everyone who asked to join within a week";
     - DECISION: "Log as decision" creates a `PlanDecision` (decided by the person, today);
     - the "Use in template" tick (on by default).
  6. **Save as template:** the panel from the mock-up (admins only; see P3-9). Others see "An admin can save this plan as a template."
- **Close the debrief** (event lead, admin): freezes `snapshot` and completes the DEBRIEF milestone. After that, forms are read-only. "Reopen" is admins only.
- **Funders' print:** only the goals, the timeline summary, the budget totals (not lines) and the lessons. No names except the event lead's, no under-18 names, and team answers left out. This is deliberate: the print may leave the organization.
- **Under-18 team members are not asked in Phase 3.** Their phone view gets nothing new (see open question Q5).

## P3-9. Save as template

- **Who and when:** admins, once the event day has passed (or the plan is archived). The button is on Debrief section 6 and in the admin plan menu.
- **Dialog:** template name (defaults to "{Event name} plan"), "What's copied" / "Not copied" lists with counts from the real data, the tick "Keep planned amounts in the budget lines" (off by default), the tick "Attach the debrief report" (on when the debrief is closed). Then "Save as template".
- **Built by** `buildTemplateFromPlan(input)`, a pure function in `src/lib/event-plans/saved-templates.ts`, tested:
  - **Teams:** name, owns, doesn't own, adultsOnly, handlesGuests. Each team gets a `key` (a slug of the name).
  - **Tasks:** title, `dueOffsetDays`, description (scrubbed), and `note`: the joined TASK_NOTE lessons ticked for the template, matched by title. Archived tasks and tasks "closed as not needed" are left out. NEW_TASK lessons ticked for the template are added as tasks on their team.
  - **Milestones:** name, offset, team key, fixedKind.
  - **Run of show:** `dayOffset` (row day minus event day), start time, minutes, title, place, audiences, notes (scrubbed), and `ownerTeamKey` (the team whose lead was on point, else null). Never `support` (it is mostly names) and never owners.
  - **What-ifs:** situation and response (scrubbed); the decider becomes `deciderTeamKey`, or `'EVENT_LEAD'`, or `'SAFEGUARDING_LEAD'`.
  - **Budget lines:** kind, name, team key, isContingency; `plannedCents` only with the tick, else null. Lines linked to a contact (sponsors, vendors) are left out, because their names are organizations.
  - **Report** (if ticked): the goals rows and the lessons text, scrubbed.
- **Scrubbing** (`scrubNames(text, people)`):
  - every full name, then every first name (whole word, case-insensitive), of every plan person (team members, leads, event lead, safeguarding lead) and every guest and contact name is replaced by "[name]";
  - then `stripContactText` removes emails, phones and links;
  - a test proves no plan person's name, email or phone appears anywhere in `JSON.stringify(data)`.
- **Never copied:** names, user ids, contacts, guest data, amounts (unless ticked), channel ids, files, decisions, status updates, comments, and the dates themselves (only offsets).
- **Set-up picker:**
  - `getPlanSetupData` also returns `saved: SavedTemplateOption[]` (not archived, newest first);
  - the picker shows a "Saved" group under the built-in ones: name, "From {event} · {day}", "7 teams · 104 tasks · 14 milestones";
  - picking one fills the team list like a built-in template (the leads are chosen as now).
- **Creating from a saved template:** `CreatePlanInput.savedTemplateId` is set (and `kind` = the template's kind). `createPlanRecords` then:
  - builds teams, tasks and milestones from the saved data instead of `PLAN_TEMPLATES` (task `note` goes at the end of the description as "Last time: …");
  - creates the run-of-show rows (day = event day + dayOffset, owner = the lead of `ownerTeamKey`, else null, which is allowed in a draft);
  - creates the what-ifs (decider = the lead of `deciderTeamKey`, else the event lead; the safeguarding lead if set);
  - creates the budget lines (planned = `plannedCents ?? 0`);
  - sets `EventPlan.templateId`.

  The same early-event warning as the built-in templates applies.
- **Manage:** `/admin/plans/templates` lists the saved templates: rename, archive, and a "What's inside" view of the data with team, task and milestone lists, plus the report. Archived templates leave the picker. Plans made from them keep working.

## P3-10. Accessibility and phones (all Phase 3 screens)
- Fits 360, 393 and 412px with no sideways scroll; wide tables become stacked cards below `md` or sit in `overflow-x-auto` (the Debrief budget).
- Tap targets are at least 44px; on the desk, guest rows and the Check in button are 48px (PhoneDay).
- Every status is colour + shape + word, using the existing metas:
  - consent: ✓ Confirmed (green 700), ◆ Waiting for parent (amber 700), ▲ Missing / Declined / Expired (red 700);
  - guest status: ● Registered, ◷ Waiting list, ✕ Cancelled;
  - desk sync: ● Live, ◆ Offline, ▲ Couldn't sync.
- Labels on every input. Field errors go under the field with `aria-invalid` and `aria-describedby`, and focus moves to the first wrong field. Server errors use the red banner, never `alert()`.
- Dialogs trap focus and return it to the button that opened them; the desk returns focus to search after each check-in.
- Live regions: the desk status strip (`role="status"`) and the check-in announcement (`aria-live="polite"`).
- Text is gray-500 or darker, coloured text uses the 700 shade, and primary buttons are `bg-primary-700`. The axe script runs on the new pages (Guests, Debrief, desk, templates, and the three public pages).
- Fields are 16px on phones. The public pages use `PublicShell`.

## P3-11. Feature flag
- Everything stays behind `FEATURES.EVENT_PLANNING`, which is still OFF on live:
  - the public `/event/*`, `/event-consent/*` and `/event-place/*` pages are 404s when it is off (a consent link in an old email shows the "no longer valid" page);
  - the desk page and API are 404s;
  - `runGuestJobs` does nothing.
- Sign-up also needs `signupOpen` on that plan.
- No second flag.

## P3-12. Tests to write

**Unit (vitest):**
- `guests.test.ts`:
  - `guestAccessFor`: MINOR is NONE even when on the Registration team, or when lead-like fields point at them;
  - FULL for admin, event lead, safeguarding lead and guest-team lead; DESK for an adult guest-team member; COUNTS for other adults;
  - `guestForViewer` removes email, phone, parentEmail and parentPhone below FULL and strips contact text from `needs`;
  - `placeFor` (REGISTERED until full, then WAITLISTED; PENDING under-18s count);
  - the waiting-list order;
  - `dedupeKey`;
  - the sign-up schema: an under-18 without a parent email fails; an under-18 gives no own email or phone (fields refused); "bringing someone" is capped at 5; the honeypot.
- `guests-csv.test.ts`: header matching, yes/no parsing, row errors with line numbers, duplicates within the file and against existing guests, formula-looking cells, the 2,000-row cap, under-18 rows getting MISSING or PENDING.
- `consent.test.ts`:
  - the token hash round trip;
  - an expired link (day 14 against day 15);
  - a second confirm is a no-op;
  - a decline deletes and frees the place;
  - a token for guest A can't confirm guest B;
  - a new token kills the old one;
  - expiry moves to EXPIRED and CANCELLED and promotes the waiting list.
- `desk.test.ts`:
  - `canCheckIn`: an under-18 without CONFIRMED consent is false, and so are WAITLISTED and CANCELLED guests;
  - `applyDeskOp`: idempotent clientOpId; a second desk gets ALREADY; the server refuses consent even when the device thought it was confirmed; UNDO_STALE after another desk's check-in; DESK can't undo another device's op but FULL can; CHECK_OUT for adults is refused; WALK_UP dedupes;
  - `deskGuestFrom` never includes email, and includes parentPhone only for under-18s;
  - `purgeAfter` in the plan zone;
  - the queue merge (local ops on top of the snapshot gives the right counts).
- `debrief.test.ts`: `goalStatus` limits; lateness buckets; biggest differences; who can fill in, remind or close; lesson to task offset.
- `saved-templates.test.ts`:
  - **no name, email, phone or user id** of any plan person, guest or contact appears in the output;
  - no cents unless ticked; contact-linked lines are dropped;
  - offsets are kept; notes are attached to the right task by title;
  - the decider and on-point people map to team keys;
  - the Zod round trip;
  - `templateToSetup` gives the same counts as the saved counts.
- Safeguarding additions in `safeguarding.test.ts`: a MINOR viewer gets no Guests tab, desk or debrief, and `guestCounts` exposes no names.

**Server-level checks** (scripted, against the local DB, in `scripts/qa/event-guests-check.ts`):
- the desk GET and sync answer 404 for Mia (minor) and for an adult not on the guest team, and 401 with no session;
- the snapshot JSON for a DESK user holds no `@`;
- the Guests page HTML for a COUNTS user holds no guest names;
- `node scripts/qa/email-scan.mjs` still passes (the minor and the parent see no addresses on any plan page).

**Gate:** `tsc` and `next lint` are clean.

## P3-13. Open questions for the owner (defaults; owner informed 2026-12-09, may change)

1. **Paper consent at the door.** Can the safeguarding lead record a signed paper form when a parent can't use email? **Default: no.** Only the email link counts, as decided. At the desk the parent confirms on their own phone.
2. **Paying for adult places.** The Budget mock-up has adults at $25 and donations at sign-up. **Default: no online payment in Phase 3.** The price note says "paid at the door", and online payment (Invo) comes later.
3. **How long we keep guest details.** **Default:** names, emails and phones are erased 180 days after the event (the counts and check-in totals stay for the debrief and funders). The job does it.
4. **Parent phone numbers on the desk phones.** **Default: yes, for under-18s only.** Only on Registration adults' devices, and wiped the day after the event. Needed for sign-out and consent problems.
5. **Youth voice in the debrief.** Should under-18 team members answer a short "What did you enjoy / what would you change" on their phone? **Default: not in Phase 3**; it can be added later as a minor-safe form.

## P3-14. Coaches create and run events (owner, via QA, 2026-12-09)

The owner's words: "coaches can create and run events". Everything else in sections 0 to 8, Phase 2 and P3-1 to P3-13 still applies. A plan a coach runs is an ordinary plan; only who may make it, who sees it and who approves it change. The build area is COACH-EVENTS in `BUILD-PHASE3.md`.

### Words
- A **coach event** is an event a coach made (`Event.coachUserId` set). Every older event, and every event an admin makes, is an **organization event**.
- "Plan this event" is the existing set-up screen, reached from the coach's own event.

### Data (additive; in the schema since step 0)
- `Event.createdById String?`: who made it (admin or coach). Null on older events.
- `Event.coachUserId String?` (indexed): the coach who owns the event (a User id). Null = organization event.
- `Event.programId String?` → `CoachProgram` (SetNull): the coach's own program it is for. Optional; the picker lists only programs where `CoachProgram.coachId` is the coach's profile.
- `User.safeguardingLeadApprovedAt DateTime?`, `User.safeguardingLeadApprovedById String?`: an admin has approved this adult as a plan safeguarding lead. Only admins set or clear it.
- `EventPlan.signupApprovedAt DateTime?`, `EventPlan.signupApprovedById String?`: an admin's OK for a coach event's public sign-up page.

### Pure rules (`src/lib/event-plans/coach-events.ts`, tested in `coach-events.test.ts`)
- `isCoachEvent(event)`: `coachUserId` is set.
- `signupApprovalState({ coachEvent, signupApprovedAt })`: `NOT_NEEDED` (organization event), `WAITING` or `APPROVED`.
- `publicSignupState({ open, approval })`: `CLOSED`, `COMING_SOON` (open but WAITING) or `OPEN`.
- `isApprovedSafeguardingLead(p)`: an adult who is an admin or has `safeguardingLeadApprovedAt`.
- `checkSafeguardingLeadChoice({ candidate, coachEvent, setterIsAdmin })`: never an under-18; an approved lead is required on a coach event, and whenever the person choosing isn't an admin. So a coach can't name themselves (or any unapproved adult) on any plan, and an admin who wants an unapproved adult on a coach event approves that person first. On an organization event an admin may still pick any adult, as today.
- `minorsAllowedError({ safeguardingLead, coachEvent })`: every plan needs a safeguarding lead before an under-18 joins a team or is added as a guest; on a coach event, it must be an approved one. A lead an admin already picked on an organization plan still counts, so existing plans keep working.
- `canCreateEvents({ isAdmin, isCoach, coachEventsOn })`: admins always; coaches only when "Available to Coaches" is on; ambassadors never.
- `canPlanEvent({ isAdmin, isCoach, viewerId, coachUserId, coachEventsOn })`: admins any event; a coach only their own coach event.
- Server: `minorsAllowedOnPlan(planId)` and `signupApprovalForPlan(plan)` in `coach-events-server.ts`.

### Feature switch
- `coachEventsOn()` = FeatureConfig `EVENT_PLANNING` with `isEnabled` **and** `enabledForCoaches` ("Available to Coaches"). With it off, coaches see no "New event" or "Plan this event", and the coach routes below are 404s. Plans a coach already runs keep working (they are plans; the Phase 1 flag still governs them).
- No new flag.

### Create
- `/coach/events` gets a **"New event"** button (today the page is RSVP only). The form: name, start date and time, end (optional), place, description, and "For which program?" (the coach's own programs, or "Not for one program").
- The event is saved with `createdById` = `coachUserId` = the coach, `isActive: true`, and no qualification requirements.
- A coach can edit their own event (same fields) and delete it while it has no plan. An event with a plan can't be deleted, only archived (unchanged).
- Moving the date of an event with a plan goes through the existing `movePlanForEvent`.

### Plan
- **"Plan this event"** shows on the coach's own events with no plan yet, at `/coach/events/[eventId]/plan/new`. It is the existing set-up screen (Meeting, Conference or Blank). Saved templates stay admin-only.
- The coach is the event lead by default. They may pick another adult from their own people.
- **Their own people** are: their approved ambassadors (`CoachProfile.ambassadors`), other coaches, and admins. Anyone already on the plan also counts. This list feeds every lead, member and supervisor picker on a coach event. The server checks it too (`coachPeopleIds(coachUserId)`).
- **The safeguarding lead picker** lists only approved leads (`SafeguardingLeadOption`, with admins marked). It may stay empty at set-up; under-18s are then refused until one is set. If the list is empty: "No one is approved as a safeguarding lead yet. Ask an admin." If the coach is approved, they may pick themselves.

### Run
The coach runs the plan as event lead, with the event lead's rights in section 2 and Phase 2 (teams, leads, check-in, decisions, people, budget, run of show, guests, debrief). There are no new permissions; the plan pages read the same `PlanViewerRole`.

### Safeguarding (rules unchanged, one stricter check)
- Sections 2 and P3-3 apply in full: two adults in any channel with an under-18, the safeguarding lead in every team channel with an under-18, consent, and a supervisor named.
- New check on **every** under-18 path: team member add (`addTeamMember`) and guest add (public sign-up, hand-add, upload, walk-up). Each calls `minorsAllowedOnPlan(planId)` and refuses with its text.
  - **Public sign-up:** "Are you 18 or older?" No → "This event can't take sign-ups from under-18s yet." Same if `minorsWelcome` is off.
  - **Bringing a child:** an adult's "Bringing someone under 18?" is hidden when under-18s aren't allowed.
- New check on **every** safeguarding lead change (`createPlanFromEvent`, `updatePlan`): `checkSafeguardingLeadChoice`.
- Taking away a person's approval doesn't change plans where they're already the lead. On a coach event, new under-18s are then refused until an admin approves them again or a new lead is set. Admins see this on the oversight list: "Safeguarding lead not approved ▲".

### Admin oversight
- `/admin/plans/coach-events`: every coach event, newest first. Columns: event, day, coach, program, plan (link, or "No plan yet"), event lead, safeguarding lead (✓ approved / ▲ not approved / "None"), sign-up (Closed / ◆ Waiting for approval / ● Live), guests registered. Rows use `CoachEventRowDTO`.
- **Row actions (admin only, not while viewing as someone else):**
  - "Approve sign-up page" / "Take the page offline" (sets or clears `signupApprovedAt`);
  - "Step in as event lead" (sets `eventLeadId` to the admin, through the same checks as `updatePlan`; audited);
  - "Archive plan" (the existing `archivePlan`).
- Admins see coach events on `/admin/events` as today, with a "Coach: {name}" line on each.
- `/admin/plans` already lists every plan for admins; coach plans get the same "Coach: {name}" line.
- **Approved safeguarding leads:** in Admin > Users, a user's settings get "Approved safeguarding lead" (a tick, adults only, admin only). It sets or clears the two User fields and writes an audit row (`USER_SAFEGUARDING_LEAD_APPROVED` / `..._REMOVED`).

### Sign-up approval
- An organization event's page works as P3-4 says.
- A coach event's page: when `signupOpen` but not approved, `/event/[slug]` shows the event name, date and place and "Coming soon. Sign-up opens once it's ready." No form; the server refuses a submit. `PublicEventDTO.comingSoon` = true.
- On the Guests tab, the sign-up panel shows "◆ Waiting for an admin to approve this page" (`SignupSettingsDTO.approval`).
- Approval stays when the coach edits the intro or price note. An admin can take the page offline at any time.
- The coach gets one in-app notice when the page is approved.

### Limits
- A coach sees and edits only coach events they created, plus any plan they are on (as Phases 1 and 2 already do).
- **Event lists for coaches** (`/coach/events` and the upcoming events on `/coach`, today the only non-admin lists of `Event` rows; ambassadors have none, and RSVPs are coach-only):
  - organization events show as today;
  - a coach event shows only to its coach and to coaches on its plan.
- Other coaches don't see it unless they are added to its plan.
- Ambassadors never create or plan events.
- Every coach action re-reads the event from the database and checks `coachUserId === viewer`. Nothing from the browser is trusted.

### Tests (in `coach-events.test.ts`; the first four are written)
- a coach can't plan an event that isn't theirs (`canPlanEvent`);
- a coach can't make themselves safeguarding lead without approval (`checkSafeguardingLeadChoice`);
- an under-18 is refused on a coach's plan until an approved safeguarding lead is set (`minorsAllowedError`);
- a coach's public page stays hidden until approved (`signupApprovalState` + `publicSignupState`).

COACH-EVENTS adds the following tests:
- event visibility (`coachEventVisibleTo`, pure: organization events to all coaches; a coach event to its coach and coaches on its plan, never other coaches);
- `coachPeopleIds` filtering for the lead and member pickers;
- in `scripts/qa/event-guests-check.ts`, a second coach gets a 404 on the first coach's plan, event edit and set-up routes, and `/event/<slug>` of an unapproved coach page holds no form.
