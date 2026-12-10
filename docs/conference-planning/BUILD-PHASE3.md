# Run 3: Phase 3 (guest sign-up, check-in desk, debrief, save as template)

Read first:
1. `SPEC.md` sections 0 to 8 and the whole "Phase 3" part (P3-1 to P3-13). P3 is the spec for this run.
2. `BUILD-PHASE1.md` and `BUILD-PHASE2.md`. Their ground rules still apply.
3. `CLAUDE.md`: Event plans, Messaging safeguards, Get Involved (public pages, tokens, `rateLimited`, emails).
4. The mock-ups: `PhoneDay.dc.html`, `Debrief.dc.html`, and the check-in card in `RunOfShow.dc.html`.

## Order

| Step | Who | What |
|---|---|---|
| 0 | FOUNDATION, alone | Schema + the types contract + small shared plumbing. Ends with `prisma db push` + `prisma generate` **(needs the dev server stopped: see below)**. |
| 1 | GUESTS, DESK, DEBRIEF, TEMPLATES in parallel | Each builds its area against the contract. |
| 2 | FOUNDATION again (or the orchestrator) | Adds the two tabs (Guests, Debrief) to the tab bar once both pages exist; runs `tsc`, `next lint` and every new test once; writes the CLAUDE.md "Phase 3" lines. |
| 3 | QA | The checklist at the end. |

**Prisma on Windows:** `prisma generate` can't replace the query engine DLL while `next dev` holds it open (EPERM). Before step 0 ends, the orchestrator asks the QA session for a 2-minute pause:
1. stop the dev server on :3020;
2. run `npx prisma db push` and `npx prisma generate`;
3. start the dev server again.

The push is additive only. Check the diff first with `npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script`: it must contain only `CREATE TYPE`, `CREATE TABLE`, `ALTER TABLE ... ADD COLUMN` and `CREATE INDEX`.

## Ground rules (Phase 2's, plus these)

- **Your files.** Only create or edit files in your own area. Shared files you may touch are listed under your area, and only the named function or block.
  - Before each shared edit, re-read the file; make small targeted edits.
  - Don't edit `prisma/schema.prisma` or `types.ts` after step 0. If you need a contract change, put the type in your own file and say so in your report.
- **The QA tester** is on `localhost:3020`, and edits hot-reload into it.
  - Write each new file complete, then wire it in, and never leave a file broken.
  - Don't start or stop servers or builds, don't open browsers, and don't use git.
- **Tests.** Run `npx vitest run <your files>`. Run `npx tsc --noEmit -p .` at most twice, near the end. Fix your own errors; list other agents' errors without touching their files.
- **Server rules** (every loader, action and route handler):
  - check `eventPlanningOn()`, `planViewerFromSession()` and `loadPlanAccess`;
  - refuse minors (`viewer.isMinor` or role MINOR) and view-as for writes;
  - use Zod; write an audit row; call `revalidatePath`;
  - copy the helpers at the top of `src/lib/actions/event-plans.ts` into your own file.
- **Public code** (GUESTS only) never imports a session. It uses `rateLimited` / `clientIp` from `src/lib/get-involved/server.ts`, the `website` honeypot, and `esc()` in every email.
- **Privacy:**
  - emails and phones are removed in loaders, not in components (`guestForViewer`, `deskGuestFrom`);
  - no guest email ever reaches a DESK or COUNTS viewer's browser;
  - nothing about guests reaches a minor.
- **Look:**
  - PlanShell pages, `StatusPill`, `PersonChip`, and the helpers in `overview-format.tsx`;
  - status is colour + shape + word;
  - 44px targets (48px on the desk);
  - 360px with no sideways scroll;
  - text gray-500 or darker, coloured text 700, primary `bg-primary-700`;
  - say "guest", "places", "Check-in desk";
  - American spelling; no emoji.
- **Sample data:** each agent's seed script is LOCAL ONLY (copy the localhost guard from `scripts/seed-event-plan-sample.ts`), runs after the Phase 1/2 seeds, can be run twice (it replaces its own rows), and is run once at the end.

## Step 0: FOUNDATION

Owns:
- `prisma/schema.prisma`: exactly the P3-2 models, enums and columns;
- `src/lib/event-plans/types.ts`: append the contract below;
- `src/middleware.ts`: add `'/desk/:path*'` to the matcher, so a desk link survives sign-in;
- `src/lib/event-plans/templates.ts`: `handlesGuests: true` on CONFERENCE Registration and on MEETING's team (add `handlesGuests?: boolean` to `TemplateTeam`);
- `src/lib/event-plans/server.ts`: only `createPlanRecords`' team create, so it copies `handlesGuests`.

Later, in step 2: `plan-shell.tsx` gets the tabs `{ key: 'guests', label: 'Guests', path: '/guests' }` after People and `{ key: 'debrief', label: 'Debrief', path: '/debrief' }` after Budget. Guests is hidden when `header.guestAccess === 'NONE'`; Debrief follows the Phase 2 adults-only rule.

### The contract (append to `types.ts`, exact names)

```ts
// ---------- Phase 3 ----------
export type PlanTab = 'overview' | 'check-in' | 'teams' | 'timeline' | 'people' | 'guests' | 'run-of-show' | 'budget' | 'debrief' | 'files' // REPLACES the Phase 2 line
// PlanHeaderDTO gains (optional, so old pages compile):
//   guestAccess?: GuestAccess
//   deskHref?: string | null   // '/desk/<planId>' for FULL/DESK, else null

export type GuestStatusValue = 'REGISTERED' | 'WAITLISTED' | 'CANCELLED'
export type GuestConsentValue = 'NOT_NEEDED' | 'PENDING' | 'MISSING' | 'CONFIRMED' | 'DECLINED' | 'EXPIRED'
export type GuestSourceValue = 'SIGNUP' | 'ADDED' | 'UPLOAD' | 'WALK_UP'
export type GuestAccess = 'FULL' | 'DESK' | 'COUNTS' | 'NONE'

export type GuestCountsDTO = {
  capacity: number | null
  registered: number          // REGISTERED (incl. under-18s waiting for consent)
  waitlisted: number
  adults: number              // REGISTERED adults
  minors: number              // REGISTERED under-18s
  consentConfirmed: number    // REGISTERED under-18s with CONFIRMED
  consentMissing: number      // REGISTERED under-18s not CONFIRMED (PENDING + MISSING)
  checkedIn: number
  minorsCheckedIn: number
  adultsOnDuty: number
  ratioOk: boolean            // adultsOnDuty >= ceil(minors / 10)
  priceNote: string | null
  signupOpen: boolean
}

export type GuestRowDTO = {
  id: string
  firstName: string
  lastName: string
  isMinor: boolean
  status: GuestStatusValue
  consent: GuestConsentValue
  source: GuestSourceValue
  signedUpOn: string               // yyyy-mm-dd
  waitlistPosition: number | null
  email: string | null             // FULL only
  phone: string | null             // FULL only
  parentName: string | null        // FULL + DESK
  parentEmail: string | null       // FULL only
  parentPhone: string | null       // FULL only (DESK gets it only in DeskGuest)
  pickupName: string | null        // FULL + DESK
  photoConsent: boolean | null
  needs: string | null             // FULL raw; DESK stripContactText
  checkedInAt: string | null       // ISO
  checkedInByName: string | null
  checkedOutAt: string | null
  cantEmailParent: boolean         // parent address is suppressed
}

export type SignupSettingsDTO = {
  open: boolean
  slug: string | null
  publicUrl: string | null
  capacity: number | null
  closesOn: string | null
  intro: string | null
  priceNote: string | null
  minorsWelcome: boolean
}

export type GuestListDTO = {
  access: GuestAccess
  counts: GuestCountsDTO
  guests: GuestRowDTO[]            // [] for COUNTS
  signup: SignupSettingsDTO | null // admin + event lead only
  canAdd: boolean
  canUpload: boolean
  canErase: boolean
  canExport: boolean
  deskHref: string | null
}

export type PublicEventDTO = {
  slug: string
  eventName: string
  whenText: string                 // "Sat 24 Apr 2027 · 8:30 am CT"
  location: string | null
  intro: string | null
  priceNote: string | null
  placesLeft: number | null        // null = no limit or 20+ left
  full: boolean
  open: boolean
  minorsWelcome: boolean
}

export type CsvGuestRow = {
  line: number
  firstName: string
  lastName: string
  email: string | null
  phone: string | null
  isMinor: boolean
  parentName: string | null
  parentEmail: string | null
  parentPhone: string | null
  needs: string | null
  error: string | null
  duplicate: boolean
}
export type CsvImportPreview = { rows: CsvGuestRow[]; ok: number; errors: number; duplicates: number; toWaitlist: number }

// ---- Check-in desk
export type DeskGuest = {
  id: string
  firstName: string
  lastName: string
  isMinor: boolean
  status: GuestStatusValue
  consent: GuestConsentValue
  pickupName: string | null
  parentPhone: string | null       // under-18s only
  photoConsent: boolean | null
  needs: string | null             // stripped
  checkedInAt: string | null
  checkedInByName: string | null
  checkedInOpId: string | null
  checkedOutAt: string | null
}
export type DeskJob = { id: string; day: string; startTime: string; minutes: number; title: string; place: string | null }
export type DeskSnapshot = {
  planId: string
  eventName: string
  eventDay: string
  timeZone: string
  viewer: { id: string; firstName: string; access: 'FULL' | 'DESK' }
  safeguardingLead: { name: string } | null
  guestTeamLead: { name: string } | null
  eventLead: { name: string }
  supervises: { firstName: string }[]
  myJobs: DeskJob[]
  guests: DeskGuest[]
  counts: { registered: number; checkedIn: number }
  cursor: number                   // EventPlan.guestSeq
  generatedAt: string
  purgeAfter: string               // yyyy-mm-dd
  planChannelHref: string | null
}
export type DeskOpKind = 'CHECK_IN' | 'UNDO_CHECK_IN' | 'CHECK_OUT' | 'WALK_UP'
export type DeskOp = {
  opId: string                     // uuid made on the device
  kind: DeskOpKind
  guestId: string                  // WALK_UP: the uuid the device gave the new guest
  at: string                       // device time, ISO
  undoOfOpId?: string
  walkUp?: { firstName: string; lastName: string; isMinor: boolean; email?: string | null; parentName?: string | null; parentEmail?: string | null; parentPhone?: string | null }
}
export type DeskOpOutcome = 'APPLIED' | 'ALREADY' | 'REFUSED_CONSENT' | 'REFUSED_STATUS' | 'NOT_FOUND' | 'UNDO_STALE'
export type DeskSyncRequest = { deviceId: string; cursor: number | null; ops: DeskOp[] }
export type DeskSyncResponse = {
  results: { opId: string; outcome: DeskOpOutcome; message: string | null; guest: DeskGuest | null }[]
  changes: DeskGuest[]             // guests changed since cursor (other desks, staff edits)
  removedIds: string[]             // erased guests
  cursor: number
  counts: { registered: number; checkedIn: number }
  serverTime: string
}

// ---- Debrief
export type GoalStatus = 'MET' | 'CLOSE' | 'SHORT' | 'NONE'
export type DebriefGoalRow = { id: string; measure: string; goal: string; result: string; note: string | null; auto: 'REGISTERED' | 'ATTENDED' | 'MINORS' | 'BUDGET' | null }
export type TeamDebriefAnswerDTO = { userId: string; name: string; isLead: boolean; wentWell: string | null; toChange: string | null; toKeep: string | null; numbersNote: string | null; submittedAt: string | null }
export type TeamDebriefDTO = {
  teamId: string
  teamName: string
  lead: PersonRef
  state: 'IN' | 'WAITING'
  leadAnswer: TeamDebriefAnswerDTO | null
  others: TeamDebriefAnswerDTO[]
  lastReminderAt: string | null
  canAnswer: boolean               // the viewer may fill in this team's form
  canRemind: boolean
}
export type DebriefLessonKindValue = 'TASK_NOTE' | 'NEW_TASK' | 'DECISION'
export type DebriefLessonDTO = { id: string; text: string; kind: DebriefLessonKindValue; teamId: string | null; teamName: string | null; taskTitle: string | null; offsetDays: number | null; includeInTemplate: boolean; taskId: string | null; decisionId: string | null; canEdit: boolean }
export type DebriefNumbersDTO = {
  registered: number; attended: number; minorsAttended: number
  plannedCostCents: number | null; actualCostCents: number | null       // null when the viewer can't see the full budget
  plannedIncomeCents: number | null; actualIncomeCents: number | null
  frozen: boolean
}
export type DebriefDTO = {
  isOpen: boolean                  // today >= event day
  opensOn: string
  meetingDay: string | null        // the DEBRIEF milestone's due day
  heldOn: string | null
  heldAt: string | null
  facilitator: PersonRef | null
  goals: (DebriefGoalRow & { status: GoalStatus })[]
  numbers: DebriefNumbersDTO
  decisions: { id: string; decision: string; decidedOn: string; decidedBy: string }[]
  timeline: { name: string; dueDay: string; doneDay: string | null; lateDays: number | null; status: 'ON_TIME' | 'MINOR' | 'LATE' | 'OPEN' }[]
  tasksDone: number
  tasksTotal: number
  teams: TeamDebriefDTO[]
  lessons: DebriefLessonDTO[]
  askedAt: string | null
  closedAt: string | null
  canEditPlanLevel: boolean
  canClose: boolean
  canSaveTemplate: boolean         // admin && event day passed
  savedTemplate: { id: string; name: string } | null
}

// ---- Saved templates
export type SavedTemplateData = {
  v: 1
  kind: PlanKindValue
  teams: { key: string; name: string; owns: string | null; doesntOwn: string | null; adultsOnly: boolean; handlesGuests: boolean; tasks: { title: string; offset: number; description: string | null; note: string | null }[] }[]
  milestones: TemplateMilestone[]
  runOfShow: { dayOffset: number; startTime: string; minutes: number; title: string; place: string | null; notes: string | null; audiences: string[]; ownerTeamKey: string | null }[]
  whatIfs: { situation: string; response: string; deciderTeamKey: string | null; decider: 'TEAM_LEAD' | 'EVENT_LEAD' | 'SAFEGUARDING_LEAD' }[]
  budgetLines: { kind: 'COST' | 'INCOME'; name: string; teamKey: string | null; isContingency: boolean; plannedCents: number | null }[]
}
export type SavedTemplateReport = { goals: DebriefGoalRow[]; lessons: string[] }
export type SavedTemplateOption = {
  id: string; name: string; kind: PlanKindValue; fromEventName: string; fromEventDay: string; savedOn: string
  teams: { key: string; name: string; owns: string; doesntOwn: string; tasks: number; adultsOnly: boolean }[]
  teamCount: number; taskCount: number; milestoneCount: number
}
// CreatePlanInput gains: savedTemplateId?: string | null
```

### Cross-agent function names (implement exactly)

| Function | File (owner) | Used by |
|---|---|---|
| `guestCounts(planId: string): Promise<GuestCountsDTO>` | `guests-server.ts` (GUESTS) | DESK (ros card), DEBRIEF (numbers), GUESTS (overview, budget, people) |
| `guestAccessFor(input: { role: PlanViewerRole; viewerId: string; guestTeams: { leadId: string; memberIds: string[] }[]; minorIds: string[] }): GuestAccess` | `guests.ts` (GUESTS) | DESK, FOUNDATION header |
| `isGuestTeam(team: { name: string; handlesGuests?: boolean }): boolean` | `guests.ts` (GUESTS) | DESK |
| `guestAccessForViewer(planId, viewer): Promise<GuestAccess>` | `guests-server.ts` (GUESTS) | DESK page/API, server.ts header |
| `promoteWaitlist(tx, planId): Promise<string[]>` | `guests-server.ts` (GUESTS) | DESK (FULL "Add them anyway" uses `bumpGuestSeq` only) |
| `bumpGuestSeq(tx, planId): Promise<number>` | `guests-server.ts` (GUESTS) | DESK sync, every guest write |
| `stripContactText`, `minorIdsAmong` | existing | all |
| `budgetTotals`, `seesFullBudget` | existing `budget.ts` | DEBRIEF |
| `SaveTemplatePanel(props: { planId: string; eventName: string; preview: { teams: number; tasks: number; milestones: number; rosRows: number; whatIfs: number; lessons: number }; debriefClosed: boolean; savedTemplate: { id: string; name: string } | null })` | `src/components/event-plans/templates-save-panel.tsx` (TEMPLATES) | DEBRIEF renders it in section 6 |
| `templatePreviewCounts(planId): Promise<…preview>` | `saved-templates-server.ts` (TEMPLATES) | DEBRIEF loader |
| `clearDeskData(): Promise<void>` | `src/components/event-desk/desk-store.ts` (DESK) | header sign-out |

**Until another agent's file exists:** GUESTS writes `guestCounts`, `guestAccessFor`, `isGuestTeam` and `bumpGuestSeq` FIRST (within its first steps) and reports when they are in. DESK and DEBRIEF may write against the signatures and run `tsc` only after that.

## Step 1 areas

### GUESTS: public sign-up, consent, Guests tab, CSV, emails, counts everywhere (P3-4, P3-5, P3-6 except the run-of-show card)
Owns (new):
- `src/lib/event-plans/guests.ts` (+ `guests.test.ts`), `guests-csv.ts` (+ test), `consent.test.ts`, `guests-server.ts`, `guests-jobs.ts`, `guest-emails.ts`, `guest-notify.ts`;
- `src/lib/actions/event-plan-guests.ts` (staff: `saveSignupSettings`, `addGuest`, `updateGuest`, `cancelGuest`, `eraseGuest`, `resendGuestConsent`, `copyGuestConsentLink`, `previewGuestCsv`, `importGuestCsv`, `exportGuestsCsv`);
- `src/lib/actions/event-guests-public.ts` (`submitGuestSignup`, `confirmGuestConsent`, `declineGuestConsent`, `cancelMyPlace`, `updatePickup`);
- `src/components/event-plans/guests-*.tsx` and `src/components/event-guests/*` (public);
- the routes `(plan-detail)/{admin,coach,ambassador}/plans/[planId]/guests/page.tsx`, `(public)/event/[slug]/`, `(public)/event-consent/[token]/`, `(public)/event-place/[token]/`;
- `scripts/seed-event-plan-guests.ts`.

Shared edits (targeted):
- `src/lib/event-plans/server.ts`: the `registered:` line in `getPlanForViewer` (use `guestCounts`), and filling `header.guestAccess` / `header.deskHref`;
- `budget-page.tsx` (`capacity`, plus a new `registered` and `priceNote` on `BudgetSummary`) and `budget-client.tsx` (the summary line, the under-18 places income note);
- `people-server.ts` + `people-team-list.tsx` (the guest line in `SafeguardingBanner`);
- `src/app/api/cron/discovery-reminders/route.ts`: one `await runGuestJobs(now)` call in a try/catch;
- `runGuestJobs` also does the 180-day erase (P3-13 Q3).

### DESK: offline check-in desk + run-of-show Check-in card (P3-7, P3-6 run-of-show)
Owns (new):
- `src/lib/event-plans/desk.ts` (+ `desk.test.ts`: `canUseDesk`, `canCheckIn`, `applyDeskOp`, `deskGuestFrom`, `purgeAfterDay`, `mergeQueue`) and `desk-server.ts` (`buildDeskSnapshot`, `applyDeskOps`);
- `src/app/api/event-plans/[planId]/desk/route.ts`, `.../desk/sync/route.ts`;
- `src/app/(desk)/layout.tsx`, `src/app/(desk)/desk/[planId]/page.tsx`;
- `src/components/event-desk/*` (`desk-app.tsx`, `desk-store.ts` IndexedDB, `desk-sync.ts`, `desk-search.tsx`, `desk-walk-up.tsx`, `desk-today.tsx`, `desk-status.tsx`);
- `public/sw.js` (the narrow desk cache only; keep push and notificationclick exactly as they are);
- `scripts/seed-event-desk-day.ts` (see Seeds).

Shared edits:
- `ros-page.tsx` / `ros-client.tsx`: the Check-in card under "Contacts on the day", fed by `guestCounts` (pass it from `ros-page.tsx`; don't change `ros-server.ts` beyond one call);
- `src/components/dashboard/header.tsx`: the sign-out `onClick` awaits `clearDeskData()` (wrapped in try/catch) before `signOut`.

**Test offline by hand only after QA's go-ahead:** no browsers are opened by agents.

### DEBRIEF: debrief tab, team forms, lessons, funders' print (P3-8)
Owns (new):
- `src/lib/event-plans/debrief.ts` (+ `debrief.test.ts`: `goalStatus`, `latenessStatus`, `biggestDifferences`, `defaultGoals`, `canAnswerTeamDebrief`, `canEditDebrief`, `canCloseDebrief`, `canRemind`) and `debrief-server.ts`;
- `debrief-notify.ts` (ask and remind notices; don't edit `notify.ts`);
- `src/lib/actions/event-plan-debrief.ts` (`saveDebriefSettings`, `saveDebriefGoals`, `askTeamsForDebrief`, `remindTeamDebrief`, `saveTeamDebrief`, `addLesson`, `updateLesson`, `deleteLesson`, `lessonToTask`, `lessonToDecision`, `closeDebrief`, `reopenDebrief`);
- `src/components/event-plans/debrief-*.tsx`;
- the routes `.../plans/[planId]/debrief/page.tsx` and `.../debrief/print/page.tsx`;
- `scripts/seed-event-plan-debrief.ts`.

Notes:
- `lessonToTask` creates the task through a copy of the `addPlanTask` checks in your own file.
- `closeDebrief` completes the DEBRIEF milestone with a direct guarded update (no edit to `event-plans.ts`).
- Imports `SaveTemplatePanel` from TEMPLATES. Until that file exists, render a placeholder `<p>` in your own file and swap it at the end.

### TEMPLATES: save as template, saved list, set-up picker (P3-9)
Owns (new):
- `src/lib/event-plans/saved-templates.ts` (+ `saved-templates.test.ts`: `buildTemplateFromPlan`, `scrubNames`, `SavedTemplateDataSchema`, `templateToSetup`, `countsOf`) and `saved-templates-server.ts` (`loadPlanForTemplate`, `listSavedTemplates`, `templatePreviewCounts`, `savedTemplateForCreate`);
- `src/lib/actions/event-plan-templates.ts` (`saveAsTemplate`, `renameSavedTemplate`, `archiveSavedTemplate`; ADMIN only, not while viewing as someone else);
- `src/components/event-plans/templates-save-panel.tsx`, `src/components/event-plans/saved-templates-*.tsx`;
- `src/app/(dashboard)/(plan-detail)/admin/plans/templates/page.tsx`.

Shared edits:
- `setup-client.tsx` (the "Saved" group in the picker);
- in `src/lib/event-plans/server.ts`, only `getPlanSetupData` (add `saved`) and `createPlanRecords` (the `savedTemplateId` branch: teams, tasks, milestones, run-of-show rows, what-ifs, budget lines, `templateId`);
- `src/lib/actions/event-plans.ts`: only the `createPlanFromEvent` Zod schema (`savedTemplateId`);
- `plans-list.tsx`: an admin link "Saved templates".

Coordinate with FOUNDATION's step-0 edit of `createPlanRecords` (it lands first).

## Seeds (local only, safe to run twice)

| Script | Owner | Makes |
|---|---|---|
| `seed-event-plan-guests.ts` | GUESTS | On Leadership Summit 2027: places 150, sign-up open (slug `leadership-summit-2027`), price note "Adults $25, paid at the door · under-18 places are free". Guests: **41 registered** = 12 adults + 29 under-18s (24 CONFIRMED, 3 PENDING, 2 MISSING from an "upload" batch), 3 WAITLISTED adults, 1 CANCELLED. Includes the sample under-18 "Jordan" (CONFIRMED, pickup named). Invented names; emails `@example.com`. Prints one consent link and one place link for testing. |
| `seed-event-desk-day.ts` | DESK | A second event, "Community Meeting (desk test)", **dated today** in America/Chicago, on the MEETING template, with Ben Carson as lead of its guest team, Sheila as an adult member, Tendai (minor) as a member with Ben supervising, 40 places, 36 registered (8 under-18s: 6 CONFIRMED, 1 PENDING, 1 MISSING), 2 already checked in, plus 3 run-of-show rows for Ben. Prints the desk URL. |
| `seed-event-plan-debrief.ts` | DEBRIEF | A finished plan, "Leadership Summit 2026 (finished sample)", event day 10 days ago, cloned from the sample's teams. Guests 146 registered / 128 checked in; 6 of 7 team forms in; 5 lessons as in the mock-up; budget actuals matching FIXES.md (costs $28,600, income $29,020). |
| (none) | TEMPLATES | It uses the debrief seed's finished plan; QA saves the template by hand. |

Run order:
1. `seed-event-plan-sample.ts`, `-people`, `-budget`, `-ros`;
2. `-guests`;
3. `seed-event-desk-day.ts`;
4. `seed-event-plan-debrief.ts`.

## Test and QA checklist

**Automated (step 2, once):**
- [ ] `npx vitest run src/lib/event-plans` passes (old and new tests).
- [ ] `npx tsc --noEmit -p .` and `npx next lint` are clean.
- [ ] `npx tsx scripts/qa/event-guests-check.ts` (GUESTS writes it): desk API 404 for Mia and for a COUNTS adult, 401 with no session; the snapshot has no `@`; the Guests HTML for a COUNTS adult has no guest names.
- [ ] `node scripts/qa/email-scan.mjs --base http://localhost:3020` passes.
- [ ] `node scripts/qa/a11y-contrast.mjs` passes, plus axe on `/event/leadership-summit-2027`, a consent page, a place page, the desk, Guests, Debrief and `/admin/plans/templates`.

**Browser QA (by the QA session, at 360px and desktop):**

*Public sign-up*
- [ ] With the flag off, `/event/<slug>` is a 404. With the flag on but sign-up closed, it says "Sign-up for this event is closed".
- [ ] An adult signs up and gets the confirmation email (`EMAIL_CAPTURE_DIR`); the place link shows the place; Cancel frees it, and the first waiting-list guest is promoted and emailed.
- [ ] An adult signs up with 2 children as their parent: one email; confirming it makes both CONFIRMED; the consent page asks for the pickup adult and photos.
- [ ] An under-18 signs up alone: no own email or phone fields; the parent gets G3; Confirm makes it CONFIRMED; a second click shows "Already confirmed"; Decline deletes the child and frees the place.
- [ ] An expired link (set `consentRequestedAt` back 15 days) shows the expired page; the job moves it to EXPIRED and CANCELLED and emails G6 once.
- [ ] The honeypot filled gives a fake success with nothing saved; the 9th sign-up from one IP in 10 minutes is refused; the same email twice reveals nothing.
- [ ] Full event: the form says "Join the waiting list"; two tabs submitting the last place give one REGISTERED and one WAITLISTED.

*Guests tab*
- [ ] Admin, event lead, safeguarding lead and Ben (lead): full list with emails. Sheila (adult Registration member): names and consent, no emails. Lina (another team's lead): counts only, no names in the HTML. Mia and Tendai: no tab; the URL redirects to their phone page.
- [ ] Add guest: field errors sit under each field and focus moves to the first wrong one. Upload the sample CSV: the preview shows errors with line numbers and duplicates; nothing is saved before confirming; under-18 rows show "Consent missing ▲"; a cell like `=HYPERLINK(...)` is stored as text and escaped on export.
- [ ] The counts match on Overview ("Registered 41 of 150 places"), Budget (summary line + "○ 29 registered" on under-18 places), People (banner line), and the Run of show Check-in card.

*Check-in desk (desk-test event, Ben's login, phone size)*
- [ ] Open the desk online: Today shows Now/Next and "You supervise Tendai"; Check-in shows the live count.
- [ ] Search finds "Jordan"; Check in works; focus returns to search; the live region announces it.
- [ ] An under-18 with consent PENDING or MISSING: no Check in button; "What to do" names the safeguarding lead.
- [ ] Turn the network off in devtools and reload `/desk/<id>`: the page loads from cache and the list is there; check in 3 guests and see "◆ Offline: 3 check-ins will sync". Turn it on: they sync, and the count updates on a second device within 20 s.
- [ ] Two devices (two browsers, Ben and Sheila) both offline check in the same guest, then go online: one APPLIED, the other shows "Already checked in at … on another desk"; the guest's desk history shows both.
- [ ] Undo on Sheila's device of Ben's check-in is refused (UNDO_STALE / not allowed); Ben (FULL) can undo.
- [ ] Walk-up adult offline: syncs with the same id. Walk-up under-18: PENDING, can't be checked in until the parent confirms.
- [ ] Sign out an under-18: the pickup name is shown and confirmed.
- [ ] Tendai's login: `/desk/<id>` is a 404 and the API is a 404. Sign out on the desk device: IndexedDB `nt-desk` is empty.
- [ ] Other pages still don't work offline (the service worker caches only `/desk/`), and push notifications still arrive.

*Debrief (finished sample plan)*
- [ ] Goals vs results: auto rows filled; statuses ● / ◆ / ▲ with words; the budget table scrolls inside its box at 360px.
- [ ] Ask teams, then the lead fills in the form and sends it; "Send a reminder" is limited to once a day.
- [ ] Lessons: TASK_NOTE picks a task; NEW_TASK "Make it a task now" creates a plan task (it shows on Teams & tasks); DECISION logs a decision.
- [ ] Close the debrief: the numbers freeze and the DEBRIEF milestone is completed; the forms become read-only.
- [ ] Funders' print has no team answers and no names except the event lead's.
- [ ] Before the event day (Leadership Summit 2027): "The debrief opens on …".

*Save as template*
- [ ] Only admins see the panel; the counts match the plan.
- [ ] Save, then open `/admin/plans/templates` and "What's inside": search the page for every sample person's first name, any `@` and any phone: none are found. Budget lines have no amounts unless ticked; sponsor lines are gone.
- [ ] Set-up for another event: "Saved" lists it; creating from it gives the teams, tasks with moved dates, milestones, run-of-show draft rows (on point = the team lead or "Not assigned"), what-ifs, and budget lines; the plan's `templateId` is set; task descriptions carry "Last time: …".

**Before going live:**
- [ ] The additive schema diff is checked against production (no drops, no renames).
- [ ] The flag stays OFF on live until the owner says so.
- [ ] `CRON_SECRET` cron already runs `/api/cron/discovery-reminders`, so the guest jobs need no new scheduler entry.
- [ ] The owner has answered P3-13, or accepted the defaults.
