# Run 2: Phase 1 fixes + Phase 2 (people, budget, run of show)

Phase 1 is built: read `BUILD-PHASE1.md` and `SPEC.md` first. They hold the ground rules, the code layout and the safeguarding rules, and all of it still applies.

- **Database:** the schema is already pushed and generated. New in this run:
  - `EventPlan`: `timeZone`, `budgetApproverId`, `runOfShowVersion`, `runOfShowLockedAt`, `runOfShowLockedById`;
  - models `PlanContact`, `PlanBudgetLine`, `PlanSpendRequest`, `RunOfShowItem`, `PlanWhatIf`.

  Read them at the end of `prisma/schema.prisma`. Do NOT edit the schema. If you need a change, stop and report it.
- **`types.ts`:** `PlanTab` now includes `'people' | 'run-of-show' | 'budget' | 'files'`.

## Ground rules (same as Phase 1, plus these)

- **Your files.** Only create or edit files in your own area. Shared files you may touch are listed under your area.
  - When you edit a shared file, make small, targeted edits and re-read the file right before each edit; other agents may be editing other parts of it.
- **The QA tester.** The QA session is testing Phase 1 on `localhost:3020` right now, and that dev server hot-reloads your edits.
  - Never leave a file broken for long: write each new file complete, then wire it in.
  - Don't start or stop any server or build, don't open browsers, and don't use git.
- **Tests.** Run `npx vitest run <your files>`. Run `npx tsc --noEmit -p .` at most twice, near the end. Fix your own errors and list other agents' errors without touching their files.
- **Page structure.** Pages live in `src/app/(dashboard)/(plan-detail)/{admin,coach,ambassador}/plans/[planId]/<tab>/page.tsx`. Each is a thin page that calls a shared server component in `src/components/event-plans/`.
  - Copy how `teams/page.tsx` and `src/components/event-plans/teams-page.tsx` do it.
  - Use `guardPlanPage` from `overview-page.tsx`. A minor viewer is sent to their own page, and Phase 2 pages are adults only.
- **Shell and helpers.**
  - Wrap each page in `<PlanShell header=… current="<tab>" addTask={addTaskProps(plan)}>`.
  - Use `StatusPill`, `PersonChip` and the helpers in `overview-format.tsx`.
- **Look.** Match the mock-ups in `docs/conference-planning/mockups/`, with words and numbers from FIXES.md where they apply. Real data comes from the database, never the mock-up's sample values.
- **Accessibility and phones.**
  - Phones at 360px with no sideways scroll; wide tables become stacked cards below a breakpoint, or sit in `overflow-x-auto`.
  - 44px targets.
  - Status is always colour + shape + word.
  - Labels on every input.
  - Text gray-500 or darker.
- **Server rules.** Every server loader and action:
  - checks the flag (`eventPlanningOn`) and the viewer (`planViewerFromSession`);
  - checks plan access (`loadPlanAccess` in `src/lib/event-plans/server.ts`);
  - refuses minors (`viewer.isMinor` or role `MINOR`) and anyone viewing as someone else (for writes);
  - uses Zod;
  - writes an audit row for changes;
  - calls `revalidatePath`.
  - Copy the helpers at the top of `src/lib/actions/event-plans.ts`, but keep your own copy in your own file.
- **Who counts as an adult owner.** Any "owner", "decider" or "approver" must be an adult on the plan: a team member or lead, the event lead or the safeguarding lead. Check with `minorIdsAmong`.
- **Sample data.** Each Phase 2 agent writes its own script, `scripts/seed-event-plan-<area>.ts`. It runs after `scripts/seed-event-plan-sample.ts`, is LOCAL ONLY (copy its localhost guard), and must be safe to run twice (it replaces its own rows).
  - Use realistic data shaped like the mock-ups, with invented organization names.
  - Run it once at the end.
  - Owners are the sample plan's adults.

## Areas and owners

### LINKS: Phase 1 fixes 1 and 2 (channel links, plan Files) + the tab bar

Owns:
- `src/components/event-plans/plan-shell.tsx`;
- `files-*.tsx` (new);
- `src/lib/actions/event-plan-files.ts` (new);
- the files routes;
- the channels pages and clients for admin, coach and ambassador (under `src/app/(dashboard)/*/collaboration/channels/`).

Shared edits:
- in `src/lib/event-plans/server.ts`, only the functions `channelPageFor`, `filesPageFor` and where `channelHref`/`filesHref` are filled;
- `src/lib/actions/collaboration.ts`, only if the Files upload needs a category parameter.

### TASKS2: Phase 1 fixes 3 and 4 + the plan time zone

Owns:
- `src/lib/actions/event-plans.ts`, `src/lib/event-plans/server.ts` (except LINKS' functions), `templates.ts` and `status.ts`;
- `overview-*.tsx`, `check-in-*.tsx`, `setup-client.tsx`, `teams-*.tsx`, `task-row.tsx`, `task-form.tsx`, `minor-plan-view.tsx`, `timeline-*.tsx`.

### PEOPLE: Phase 2 People and contacts (`People.dc.html`)

Owns:
- `people-*.tsx`;
- `src/lib/event-plans/contacts.ts` (+ test) and `people-server.ts`;
- `src/lib/actions/event-plan-contacts.ts`;
- the people routes;
- `scripts/seed-event-plan-people.ts`.

### BUDGET: Phase 2 Budget (`Budget.dc.html`)

Owns:
- `budget-*.tsx`;
- `src/lib/event-plans/budget.ts` (+ test) and `budget-server.ts`;
- `src/lib/actions/event-plan-budget.ts`;
- the budget routes;
- `scripts/seed-event-plan-budget.ts`.

### ROS: Phase 2 Run of show (`RunOfShow.dc.html`)

Owns:
- `ros-*.tsx`;
- `src/lib/event-plans/run-of-show.ts` (+ test) and `ros-server.ts`;
- `src/lib/actions/event-plan-run-of-show.ts`;
- the run-of-show routes, including a print route;
- `scripts/seed-event-plan-ros.ts`.

## Tab bar (LINKS adds it)

The tabs are, in order: Overview, Check-in, Teams & tasks, Timeline, People, Run of show, Budget, Files.

| Tab value | Route segment |
|---|---|
| `people` | `/people` |
| `run-of-show` | `/run-of-show` |
| `budget` | `/budget` |
| `files` | `/files` |

- Files is hidden when `header.filesHref` is null (minors).
- Minors never see the shell; they get MinorPlanView.
