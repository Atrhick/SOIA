# CLAUDE.md - AI Assistant Context

This file provides context for AI assistants working on the NowTransformed Back Office codebase.

## Project Overview

This is a **Next.js 14** web application for managing coaches and ambassadors in the NowTransformed organization. It's a comprehensive back-office platform with role-based access for Admins, Coaches, and Ambassadors.

### Key Features
- **Coach Prospect Pipeline**: Public assessment surveys for prospective coaches with automatic prospect tracking through the onboarding pipeline
- **Admin Impersonation**: Admins can view the app as any coach or ambassador via the profile dropdown menu (with visual banner indicator); auto-expires after 30 minutes
- **One login, several roles**: a login can hold ADMIN, COACH and AMBASSADOR together. `User.role` is the highest held (so `role: 'ADMIN'` queries still find them), `User.extraRoles` the rest (`rolesOf`/`splitRoles` in `src/lib/roles.ts`). Admins tick roles in Admin > Users > a user's settings (`RolesEditor`, `setUserRoles`), which creates the coach/ambassador profile the first time. The person switches view from the menu under their name; `session.user.role` is the CURRENT view. **The session never trusts data sent from the browser**: `update({ switchRole })` and `update({ impersonate })` are re-checked against the DB in the `jwt` callback via `loadRoleView` (`src/lib/role-view.ts`). A role taken away ends that view within a minute (see below).
- **Switched-off logins (QA 2026-12-27)**: every `auth()` call runs the `jwt` callback, which runs `checkLogin` (`src/lib/login-status.ts`): status, roles and profile ids read from the DB, cached 60 s per server (`forgetLogin(userId)` after changing status/roles/deleting, so this server sees it at once). Not ACTIVE or deleted: the callback returns null, so pages go to sign-in and actions/API routes get no session. A removed role falls back to their next held role. View as: the admin's own login must stay ACTIVE and ADMIN; the person viewed may be switched off (`loadRoleView(..., { anyStatus: true })`) but must exist and hold the role. A DB error keeps the session (last known answer, else fail open). The sign-in pages say "This login is switched off. Please get in touch with the team." only after the right password (`LoginSwitchedOff`, code `switched_off`) or once after such a sign-out (`nt-login-off` note cookie, `takeLoginOffNotice`). Push never goes to a non-ACTIVE login; message emails already skip them. The cache is on `globalThis` (every route bundle has its own copy of the module; `forgetLogin` must reach the actions' Map). A login with no role whose profile exists (COACH without CoachProfile, AMBASSADOR after deleteAmbassador) is refused at sign-in after the right password and by the session check: "This login isn't set up yet. Please get in touch with the team." (`LoginNotSetUp`, code `not_set_up`, note cookie value `setup`).
- **Phones (all makes)**: every page must fit 360px (small Android), 393px (iPhone) and 412px (Pixel/Galaxy) with no sideways scroll. Rules: fields are 16px on phones (globals.css, stops tap-to-zoom); a `grid` with `sm:/md:/lg:grid-cols-*` must also have `grid-cols-1`; title rows with buttons use `flex flex-wrap ... gap-3` and text blocks `min-w-0` (+`truncate`/`break-all` for emails); tables are `position: relative` so hidden screen-reader labels can't widen the page. Rows of small number cards use `stat-grid grid grid-cols-2 md:grid-cols-4` (two per row on phones; globals.css puts the icon above the number below 640px). `main` starts 16px (phones) / 24px below the fixed header; don't add top margins to make up for it.
- **Password Reset Flow**: Secure token-based password reset (`/forgot-password` → email link → `/reset-password/[token]`); dev mode logs link to console
- **Login Rate Limiting**: 5 failed attempts per email → 15-minute lockout (in-memory, see `src/lib/auth.ts`)
- **Ambassador Profile Editing**: Ambassadors can edit their profile with photo URL, bio, and social media links
- **Ambassador Account Creation**: Admins/Coaches can create ambassador accounts (ages 10-24) with enhanced form inputs
- **Parental Consent Flow**: Ambassadors under 18 require parent/guardian info; parent account auto-created with PARENT role
- **Parent consent by email for the admin "Create ambassador" form** (2026-12-25): an under-18 made with `createAmbassadorAccount` starts with `parentalConsentGiven: false` and an `AmbassadorParentConsent` row (table `ambassador_parent_consents`: SHA-256 `tokenHash`, `requestedAt`, `givenAt`, `signature`, `relationship`, `declinedAt`, `sendCount`). The parent gets a private link `/parent-consent/[token]` (14 days, like the Get Involved link; opening it only reads). Only the "I agree" button records consent (typed name + relationship + time, guarded write, a double click is fine), sets `parentalConsentGiven`/`parentalConsentDate`, tells the coach and admins (`NotificationType.PARENT_CONSENT`) and emails the young person. "No thanks" sets `declinedAt`, keeps sign-in off, tells the team, deletes nothing. While a row has no `givenAt`, sign-in is refused in `authorize` (`consentBlocksSignIn`, after the right password only, code `parent_consent`), whatever the user's status, so a password reset or re-activating the login can't get round it. Admins see "Waiting for parent" / "Parent said yes on ..." / "Parent said no on ..." / "Asked again on ..., said no on ..." (the last no comes from the `PARENT_CONSENT_DECLINED` audit row) / "Parent link expired" on /admin/ambassadors with "Send again" (admins only, not while viewing as someone, 1 a minute and 3 an hour per ambassador; the old link stops working; after a no the admin must confirm, `askAgainAfterNo`). Approving (`updateAmbassadorStatus` APPROVED) is refused while a request has no yes (`approvalBlocked`). The parent email must differ from the child's (trim + lowercase); new emails are stored lowercased and existing accounts matched ignoring case. No row = accounts from before, 18+, Get Involved: unchanged. Rules `src/lib/ambassador-consent/core.ts` (tested), server `server.ts`, emails `emails.ts`, actions `src/lib/actions/ambassador-consent.ts`.
- **Enhanced Form Components**: Phone input with country selector, password generator with strength meter, structured address fields, date of birth dropdowns
- **Admin-Configurable Business Tools**: 7 feature modules (CRM, Project Management, Collaboration, Time Clock, Scheduling, Knowledge Base, Program Pages) with per-role and per-user access control
- **User Management**: Admins can create user accounts and configure per-user feature permissions (grant/deny access)
- **Coach Program Pages**: Public landing page per program at `/p/[slug]` with a two-step signup — interest form, then a Zoom link plus a coach-customizable qualification form. Leads flow into the coach's Business Excellence area for classification. Admin-approved before publishing
- **Associate Roles**: SERVICE_PROVIDER, BUSINESS_AFFILIATE and VOLUNTEER logins sharing one `/associate` dashboard, managed at `/admin/associates`
- **Send a notification** (`/admin/notifications`): admins message groups (coaches, ambassadors, admins, associates) or chosen people. Push where notifications are on, else email (optional, replies go to the sender). `Broadcast` + `BroadcastDelivery` rows; rules in `src/lib/broadcast/core.ts` (tested), sending in `server.ts` (claimed rows, 40 per batch, the page calls `continueBroadcast` until done; unfinished sends can be continued). Audit action `BROADCAST_SENT`.
- **ExploreNation founding-rate codes** (agreed with the ExploreNation session; their decision D-219): in Outreach settings an admin sets a program's "Discount code sent with the offer" to ExploreNation (`CoachProgram.partnerCodeSource`). Then "Offer a sponsorship" on the call record asks ExploreNation for a one-time code (`POST {EN_API_BASE_URL}/wp-json/en-nt/v1/codes`, `requestId` = `nt_<prospectId>_<offerTime>` so retries never make a second code), stores it in `PartnerCode`, and emails it to the person (replies go to the host). If ExploreNation doesn't answer, the offer is rolled back. "Undo offer" revokes the code first (refused once it's used). ExploreNation reports held/used/expired to `/api/webhooks/explorenation`. Every call both ways is signed: `X-NT-Timestamp` + `X-NT-Signature` = hex HMAC-SHA256(`EN_API_SECRET`, `ts.METHOD.path.rawBody`), 5-minute window (`src/lib/explorenation/core.ts`, tested; client in `client.ts`). Only admins see the code (`loadSeatCard(..., { showCode: true })` on the admin page only). Audit: `PARTNER_CODE_SENT`, `PARTNER_CODE_RESENT`, `PARTNER_CODE_STATUS`.
- **Offering landing pages** (2026-11-16): a program with `CoachProgram.offerPage` (JSON, checked by `OfferPageSchema` in `src/lib/get-involved/offer-page.ts`) shows a full landing page at its share link `/join/[owner]/[program]` (`src/components/get-involved/offer-landing/`), with the real sign-up form embedded in the hero (`SignupPage embedded`), so sign-up follows the One-A-Day steps. No page, or one that fails the check = the plain sign-up page. Old `/p/[slug]` links redirect there when the program has a page (`offerLinkForProgram`); `?preview=1` and `/p/[slug]/r/[token]` are unchanged. `/join` lives in the `(landing)` route group; plain pages wrap themselves in `PublicShell`. Images go in `public/offers/<program>/` (webp). Until the owner editor exists, save a page with `npx tsx scripts/offer-pages/set-offer-page.ts <slug> <file.json> [--apply]`. Wording: "sponsorship" (countable), never "seat"; internal names (`sponsoredSeatsPerMonth`, `{seat line}` tokens, file names) were kept on purpose.
- **Support messages ("Get help")** (2026-11-19): coaches, ambassadors and associates send the team a message from `/coach|ambassador|associate/support` (category, subject, message; text only). `SupportMessage` + `SupportReply`, `enum SupportStatus` (NEW = unassigned, ASSIGNED, WAITING_ON_SENDER, DONE), `NotificationType.SUPPORT`. Categories live in `SUPPORT_CATEGORIES` (`src/lib/support/core.ts`, stored as text). Rules (tested in `core.test.ts`): admins see/do everything and are the only ones who assign; sub-admins see what's assigned to them plus New ones (read-only until assigned); a team reply on a New message assigns it to the replier; a sender reply reopens a Done message. Senders only ever see "the NowTRANSFORMED team", never a name. Team inbox `/admin/support` (ADMIN) and `/team/support` (SUB_ADMIN: their only area; `/` sends them there, sidebar shows just the inbox). Actions `src/lib/actions/support.ts` (conditional updates, audit `SUPPORT_ASSIGNED`/`SUPPORT_REASSIGNED`/`SUPPORT_STATUS`); notifications + emails `src/lib/support/notify.ts`/`emails.ts` (never to the actor). An admin viewing as someone can read their messages but can't send or reply for them.
- **Running costs** (2026-11-19): `/admin/running-costs` (System) lists what the app and its services cost per month (`CostItem`, table `cost_items`; low/expected/high Decimals, status IN_USE/PLANNED/SUGGESTED, source link + date checked), with totals and an AI use calculator. Admins add/edit/remove inline (actions `src/lib/actions/running-costs.ts`, audit `COST_ITEM_*`). Anyone else only when granted the `RUNNING_COSTS` feature per person in User Management (off for every role by default); they get a read-only `/running-costs` page and an "Organization" sidebar section. Pure rules in `src/lib/running-costs/core.ts` and `ai.ts` (tested). Starting rows: `npx tsx scripts/running-costs/seed.ts [--apply] [--remote-ok] [--update]` (keyed by `key`; existing rows are kept unless `--update`).
- **Tasks** (2026-12-09): "My tasks" at `/coach/tasks`, `/ambassador/tasks`, `/admin/my-tasks` (behind PROJECT_MANAGEMENT; `/coach/projects` forwards), admin list `/admin/tasks` (filters in the URL, overdue by person, bulk re-assign/due/done, CSV via `csvCell`). Statuses shown To do / Doing / Done (IN_REVIEW shows as Doing); "Waiting on someone" is a flag (`waitingOn`/`waitingSince`), not a status. A task has a Project AND an optional Program. Timer links to a task (`TimeEntry.taskId`, ON DELETE RESTRICT); delete = archive (`archivedAt`), never a hard delete. Who may assign: admin to any coach/ambassador, coach to their own ambassadors, everyone else to themselves (`canAssignTo`, server-side). **Safeguarding:** the creator and the assigner (`assignedById`) keep view/comment/notice rights only while they could still assign the task to its current assignee (`creatorStillLinked`, checked against the DB each request), so a re-assign to a minor or another coach's ambassador cuts them out. Comments in `TaskComment`; history from audit rows (`TASK_*`). Rules in `src/lib/tasks/core.ts` (tested), DB helpers `server.ts`, actions `src/lib/actions/tasks.ts` + `admin-tasks.ts`. View-as is read-only. Local QA: `npx tsx scripts/qa/seed-qa-accounts.ts` (local DB only; one account per role, passwords to git-ignored `.env.qa.local`); `EMAIL_CAPTURE_DIR=<folder>` writes emails to files instead of sending (never in production).
- **Messaging safeguards** (2026-12-09): an ambassador under 18 may direct-message only their CURRENT coach and active admins (`src/lib/messaging/minor-dm.ts`, tested; enforced server-side in `getOrCreateDirectMessage`, `sendDirectMessage` and posts/replies/edits in DM threads; the coach link is re-read each request). Old threads with anyone else show "Messages with this person are turned off". Parents may message only their own child's coach and admins (`src/lib/messaging/parent-contacts.ts`); the guardian rule still adds the parent to a minor's adult threads. Parents and ambassadors under 18 never get anyone else's email, in the page or in the data sent to the browser: nameless admins show as "Admin team", others by name (`display-name.ts`; the minor check is `emailViewer`/`viewerHidesEmails` in `email-privacy-server.ts`, applied server-side in the collaboration actions, My Team and program leads). Other non-admins also see a nameless admin as "Admin team". Check with `node scripts/qa/email-scan.mjs --base <url>` (signs in as the minor and the parent, opens every sidebar page, each conversation, the New message picker and a channel's @mention list; exit 1 on any address but the viewer's own). Knowledge-base reads need a session and take the role from it (`src/lib/knowledge-base/access.ts`). KB article/category pages and the admin edit page (`/admin/knowledge-base/[slug]/edit`) live in the `(dashboard)/(kb-detail)` route group, outside the role `loading.tsx` boundaries, so a bad slug returns a real 404 (a `loading.tsx` above a page streams a 200 before `notFound()` runs).
- **Event plans (conference and meeting planning)** (Phase 1 built 2026-12-09, behind `FEATURES.EVENT_PLANNING`, created OFF): spec, contract and mock-ups in `docs/conference-planning/` (`SPEC.md`, `BUILD-PHASE1.md`). A plan (`EventPlan`) hangs off an `Event` and owns a `Project`, so plan tasks are ordinary `Task` rows (new columns `planTeamId`, `dueOffsetDays` = days from the event day, `waitingOnTaskId`, `waitingOnUserId`) and milestones are `ProjectMilestone` rows (`dueOffsetDays`, `planTeamId`, `fixedKind`). Teams `PlanTeam` (one adult lead) + `PlanTeamMember` (under-18s: `supervisorId`, `consentOnFile`, `dayRole`), `PlanStatusUpdate` (weekly check-in), `PlanDecision`, `PlanCheckIn`. Pages: `/{admin,coach,ambassador}/plans[/id[/check-in|teams|timeline]]`, set-up `/admin/events/[eventId]/plan/new` (admins only); they live in the `(dashboard)/(plan-detail)` route group (outside the role `loading.tsx`, so redirects and 404s work). Coaches and ambassadors reach only plans they are on. **Safeguarding** (`src/lib/event-plans/safeguarding.ts`, tested): leads are adults; no under-18s on `adultsOnly` teams; an under-18 joins only with a safeguarding lead set and an adult supervisor; the PLAN channel is adults only, each TEAM has its own channel (members + lead + safeguarding lead; with an under-18 at least 2 adults); plan/team channels are private and can't be joined, left, edited or deleted by hand (`isEventPlanChannel` guards in `collaboration.ts`); an under-18 gets only `PlanMinorDTO` (own tasks, lead's name, supervisor, own team channel; contact text stripped). Loaders `src/lib/event-plans/server.ts`, actions `src/lib/actions/event-plans.ts` (plan tasks change status through `setPlanTaskStatus`, which needs plan membership, not PROJECT_MANAGEMENT), notices `notify.ts` (blocker done, also from admin bulk done; added to a team; event date moved). Changing an event's date moves open plan tasks and milestones. An event with a plan (archived or not) can't be deleted (`deleteEvent` refuses; archive the plan instead); /admin/events shows "Archived plan · Restore" for an archived one. Comments on plan tasks: `getPlanTaskComments`/`addPlanTaskComment` (rule `canCommentOnPlanTask` in `comments.ts`: owner, linked setter, the team's lead, event lead, admins, safeguarding lead on under-18s' tasks; an under-18 only on their own tasks; notices for an under-18's comment go only to adults in their team channel). Suggested tasks: `addTasksFromTemplate`. Plan time zone `EventPlan.timeZone` (new plans always store one, default America/Chicago; old nulls backfilled by migration `2026_12_09_event_plan_time_zone_backfill`; null still reads as America/Chicago): helpers `planZone`, `zoneLabel`, `fmtPlanTime` in `dates.ts`; clock times show "6 pm CT". Channel links carry `?channel=<id>` (the channels pages open it if `getChannel` allows). Plan Files tab = `SharedDocument` with `category plan:<id>` (link + name; kept out of the general Files list for non-admins; no under-18s). **Phase 2** (2026-12-09): People tab (`PlanContact` speakers/sponsors/vendors, adult owner; email/phone only to the owner, the owner's team lead, event lead, safeguarding lead, admins: `contacts.ts`), Budget tab (`PlanBudgetLine` in cents, COST/INCOME; raising committed over plan creates a `PlanSpendRequest` for the approver = `budgetApproverId` / Budget team lead / event lead; approval logs a `PlanDecision`: `budget.ts`), Run of show tab (`RunOfShowItem`, `PlanWhatIf`; locks at event day − 2 or "Lock now"; after the lock only admin/event lead edit; versions mark changed rows; print per role at `run-of-show/print?for=`: `run-of-show.ts`). Local sample: `npx tsx scripts/seed-event-plan-sample.ts` then `seed-event-plan-people.ts`, `seed-event-plan-budget.ts`, `seed-event-plan-ros.ts` (the first turns the flag on locally; rerun after `seed-qa-accounts.ts`).
- **Event plans Phase 3** (LIVE 2026-12-10, b3304b0; spec `docs/conference-planning/SPEC.md` P3-*, split `BUILD-PHASE3.md`): **Guests tab** + public sign-up `/event/[slug]` (`EventPlan.signupOpen/signupSlug/guestCapacity/minorsWelcome`, `EventGuest`; full = waiting list; one neutral screen, minimum 1.5 s, never reveals who is already signed up). An under-18 guest counts only after the parent confirms by email (`/event-consent/[token]`); "is this my child" is `isOwnChild` (parent email vs the adult's email), never the relationship field. A repeat email changes nothing until the owner clicks a signed one-use link (`/event-place/add/[token]`); guest manage page `/event-place/[token]`. Links signed with `GUEST_LINK_SECRET` (falls back to `NEXTAUTH_SECRET`). Rules `guests.ts`, `guest-consent.ts`, emails `guest-emails.ts`, actions `event-guests-public.ts` (public) and `event-plan-guests.ts` (team; CSV import `guests-csv.ts`). **Check-in desk** `/desk/[planId]` (`(desk)` route group; works offline, syncs via `/api/event-plans/[planId]/desk`; walk-ups; check-in refused before the event day and for under-18s without consent; desk data wiped after `deskPurgeAfterDays`, server-ordered): `desk.ts`, `desk-server.ts`, `event-desk.ts`. **Debrief** tab (`PlanDebrief`, `PlanTeamDebrief`, `PlanLesson`, print view): `debrief.ts`. **Saved templates** (`PlanSavedTemplate`, `/admin/plans/templates`; "Save as template", start a plan from one): `saved-templates*.ts`. **Coach events** (P3-14, only while EVENT_PLANNING "Available to Coaches" is on): coaches create their own events (`Event.createdById/coachUserId/programId`) and plan them at `/coach/events/[eventId]/plan/new`; admins approve a coach's sign-up page at `/admin/plans/coach-events`; a coach's assignable people are their own ambassadors plus people already on the plan (`coach-events*.ts`, `coachEventsWhere`). **Wording:** keep fixed words (sign-up, check-in, walk-up, under 18) on one line with `<NoBreak>`/`nb()` (`src/components/ui/no-break.tsx`): plain hyphens, never U+2011/U+2060. `nb()` returns one span; inside a flex/grid parent put the whole label in one span (guard: `no-break-usage.test.ts`). **Event times** are stored as typed (wall clock in the event's zone, in the UTC fields): compare with `eventNowKey`/`isUpcomingEvent` + `upcomingQueryFrom`, never `startDate >= new Date()`. Local checks: `npx tsx scripts/qa/event-guests-check.ts --base <url>`; local-only seeds `scripts/seed-event-plan-guests.ts`, `seed-event-desk-day.ts`, `seed-event-plan-debrief.ts`, `seed-coach-event.ts` (never on live).
- **Accessibility guard:** `node scripts/qa/a11y-contrast.mjs` (local, QA accounts from `.env.qa.local`) signs in as each role, opens every sidebar link and runs axe color-contrast; exits 1 on any failure. Text on light backgrounds is gray-500 or darker, and coloured text uses the 700 shade (600 for red/blue/purple); primary buttons are `bg-primary-700`.
- **Under-18 privacy rules (Release A, 2026-12-25):** "under 18" is always `isMinor()` (`src/lib/messaging/guardians.ts`: date of birth, or with none, parent details on file); server helper `ambassadorIsMinor(userId)` in `guardians-server.ts`. Never decide it from `dateOfBirth` alone. Group chats add the parent by that rule (`src/lib/groups/members.ts`). `userDisplayName()` returns `full` (for the team) and `public` (people outside the team: `/join`, prospect pages and emails): an under-18 is "Robin C." (`public-name.ts`), and new invite slugs leave their surname out (old slugs keep working). Under-18s never get "Someone I haven't met" or "A public post" (`ADULTS_ONLY_SCENARIOS`; stripped from page data and refused by `recordShare` and the script actions). Interview notes live in `AmbassadorOnboardingProgress.adminNotes` (admins only); the ambassador's checklist shows notes through `learnerVisibleNote`, which never shows an interview note. Notices about an under-18 prospect use the first name until the parent says yes; when a prospect's details are deleted (parent says no, the 14-day clean-up, "Delete my details") `removeProspectNotices` removes their notices.
- **Parent approves the role (Release B, 2026-12-25):** no login is made for a 17-and-under prospect (`ageRange UNDER_18`, no `userId`) until their parent has approved the chosen role and the LIVE terms version. One `ProspectRoleApproval` row per prospect (table `prospect_role_approvals`), bound to the current role choice (`role` + `roleChosenAt` = `Prospect.journeyRoleChosenAt`; a new role choice or a newer terms version needs a new approval). The emailed token is HMAC(`NEXTAUTH_SECRET`, `linkNonce`) and only its SHA-256 is stored, so reminders repeat the same link; links work 14 days. The host sends it from the call record right after Kept + role ("Send approval link to <parent> now", `hostSendRoleApproval`: ADMIN or the COACH hosting the call, call KEPT, not while viewing as someone, 1 a minute, 5 an hour); the record polls `hostRoleApprovalStatus` every 4 s while waiting. The parent's page `/role-approval/[token]` only reads; "Yes, I agree" needs the tick and a typed name (not prefilled) and saves name, relationship, time, terms version and the separate optional "public invite page" tick (off by default); "No" tells admins (bell), the host (bell + email) and the young person (kind email), deletes nothing; after a no only the host can ask again, on purpose (`askAgainAfterNo`). Never sent or accepted while Role Settings are unsaved or the role text/terms have `[placeholder]` text (`approvalBlockers`; the host sees the list). Join shows "Waiting for <parent>" with a rate-limited Send again (`sendParentRoleApproval`); the server check is in `createJourneyLogin` (code `NEEDS_PARENT`, covers Join, create-my-login, payments and "place with this coach") and `acceptTermsAndJoin`. Reminders day 2 and 7 (cron, `runRoleApprovalReminders`). Without the invite-page tick the new login gets `User.invitePageOffAt`: `inviterBySlug` returns null (so `/join/<slug>`, sign-ups and the photo are off), the ambassador Invite/Follow-ups/Playbook/Invite profile pages show a note (`InvitePageGate`), "Email them for me" refuses, the welcome page shows "Your first steps" (sign in, say hello to your coach, your group) instead of any invite talk; every outreach write refuses with `INVITE_PAGE_OFF` (`addPersonAsInviter`, `recordShare`/follow-ups, undo, invite profile saves; removing the photo still works); the Invites sidebar group is hidden (`hideInvites`), Results and My team show the note; `INVITER_WHERE` leaves them out (monthly groups, leaderboards), check-ins skip them; This week and the coach's week view drop Invite (`inviteCounted`, `total` 4); program links they own fall back to `/p/<slug>`. A link sent for older terms shows TERMS_CHANGED (host and teen are told a new link is needed). The parent page promises the group chat only when the parent email can get a linked PARENT login (`parentCanJoinChats`, same rule as `afterLoginExtras`). Status pages show the host's name and email as the contact (never "reply to our emails"); the admin prospect record shows the approval line (`approvalStatusLine`). Logins made before this are unchanged. Rules `src/lib/get-involved/role-approval-core.ts` (tested), server `role-approval.ts`, emails `emails/role-approval.ts`, actions `src/lib/actions/role-approval.ts`.
- **Coach path, Release 1: safety** (built 2026-12-25, owner decision "A"): a coach takes NEW young people only when Ready. Ready = `CoachPath.readyAt` set AND `bgStatus CLEAR` (table `coach_paths`, one row per coach; `READY_COACH_WHERE`, `coachMayTakeYoungPeople` in `src/lib/coach-path/server.ts`; `refreshCoachReady` is the only writer of `readyAt`). Ready needs Meet us (call kept, two references, CLEAR background check: status and date only, never the report) + Coach Ready passed (`coachReadyPassedAt`, set by Release 2) + practice night DONE, or an admin override, which needs a CLEAR check and a reason (10+ chars). NOT_CLEAR takes Ready away at once and sends every admin a `NotificationType.COACH_PATH` notice listing the coach's young people. Nobody is Ready automatically: today's coaches show as "Existing coach, catching up" (`coachState` in `core.ts`), keep their ambassadors, groups and chats, but get no new ambassadors. Becoming Ready (also by override) sets the old `coachStatus` to ACTIVE_COACH (so /coach stops sending them to the checklist and events open); losing Ready leaves it alone. Checked on every path that gives a coach an ambassador or group member: `createJourneyLogin` (NEEDS_COACH, so a new ambassador waits on "We're matching you with a coach"), `assignCoachAndCreateLogin` (the "Needs a coach" card lists Ready coaches only), `createAmbassadorAccount`, `createAmbassador`, `adminUpdateAmbassador` (coach change), `setUserRoles` (guard test `coach-path-gate.test.ts` fails if a new write path skips it). Groups only ever hold the coach's own ambassadors, so `createGroup`/`addGroupMembers` stay open while catching up and are refused only after a NOT_CLEAR check (`coachMayRunGroups`). A new ambassador with no Ready coach shows on the admin record as "Place them with a Ready coach" (waiting on staff) (`waitingForCoach` in get-involved `core.ts`, also paid-and-waiting) and is listed on `/admin/coach-path`; nobody is placed automatically. Under-18 discovery calls: only admins and Ready coaches are offered as hosts (`UNDER18_HOST_USER_WHERE` in `eligibleHosts`); already-booked calls are never moved or cancelled, they're listed on `/admin/coach-path`. Coaches can't tick their own steps any more (self-tick actions and the two-ambassador rule removed; `RETIRED_COACH_TASKS` hides the old step, rows kept); the old ACTIVE_COACH dropdown needs a CLEAR check and never makes anyone Ready. Staff record steps on the "Coach path" card on `/admin/coaches/[id]` (actions `src/lib/actions/coach-path.ts`, admins only, not while viewing as someone, audit `COACH_PATH_*`); overview with counts, under-18 host warning and coach list at `/admin/coach-path` (`admin-data.ts`).
- **Background check comes last (Pervis 2026-12-27):** Meet us is the call + two references only (`meetUsDone`); the check is the "Final check" after Practice night (`threeStepsDone`, `waitingForFinalCheck`). Ready still needs a CLEAR check, override included. With all three boxes done and no check the coach's next step says "Nice work, all three done. Last thing: your background check. We'll email you a permission form." (staff send the form themselves; nothing is built for it), while PENDING "We're waiting for your background check. Nothing for you to do."; NOT_CLEAR keeps the neutral hold. Staff record it in "Final check" below Practice night on the coach card (any time; NOT_CLEAR recorded early still stops everything); /admin/coach-path lists coaches waiting for it.
- **Approved notice + final-check bell (QA 2026-12-27):** on the FIRST Ready only, the coach gets one email ("You're approved to coach", `approved-emails.ts`; fee after any discount, or "You can welcome your first ambassadors now." with no open fee; override coaches aren't told all three steps are done) and one bell (`sendApprovedNotice` in `approved-notice.ts`), claimed with `CoachPath.approvedNoticeAt`. Coaches already Ready get `approvedNoticeAt` filled in silently by `refreshCoachReady` (the only writer of readyAt) before anything else, so losing and regaining Ready never emails them. Three steps done with no check recorded: every admin gets one bell, "<name> has finished all three steps. Send the background check permission form." (`CoachPath.finalCheckAskedAt`, once ever). While a fee is open the Ready line and badge say "One last thing: your coach fee, below." (`feeOpen`, display only). `OPEN_COACH_FEE_WHERE` is PENDING only (same rows as the card and the sync). "Under 18" on the call record notifies admins once per call (audit `PROSPECT_UNDER18_ON_CALL`).
- **After-meeting check-in (Release 3):** `MeetingCheckIn` (unique sessionId+userId). For 7 days after a weekly meeting ends (no cron: `pendingCheckIns` filters by endsAt), the group's coach and, separately, its second adult see a card on /coach (and /admin for an admin second adult, and the coach's group page): Great / Okay / Need help plus the emergency line, and for groups with a current under-18 member "Was a second adult there the whole time?" (second adult: "Were you there the whole time?"). Neither sees the other's answer. Need help: a bell + one email to each active admin; No: a bell. No young people's names anywhere. Need help stays open until an admin presses Mark handled on /admin/coach-path#check-ins (audited `MEETING_CHECK_IN_HANDLED`). The coach record shows the last check-ins. Viewing as: read only. Never affects Ready. The card list keeps answered cards in client state, because any revalidatePath in an action refreshes the current page. One card at a time, newest first ("1 of 3"); the thank-you takes its place, focused, with "Next meeting". Only meetings that end after `checkInsFrom()` (an insert-only `MEETING_CHECK_INS_START` audit row written on first use, so nothing from before it shipped). The second adult is only asked about meetings that started after `AmbassadorGroup.secondAdultSince` (set by createGroup and changeSecondAdult; older groups: last GROUP_SECOND_ADULT audit row, else createdAt, filled in once). A previous second adult isn't asked. If the person asking for help is the only active admin, they are told too.
- **Pause a coach (Release 3):** admins only, on the coach record (Coach path card > Pause), no finding needed, optional staff-only note. `CoachPath.pausedAt/pausedById/pauseReason`. `READY_COACH_WHERE` requires `pausedAt: null`, so a paused coach counts as not Ready everywhere it's used (new ambassadors, under-18 hosting, second adult, placement list); readyAt is left alone and admin views show "Paused". `eligibleHosts` drops paused coaches for every age range (`NOT_PAUSED_USER_WHERE`); booked calls stay. While paused a coach can't do anything that reaches another person or changes how, when or where they meet: ONE check, `refuseIfPaused()` / `pausedRefusalFor(user)` (`src/lib/coach-path/paused.ts`; admin and sub-admin views are never paused, so an admin who is also a coach keeps their admin work), answering "Your coaching is paused for now. Please get in touch with the team.". **Every exported server action is listed in `src/lib/coach-path/pause-policy.ts`** as blocked / allowed / staff / others; `pause-policy.test.ts` fails if one is missing, if a blocked one doesn't call the check (itself or through a guard: event-plan `gate()`s, `guestGate`, `coachGate`, `deskGate`, tasks `editableTask`), or if a staff one has no admin check. **Add every new action there.** Allowed: support messages, own courses, own profile, own private tasks (a task shared with anyone else is refused) and time, answering a check-in. The young person's page and the ambassador list hide contact details (theirs and the parent's, stripped from the page data too: `withoutContact`, "Contact details are hidden while your coaching is paused."). Groups the coach leads show "Meetings are on hold for now. The team will be in touch." instead of the link to members, the coach and in the group .ics (admins still get the link; `groupOnHold` in `src/lib/groups/on-hold.ts`); the coach path page shows "Paused" instead of the Ready badge. Every coach page shows that line (coach layout). Notices (`pause-notify.ts`): admins get a summary with calls, groups, the note and "Calendar invites still show the meeting link. Please let the group know."; for each active group with someone under 18 the second adult and the admins get "<coach> can't host <group>'s meetings for now..." with no reason; the coach gets the neutral line. Nothing is cancelled. Unpause puts everything back and tells the same people. A paused coach gets nobody else's email (`emailViewer` sets `paused`, so `hidesEmails` is true: DMs, @mentions, My team, program leads); CRM contacts from a family sign-up (lead with `children`) lose email and phone while paused; `submitRSVP` refuses Yes and Maybe, No still works. The coach's tasks people picker never carries emails (coaches pick by name).
- **Deleting a message hides it, never erases it (QA 2026-12-27):** `deletePost` sets `ChannelPost.deletedAt/deletedById` (guarded, audited `CHANNEL_POST_DELETED`); replies, reactions, files and history stay. Everyone, admins included, sees "This message was deleted." in its place (`shownPost`/`DELETED_MESSAGE` in `src/lib/messaging/deleted-posts.ts`; applied in getChannel, the DM list preview and DM history); its @mentions are marked read, it leaves the unread count, its meeting links drop out of getChannelMeetingLinks, and any message bell showing its text is rewritten (`replaceMessagePreview`; a phone notification already sent can't be taken back). Nothing new can be added to a deleted message (replies, reactions, files, links: `channelOfPostOrReply(..., { liveOnly: true })`), and it can't be edited. `removeAttachment` hides too (`PostAttachment.deletedAt/deletedById`; attachments aren't shown anywhere yet; any future read must filter them). Editing a post or reply keeps the earlier text in `PostEdit` (table `post_edits`), guarded on the text read. Admins (also while viewing as someone, which is how they reach a conversation they're not in; logged as the real admin) open the real text and every earlier version with `getMessageRecordForStaff`, through the "Staff only: see what it said" / "earlier versions" button in `MessageText` (`src/components/collaboration/message-text.tsx`, used on every collaboration message screen); each opening writes `MESSAGE_RECORD_VIEWED`. A deleted message shows no Pin button or reply box (its replies stay readable) and can't be pinned. **Nobody can leave a direct message** (`leaveChannel` refuses DIRECT_MESSAGE), so a thread stays findable by viewing as either person. **deleteChannel archives** (`CollaborationChannel.archivedAt/archivedById`, audit `CHANNEL_ARCHIVED`): hidden from everyone, posts and members kept; every channel read in collaboration.ts filters `archivedAt: null`, and nothing new is added in an archived channel. deleteSharedDocument still erases (admins only; on the later list).
- **Safety page "What a coach may never do, and who to tell" (Release 3, draft by QA, not yet approved):** stored in FeatureConfig COACH_PATH `settings.safetyPage` (text + safety contact name/phone + backup name/phone + publishedAt/ById); every change to COACH_PATH settings goes through `updateCoachPathSettings` (row lock, so the Coach Ready course and the page never overwrite each other). Admins edit at `/admin/coach-path/safety` (live preview; tokens `{safety contact}`, `{safety phone}`, `{backup contact}`, `{backup phone}`); text format "# " title, "## " heading, "- " bullet, "1. " step. Publish (`publishSafetyPage`, ADMIN only, not while viewing as someone) needs both names and phones (different numbers), no `[placeholder]` text, and the tick "Pervis has read and approved this text" (audit `SAFETY_PAGE_PUBLISHED`); a published page must stay complete on save; Unpublish keeps the text. Page `/safety` in the `(dashboard)/(safety)` route group: 404 for everyone but admins (who see a preview banner) until published; "Who to tell" link in the coach and ambassador footers and the parent menu only once published (`showSafetyPage`). Numbers are tap-to-call (911, 988, 800-422-4453, both contacts) with "Text" links for 988 and Childhelp (`phoneSegments`); fits 360 and prints on two sheets without the app's header/sidebar. Rules `src/lib/coach-path/safety-page.ts` (tested), actions `src/lib/actions/safety-page.ts`. QA fixes: the text must keep all four tokens (publish and saving a published page); a "Need to tell someone now?" card right under the title is built from the four fields only (911 / safety contact / backup buttons; plain names and numbers in print); `**bold**` renders as text (`inlineSegments`), each rule's first sentence is bold; number links get a 44px tap area; Childhelp's button is "Text GO to Childhelp" (no prefilled body: iPhone and Android differ); `SafetyHint` ("Something feel wrong? See who to tell.") on the ambassador's This week and the parent's home once published. **"Not set up" in Admin > Users:** an ACTIVE login sign-in refuses because no role it holds has its profile (`notSetUpReason` in `src/lib/users/not-set-up.ts`, same `fallbackView` as sign-in) shows a red badge with the reason and is counted in the "Not set up (N)" filter (`?show=not-set-up`); saving Roles makes the missing profile and clears it (Save roles works with nothing changed while a ticked role lacks its profile). **Roles makes an ambassador profile only for 18 or over** (QA 2026-12-27): `setUserRoles` needs `dateOfBirth` and stores it; under 18 is refused and pointed to Admin > Ambassadors > Create Ambassador (parent consent). **"No date of birth"** badge and filter (`?show=no-dob`, `noDateOfBirth`) list ambassador profiles without one, so staff can ask and add it with Edit on Admin > Ambassadors; how they're treated is unchanged (isMinor still reads no date of birth and no parent details as an adult). Archived channels can't be changed either (edit, reply edit, delete, attachment removal refused: `channelArchived`).
- **Ambassador age when approving and editing (QA 2026-12-27):** rules in `src/lib/ambassador-age/core.ts` (tested). Approving (`updateAmbassadorStatus` APPROVED) needs a known age: a date of birth, or a Get Involved age band (`Prospect.ageRange` via `user.journeyProspect`, kept on purpose; those people aren't asked for a date of birth). An under-18 is approved only once a parent agreed (`parentalConsentGiven` or a consent row with `givenAt`). Admin Edit (`adminUpdateAmbassador`): an empty date field never clears a stored date; a change that moves someone across 18 (judged against `isMinor()` before the edit) returns `confirmAge` and saves only with `confirmAgeChange=1`, audited `AMBASSADOR_AGE_CHANGED` with old and new dates; moving to under 18 with no parent email on file returns `needParent` (the dialog shows parent fields), stores the parent, sets `parentalConsentGiven` false and opens/emails a consent request (`openConsentRequest`/`emailParentLink`; sign-in stays off until the parent agrees), unless a parent already agreed before. Impossible dates (2001-02-31) are refused (`validYmd`), also in `setUserRoles`. **Correcting a mistake:** a move to 18 or over closes any request the parent hasn't said yes to (`AmbassadorParentConsent.closedAt`, `closesOnAdult`; a no is closed too and stays on record), audited `PARENT_CONSENT_CLOSED`: a closed request blocks neither sign-in (`consentBlocksSignIn`) nor approval, Send again is refused, the list shows "No parent consent needed: 18 or over", and the emailed link says "No longer needed" (`CONSENT_CLOSED_LINE`). A new request (`openConsentRequest`) clears `closedAt`. The parent details come off too when the last `AMBASSADOR_AGE_CHANGED` row was the move to under 18 that added them (`parentAdded` + SHA-256 `parentEmailHash`, unchanged since, no parent login, no yes); otherwise they stay. **Already under 18 with no parent's answer** (no parent email, or no request / only a closed one; `parentAskNeeded`): Edit shows the parent fields (filled from what's stored) and saving sends the request (`sendParentRequest`, audit `PARENT_CONSENT_REQUESTED`); blank parent fields save the other changes without asking. Admin > Users: a login with a Get Involved band and no date of birth is left out of "No date of birth" and its row shows "Age group: 18 to 24" (`ageGroupLine`).
- **No age on file (QA 2026-12-27):** `rolesForAge(null)` offers no roles (never an assumed 25-55). The call record shows "Their age" first (`AgeOnCall`, `setAgeOnCall`: host or admin, only while no age is stored, adults only, audit `PROSPECT_AGE_SET_ON_CALL`); "Under 18" saves nothing, tells the host a parent must sign them up, and notifies admins. `chooseRole` refuses with `AGE_FIRST` while no age is stored.
- **Coach path, Release 2: the coach's side** (built 2026-12-26): `/coach/onboarding` ("Coach path" in the sidebar, shown until Ready whatever the old `coachStatus`) is three boxes (Meet us, Coach Ready, Practice night) and one next step (`coachView` in `src/lib/coach-path/boxes.ts`, tested). The next step sits at the top. The coach ticks nothing. The only button is Coach Ready ("Try it again" straight to the round when every quiz is finished but questions are left, `coachReadyRetry`); when the next step is ours the box says "Our turn" and the page "Nothing for you to do right now. We'll contact you about the next step." with no button; Meet us lists only what's left; a course not open yet says "Coming soon" (no promise of an email). Each box shows how long it takes and what really happened, also for an override-Ready coach (who keeps the Coach Ready button and gets no badge). Ready + passed shows the "Coach Ready badge" ("You did it, <first name>"; small pop-in only without reduced motion, `.coach-badge-in`). A coach who already has young people sees "You keep everyone you already have". A NOT_CLEAR check shows no boxes, only "Please get in touch with the team about your next step." Photo and bio are one optional line, not a step. **Coach Ready course** is picked by an admin on `/admin/coach-path` (FeatureConfig `COACH_PATH` `settings.courseId`, `setCoachReadyCourse`; hidden from Admin > Features); the box opens only when that course is published, open to coaches and has quiz questions (`courseOpenForCoaches`). Pass = every question in every LESSON_QUIZ of the course answered right by the coach at least once (`best`; a shown answer doesn't count), checked when a right answer is saved and when the page loads (`checkCoachReadyPass` in `coach-ready.ts`), written once to `coachReadyPassedAt`, never undone. **`publishCourse` refuses any course with `[placeholder]` text** (lesson titles, text, exercises, quizzes; markdown links, pictures and tick boxes don't count; `coursePlaceholderProblems`). The old checklist: nothing deleted or switched off; coaches don't see it; the admin coach page tab is now a read-only "Earlier checklist" (status + date, inactive steps with rows included) and `/admin/coach-path` shows counts per old step.
- **Coach roles in the Get Involved journey (Release 2 part 2, 2026-12-26):** coach roles (`isCoachRole` = COACH, COACH_SERVICE_PROVIDER, RESOURCE_CENTER_OWNER, i.e. a COACH login) get no assessment email and no orientation video. On the call record the host picks the role, the role's questions appear, and the host types each answer (required there, `coachAnswerErrors`); `chooseRole(..., coachAnswers)` stores them in `assessmentAnswers` + `assessmentSubmittedAt` and moves straight to ORIENTATION_COMPLETED (`statusAfterRoleChosen`; `JOURNEY_TRANSITIONS` allow it from the earlier steps). The person gets one email with the link to Join (`emails/coach-join.ts`, `sendCoachJoinLink`); a role change on the record to a coach role does the same without answers. `journeyPosition`, `journeyStages` and `railSteps` skip Assessment and Orientation for coach roles, so old assessment/orientation links forward to Join. Join itself (terms, payment as configured) is unchanged. The coach call questions are `COACH_CALL_QUESTIONS` in core.ts (owner-approved; default for the three coach roles; a saved question still in `[bracket]` text takes the default, a written one is never replaced); each shows a host-only "Listen for" line while its text is the default (`coachQuestionHint`, never saved or emailed). Questions still in `[bracket]` text are not shown to the host or required (`coachQuestionsToAsk`; none left = one line pointing to Role Settings). A failed join email is reported to the host; admins have "Resend the link to join" on the record (`resendCoachJoinLink`, 1 a minute). One reminder 3 days after the link (`Prospect.joinLinkSentAt`/`joinReminderSentAt`, cron `coachJoinReminders`, respects Stop; one per person ever, a resend or role change never clears `joinReminderSentAt`).
- **Coach fee + discount codes** (built 2026-12-27, local; goes live only on Pervis's yes): coach roles with a ONE_TIME price (`coachFeeAfterJoinCents`) no longer pay at Join (`paysAtJoin` replaces `isPaidRole` for the Join/payment steps). Join says "Coach fee: $99, once. You pay it once you're approved, not today." plus the order (`COACH_ORDER_LINE`: meet us, Coach Ready, practice night, then the background check last) and `REFUND_RULE_LINE` ("You only pay once you're approved, so the fee isn't refunded."), and the login is made at once; accepting opens a PENDING MANUAL `ProspectPayment` with `dueAfterJoin` (`openCoachFee`). **Fee and check order (Pervis 2026-12-27):** the fee is due while the coach is Ready: `syncCoachFeeDue` (run from `refreshCoachReady` after readyAt is written) sets `dueAt` while Ready and clears it on an open fee while not Ready (so a coach who stops being Ready before paying loses the card, and fees made due under the old Meet us rule hide until Ready). Ready never reads the fee (guard test in `discounts/core.test.ts`). A fee-row coach takes no NEW ambassadors until the fee is paid, covered or recorded: `coachMayTakeNewAmbassadors` / `NEW_AMBASSADOR_COACH_WHERE` (Ready AND no open fee, `OPEN_COACH_FEE_WHERE`) is the one check on every new-ambassador path and the "place with a coach" list (which names the Ready coaches left out, "Ready, fee due"); `newAmbassadorRefusal` gives the words. Under-18 calls and being a second adult stay on `READY_COACH_WHERE` alone. Staff see "Ready, fee due" on the coach card and /admin/coach-path. The coach sees the fee card (`CoachFeeCard`, with "You're approved. Once your fee is settled, you can welcome new ambassadors.") under the next step on `/coach/onboarding` and on the coach home until settled (`coachFeeShowing(pay, ready)`; coaches from before have no row, so no fee). One reminder 7 days after it's due (`coachFeeReminders` in the journey cron). **Codes** (`DiscountCode`, `DiscountUse` HELD/USED/RELEASED, `PaymentAttempt`, `DiscountCodeTry`; `PaymentMethod.COVERED`; new `ProspectPayment` columns list/discount/amountDue cents, dueAt, feeReminderSentAt, refunded*): one-time fees only, adults only (no code box for under-18s). Rules in `src/lib/discounts/core.ts` (tested): amounts always worked out on the server (`priceAfter`; anything left under the $2.99 card minimum is covered too, and said so), `codeRefusal` (off, ended, wrong role, someone else's, used up, one per person), and one failure line `CODE_NOT_WORKING` for every reason; tries limited per person and IP in memory and in `discount_code_tries` (`typedCode`). Claims in `server.ts` lock the payment row first, then the code row (`FOR UPDATE`), so two people can't take the last use. Online: applying holds a use for 30 minutes; each Pay makes a `PaymentAttempt` with the exact amount (`prepareCheckout`; a lapsed hold is claimed again and a code that no longer works is dropped with a message); the Invo webhook matches the attempt by `client_request_id` and accepts ITS amount (falls back to the old matching for rows without one); coach fee rows settle through `settleCoachFee` (receipt email: fee, discount, paid, refund line when something was paid). A paid order is never refused; breaking a code rule after a lapsed hold alerts admins (`overLimit`). $0 finishes with no checkout and no staff step (method COVERED). Manual path: the hold has no end until staff record the payment or remove the code. Cancel from checkout ends the hold. Not a fit releases holds. **Staff** (ADMIN, not while viewing as someone, audit-logged; actions `src/lib/actions/discount-codes.ts`): `/admin/discount-codes` (Finance; make with defaults coach roles, 90 days, 1 use, app-made code with no look-alike characters; on/off; once used only end date, uses, note and on/off change; delete only if never used; who used it, totals by reason, CSV, "what a person would pay"); coach record panel "Coach fee" with "Give a discount" (a one-use code for that person, applied at once; the whole fee settles as COVERED), Remove code, "Record a refund"; `/admin/journey-payments` shows "Fee due" rows only once due, discounted amounts, the staff refund line (`STAFF_REFUND_LINE`: the same rule, "Record a refund only for a mistake or a double payment."), Remove code, Record a refund. A refund only records (`REFUND_RECORD_CONFIRM`): payment REFUNDED, the use stays USED, login and Ready unchanged. Coach actions `src/lib/actions/coach-fee.ts`. **Coaches who accepted under the old rules** (paid at Join: PAYMENT_PENDING or PAYMENT_COMPLETED, no login) can still create their login (`canCreateLogin`); `moveOldFeeToNewRules` (inside the login transaction) makes an unpaid row the coach fee (due after Meet us; an old open checkout paid later is still accepted) and keeps a paid one COMPLETED, never charged again. **Price never rises silently:** `prepareCheckout` works a lapsed hold's price out from the code as it is now and returns `PRICE_CHANGED` (row updated, nothing opened) whenever it would charge more than the row showed. A code with any HELD or USED use can't be deleted (checked under the code row lock; edits take the lock too). End dates are the end of that day in America/Chicago (`chicagoEndOfDay`/`chicagoYmd`, daylight time handled). A discount given by the team can't be replaced by typing another code (`GIVEN_BY_TEAM`). Fee reminders go only to ACTIVE logins. When the fee card has a Finish or Pay button, the coach path's top box says "Next: finish your coach fee below." (display only). **Placeholder terms** (`src/lib/get-involved/terms-ready.ts`): terms with `[placeholder]` text can't be accepted for ANY role (page and `acceptTermsAndJoin`): "We're finishing the terms for this role. Our team will be in touch when they're ready."; admins get one notice per person; the record says "Waiting for the <role> terms"; Role Settings marks every such role "Not ready" (role list, phone picker, heading) and names the bracketed text still to write under the terms (`termsNotReadyLine`, rule `termsNotReady` in browser-safe `terms-check.ts`, tested), and lists who is waiting (no automatic email when terms are saved) and counts people who accepted placeholder versions (nobody is asked to re-accept).
- **Second adult in weekly groups (coach path part 3, built 2026-12-27, local):** `AmbassadorGroup.secondAdultUserId` (nullable, `onDelete: SetNull`: a deleted login leaves the group in place). Required on a coach's first group (no group before, archived ones count) and on any NEW group with an under-18 when it's created; optional otherwise; existing groups unchanged (`secondAdultRequired` in `src/lib/groups/second-adult.ts`, tested). Who: a Ready coach (`READY_COACH_WHERE`) or an active admin, never the group's own coach, never anyone with a NOT_CLEAR check (admin or not), checked on the server (`checkSecondAdult`; picker lists Ready coaches first, then admins: `eligibleSecondAdults`). They get the chat, the calendar invites and the meeting link only (`chatUserIds(..., secondAdultUserId)`, `calendarUserIds`, the group .ics); no register, no group pages, no ambassador records. Being in the chat gives no private route to an under-18: minor-dm and `dmEmail` read the minor's coach from `Ambassador.coachId` only (test in `second-adult.test.ts`). Chat/invite seats are kept in step by `syncGroupMembership` (`src/lib/groups/sync-server.ts`; `alsoManaged` = an old second adult who must leave). The group's own coach chooses one on the group page while it has none; once set, only admins (ADMIN, not while viewing as someone) change it, on the coach record, "Weekly groups" (`setGroupSecondAdult`, audit `GROUP_SECOND_ADULT`). The change and the seat update run in ONE transaction (`changeSecondAdult`), so a failed chat/invite update saves nothing. The chosen person gets a bell notice, push and one email ("<coach> asked you to be the second adult for <group>": day, time, next meeting, link, "Can't do it? Tell <coach> or our team."; no under-18 names; `second-adult-notify.ts`, `second-adult-emails.ts`); the replaced one a bell notice. No under-18 joins a group with no second adult: `addGroupMembers` and bringing an archived group back refuse (`under18NeedsSecond`); current members carry on. `/admin/coach-path` counts and lists active under-18 groups whose second adult is missing, has their login off or is NOT_CLEAR, with the reason (`secondAdultGap`; nothing blocked). Another coach opening a group page goes to `/coach/groups`. A NOT_CLEAR background check removes that person as second adult everywhere at once (chat and future invites), each group on its own, and always tells every admin with the group names, naming any group it couldn't fix ("Remove them by hand now."; the admin who saved the check sees it too) (`dropNotClearSecondAdult`, called from `recordBackgroundCheck`); losing Ready otherwise changes nothing. **@mention list** (`getMentionableUsers`): emails go only to admins, a weekly group's own coach (in its chat) and a coach for their own ambassadors; a parent shows by the name on the child's record or "<child>'s parent", never an email. Ambassadors (This week) and parents (home) see "Led by <coach> with <second adult>" (`groupAdultsLine`, names via `adultName`, never an email).
- **Ambassador three-step checklist (Release C, built 2026-12-30, switch `RELEASE_C_ON` in `src/lib/release-c-switch.ts`):** Talk to your coach (both the coach and the ambassador typed in a direct message they share, or the coach/an admin pressed "We've talked", "...with their parent included" for 17 and under, audited `AMBASSADOR_COACH_TALKED` with who pressed it), First group meeting (marked PRESENT), First lesson (any lesson COMPLETED). The ambassador ticks nothing. Rules `src/lib/ambassador-checklist/core.ts` (tested), server `server.ts`. The three task rows (`COACH_TALK`, `FIRST_MEETING`, `FIRST_LESSON`) are made once, INACTIVE and not required, picked by type in code, hidden from and locked in the onboarding config, so anything reading active tasks (and the old checklist after an undo) never sees them; the old five rows and their progress are untouched. Steps are SAVED only where things happen (DM posts/replies, the register, finishing a lesson, "We've talked"), on the ambassador's own pages, and in the journey cron (25 Getting started people per run, oldest checked first, `checklistCheckedAt`); admin pages and lists only work them out (`checklistView(s)`, never writes). All three done + PENDING: the same checks as an admin approving (`approvalBlocked` + `approvalAgeRefusal`); pass = APPROVED via a guarded `updateMany` (two events, one change), audit `AMBASSADOR_AUTO_APPROVED`, a bell to admins and the coach; blocked = stays PENDING, the reason shows on the admin person page, one bell (`checklistBlockedAt`). Never touches ON_HOLD/INACTIVE/COMPLETED. People created before the insert-only `AMBASSADOR_CHECKLIST_START` audit row are filled in quietly (audit row, no bells). The coach is always told: `coachAssigned` on every path that creates an ambassador or changes their coach (guard test `coach-told-gate.test.ts`) sets `coachSince` (the 3-day clock), clears the alert, and tells the coach once (`coachToldAt`; bell + push + email, no contact details; a coach who made them themselves isn't told; a paused coach isn't told, admins are; a coach who also invited them gets the bell/push and the "joined your team" email with a "Say hello" button instead of a second email). Admins get one "No contact from their coach yet" bell 3 days after `coachSince` with no talk (`noContactAlertAt`, only people created after the start, not On hold/Inactive/Completed). Known limit (accepted by QA): Talk to your coach is ticked once for good, so if they already talked with an earlier coach, a new coach never triggers the 3-day alert (the new coach is still told by bell, push and email). All three done but still Getting started (a check holds them): the ambassador sees "We're finishing setting up your account..." (`SETTING_UP_LINE`) and the coach "All three are done. Our team is finishing their account."; the reason shows on the admin record only. The old "Onboarding Progress" card on /ambassador filters the Release C rows out whatever the switch says (`OLD_STEPS_PROGRESS_WHERE`, test `old-list-leak.test.ts`). A refused `?to=` link shows its error on the messages page. Ambassadors see "Getting started"/"Active" (`ambassadorStatusLabel`), one next step on /ambassador (`NextStepCard`) and each step once on /ambassador/onboarding (`ChecklistList`); "Message <coach>" opens `/ambassador/collaboration/messages?to=<userId>` (also `/coach/...`; `openWith`, the server applies the usual DM rules). The welcome page and E11 say the same first step (`talkToCoachLine`). Coach's ambassador page: `CoachChecklistCard`. Counts card "Ambassador journey" on /admin/ambassadors (`counts.ts`; numbers only; "Not recorded before <date>" notes). Action `markCoachTalked` (`src/lib/actions/ambassador-checklist.ts`). Undo = the switch set to false.
- **Interest assessments, stage 1 (built 2026-12-30, plan `leadership-course/assessments/build/BUILD-PLAN.md` section 11; switches `INTERESTS_STAGE_1..4` in `src/lib/interests-switch.ts`, undo = stage 1 false):** two short public assessments, `/start/young-adults[/slug]` (16 to 24) and `/start/coach[/slug]`, ending in a results page built only from the answers and an invitation. Content (every visitor word, including button text in its `ui` block) is JSON in `InterestVersion` (DRAFT/LIVE/RETIRED, one LIVE per kind, `revision` guards publish); seeds `src/lib/interests/seeds/*.json` go in once as version 1 drafts when an admin first opens `/admin/assessments` (`ensureInterestSeeds`). `buildResult(content, answers)` (`result.ts`, pure) is tested line for line against the sample's six people (`samples.json`, made from the sample's own scoring) and over every combination against a separate reference. **Closed means closed:** `openingProblems(kind)` (`server.ts`) needs every stage switch on, FEATURES.INTERESTS on (created OFF), the kind's own Open toggle, real Privacy Policy and Terms (not missing, not the seeded default, no `[placeholder]`), the safety contact + backup filled in and a LIVE version; a closed page sends no assessment content at all (`InterestClosed`), and the Features page can't get round it. Stage 1 ships with stages 3/4 off, so live can't open. **Answers never leave the browser** (sessionStorage per version); `POST /api/interests/event` counts only an event name or `Q:<question id>` of that version (`event.ts`; per IP limit, always 204, fire and forget) into `InterestTally` (per Central day, kind, version, the shown inviter). Who is shown on a link: `interestReplier` (ACTIVE, invite page on, never a paused or NOT_CLEAR coach; a coach replies on the coach one, on the young one only when Ready; an ambassador is shown but the team replies). Admin preview of any version as any link: `/admin/assessments/preview/[kind]?v=&slug=` (admins, never while viewing as someone). Stage 3/4 choices (book, write) show "This part isn't switched on yet." Tests: `src/lib/interests/*.test.ts`.
- **Interest assessments, stage 2: the word editor** (built 2026-12-31, plan section 7; switch `INTERESTS_STAGE_2`, undo = stage 2 false): admins edit a DRAFT at `/admin/assessments/edit/[id]` (never while viewing as someone; "Edit draft N" on `/admin/assessments`). Every text in the content is a field (`textFields` in `src/lib/interests/editor.ts` walks the content, in the kind's seed key order because jsonb reorders keys), except what `placeKind` says by PLACE: code values, the four age choices (shown as plain text, "Fixed, because the under-18 rules depend on it", `fixedTexts`, refused on the server) and question 1's text (it is the title: the title box writes both). The test `every string is a field or on the NOT_FIELDS list` fails on any new unlisted text. Every field has a plain label saying where it shows and when (`LABELS`/`answerLabel`; `unlabelledFields` must stay empty), and every `{word}` its meaning beside the box (`WORD_MEANING`). Fields are grouped by where they show; scored questions swap an answer's low / medium / high (`setLevel`). Problems are shown at each field with links from a list (`editProblems`: empty required text (invisible characters alone count as empty, `isBlank`), over its limit, unknown `{word}` per field from `WORDS`, a low or medium answer without a next line and step); a draft saves with problems, Publish is blocked until there are none and the words are saved. `saveDraft` refuses anything but text changes and level swaps (`editRefusal`) and an older `revision`: "Changed by {name} at {time} CT. Yours weren't saved. Copy anything you want to keep first, then reload..." Preview (saved words) opens the stage 1 preview with the "Fill in" people. "Use this again" on a RETIRED version (`reuseVersion`), "Throw away draft" (`discardDraft`), make/publish all under the per-kind advisory lock, and publish/throw away write only `where { id, status: DRAFT, revision }` (saves don't take the lock; a miss throws and rolls back, `versions.test.ts`); unsaved words: the editor asks before any in-app link, Back (a same-page guard history entry) and leaving the site; on phones only the save state, Save and Publish (and errors) stay fixed; audit `INTEREST_DRAFT_MADE`, `INTEREST_PUBLISHED`, `INTEREST_USED_AGAIN`, `INTEREST_DRAFT_DISCARDED` (saves aren't audited). A visitor partway keeps the words they started with (content is loaded once; counts go to their version) until they reload. Adding, removing or reordering questions is not in this release. Actions `saveInterestDraft`, `reuseInterestVersion`, `discardInterestDraft` (staff, in pause-policy).
- **Interest assessments: new starting words** (2026-12-31): `ensureInterestSeeds` (same lock) also gives new seed words to a site whose only version is draft 1, never published, still exactly an earlier seed by value (`contentHash`: keys sorted, sha256; earlier seeds listed in `PREVIOUS_SEED_HASHES`, files kept in `seeds/previous/` for the tests only); written only `where { id, DRAFT, revision }`, revision up, audit `INTEREST_SEED_UPDATED`. Edited, live or retired: left alone. An edited draft 1 that BEGAN from earlier starting words shows "Start again from the new wording" on `/admin/assessments` (which seed it began from: `seedOrigin`, the newest INTEREST_SEEDED (entityId = kind) / INTEREST_SEED_UPDATED / INTEREST_DRAFT_RESTARTED / INTEREST_DRAFT_MADE (entityId = version) audit row's `seed` hash; an INTEREST_SEEDED row without one = the Dec 30 seed; unknown = not shown) (`restartFromNewWording`, same rule on the server, action `restartInterestDraft`: refused if the revision moved; the replaced words are kept in the `INTEREST_DRAFT_RESTARTED` audit row). When the seeds change again: add the old hash to `PREVIOUS_SEED_HASHES`, the old files to `seeds/previous/`, and regenerate `samples.json` by place (old seed text -> new seed text). Tests `seeds.test.ts`.
- **Interest assessments: 10 questions** (2026-12-31): the typed last question is gone from the seeds (`contentProblems` allows zero or one `text` question, and it must be last, so older 11-question versions stay valid; `ui.seePage`/`ui.skip` are optional and hidden in the editor without a typed question). When the last question is a tap one, tapping finishes (`advance`/`finish` in `interest-flow.tsx`: FINISHED and OWN_WORDS counted once per visit, Back reaches question 10 with its answer kept; a typed text left in saved answers is dropped and never shown). The "You said, {quote}" reply sits in the invitation: young adults above its heading (every age), coaches after the opening paragraph and fee line, before the question; none for "Nothing really". Proofs: the answer the advice comes from (under 3 points) isn't also praised while two other proof lines remain (`buildResult`). `samples.json` is made from the sample page's own scoring: `node scripts/interests/samples-from-sample.mjs ../leadership-course/assessments src/lib/interests/samples.json` (rerun after every seed copy; the hand-worked tests read their words from the seeds). Earlier seeds in `seeds/previous/` (Dec 30 and 44c7b8e, both 11 questions). Tests `ten.test.ts`.
- **Schema health check** `/api/health` (public): `{ version, schema: 'ok' | 'behind' }`. The container starts even if its startup `prisma db push` fails, so this asks the database with tiny read-only probes of what recent releases added (`SCHEMA_PROBES` in `src/lib/health/schema-check.ts`; cached a minute, one run at a time, 5 s timeout = behind; never error text or data). **When a release adds a table, column or enum value, add a probe for it.** Check it after every deploy that changes the schema. `/api/version` stays database-free (the home-screen app polls it).
- **Public pages show a "Back to my dashboard" bar to signed-in people** (`BackToAppBar` in the public layout): the home-screen app has no back button.
- **Get Involved / One-A-Day** (phase 1, phase 2/3 foundation): coaches and ambassadors share `/join/[slug]` invite links, prospects book discovery calls with admin or coach hosts; see the Get Involved section below


## Tech Stack

- **Framework:** Next.js 14 with App Router
- **Language:** TypeScript (strict mode)
- **Database:** PostgreSQL with Prisma ORM
- **Auth:** NextAuth.js v5 (beta) with credentials provider
- **Styling:** Tailwind CSS
- **Validation:** Zod schemas
- **Icons:** Lucide React

## Key Architectural Patterns

### Server Components vs Client Components

- **Server Components** (default): Used for data fetching pages. File: `page.tsx`
- **Client Components**: Used for interactivity. File: `*-client.tsx` with `'use client'` directive
- Pattern: Server component fetches data, serializes it, passes to client component

### Data Serialization

Prisma returns complex types that can't be passed directly to client components:
- `Date` objects → Convert to ISO strings: `date.toISOString()`
- `Decimal` objects → Convert to numbers: `decimal.toNumber()`
- Always serialize data in the server component before passing to client

### Server Actions

All data mutations use Next.js Server Actions in `src/lib/actions/`:
- Each action file handles a specific domain (ambassadors, events, etc.)
- Actions use `'use server'` directive
- Pattern: Validate with Zod → Check auth → Perform DB operation → `revalidatePath()`

### Authentication Flow

```typescript
const session = await auth()
if (!session || session.user.role !== 'COACH') {
  redirect('/login')
}
```

Session includes: `id`, `email`, `role`, `coachId` (for coaches), `ambassadorId` (for ambassadors), `isImpersonating`, `originalAdminId`, and `impersonatingAt` (when admin is impersonating)

**Rate limiting (in `src/lib/auth.ts`):**
- 5 failed login attempts per email triggers a 15-minute lockout
- Implemented as an in-memory `Map` — suitable for single-instance; switch to Redis for multi-instance
- Constants: `MAX_ATTEMPTS=5`, `WINDOW_MS=15min`, `LOCKOUT_MS=15min`

**Password reset (in `src/lib/actions/password-reset.ts`):**
- `requestPasswordReset(email)` — generates a 64-char hex token, stores in `password_reset_tokens`, sends email
- `validateResetToken(token)` — validates token exists, not used, not expired, user is ACTIVE
- `confirmPasswordReset(token, password)` — validates token + password, updates password + marks token used in a single `$transaction`
- Token expiry: 60 minutes; old unused tokens are invalidated on new request
- Password rules: min 8 chars, at least one uppercase, one lowercase, one number
- Email utility: `src/lib/email.ts` — logs to console in dev, needs provider connected for production

## Database Schema Notes

### Key Models

- `User` - Authentication (has role: ADMIN, COACH, AMBASSADOR, or PARENT)
- `CoachProfile` - Extended coach data (linked 1:1 with User)
- `Ambassador` - Youth managed by coaches (ages 10-24, has profile fields, address, parent/guardian info)
- `Course` / `QuizQuestion` / `QuizOption` - Legacy training system (being replaced by LMS)
- `LMSCourse` / `LMSModule` / `LMSLesson` / `LMSContentBlock` - New LMS system
- `LMSEnrollment` / `LMSLessonProgress` / `LMSContentProgress` - LMS progress tracking
- `WeeklyGoal` / `IncomeEntry` - Goal and income tracking
- `SponsorshipRequest` - Funding requests
- `Event` / `EventRSVP` - Event management
- `MessageThread` / `Message` - Messaging system
- `ResourceCenter` / `ResourceCenterApplication` - Resource centers
- `BusinessExcellenceCRM` / `WebsiteContentStatus` / `OutreachActivityTarget` - Business tools

### Business Tools Models

- `FeatureConfig` - Feature toggles per role (isEnabled, enabledForCoaches, enabledForAmbassadors)
- `UserFeaturePermission` - Per-user feature overrides with granted boolean
- `CRMPipelineStage` / `CRMContact` / `CRMDeal` / `CRMActivity` - CRM system
- `Project` / `Task` / `ProjectMilestone` - Project management
- `CollaborationChannel` / `ChannelPost` / `ChannelPostReply` / `ChannelMember` - Discussion channels
- `PostReaction` - Emoji reactions on posts/replies (13 supported emojis)
- `PostMention` - @mention tracking with read status
- `PostAttachment` - File attachments linked to posts/replies
- `MeetingLink` - Meeting URLs (Zoom, Google Meet, Teams)
- `SharedDocument` - Document sharing with role-based access
- `TimeEntry` / `TimeEntryChange` - Time tracking: one row per timed stretch (running = no `endTime`), plus an edit history. Shared projects (`Project.isShared`) are admin-made and offered to coaches and ambassadors; only coaches can add personal ones. Admin view at `/admin/time`
- `CalendarEvent` / `EventAttendee` - Scheduling and calendar
- `KBCategory` / `KBArticle` - Knowledge base with publishing workflow

### Coach Prospect Pipeline Models

- `Prospect` - Prospective coach tracking through onboarding pipeline
- `ProspectStatusHistory` - Audit trail of status changes
- `ProspectPayment` - Payment tracking (Stripe, PayPal, Manual)
- `AdminNotification` - In-app notifications for admins

### Security Models

- `PasswordResetToken` - One-time password reset tokens (`token` TEXT UNIQUE, `expiresAt`, `usedAt` nullable). Table: `password_reset_tokens`. Cascade-deleted when `User` is deleted.

### Important Field Names

Be careful with these schema-specific names:
- Coach status: `coachStatus` (not `status`) - values: `ACTIVE_COACH`, `ONBOARDING_INCOMPLETE`
- Ambassador status: `status` - values: `PENDING`, `APPROVED`, `INACTIVE`, `COMPLETED`, `ON_HOLD`
- Resource center app field: `resourceCenterApp` (not `resourceCenterApplication`)
- RSVP status: `status` (not `response`) - values: `YES`, `NO`, `MAYBE`
- Sponsorship status: `SUBMITTED`, `UNDER_REVIEW`, `APPROVED_FULL`, `APPROVED_PARTIAL`, `PAYMENT_PLAN`, `NOT_APPROVED`
- Sponsorship amount: `amountRequested` (not `requestedAmount`)

## File Organization

```
src/app/(dashboard)/
├── admin/           # Admin routes (/admin/*)
│   └── [feature]/
│       ├── page.tsx              # Server component
│       └── [feature]-client.tsx  # Client component
├── coach/           # Coach routes (/coach/*)
│   └── [feature]/
│       ├── page.tsx
│       └── [feature]-client.tsx
└── ambassador/      # Ambassador routes (/ambassador/*)
    └── [feature]/
        ├── page.tsx
        └── [feature]-form.tsx    # Client form components

src/lib/actions/     # Server actions
src/components/
├── providers.tsx    # SessionProvider wrapper (required for useSession)
├── collaboration/   # Slack-like messaging components (EmojiPicker, ReactionBar, MentionInput, etc.)
├── dashboard/       # Header with impersonation, Sidebar
└── ui/              # Reusable UI components (dropdown-menu, dialog, checkbox, etc.)
```

## Common Patterns

### Creating a New Feature

1. Add models to `prisma/schema.prisma` if needed
2. Run `npx prisma db push` to update database
3. Create server actions in `src/lib/actions/[feature].ts`
4. Create page at `src/app/(dashboard)/[role]/[feature]/page.tsx`
5. Create client component at `src/app/(dashboard)/[role]/[feature]/[feature]-client.tsx`
6. Add route to sidebar in `src/components/dashboard/sidebar.tsx`

### Form Handling

```typescript
// Client component
const handleSubmit = async (e: React.FormEvent) => {
  e.preventDefault()
  setIsSubmitting(true)

  const formData = new FormData()
  formData.set('field', value)

  const result = await serverAction(formData)
  if (result.error) {
    setError(result.error)
  } else {
    // Success handling
  }
  setIsSubmitting(false)
}
```

### Server Action Pattern

```typescript
'use server'

import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'

const schema = z.object({
  field: z.string().min(1),
})

export async function myAction(formData: FormData) {
  const session = await auth()
  if (!session || session.user.role !== 'COACH') {
    return { error: 'Unauthorized' }
  }

  const data = { field: formData.get('field') as string }
  const validated = schema.safeParse(data)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message }
  }

  try {
    await prisma.model.create({ data: validated.data })
    revalidatePath('/coach/feature')
    return { success: true }
  } catch (error) {
    console.error('Error:', error)
    return { error: 'Operation failed' }
  }
}
```

## Commands

```bash
npm run dev          # Start development server
npm run build        # Production build
npx prisma studio    # Database GUI
npx prisma db push   # Push schema changes to DB
npm run db:generate  # Regenerate Prisma client after schema changes
npx prisma db seed   # Seed demo data
```

**Prisma CLI and DATABASE_URL:** the Prisma CLI reads `.env` only — `.env.local` is a
Next.js convention it does not know about. `DATABASE_URL` is therefore kept in **both**
files (identical values) so the commands above work as written. Both files are
gitignored. If you change the database, change it in both places.

**ESLint versions are pinned to match Next 14.** `eslint@^8.57.1` +
`eslint-config-next@^14.2.35`. Do not upgrade these independently: `next lint` in
Next 14 uses the ESLint 8 legacy API, and `eslint-config-next` 16 ships flat-config
only, so ESLint 9 + config 16 makes `next lint` — and therefore `next build` —
fail with `Invalid Options: Unknown options: useEslintrc, extensions`.

**`_custom_migrations`:** this table is created by raw SQL in
`src/app/api/admin/migrate/route.ts` and is declared in `schema.prisma` as the
`CustomMigration` model **only** so `prisma db push` does not treat it as drift and
drop it. Do not remove that model — without it, a push wipes the migration history
and every custom migration re-runs.

## Demo Credentials

Local/seeded databases only. On production these three accounts have different, strong passwords (changed 2026-11-14), held by the owner.

- **Admin:** admin@stageoneinaction.com / admin123
- **Coach:** coach@stageoneinaction.com / coach123
- **Ambassador:** ambassador@stageoneinaction.com / ambassador123

## Known Considerations

1. **Date handling:** Always serialize dates before passing to client components
2. **Decimal handling:** Use `.toNumber()` for Prisma Decimal fields
3. **Set iteration:** Use `Array.from(new Set(...))` not spread operator for Sets in strict mode
4. **User name:** The User model doesn't have a `name` field - use `email` or get name from CoachProfile

## Code Style

- Functional components with hooks
- Tailwind CSS for styling (no CSS modules)
- Lucide React for icons
- No emojis in code unless explicitly requested
- Prefer editing existing files over creating new ones
- Keep solutions simple - avoid over-engineering

## UI Design Patterns

### Authentication Pages

The login and forgot-password pages use a modern design with animations:

**Layout (`src/app/(auth)/layout.tsx`):**
- Dark gradient background (primary-900 to primary-950)
- Animated floating orbs with `animate-pulse-glow`
- Decorative geometric shapes with `animate-float` and `animate-float-delayed`
- Subtle grid pattern overlay

**Card Style:**
- Glassmorphism effect using the `.glass` CSS class
- Rounded 3xl corners with shadow
- Staggered slide-up animations for content

**Form Inputs:**
- Custom styled inputs (not using the Input component)
- Icon prefixes (Mail, Lock icons from Lucide)
- Focus states with color transitions and ring effects
- Show/hide password toggle

**Buttons:**
- Gradient backgrounds with shadow glow
- Shimmer effect on hover
- Scale transform on hover
- Arrow icon animation

**Animation Classes (defined in `globals.css`):**
- `animate-float` / `animate-float-delayed` - Floating motion
- `animate-pulse-glow` - Pulsating glow effect
- `animate-gradient` - Shifting gradient background
- `animate-slide-up` - Slide up entrance
- `animate-fade-in` / `animate-scale-in` - Fade/scale entrance
- `animation-delay-100` through `animation-delay-500` - Staggered delays
- `.glass` - Glassmorphism with backdrop blur

## Admin Impersonation

Admins can view the app as any coach or ambassador:

1. Click profile dropdown in header
2. Select "Login as User" → choose a coach or ambassador
3. Session is updated via `updateSession()` (`src/lib/session-update.ts`, a direct POST to `/api/auth/session`; never `useSession().update()`, which silently does nothing while the session is still loading) and the page then loads `/` in full, which sends each role to its own home (coaches still onboarding go straight to `/coach/onboarding`; a redirect from inside the streaming `/coach` page flashed "Application error")
4. An amber banner appears in the header showing "Viewing as: [email] ([role])"
5. To switch back, click "Switch Back" button in banner or profile dropdown → "Switch Back to Admin"
6. **Auto-expiry**: impersonation sessions are automatically reverted after 30 minutes; `impersonatingAt` timestamp in JWT is checked on every JWT callback
7. **Who can be picked**: anyone holding COACH or AMBASSADOR, as main role or in `extraRoles` (an admin who is also a coach is listed as "also an admin" and opens their coach view). The picker sends the view role; `getImpersonationData` and the `jwt` callback both re-check it with `loadRoleView`. The ADMIN view of another person is never opened, and you can't pick yourself (use the view switcher)

**Header Profile Name Display:**
The header displays the user's profile name (firstName + lastName) for coaches and ambassadors, fetched from `CoachProfile` or `Ambassador` model respectively. Falls back to email if name is not available. The dashboard layout (`src/app/(dashboard)/layout.tsx`) fetches the profile name and passes it to the Header component.

**Key files:**
- `src/lib/actions/impersonation.ts` - Server actions for impersonation
- `src/components/dashboard/header.tsx` - Dropdown menu with impersonation UI, displays profile name
- `src/lib/auth.ts` - JWT callback handles session updates, rate limiting, and impersonation timeout

**Session fields when impersonating:**
- `isImpersonating: true`
- `originalAdminId: string` - The admin's real user ID
- `impersonatingAt: number` - Unix timestamp when impersonation started (used for 30-min timeout check)
- `id`, `role`, `coachId`, `ambassadorId` - Set to the impersonated user's values

## Ambassador Profile Fields

The Ambassador model includes these profile fields:
- `photoUrl` - Profile photo URL
- `bio` - Bio text
- `instagramUrl`, `facebookUrl`, `twitterUrl`, `tiktokUrl`, `linkedinUrl`, `youtubeUrl`, `websiteUrl` - Social media links
- `address1`, `address2`, `city`, `state`, `postalCode`, `country` - Address fields
- `phone`, `phoneCountryCode` - Phone with country code
- `parentFirstName`, `parentLastName`, `parentEmail`, `parentPhone`, `parentRelationship` - Parent/guardian info (for under 18)
- `parentUserId` - Links to parent's User account

Updated via `updateAmbassadorProfile()` action in `src/lib/actions/ambassador-auth.ts`

## Enhanced Form Components

Reusable form components in `src/components/ui/`:

### PhoneInput (`phone-input.tsx`)
- Country selector dropdown with flags and dial codes (47 countries)
- Auto-formatting based on country-specific phone masks
- Returns: phone number, country code, and full formatted number

### PasswordInput (`password-input.tsx`)
- Show/hide password toggle
- Auto-generate secure password button
- Password strength meter (Weak/Fair/Good/Strong with color indicators)
- Requirements checklist (length, uppercase, lowercase, number, special char)

### DateOfBirthInput (`date-of-birth-input.tsx`)
- Separate Month/Day/Year dropdown selectors (no native date picker)
- Automatic age calculation and display
- Configurable min/max age validation (default: 10-24 for ambassadors)

### AddressInput (`address-input.tsx`)
- Structured fields: Address Line 1, Address Line 2, City, State/Province, Postal/ZIP Code, Country
- Country dropdown (US, Canada, etc.)
- Dynamic state/province dropdown for US and Canada
- Labels adapt based on country (ZIP Code vs Postal Code, State vs Province)

## Email Field Standards

All email input fields should use the placeholder `name@example.com` for consistency.

## Parental Consent Flow

When creating an ambassador under 18:
1. The form automatically shows the "Parent/Guardian Information Required" section
2. Required fields: Parent first name, last name, email, relationship
3. A User account with role `PARENT` is auto-created for the parent
4. Parent can log in and monitor their child's ambassador account
5. Ambassador record links to parent via `parentUserId` field

## Admin-Configurable Business Tools

Six feature modules with role-based and per-user access control:

| Feature | Feature Key | Coach Default | Ambassador Default |
|---------|-------------|---------------|-------------------|
| CRM | `CRM` | Enabled | Disabled |
| Project Management | `PROJECT_MANAGEMENT` | Enabled | Disabled |
| Collaboration | `COLLABORATION` | Enabled | Enabled |
| Time Clock | `TIME_CLOCK` | Enabled | Enabled |
| Scheduling | `SCHEDULING` | Enabled | Enabled |
| Knowledge Base | `KNOWLEDGE_BASE` | Enabled | Enabled |

**Key files:**
- `src/lib/actions/feature-config.ts` - Feature check functions
- `src/lib/feature-names.ts` - Feature key constants (FEATURES object)
- `src/app/(dashboard)/admin/features/page.tsx` - Feature toggle dashboard

**Checking if a feature is enabled:**
```typescript
import { isFeatureEnabled } from '@/lib/actions/feature-config'
import { FeatureDisabled } from '@/components/ui/feature-disabled'

// In a page.tsx server component:
const featureEnabled = await isFeatureEnabled('COLLABORATION', 'COACH', session.user.id)
if (!featureEnabled) {
  return <FeatureDisabled title="Collaboration" icon={MessageSquare} />
}
```

Note: the 14 older gated pages each inline their own copy of this denial markup.
`FeatureDisabled` is the shared component; new gated pages should use it.

The `isFeatureEnabled` function checks:
1. Is the feature globally enabled?
2. Does the user have a specific override? (UserFeaturePermission)
3. Is it enabled for the user's role?

## User Management & Per-User Permissions

Admins can create users and set per-user feature permissions:

**Key files:**
- `src/lib/actions/users.ts` - User CRUD and permission functions
- `src/app/(dashboard)/admin/users/page.tsx` - User management UI
- `src/app/(dashboard)/admin/users/users-admin-client.tsx` - Client component

**Permission levels:**
- **Default** - Use role-based setting (no override)
- **Grant** - Always allow access regardless of role default
- **Deny** - Always block access regardless of role default

**Database model:**
```prisma
model UserFeaturePermission {
  id        String   @id @default(cuid())
  userId    String
  feature   String   // "CRM", "PROJECT_MANAGEMENT", etc.
  granted   Boolean  // true = grant, false = deny
  @@unique([userId, feature])
}
```

**Setting permissions:**
```typescript
import { setUserFeaturePermission } from '@/lib/actions/users'

// Grant specific feature
await setUserFeaturePermission(userId, 'CRM', true)

// Deny specific feature
await setUserFeaturePermission(userId, 'CRM', false)

// Remove override (use role default)
await setUserFeaturePermission(userId, 'CRM', null)
```

## Collaboration System (Slack-like Messaging)

Slack-like team communication with channels, DMs, @mentions, and reactions:

**Key files:**
- `src/lib/actions/collaboration.ts` - All collaboration server actions
- `src/components/collaboration/` - Reusable UI components
- `src/app/(dashboard)/*/collaboration/channels/` - Channel pages per role
- `src/app/(dashboard)/*/collaboration/messages/` - DM pages per role
- `src/app/(dashboard)/*/collaboration/files/` - File management (Coach/Admin only)

**Route Structure:**
```
src/app/(dashboard)/[role]/collaboration/
├── page.tsx                    # Redirects to /channels
├── channels/
│   ├── page.tsx                # Channels list (server)
│   └── channels-client.tsx     # Channels UI (client)
├── messages/
│   ├── page.tsx                # DM list (server)
│   └── messages-client.tsx     # DM UI (client)
└── files/
    ├── page.tsx                # Files list (server)
    └── files-client.tsx        # Files UI (client)
```

**UI Components (`src/components/collaboration/`):**
- `EmojiPicker` - Popover with 13 emoji reactions
- `ReactionBar` - Display grouped reactions with counts
- `MentionInput` - Textarea with @mention autocomplete dropdown
- `ThreadPanel` - Slide-out panel for threaded replies
- `AttachmentPicker` - Modal to select/upload documents
- `MeetingLinkCard` - Card for Zoom/Google Meet/Teams links
- `MessageBubble` - Styled message with author, reactions, replies

**@Mention Format:**
- Stored in content: `@[Display Name](user:userId)`
- Parse with: `/@\[([^\]]+)\]\(user:([^)]+)\)/g`
- Render with: `renderMentions(content)` helper

**Supported Emojis:**
`+1`, `-1`, `heart`, `smile`, `laugh`, `thinking`, `clap`, `fire`, `eyes`, `check`, `x`, `question`, `celebration`

**Meeting Link Providers:**
`ZOOM`, `GOOGLE_MEET`, `MICROSOFT_TEAMS`, `CUSTOM`

**Key Server Actions:**
```typescript
// Reactions
addReaction(postId, replyId, emoji)
removeReaction(reactionId)

// Mentions
getMentionableUsers(channelId)
getUserMentions()
markMentionAsRead(mentionId)

// Attachments
attachDocumentToPost(postId, replyId, documentId)
removeAttachment(attachmentId)

// Meeting Links
addMeetingLink(channelId, postId, provider, url, title)
removeMeetingLink(linkId)
```

**Features:**
- Public/private channels with role-based access
- Direct messages (1:1 conversations)
- @mention autocomplete with user search
- Emoji reactions with grouped counts
- Threaded replies on posts
- Pin/unpin posts
- File attachments linked to SharedDocument
- Meeting link integration with auto-detection
- Shared documents with role-based visibility

## Knowledge Base

Articles and documentation for coaches and ambassadors:

**Key files:**
- `src/lib/actions/knowledge-base.ts` - Article and category actions
- `src/app/(dashboard)/admin/knowledge-base/` - Admin article management

**Article workflow:**
- DRAFT → PUBLISHED → ARCHIVED
- Categories with hierarchy (parentId)
- Role-based access (allowedRoles array)

## Coach Prospect Pipeline

Tracks prospective coaches from initial assessment through payment and account creation.

**Key files:**
- `src/lib/actions/prospects.ts` - Prospect CRUD and status management
- `src/lib/actions/surveys.ts` - `getOrCreateCoachAssessment()`, `getCoachAssessmentLink()`
- `src/app/(dashboard)/admin/prospects/` - Admin prospect management
- `src/app/(public)/assessment/[surveyId]/` - Public assessment form (no login required)

**Route Structure:**
```
src/app/(public)/
├── layout.tsx                    # Minimal public layout
├── assessment/
│   └── [surveyId]/
│       ├── page.tsx              # Server component
│       └── assessment-client.tsx # Paginated form with progress bar
├── business-form/
│   └── [token]/
│       ├── page.tsx              # Server component
│       └── business-form-client.tsx # Business development form
├── acceptance/
│   └── [token]/
│       ├── page.tsx              # Server component
│       └── acceptance-client.tsx # Acceptance letter with payment
└── book/
    └── [slug]/
        ├── page.tsx              # Calendar booking page
        └── booking-client.tsx    # Slot selection UI

src/app/(dashboard)/admin/prospects/
├── page.tsx                      # Prospect list (server)
├── prospects-client.tsx          # List with pipeline view (client)
└── [id]/
    ├── page.tsx                  # Prospect detail (server)
    └── prospect-detail-client.tsx # Detail view (client)
```

**Prospect Status Flow:**
```
ASSESSMENT_PENDING → ASSESSMENT_COMPLETED → ORIENTATION_SCHEDULED →
ORIENTATION_COMPLETED → BUSINESS_FORM_PENDING → BUSINESS_FORM_SUBMITTED →
INTERVIEW_SCHEDULED → INTERVIEW_COMPLETED → APPROVED/REJECTED →
ACCEPTANCE_PENDING → PAYMENT_PENDING → PAYMENT_COMPLETED → ACCOUNT_CREATED
```

**Assessment Survey:**
- Auto-created with 3 required TEXT_LONG questions:
  1. "Are you passionate about youth development and in what way(s)?"
  2. "Are you committed to your personal success?"
  3. "Are you willing to go through continued transformation..."
- Shows progress bar and one question per page
- Collects prospect info: firstName, lastName, email, phone, referrerName
- Completion message: "Someone will reach out within 24 hours to schedule orientation"

**Getting the Assessment Link:**
```typescript
import { getCoachAssessmentLink } from '@/lib/actions/surveys'

const result = await getCoachAssessmentLink()
// result.assessmentLink = "/assessment/[surveyId]"
```

**Creating a Prospect Manually:**
```typescript
import { createManualProspect } from '@/lib/actions/prospects'

await createManualProspect({
  firstName: 'John',
  lastName: 'Doe',
  email: 'john@example.com',
  phone: '555-1234',
  referrerName: 'Jane Smith',
})
```

**Admin UI Features:**
- "Get Assessment Link" button - generates shareable URL with copy functionality
- "Add Prospect" button - manual prospect creation form
- Pipeline view with status filtering
- Prospect detail page with status timeline and inline data display
- **Generated Links section** - Shows all generated links (business form, acceptance) with copy buttons for easy resending
- Status-based action buttons show "Copy Link" when tokens already exist
- **Delete Prospect** button with confirmation (blocked if coach account already created)

**Prospect Detail Page - Inline Data Display:**
The prospect detail page shows ALL submitted data inline (not in modals) for easy review:
- **Assessment Responses** - Auto-loaded on page mount, shows question/answer pairs
- **Business Development Form** - Company name, tagline, business type (displays custom value if "Other" was selected), bio, online presence, services, pricing, goals (if submitted)
- **Orientation Information** - Date and notes
- **Biz Dev Interview Information** - Date and notes
- **Terms & Payment** - Terms acceptance timestamp and payment details

**Assessment Fallback Lookup:**
For older prospects that may not have `assessmentSubmissionId` populated:
1. Primary: Use `assessmentSubmissionId` if available
2. Fallback 1: Find by `assessmentSurveyId` + `contactEmail`
3. Fallback 2: Find by coach assessment survey + `contactEmail`
4. Auto-links found submission to prospect for future lookups

**Business Development Form:**
- Public form accessed via token (no login required)
- Route: `/business-form/[token]`
- Multi-step form with 5 sections: Business Identity, Online Presence, Services & Packages, Target Audience, Goals
- Auto-saves progress every 3 seconds with debouncing
- **"Other" business type option** - When "Other" is selected under Business Type, a text input appears to enter a custom business type (stored in `businessTypeOther` field)
- Predefined business types: Life Coaching, Business Coaching, Executive Coaching, Health & Wellness Coaching, Career Coaching, Relationship Coaching, Financial Coaching, Consulting, Training & Workshops, Speaking & Keynotes, Other
- **Website URL** - Accepts URLs with or without `https://` prefix (auto-prepends if missing)
- **Save & Exit** - Shows confirmation dialog with options to continue editing or copy link for later
- **Resume Support** - Prospects can return to the same link and continue where they left off

**Link Modal with Email:**
When admin generates or views prospect links (business form, orientation, acceptance), a modal appears with:
- Copy Link button to copy the URL to clipboard
- Send Email button that opens the user's email client with pre-filled subject and body
- The modal displays the full link for reference

**Key State in prospect-detail-client.tsx:**
```typescript
const [showLinkModal, setShowLinkModal] = useState<'business-form' | 'orientation' | 'acceptance' | null>(null)
const [modalLink, setModalLink] = useState<string | null>(null)

const handleSendEmail = (link: string, type: 'business-form' | 'orientation' | 'acceptance') => {
  const subject = type === 'business-form'
    ? 'Complete Your Business Development Form - NowTransformed'
    : type === 'orientation'
      ? 'Schedule Your Orientation - NowTransformed'
      : 'Acceptance Letter & Payment - NowTransformed'
  // Opens mailto: link with pre-filled content
}
```

**Token-Based Orientation Booking:**
- Route: `/book/orientation/[token]`
- Prospects can book orientation appointments using their `orientationToken`
- Links to the coach's orientation calendar
- Creates CalendarBooking with prospect's info

**Program Fee:**
- Environment variable: `COACH_PROGRAM_FEE` (server-side) and `NEXT_PUBLIC_COACH_PROGRAM_FEE` (client-side)
- Default value: `1500` USD
- Used in acceptance page and payment processing

## Get Involved / One-A-Day (phase 1)

Invite-link funnel from first contact to a kept discovery call. Phase 2 (role choice, assessments, orientation, logins) and phase 3 (payments) are described in the subsection below.

**Flow:** `/join/[slug]` form (or the inviter adds someone on their One-A-Day page) → welcome email with a `/discovery/[token]` link → prospect books, moves or cancels a 15-minute call → admin records Kept or No-show.
**17 and under:** `/consent/[token]` email to the parent first (status `AWAITING_PARENT_CONSENT`; declining deletes the prospect). The prospect must tick that the parent will attend, and an admin cannot mark the call Kept unless the parent attended.

**Key files:**
- `src/lib/get-involved/core.ts` - pure rules and constants (slots, streaks, leaderboard ranking, cutoffs). Tested in `core.test.ts` (`npm test`)
- `src/lib/get-involved/server.ts` - server-only helpers (tokens, host matching, emails to inviters). Not `'use server'`, so nothing here is a public endpoint
- `src/lib/get-involved/emails.ts` - all email templates; every user value goes through `esc()`
- `src/lib/actions/get-involved.ts` - public actions (submit, consent, book, cancel, new link) plus `addPersonAsInviter`
- `src/lib/actions/discovery-admin.ts` - hosts, availability, outcomes, staff cancel (not while impersonating). ADMIN: everything. COACH: only their own host settings, times and days off (`requireHostAccess`) and the calls they host (`canActOnCall`); choosing hosts and moving calls stay ADMIN-only
- `src/app/api/cron/discovery-reminders/route.ts` - 24h and 1h reminders; needs header `x-cron-secret` = env `CRON_SECRET`
- Admin: `/admin/discovery-calls` (Calls, Availability, Hosts tabs), `/admin/one-a-day`. Coach/ambassador: `/coach/one-a-day`, `/ambassador/one-a-day`. Coach hosts: `/coach/discovery-calls` (My calls, My times, call record); pages share loaders in `admin/discovery-calls/call-data.ts` and the admin client components

**Rules:** calls 15 min (`CALL_MINUTES`; already-booked calls keep their stored end time); bookable 12h to 21 days ahead; prospect changes allowed until 2h before; email links valid 14 days; 2 no-shows → `PAUSED`; One-A-Day is measured as a WEEKLY total (Sunday to Saturday, Central): coaches aim for 7, ambassadors 1, every invitation counts (`weekly-outreach.ts`, tested; activity read in `weekly-outreach-server.ts`); the first inviter keeps the credit; leaderboard ranks by joined, then forms.
**Hosts:** ADMIN or COACH users (sub-admins have no calls page, so they can't host). Admins add hosts and pick their age ranges; a coach host sees only their own calls, can't move calls or open the prospect record, and sets their own time zone, meeting link, weekly times and days off. Host emails link to the host's own calls page (`callsPathFor(role)`). A prospect sees only times from active hosts who cover their age range and have weekly availability; the Hosts tab warns when an age range has no one. Bookings take a Postgres advisory lock so two people can't take the same slot.

### Phase 2/3: role journey

**Flow after the call:** the host records the call Kept and picks a role → `ASSESSMENT_PENDING` + email with 3 questions (`/journey/[token]/assessment`) → `ASSESSMENT_COMPLETED` → orientation recording (`/journey/[token]/orientation`; "remind me later" = `ORIENTATION_SCHEDULED` + `orientationRemindAt`) → `ORIENTATION_COMPLETED` → `/journey/[token]/join`: accept the role's terms, choose a password; free roles get their login at once (`ACCOUNT_CREATED`), paid roles go `PAYMENT_PENDING` → `PAYMENT_COMPLETED` → `ACCOUNT_CREATED`. SPONSOR has no login: role chosen → `DONATION_HANDOFF` (`/journey/[token]/give`). Not a fit at any point before payment → `NOT_A_FIT` + a kind email. 17 and under only see free roles (Youth ambassador, Volunteer); their emails are copied to the parent.

**Data model (all additive):**
- `enum GetInvolvedRole` (COACH, SERVICE_PROVIDER, COACH_SERVICE_PROVIDER, BUSINESS_AFFILIATE, RESOURCE_CENTER_OWNER, AMBASSADOR, YOUTH_AMBASSADOR, VOLUNTEER, SPONSOR), `enum RoleBilling` (ONE_TIME, MONTHLY, YEARLY, FREE, GIFT), new `ProspectStatus.DONATION_HANDOFF`.
- `GetInvolvedRoleConfig` (one row per role, edited at `/admin/role-settings`). **No row = defaults** from `DEFAULT_ROLE_CONFIGS` in `core.ts`, so nothing is seeded. Always read through `getRoleConfig()` / `listRoleConfigs()` (`roles.ts`), never the table directly. Questions are JSON, exactly 3, `{ text, type: SHORT_TEXT|CHOICE|SCALE_1_5, choices }`.
- `GetInvolvedRoleTerms`: append-only versions per role; live = highest version. A prospect is bound to `Prospect.acceptedTermsId` (onDelete Restrict). `getLiveTerms()` returns version 0 (id null) when none saved; `ensureLiveTerms(tx)` creates v1 when a prospect accepts.
- `Prospect` journey fields: `journeyRole`, `journeyRoleChosenAt/ById`, `roleConfigSnapshot` (copy of the settings when the role was chosen, so edits only affect new prospects; read with `prospectRoleConfig()`), `assessmentAnswers` (JSON `StoredAnswer[]`), `assessmentSentAt/SubmittedAt/ReminderSentAt`, `orientationWatchedAt/RemindAt/ReminderSentAt/CheckAnswer`, `roleTermsAcceptedAt`, `acceptedTermsId`, `pendingPasswordHash` (every role, kept from terms acceptance until the login exists, so a login made later by an admin, e.g. after matching a coach, uses the password the prospect chose), `userId` (unique, the login made at the end), `joinedAt`, `notAFitAt`, `notes` (`ProspectNote`).
- `ProspectPayment` reused (one per prospect) with new `journeyRole`, `billing`, `checkoutUrl` (unused by Invo), `stripeSubscriptionId`, `invoSessionId`, `invoClientRequestId`, `invoOrderId` (unique); old-pipeline rows have `journeyRole` null. `PaymentMethod` gained `INVO`. `InvoWebhookEvent` (`invo_webhook_events`) dedupes webhook deliveries.
- `DiscoveryCall`: `topicsCovered String[]`, `parentAttendeeName`, `parentAttendeeRelationship`.
- A Get Involved prospect is one with a `journeyToken`; the old coach pipeline (`prospects.ts`) uses the same statuses for prospects without one and is unchanged.

**Rules (`core.ts`, tested in `core.test.ts`):** `journeyOpen()` is still the Phase 1 booking rule (FORM_SUBMITTED, DISCOVERY_BOOKED only). Later steps each have one predicate: `canChooseRole` (until terms accepted), `canAnswerAssessment`, `canDoOrientation`, `canAcceptTerms`, `canPay`, `canCreateLogin`, `canMarkNotAFit` (not after PAYMENT_COMPLETED/ACCOUNT_CREATED), `laterJourneyOpen` (may ask for a fresh link). `journeyPosition()` gives the stage and next step from the fields; `stagePath()` the page; `railSteps()` the prospect's progress rail (Your info, [Parent's okay], Book a call, Discovery call, Assessment, Orientation, Join, Welcome; sponsors end at Give). Links under `/journey/[token]` work 14 days from `journeyTokenIssuedAt`. `refreshJourneyToken` ROTATES the token (always email the token it returns; the old link dies). `extendJourneyLink` only restarts the clock (in-page actions, cron reminders). `sendFreshJourneyLink(email)` (journey.ts) is the one path for "email me a new link": case-insensitive lookup, only for `canResendLink` statuses (never NOT_A_FIT, PAUSED, ACCOUNT_CREATED, DONATION_HANDOFF or awaiting consent), sends the current step's URL.

**Shared helpers (server only, not `'use server'`):** `roles.ts` (configs, terms, `saveRoleConfig`), `journey.ts` (`chooseRole`, `markNotAFit` + `afterNotAFitEmails`, `prospectForJourney`, `journeyLink`), `login.ts` (`completeJourney` creates User + profile, sets `ACCOUNT_CREATED` with history so the leaderboard's "joined" counts, sends E11 and "joined your team"), `payment.ts` (`openJourneyPayment`, `markJourneyPaid`). UI: `src/components/get-involved/journey-rail.tsx`. New email templates go in their own file under `src/lib/get-involved/emails/` (see its `index.ts`); `emails.ts` exports `layout`, `esc`, `P`, `SMALL`, `callBox`, `parentNote`, `notAFitEmail`.
**Status changes:** always through `transitionStatus` / `mustTransition` (server.ts): one conditional `updateMany where {id, status: from}` + history, refused unless `canMoveStatus(from, to)` (core.ts: journey moves + Phase 1 moves). Of two concurrent moves only one wins; callers catch `isStatusConflict` and ask the user to reload. `setStatus` is legacy, do not use it for journey prospects. Assessment submits carry a role marker (`assessmentMarkerMatches`) so answers can't land on a changed role; terms are re-checked inside the accept transaction (`termsStillMatch`).
**Needs a coach:** an ambassador/youth ambassador whose inviter has no coach can't get a login automatically (`completeJourney` fails with `NEEDS_COACH`). The Join page says a coach is being matched; admins get one notice; the record's "Needs a coach" card runs `assignCoachAndCreateLogin`, which also runs `afterLoginExtras` (`src/lib/get-involved/after-login.ts`: onboarding tasks, parent login for 17 and under).
**Who can invite:** only COACH and AMBASSADOR users (`canInvite`); `inviterBySlug` rejects others and the welcome page only creates invite links for them. "Add someone" (`addPersonAsInviter`) is limited to 20 a day per user and never reveals another inviter's prospects. Emails are matched case-insensitively (`emailEquals`) and new Users are stored lowercased.
**Classic pipeline:** the older coach pipeline tab, its stats and `prospects.ts` actions exclude Get Involved prospects (`journeyToken` set); `?view=classic` is read-only for them, and `createCoachFromProspect`/`deleteProspect`/`approveManualPayment` refuse them. Deleting a User who hosts upcoming booked calls is refused (`src/lib/prospect-pipeline.ts`).
**Discovery extras:** hosts can block off dates (`DiscoveryBlockedDate`, slots skip them, including the booking re-check; helpers in `discovery-slots.ts`); admins can move a call (`call-tools.ts`); the booked screen offers add-to-calendar (`/discovery/[token]/calendar`, .ics), change and cancel; with no open times the prospect can ask to be told or contacted (`DiscoverySlotRequest`) and admins get at most one alert per prospect per Central day. **Time zones (world):** pickers use `src/lib/get-involved/time-zones.ts` (regions Africa/Americas/Europe/Middle East/Asia/Oceania, any valid IANA zone accepted, a detected unlisted zone is added on top) via `TimeZoneSelect`. The prospect's zone is detected from their device and stored on the call; prospect and parent emails use it, and so do inviter emails. Host availability is in the host's zone; host emails and staff screens show the viewer's host zone, or Central for admins who are not hosts, always with a zone label.
**Program welcome email + ambassador program pages:** program pages (`CoachProgram`) are owned by a coach OR an ambassador (`coachId` / `ambassadorId`, at most one; helpers in `src/lib/program-owner.ts`; admins assign with `assignProgramOwner`; ambassadors edit at `/ambassador/programs` and see their leads there, no CRM). Each live program has a Get Involved share link `/join/[slug]/[programSlug]` (listed on One-A-Day); the sign-up stores `Prospect.programId`. The welcome email (and the under-18 parent consent email) then carries the program's paragraph (`CoachProgram.welcomeNote`) around fixed text (`src/lib/get-involved/program-welcome.ts`, shared by the email and the editor preview) — only while approved (`welcomeNoteApprovedAt`; any edit clears it); otherwise the standard email. The main link / "Add someone" use the inviter's latest live program with an approved note. The paragraph is written by the owner or drafted by OpenAI (`src/lib/ai/welcome-note-ai.ts`; on only when `OPENAI_API_KEY` is set, `OPENAI_MODEL` optional): on publish (`approveProgram` → `draftWelcomeNoteOnPublish`, never overwrites approved or hand-written text) and on "Draft with AI" in the editor panel (`WelcomeEmailPanel`, actions in `src/lib/actions/program-welcome.ts`).
**Leaderboard:** `/admin/one-a-day` has a month picker, Team size, CSV export, a Youth ambassadors tab and "People active today" (`leaderboard-period.ts`); inviters' lists show each person's real step (`inviter-people.ts`).
**Env:** `COMMUNITY_EVENTS_URL` (optional) adds the "See upcoming community events" button to the Not a fit email.

### Outreach rounds 1+2 (2026-11-12)

Built from the One-A-Day redesign mockups (artifact BXhRs7RRQe6EzJGWvXKLZv). All schema changes additive.
- **Sign-up `/join/[slug]` and `/join/[slug]/[program]`** (`src/components/get-involved/signup/`): inviter photo + "why I do this", program, sponsored-seat box (only when an offer exists), age first; phone required 18+ with country code; email typo suggestion (`email-typo.ts`); `?via=text|whatsapp|email|dm|post|parent` stored in `Prospect.inviteChannel`. A new adult books on the SAME screen (shared `booking.tsx`, also used by `/discovery/[token]`); booked screen has Google/.ics, "what would you like help with" (`Prospect.helpWith`). Repeat emails never reveal a call. Seats full: waiting list (`DiscoverySlotRequest` kind `SEAT_WAITLIST`). SMS reminder box shows only when `SMS_ENABLED=true` (no provider yet; consent stored in `smsConsentAt`).
- **Emails** (cron `/api/cron/discovery-reminders`, logic in `nudges.ts`): welcome (`emails/welcome.ts`) only if no call 20 min after sign-up; nudge day 2 and day 7, then stop; "maybe later" check-in after 30 days; reminders 3 days before (only if booked 72h+ ahead, with Yes/Another time), day before, 1 hour. Only prospects created after `WELCOME_CUTOFF` (2026-11-12, override `OUTREACH_EMAILS_SINCE` for tests). Every claim is a conditional updateMany. Footer on every prospect email: mailing address + signed Stop / Delete links (`email-links.ts`, HMAC with NEXTAUTH_SECRET, page `/email/[token]` needs a button press). Call `primeEmailFooter()` before sending in a request path. Opted-out people still get day-before/1-hour reminders for a call they booked. `PUBLIC_SITE_DOMAIN` (optional) names the site in the footer.
- **Settings:** `src/lib/get-involved/offer.ts`. Per program (`CoachProgram.offer*`, `sponsoredSeatsPerMonth`; 0 = no offer); a sponsored seat is counted when the admin team OFFERS it on the call (`Prospect.sponsoredSeat*`, sponsored-seat card on the call record, `actions/sponsored-seat.ts`; months in US Central time); pre-call wording is "may qualify for a NowTransformed sponsored seat", never "grant". Payment is not tied to the sponsored price. Site-wide mailing address + reply promise in `FeatureConfig` `GET_INVOLVED`. Admin page `/admin/outreach-settings`.
- **Invite profile** `/coach/invite-profile`, `/ambassador/invite-profile`: photo stored as small JPEG data URL in `User.invitePhoto`, served by `/api/invite-photo/[slug]`; `inviteWhy`; `inviteProgramId` = program the main link shares.
- **Share kit** (`/coach/one-a-day`, `/ambassador/one-a-day` = "Today's invite"): templates in `outreach-templates.ts` (defaults in code, admin overrides in `OutreachTemplate`, edited at `/admin/outreach-templates` with per-template checks), "I sent it" logs `OutreachShare`. Disclosure line only when sharing a program you don't own. Members no longer see the full leaderboard.
- **Follow-ups due** `/…/one-a-day/follow-ups` (`follow-ups.ts`): nudge day 3-4, close day 10-14, form-but-no-call; "Said no" removes for good.
- **My results** `/…/one-a-day/results`: "This week: 5 of 7" with a progress bar, days left and the last 4 weeks (`WeeklyProgress`, `src/components/get-involved/weekly-progress.tsx`; also compact on Invite). The old streak with free misses (`outreach-streak.ts`) is off the screens since 2026-12-09; funnel, channels, monthly group of 5 (`outreach-groups.ts`, `OutreachGroupMember`, auto-created on first read, admins reshuffle next month).
- **Admin One-A-Day**: whole-program funnel, by channel, groups with "Send a check-in" (`outreach-stats.ts`, `outreach-admin.ts`). **Host call record**: "Where X came from" + call guide (`call-origin.tsx`).
- **One-A-Day v2** (tabs Invite / Follow-ups / Playbook / My results): per-program scripts by scenario (`ProgramScript`, defaults `scripts-defaults.ts`, logic `scripts.ts`/`scripts-server.ts`, owners edit live with automatic checks) and a "How to pitch" guide (`ProgramPlaybook`). "Email them for me" (`OutreachInvite`, `actions/outreach-invites.ts`, `emails/invite.ts`): "people I know" tick, 20/day, one invite per address per 30 days, Stop respected (`EmailSuppression`), under-18 goes to the parent email only. Members never see a prospect's `/discovery/<token>` link; follow-ups use public `/book-call`. Content for live programs is loaded with `scripts/load-program-pitches.ts` (dry run by default; live needs `--apply --remote-ok`). NowTransformed is a youth leadership development program, never "a nonprofit".
- **Personal-line ideas** (`{personal line}`, "why you thought of them"): members aren't marketers, so every free-text slot offers tap-to-use ideas (`LineIdeasPicker`, `src/lib/get-involved/line-ideas.ts`: `GENERAL_LINE_IDEAS`, `ideasFor` falls back program -> general -> KNOW, `lineIdeaProblems` checks). Program ideas live in `ProgramPlaybook` guide `lineIdeas`. A `[bracket]` left in blocks sending/copying (`hasBlank` in `scripts.ts`). EVERY message type has a `{personal line}` spot with its own label (`lineLabelFor`/`lineSlotFor` in `scripts.ts`: "How you came across them", "Something from what they told you", "A personal note", ...). While the box is empty the message shows `[label]` where the line goes; required for KNOW/INTRO/GROUP/PARENT, optional elsewhere (`withoutLineSlot` removes an empty spot before copying). Shown on Invite, Email them for me, Playbook and Follow-up cards (collapsed there). Ideas: `ideasFor` maps YES/ASK_* to the REPLY pool; no wrong-kind fallback. Call length is `CALL_MINUTES` (15) in `core.ts`; `{regular price}` fills from `CoachProgram.offerFullPrice` (`getRegularPrices`), else `[your regular price]`. Home-screen apps reload on a new deploy (`AppUpdateWatcher`, `/api/version`).
- E2E test (not in repo): scratchpad `pw/or.mjs`, 82 checks, needs `next dev` with `RESEND_API_KEY=` empty (the local .env has a real key) and `OUTREACH_EMAILS_SINCE=2026-11-01T00:00:00Z`.

### Payments (Invo, one-time roles)

**On/off:** online payment is ON only when both `INVO_SECRET_KEY` and `INVO_WEBHOOK_SECRET` are set (`getPaymentProvider()` / `isOnlinePaymentEnabled()` in `src/lib/payments.ts`). The key prefix picks the environment: `ivsdk_test_...` = sandbox (`https://sandbox.invo.network/sandbox`), `ivsdk_live_...` = production (`https://invo.network`); `INVO_API_BASE` overrides. Off = the manual path below for everyone.
**ONE_TIME roles only.** MONTHLY/YEARLY roles stay on the manual path even when Invo is on (Invo subscriptions need a hosted card-setup session and a live title; not built). `onlinePaymentAvailableFor(billing)` is the check.
**Flow:** accepting a paid role's terms opens a PENDING payment (`INVO` if online for that billing, else `MANUAL`) and moves to `PAYMENT_PENDING`. The Join page shows "Pay $X and create my login"; each click calls `startJourneyCheckout(token)` (`src/lib/actions/journey-join.ts`), which validates the token, `PAYMENT_PENDING`, and that the snapshot price equals the payment row, rate limits, saves a NEW `invoClientRequestId`, calls `POST /api/platform-commerce/purchase` (card, metadata `prospect_id` + `payment_id`), saves `invoSessionId`, and the browser goes to `checkout_url`. Checkout links are single use and expire in ~15 minutes, so none is stored for later. Return: `success_url` = `/journey/[token]/join?paid=1` ("we're setting up your login", refreshes until the login exists, then shows the welcome link); `cancel_url` = `?cancelled=1` (gentle note, Pay again). A failed Invo call shows a friendly message; setup failures (bad key, account not platform-tagged, amount refused) also notify admins (at most hourly per prospect).
**Webhook:** `src/app/api/webhooks/invo/route.ts` (nodejs, raw body) → `processInvoWebhook` in `src/lib/payments/invo-webhook.ts` (pure, tested) with Prisma deps in `invo-webhook-db.ts`. Verifies `X-Invo-Signature` (HMAC-SHA256 of `${t}.${rawBody}` keyed with the full `whsec_` secret, any `v1`, 300 s tolerance; 401 otherwise), dedupes on `X-Invo-Idempotency-Key` (never on `X-Invo-Event-Id`). `platform_commerce.purchased`: grants only when the payment row (by `metadata.payment_id`, else `client_request_id`), prospect id, ONE_TIME billing, amount (`total_price_usd` or, if tax was added, `item_price_usd` equals the payment) and `PAYMENT_PENDING` all match → `markJourneyPaid(prospectId, { method: 'INVO', invoOrderId })` → login + emails + `afterLoginExtras`. Anything else is logged + `notifyAdmins`, never granted (a second payment for an already-paid row is flagged for refund). `platform_commerce.refunded`: full refund → payment `REFUNDED` + admin notification; the login is NOT removed (partial refunds only notify). Unknown events → 200, ignored. A crash releases the dedupe row and returns 500 so Invo retries.
**Manual path (always available):** `/admin/journey-payments` lists waiting payments; "Mark payment received" works for every payment, online or not, and shows the Invo state (off / test / live, webhook secret set or not).
**Register the webhook (once, by an admin with the key; not done by the app):** `PUT https://api.invo.network/api/dev/webhooks/games/<GAME_ID>` with `target_url` = `{APP_URL}/api/webhooks/invo` and `subscribed_events` = `platform_commerce.purchased`, `platform_commerce.refunded`. Put the returned `whsec_...` secret in `INVO_WEBHOOK_SECRET`.
**Go-live checklist:** 1) the Invo account must be platform-tagged (else 403 `NOT_A_PLATFORM_TENANT`); 2) set the sandbox key `ivsdk_test_...` + webhook secret, register the webhook, pay a one-time role end to end with card 4242 4242 4242 4242 and confirm the login is created and `/admin/journey-payments` shows it paid (also try a refund); 3) switch to the `ivsdk_live_...` key and the live webhook secret (mixing environments gives 401 `KEY_FOR_OTHER_ENVIRONMENT`). Card minimum is $2.99. Fallback read if a webhook is missed: `GET {base}/api/platform-commerce/purchase-status/{order_id}` (not wired up).
**Routes added to the sidebar:** `/admin/role-settings` (People), `/coach/my-team`, `/ambassador/my-team`.

## Surveys & Quizzes

Unified survey builder for creating quizzes and surveys with multi-question page support:

**Key files:**
- `src/lib/actions/surveys.ts` - All survey server actions
- `src/app/(dashboard)/admin/surveys/new/` - New survey builder page
- `src/app/(dashboard)/admin/surveys/[id]/` - Survey editor page (with page management)
- `src/app/(dashboard)/admin/surveys/[id]/results/` - Results analytics
- `src/app/(dashboard)/coach/surveys/` - Coach survey list and taking
- `src/app/(dashboard)/ambassador/surveys/` - Ambassador survey list and taking
- `src/app/(public)/assessment/[surveyId]/` - Public assessment form

**Database models:**
- `Survey` - Quiz or Survey with settings (passingScore, allowRetake, showResults, isAnonymous)
- `SurveyPage` - Page/section with title, description, and sortOrder (groups multiple questions)
- `SurveyQuestion` - Question with type, pageId (nullable for standalone questions)
- `SurveyOption` - Options for choice questions (with isCorrect for quizzes)
- `SurveySubmission` - User submission with score/pass status (includes `contactEmail` for public surveys)
- `SurveyAnswer` - Individual question answers

**Creating a survey (Admin workflow):**
1. Navigate to Admin → Surveys & Quizzes
2. Click "Add Quiz" or "Add Survey" → goes to `/admin/surveys/new`
3. Configure settings (title, type, roles, passing score, etc.)
4. Click "Create & Add Questions"
5. Add questions inline with the question form
6. Questions support: Multiple Choice, Multiple Select, Likert Scale, Short Text, Long Text
7. Reorder questions with up/down arrows
8. Duplicate questions with copy button
9. Publish when ready

**Page Management (multi-question pages):**
Pages allow grouping multiple questions on a single screen with section titles and descriptions.

- Click "Add Page/Section" button (purple) to create a new page
- Set optional title (e.g., "Personal Information") and description
- Add questions directly to a page using the folder+ icon on the page header
- Move existing questions between pages using the dropdown on each question
- Questions without a page are shown as "Standalone Questions"
- Pages are displayed with purple background in the editor
- When respondents take the survey, all questions on a page appear together

**Page Server Actions:**
```typescript
import {
  createSurveyPage,
  updateSurveyPage,
  deleteSurveyPage,
  moveQuestionToPage,
  addQuestionToPage,
} from '@/lib/actions/surveys'

// Create a page
await createSurveyPage(surveyId, { title: 'Section 1', description: 'Instructions...' })

// Move question to a page (or null for standalone)
await moveQuestionToPage(questionId, pageId)

// Add question directly to a page
await addQuestionToPage(surveyId, pageId, questionData)
```

**Survey editor features:**
- Optimistic UI updates (no page refresh)
- Question reordering with arrow buttons
- Question duplication
- Inline settings editing
- Live preview for Likert scales
- Page management with edit/delete buttons
- Move-to-page dropdown on each question
- **Preview button** - Opens survey in new tab with preview mode (admin only)

**Preview Mode:**
- Access via "Preview" button in survey editor or `?preview=true` URL parameter
- Shows amber banner: "Preview Mode - Responses will not be saved"
- Allows skipping required fields for quick navigation
- "Submit" shows completion screen without saving to database
- Only accessible to admin users (redirects to login otherwise)
- Works with draft surveys (doesn't require publishing first)

**Contact Info Configuration:**
Surveys can collect respondent contact information before the questions. Configure this in the Survey Settings panel.

- **Toggle**: "Collect Contact Information" switch enables/disables the feature
- **Required Fields** (always collected when enabled):
  - First Name
  - Last Name
  - Email
- **Optional Fields** (can be enabled/disabled):
  - Phone - Toggle on/off, optionally mark as required
  - Referrer Name - Toggle on/off, optionally mark as required

The configuration is stored in `contactInfoConfig` (JSON field) and `requiresProspectInfo` (boolean).

**Additional Survey Settings:**
- `isPublic` - When true, survey doesn't require login (for public assessments)
- `showProgressBar` - Toggle progress bar visibility during survey taking
- `requiresProspectInfo` - Enable contact info collection form

**Survey taking experience (Coach/Ambassador):**
- Paginated display (pages show all questions together, standalone questions show one per screen)
- Page titles and descriptions displayed as section headers
- Progress bar showing "Step X of Y" and percentage
- Previous/Next navigation buttons
- Validation for all questions on current step before proceeding
- Submit button on final step

**Server actions:**
```typescript
import {
  createSurvey,
  addQuestion,
  updateQuestion,
  deleteQuestion,
  reorderQuestions,
  duplicateQuestion,
  submitSurvey,
  getSurveyResults
} from '@/lib/actions/surveys'

// Duplicate a question
const result = await duplicateQuestion(questionId)
// Returns: { success: true, question: { id, questionText, pageId, ... } }

// Reorder questions
await reorderQuestions(surveyId, ['questionId1', 'questionId2', ...])
```

**Question types:**
| Type | Description | Quiz scoring |
|------|-------------|--------------|
| MULTIPLE_CHOICE | Single answer from options | 1 correct answer |
| MULTIPLE_SELECT | Multiple answers from options | All correct, no incorrect |
| LIKERT_SCALE | Rating scale (e.g., 1-5) | Not scored |
| TEXT_SHORT | Single line text | Not scored |
| TEXT_LONG | Paragraph text | Not scored |

## Business Ideas

Ambassador business idea submission and admin review workflow:

**Key files:**
- `src/lib/actions/business-idea.ts` - Server actions for save, submit, review
- `src/app/(dashboard)/ambassador/business-idea/page.tsx` - Status/list page
- `src/app/(dashboard)/ambassador/business-idea/edit/page.tsx` - Edit form page
- `src/app/(dashboard)/admin/business-ideas/business-ideas-client.tsx` - Admin review page

**Ambassador workflow:**
1. Navigate to Business Idea from sidebar
2. Status page shows current status and links to edit
3. Click "Create" or "Edit" to go to edit page
4. Fill in title, description, target market, resources
5. Save as draft or submit for review
6. After save/submit, redirects to status page with toast notification

**Admin review workflow:**
1. Navigate to Admin → Business Ideas
2. Click on an idea to view full details in modal
3. Review dialog shows: title, ambassador, coach, status, submission date
4. Full details: business description, target market, resources needed
5. Status options: Mark In Progress, Approve, Request Revision, Reject
6. "UNDER_REVIEW" status indicates admin is actively reviewing

**Status values:**
- `DRAFT` - Ambassador is editing, not yet submitted
- `SUBMITTED` - Ambassador submitted, awaiting review
- `UNDER_REVIEW` - Admin marked as "In Progress"
- `APPROVED` - Business idea approved
- `NEEDS_REVISION` - Sent back to ambassador for changes
- `REJECTED` - Not approved

## Sidebar Navigation

**Key files:** `src/components/dashboard/sidebar.tsx` (rendering), `src/lib/navigation/menu.ts` (menu data per role + pure helpers, tested in `menu.test.ts`), `menu-before-r8.fixture.ts` (the pre-2026-12-09 menus; the test proves no old link was lost).

**Behaviour (round 8, 2026-12-09):** "Home" first for every role, then standalone top links, then groups by the person's job. Groups start open (admin Settings starts closed); several can be open at once; the group holding the current page opens on arrival but can still be closed. Closed groups are remembered per role in localStorage (`soia.sidebar.closedGroups.<ROLE>`, try/catch). A closed group's heading keeps the new-item dot. Feature flags still hide links; an empty group is hidden. Coach Onboarding hides once `coachStatus` is `ACTIVE_COACH`. One name per feature across roles, and each page's H1/breadcrumb matches its link (CRM link "Contacts" and "Get Involved payments" are link-only).

- **Admin:** Home, My tasks · People · Invites · Messages · Programs · Learning · Business · Events · Finance · Reports · Settings
- **Coach:** Home, Onboarding, My tasks, Timesheet, Events · Coaching · Invites · Business · Learning · Messages · footer Get help
- **Ambassador:** Home, This week, Onboarding, My tasks, Timesheet, Schedule · Invites · Learning · Business · Messages · footer Profile, Get help
- Associates: Home + Account. Sub-admins and parents: unchanged.

## Onboarding Journey Component

Visual progress tracking component for onboarding:

**Key file:** `src/components/ui/onboarding-journey.tsx`

**Components:**
- `OnboardingJourney` - Full horizontal stepper with progress bar
- `OnboardingJourneyCompact` - Compact version for sidebars

**Features:**
- Visual stepper with icons for each step
- Color-coded status: green (completed), amber (current), gray (pending)
- Animated "You are here" marker on current step
- Progress percentage indicator
- "Next step" pill showing upcoming task
- Responsive design (scrollable on mobile)

**Usage:**
```typescript
import { OnboardingJourney, OnboardingStep } from '@/components/ui/onboarding-journey'

const steps: OnboardingStep[] = [
  { id: '1', title: 'Step 1', description: '...', icon: CheckIcon, status: 'completed' },
  { id: '2', title: 'Step 2', description: '...', icon: FileIcon, status: 'current', link: '/path' },
  { id: '3', title: 'Step 3', description: '...', icon: StarIcon, status: 'pending' },
]

<OnboardingJourney steps={steps} completedCount={1} totalCount={3} />
```

## Toast Notifications

Custom toast notification pattern used in business idea forms:

**Pattern (in component):**
```typescript
const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)

const showToast = useCallback((message: string, type: 'success' | 'error') => {
  setToast({ message, type })
}, [])

// In JSX:
{toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
```

**Toast component features:**
- Auto-dismiss after 4 seconds
- Green (success) or red (error) styling
- Slide-in animation from bottom-right
- Close button for manual dismiss

## LMS (Learning Management System)

Modern learning management system with hierarchical course structure, multiple content types, and progress tracking.

**Key files:**
- `src/lib/actions/lms/courses.ts` - Course CRUD operations
- `src/lib/actions/lms/modules.ts` - Module management
- `src/lib/actions/lms/lessons.ts` - Lesson management
- `src/lib/actions/lms/content-blocks.ts` - Content block management
- `src/lib/actions/lms/enrollment.ts` - Enrollment and progress tracking
- `src/lib/actions/lms/analytics.ts` - Admin analytics

**Route Structure:**
```
src/app/(dashboard)/admin/lms/
├── page.tsx                    # Course list (server)
├── lms-admin-client.tsx        # Course list (client)
├── new/                        # Create course
├── [courseId]/
│   ├── page.tsx                # Course editor (server)
│   └── course-editor-client.tsx # Editor (client)
└── analytics/
    ├── page.tsx                # Analytics dashboard (server)
    └── lms-analytics-client.tsx # Analytics (client)

src/app/(dashboard)/coach/learning/
├── page.tsx                    # Course catalog (server)
├── learning-catalog-client.tsx # Catalog (client)
├── [courseId]/
│   ├── page.tsx                # Course view (server)
│   └── course-view-client.tsx  # Course view (client)
│   └── [lessonId]/
│       ├── page.tsx            # Lesson viewer (server)
│       └── lesson-viewer-client.tsx # Viewer (client)

src/app/(dashboard)/ambassador/learning/  # Same structure as coach
```

**Database Models:**

| Model | Purpose |
|-------|---------|
| `LMSCourse` | Course container with title, description, thumbnail, status, allowedRoles |
| `LMSModule` | Section/chapter within a course |
| `LMSLesson` | Individual learning unit within a module |
| `LMSContentBlock` | Content piece: VIDEO, TEXT, QUIZ, or DOCUMENT |
| `LMSEnrollment` | User enrollment with overall progress |
| `LMSLessonProgress` | Per-lesson completion tracking |
| `LMSContentProgress` | Per-content block progress (video watch %, quiz scores) |

**Content Types:**

| Type | Content JSON | Completion Criteria |
|------|--------------|---------------------|
| VIDEO | `{ url, provider, duration }` | Watch 80%+ |
| TEXT | `{ content, format }` | View/scroll |
| QUIZ | `{ surveyId, passingScore }` | Links to Survey system |
| DOCUMENT | `{ url, fileName, fileSize }` | Download/view |

**Course Status Flow:**
- `DRAFT` - Course is being built, not visible to learners
- `PUBLISHED` - Course is visible and enrollable
- `ARCHIVED` - Course is hidden but data preserved

**Enrollment Status:**
- `NOT_STARTED` - Enrolled but no progress
- `IN_PROGRESS` - Started but not completed
- `COMPLETED` - All lessons marked complete

**Admin Actions:**
```typescript
import { createCourse, updateCourse, publishCourse, archiveCourse } from '@/lib/actions/lms/courses'
import { createModule, reorderModules } from '@/lib/actions/lms/modules'
import { createLesson, reorderLessons } from '@/lib/actions/lms/lessons'
import { createContentBlock } from '@/lib/actions/lms/content-blocks'

// Create a course
const course = await createCourse({
  title: 'Getting Started',
  description: 'Introduction course',
  allowedRoles: ['COACH', 'AMBASSADOR'],
})

// Add module
const module = await createModule(course.id, { title: 'Module 1' })

// Add lesson
const lesson = await createLesson(module.id, { title: 'Lesson 1' })

// Add content block
await createContentBlock(lesson.id, {
  type: 'VIDEO',
  title: 'Welcome Video',
  content: { url: 'https://youtube.com/...', provider: 'youtube' },
})
```

**Learner Actions:**
```typescript
import {
  getAvailableCourses,
  enrollInCourse,
  getLessonContent,
  updateContentProgress,
  markLessonComplete,
} from '@/lib/actions/lms/enrollment'

// Get courses for current user's role
const courses = await getAvailableCourses()

// Enroll in a course
await enrollInCourse(courseId)

// Track video progress
await updateContentProgress(contentBlockId, 75) // 75% watched

// Mark lesson complete
await markLessonComplete(lessonId)
```

**Analytics Actions (Admin):**
```typescript
import {
  getLMSOverviewStats,
  getCourseAnalytics,
  getAllEnrollments,
  getRecentActivity,
} from '@/lib/actions/lms/analytics'

// Overview statistics
const stats = await getLMSOverviewStats()
// Returns: totalCourses, publishedCourses, totalEnrollments, completionRate, etc.

// Per-course analytics
const courseStats = await getCourseAnalytics()
// Returns: enrollments, completion rates, avg progress per course
```

**Course platform upgrade (2026-11-25):**
- **Catalog** (`learning-catalog-client.tsx`): "Continue learning" cards go straight to the next unfinished lesson (`nextLessonId` in `src/lib/lms/course-rules.ts`, honours drip); My courses / All courses tabs, search, category chips; separate empty states for "nothing published" and "no match".
- **Course page** (`course-view-client.tsx`): category, outcomes ("What you'll learn", `LMSCourse.outcomes`), audience ("Who it's for"), prerequisites ("Before you start"), curriculum by week with lengths, exercise counts, locks; Start / Continue / certificate.
- **Lesson page** (`lesson-viewer-client.tsx`): all blocks in order on one page; TEXT still renders through `LessonText` (`src/components/learning/lesson-text.tsx`, keeps `data-audio-key` for the audio highlighting); curriculum sidebar on desktop and a "Contents" drawer on phones (`src/components/learning/course/curriculum-nav.tsx`); course progress bar; reading time; "Mark complete and continue" goes to the next lesson or, on the last one, the certificate.
- **Exercises**: content type `EXERCISE` (`{ intro?, prompts: [{ id, kind: text|single|multi, label, options? }] }`, rules in `src/lib/lms/exercise.ts`). Answers in `LMSExerciseAnswer` (one row per learner per block, autosaved by `saveExerciseAnswer`; completing every prompt completes the block). Coach/admin comments in `LMSExerciseComment`. Who can see/change/comment: `src/lib/lms/answer-access.ts` (learner; the ambassador's own coach in COACH view; admins. An admin viewing as someone can read, never change or comment). Tested.
- **Coach**: `/coach/learning/team` (each ambassador's progress) and `/coach/learning/team/[userId]/[courseId]` (answers + comments). The per-ambassador page (shared with admin, `learner-work-view.tsx`; rules in `src/lib/lms/learner-review.ts`, tested) shows Latest answers (last 7 days; proof and written answers first, then choice-only, newest first in each; 5 shown then "Show N more" — `rankLatest`), Proof I'm becoming (closed, week order), then each group as a closed `<details>` row with lessons/exercises/quizzes counts (the group with the latest activity open); inside, only what's answered: each written exercise is a row that opens in place (answers, comments), a one-question choice is one line, each quiz one line, plus one "Not answered yet: ..." line. Comment boxes are closed behind "Leave a comment" / "Add a comment" (opens with the cursor in it, closes after posting). Quiz results (`quiz-insights.tsx`): by week, closed, latest week open, one line per lesson, lessons nobody finished left out. A course unpublished after someone joined stays in their My courses as "Not available right now" and leaves Continue learning (`available` in `getMyEnrollments`). **Admin**: `/admin/lms/[courseId]/learners[/userId]`, "Preview as learner" at `/admin/lms/preview/[courseId][/lessonId]` (read-only, drafts too), up/down reorder for modules, lessons and blocks, Settings for category, tags, outcomes, audience, drip days, courses to finish first.
- **Completion**: `updateCourseProgress` keeps the first `completedAt` and sets `certificateIssuedAt` once; certificate page `/{coach|ambassador}/learning/[courseId]/certificate` (print / save as PDF).
- **Drip**: `LMSCourse.dripDays` = module N opens (N-1) x dripDays after enrolment; locked lessons redirect to the course page.
- **Onboarding**: joining any LMS course ticks the ambassador task "Enroll in a Class" (CLASS_SELECTION) via `markClassSelectionDone` (`src/lib/lms/server.ts`), shared with the old classes system.
- **Markdown import**: `/admin/lms/import` (folder or files, preview first, creates a DRAFT; only `.md` files directly in the chosen folder count, never `images/` or CREDITS/DRAWINGS notes: `lessonFiles` in markdown-import.ts, shared with the script, and the preview says how many it skipped) or `npx tsx scripts/lms/import-course.ts <folder> [--apply] [--remote-ok]`. Format: optional `course.md` (title, description, `## What you'll learn`, `## Who it's for`, `## Details` with `Category:`, `Tags:`, `Roles:`, `Drip days:`); every other file = one module in filename order, `#` = module title, `##` = lesson; a `###` section with `[Write here]`, `[Choose one]` or `[Choose all that apply]` becomes an exercise (question = text above the marker, options = list lines under it). Parser `src/lib/lms/markdown-import.ts`, tested. Imports do not queue lesson audio; make it from the editor.
- Safe markdown parser for lesson text: `src/lib/lms/markdown.ts` (no raw HTML; links limited to http(s), mailto, site-relative).

**Device-voice read-aloud, lesson quizzes, leadership-course format (2026-12-25, builder brief `leadership-course/BUILDER-BRIEF.md`):**
- **Read-aloud** (`src/components/learning/device-voice-player.tsx`): the lesson player now uses the browser's own voices (Web Speech API). No AI, no key, nothing to generate; the old MP3 player/admin (`lesson-audio-player.tsx`, `lesson-audio-admin.tsx`, `lesson-audio.ts` generation) stays in the code but is unused and hidden. What is read: `buildSpeechUnits(blocks, title, { cast, interactive: true })` in `src/lib/lessons/speech-units.ts` (browser-safe; `audio-text.ts` re-exports it plus the server-only hash). Speaks sentence by sentence (`sentences.ts`); pause = cancel and restart the sentence; waits with "Continue" at each EXERCISE question and at the quiz (`pause` on a unit); highlight = `data-audio-active` paragraph + CSS Custom Highlight API sentence/word (`voice/highlight.ts`, styles in globals.css). Voices: `src/lib/lessons/device-voices.ts` (plain names, accent groups, novelty voices dropped, on-device preferred and never an online default, cast voices via `assignCastVoices`, deterministic). Choices per person on the device (`voice/device-speech.ts`, localStorage). One speaker at a time across tabs (BroadcastChannel). Place saved as estimated seconds in `LessonListen.positionSec` + exact sentence in localStorage.
- **Cast**: `LMSCourse.cast` `[{ name, kind: young woman|young man|woman|man }]` from `## Voices` in course.md. A quote labelled with a cast name renders as a dialogue bubble (`LessonText` `cast` prop) and is read in that person's voice without the name.
- **Lesson quiz**: content type `LESSON_QUIZ` (`{ questions: [{ id, text, options: [{ id, text, why, correct }], why, lookBack }] }`, rules `src/lib/lms/lesson-quiz.ts`, tested). Progress `LMSQuizProgress` (one row per learner per quiz: state JSON, firstTryCorrect, rounds, finishedAt). Actions `src/lib/actions/lms/lesson-quiz.ts` (answer, reveal after 2 misses, retake, `getQuizInsights` for coach/admin). UI `lesson-quiz-block.tsx`, editor `lesson-quiz-editor.tsx`. The lesson can't be marked complete until every quiz is finished (any score); `updateContentProgress` refuses a LESSON_QUIZ block directly and both refuse while viewing as someone. Coach: `/coach/learning/team/quizzes/[courseId]`; admin: Quiz results on `/admin/lms/[courseId]/learners`; per-learner line on the review pages.
- **Week dimensions**: `LMSModule.dimensions` from a `Dimension: Lead Yourself` (or `A + B`) line under the week's `#` title; tags + "progress by dimension" (`dimension-tag.tsx`).
- **Proof I'm becoming**: EXERCISE blocks whose title starts "Proof" (`src/lib/lms/proof.ts`), listed in course order (week 1 first) at `/{coach|ambassador}/learning/[courseId]/proof` (`getMyProof`).
- **Markdown additions**: image title = caption (`![alt](/x.webp "Caption")`; every picture keeps its own shape, never cropped; photos reserve 16:9 while loading; drawings (`-a.webp`, `-b.webp`...) have their own heights, run to the card edges on phones and get "Open the drawing full size"; alt text and captions are never read aloud; lazy); callouts Try this / Real life / Remember get icons; headings get ids (`headingSlug`) for quiz "Look back" links; `### Quiz` section = LESSON_QUIZ (format in lesson-quiz.ts); importer warns on unknown speakers, missing quiz answers/reasons, unknown dimensions/voice kinds, images without alt, and lists image paths.

- **Updating a course from edited files** (`npx tsx scripts/lms/import-course.ts <folder> --update <courseId> [--apply] [--allow-removals]`, or `--update-by-title`): always prints totals, warnings and a plan first. Matching rules in `src/lib/lms/course-sync.ts` (pure, tested): groups, lessons and exercises match by same title, then similar title, then same place; quizzes and text by place; inside a block, exercise prompt ids and quiz question/answer ids are carried over (a question reworded a little keeps its progress, a removed one goes, new ids never reuse old ones). Matched rows are updated in place (`syncCourseFromImport` in `src/lib/lms/server.ts`), so answers, quiz progress and completion stay; quiz states are refitted and enrolment percentages recalculated; the course status is never changed. Anything with learners' work that would be removed is listed and the update refuses unless `--allow-removals`. A lesson moved to another group counts as removed + added. Images: with an `images/` folder next to the files, every used image is checked and the lesson images (`w*`, `gs-*`, `after-*` `.webp`) are copied to `public/courses/<name>/` on `--apply` (contact sheets and CREDITS never).
- **What the voice says** (`src/lib/lessons/spoken-text.ts`, tested): `toSpoken(pageText, sayAs)` gives the spoken form plus a map back to the page, so word highlighting still lands on the page word. NowTRANSFORMED -> "Now Transformed"; 16-24 -> "16 to 24" (not dates/phones); yes/no -> "yes or no"; 24/7, e.g., i.e., etc., vs spelled out; " — " / " – " -> a comma (no pause otherwise in Windows voices); arrows, underscores and markdown marks never spoken. `## Say it like this` in course.md (`- Wanjiru: wan jeeroo`) -> `LMSCourse.sayAs` (voice only). Used by the lesson player and the quiz Listen button. Check that nothing ever speaks without a tap: `node scripts/qa/read-aloud-autoplay.mjs --course <id>` (fails on any speech without a tap, and on lesson pages that don't load).
- **Quiz "Look back"**: a heading, exercise title or the lesson's own title on the page (scrolls there), or `Week N, Lesson title` / `Getting started, Title` = a link to that lesson (`resolveLookBack` in lesson-quiz.ts; "Week 1" never matches "Week 10"); anything else shows as plain text and the importer warns. Lesson minutes: about 1 minute per exercise answer. The importer warns about a page-only mark inside an exercise.
- **Comment notices**: a coach/admin comment on an exercise answer sends the learner a bell notice (`NotificationType.LEARNING`, entityType `LMS_EXERCISE_COMMENT`, entityId = answer id; also their phone if they turned app notifications on): "Casey Coach commented on your answer: <exercise title>", opening the lesson at that exercise (`#h-...`; the lesson page scrolls to a hash target itself). Never the answer or comment text, one unread notice per answer per 10 minutes, nothing for your own work or while viewing as someone (`src/lib/lms/comment-notice.ts`; tests there and `exercise-comment-notice.test.ts`). Comment authors are named with `commenterNames` (profile name or "Admin team", never an email) in the lesson, the Proof page (which now shows comments) and the coach page.
- **Phone player**: below 640 px, before the first tap the read-aloud card is one compact row (Play, "Listen to this lesson"/"Carry on listening", time, Options); Play or Options opens the full card. Desktop/tablet unchanged. A voice that must be chosen first shows the full card at once.
- The leadership course's 51 photos (1600x900) and 20 drawings (1200 wide) live in `public/courses/leadership/` (webp). The contents list folds every group except the current one when a course has more than 3 groups (`CurriculumList`).
**Migration Script:**
To migrate from old Course model to new LMS:
```bash
npx tsx scripts/migrate-courses-to-lms.ts
```

**Client Component Props:**
The learning client components accept a `basePath` prop for role-agnostic navigation:
```typescript
// Coach uses default basePath
<LearningCatalogClient courses={courses} enrollments={enrollments} />

// Ambassador passes custom basePath
<LearningCatalogClient
  courses={courses}
  enrollments={enrollments}
  basePath="/ambassador/learning"
/>
```

## Calendar Events as Bookable Availability

CalendarEvents can be used as bookable availability for prospects. When an admin creates a CalendarEvent on a calendar, it automatically becomes available as a bookable slot.

**Key files:**
- `src/lib/actions/admin-calendars.ts` - Modified to include events as bookable slots

**How It Works:**
- `getAvailableDatesForMonth()` fetches CalendarEvents and includes dates with events in the available dates
- `getAvailableSlots()` returns events as slots with `id: event_${event.id}` prefix
- `createPublicBooking()` handles event bookings when slotId starts with `event_`
- Events have a capacity of 1 by default

**Database Changes:**
```prisma
model CalendarBooking {
  ...
  eventId         String?
  event           CalendarEvent?  @relation(fields: [eventId], references: [id], onDelete: SetNull)
  ...
}

model CalendarEvent {
  ...
  bookings       CalendarBooking[]
  ...
}
```

## Migration API Endpoint

A secure endpoint for running database migrations on production without direct database access.

**Key file:** `src/app/api/admin/migrate/route.ts`

**Endpoint:** `GET/POST /api/admin/migrate`
- GET: Returns migration status (pending, completed, available migrations)
- POST: Runs all pending migrations

**Authentication:**
- Admin session (via NextAuth)
- Or `MIGRATION_SECRET` environment variable in `x-migration-secret` header

**Adding New Migrations:**
```typescript
const MIGRATIONS = [
  {
    id: '2026_01_21_add_orientation_token',
    description: 'Add orientationToken to Prospect',
    sql: 'ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "orientationToken" TEXT',
  },
  // Add more migrations here
]
```

**Usage:**
```bash
# Check migration status
curl -H "x-migration-secret: YOUR_SECRET" https://your-app.com/api/admin/migrate

# Run pending migrations
curl -X POST -H "x-migration-secret: YOUR_SECRET" https://your-app.com/api/admin/migrate
```

## Environment Variables

Key environment variables for the application:

| Variable | Description | Default |
|----------|-------------|---------|
| `DATABASE_URL` | PostgreSQL connection string | - |
| `NEXTAUTH_SECRET` | Secret for NextAuth JWT — generate with `openssl rand -hex 32` | - |
| `NEXTAUTH_URL` | Application URL | http://localhost:3000 |
| `COACH_PROGRAM_FEE` | Program fee in USD (server-side) | 1500 |
| `NEXT_PUBLIC_COACH_PROGRAM_FEE` | Program fee in USD (client-side) | 1500 |
| `MIGRATION_SECRET` | Secret for migration API authentication — generate with `openssl rand -hex 32` | - |
| `EMAIL_FROM` | Sender address for password reset emails (production only) | - |
| `RESEND_API_KEY` | Resend API key (or use another provider; see `src/lib/email.ts`) | - |
| `CRON_SECRET` | Shared secret for `/api/cron/discovery-reminders` (16+ chars), sent as header `x-cron-secret` | - |
| `APP_URL` | Base URL used in email links; falls back to `NEXTAUTH_URL` | - |
| `INVO_SECRET_KEY` | Invo secret key, server only. `ivsdk_test_...` = sandbox, `ivsdk_live_...` = production. With `INVO_WEBHOOK_SECRET` it turns on online payment for one-time Get Involved roles | - (off) |
| `INVO_WEBHOOK_SECRET` | Full `whsec_...` secret for verifying `{APP_URL}/api/webhooks/invo` | - (off) |
| `INVO_API_BASE` | Optional Invo API base URL override (normally chosen from the key prefix) | - |
| `EN_API_BASE_URL` | ExploreNation site for founding-rate codes, e.g. `https://eef4346765.nxcli.io` (staging). With `EN_API_SECRET` it turns the connection on | - (off) |
| `EN_API_SECRET` | Shared signing secret with ExploreNation (64 hex chars; staging and production differ). Never in code or git | - (off) |
| `EN_REQUEST_ID_PREFIX` | Test runs only: `test-` so ExploreNation staging can delete test codes (`wp en nt forget_tests`). Never set in production | - |
| `EN_PUBLIC_URL` | ExploreNation's Advertise page, linked in the code email: `https://goexplorenation.com/advertise/` once EN is live (not before: staging is password-protected). Don't turn codes on for real businesses until EN production is live | - |
