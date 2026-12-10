# Phase 1 build: who owns what, and the function names everyone uses

Read these first:
1. `docs/conference-planning/SPEC.md`.
2. `src/lib/event-plans/types.ts`, the data shapes.
3. `CLAUDE.md`, the project rules (phones, contrast, safeguarding, tasks).
4. `docs/conference-planning/FIXES.md`.
5. The mock-ups for your screens in `docs/conference-planning/mockups/`. The `.dc.html` files are plain HTML with inline styles. Match their layout, words and colours in Tailwind.

**CHANNELS (changed after QA review):** the plan channel (`EventPlan.channelId`) is ADULTS ONLY. Check-in notes and decisions post there. Each team has its own channel (`PlanTeam.channelId`, a new column): the team's members + lead + safeguarding lead. An under-18 sees only their own team's channel, and their "Team channel" link opens that, never the plan channel. `PlanHeaderDTO.channelHref` = plan channel (null for minors); `PlanTeamDTO.channelHref` = that team's channel (only for people in it); `PlanMinorDTO.channelHref` = their team's channel.

The schema is already in `prisma/schema.prisma`, pushed locally and generated. These models exist: EventPlan, PlanTeam, PlanTeamMember, PlanStatusUpdate, PlanDecision, PlanCheckIn. These columns exist: Task.planTeamId/dueOffsetDays/waitingOnTaskId/waitingOnUserId and ProjectMilestone.dueOffsetDays/planTeamId/fixedKind. The flag `FEATURES.EVENT_PLANNING` exists.

## Ground rules (all agents)

- **Your files.** Only create or edit files in your own area, listed below.
  - Don't edit `prisma/schema.prisma` or `src/lib/event-plans/types.ts`. If you need a contract change, put the type in your own file and say so in your report.
  - You may READ anything.
- **Memory is tight.** Don't start `next dev` or `next build`. Don't open browsers.
  - Check your work with `npx vitest run <your test files>` and `npx tsc --noEmit -p .`. Run tsc at most twice, near the end, because other agents are writing at the same time. Ignore errors in files that aren't yours, but list them.
- **Git.** Don't commit, push, or run git commands that change state.
- **Style.** Follow `CLAUDE.md`:
  - Zod, `auth()` and `revalidatePath` in actions;
  - Tailwind;
  - 44px tap targets;
  - text gray-500 or darker;
  - phones at 360px with no sideways scroll;
  - status always as colour + shape + word, using `STATUS_META` from `@/lib/event-plans/status`;
  - say "team", never "workstream";
  - American spelling;
  - no emoji in UI or code.
- **Safeguarding.** An under-18 viewer must never receive another person's email or phone, other teams, or the plan overview. Every server loader and action must go through the safeguarding helpers.

## Areas and owners

### Agent CORE: logic, loaders, actions
Owns:
- `src/lib/event-plans/dates.ts`, `status.ts`, `templates.ts`, `server.ts`, `notify.ts`, and their `*.test.ts` files;
- `src/lib/actions/event-plans.ts`;
- small hooks in `src/lib/actions/tasks.ts` (the blocker-done notice) and `src/lib/actions/events.ts` (the date move).

### Agent SHELL: shared shell, set-up, overview, check-in, routes, entry points
Owns:
- `src/components/event-plans/plan-shell.tsx`, `status-pill.tsx`, `person-chip.tsx`, `setup-*.tsx`, `overview-*.tsx`, `check-in-*.tsx`, `plans-list.tsx`;
- the route files under `src/app/(dashboard)/admin/plans/**`, `src/app/(dashboard)/coach/plans/**` and `src/app/(dashboard)/ambassador/plans/**`, EXCEPT the `teams/` and `timeline/` subfolders;
- `src/app/(dashboard)/admin/events/[eventId]/plan/new/**`;
- `src/app/(dashboard)/admin/events/admin-events-client.tsx` and `page.tsx` ("Plan this event" / "Open plan");
- `src/lib/navigation/menu.ts` and `menu.test.ts` ("Event plans" link, flag-gated);
- `src/components/dashboard/sidebar.tsx` and `src/app/(dashboard)/layout.tsx`, only if the flag or plan-membership gate needs passing through.

### Agent TEAMS: Teams & tasks, Timeline
Owns:
- `src/components/event-plans/teams-*.tsx`, `timeline-*.tsx`, `task-form.tsx`, `task-row.tsx`;
- the route folders `src/app/(dashboard)/{admin,coach,ambassador}/plans/[planId]/teams/**` and `.../timeline/**`.

### Agent SAFE: safeguarding, minor view, channel, seed
Owns:
- `src/lib/event-plans/safeguarding.ts`, `safeguarding.test.ts`, `safeguarding-server.ts`;
- `src/components/event-plans/minor-plan-view.tsx`;
- `scripts/seed-event-plan-sample.ts`.

## Function names (the contract; implement exactly these names and types)

### `src/lib/event-plans/status.ts` (CORE, pure)

```ts
export const STATUS_META: Record<TeamStatusValue, { word: string; shape: string; text: string; bg: string; className: string }>
// ON_TRACK: 'On track', '●', '#15803D', '#F0FDF4'
// AT_RISK:  'At risk',  '◆', '#B45309', '#FFFBEB'
// BEHIND:   'Behind',   '▲', '#B91C1C', '#FEF2F2'
// className: the Tailwind classes, e.g. 'text-[#15803D] bg-[#F0FDF4]'
export const DONE_META: { word: 'Done'; text: '#4B5563'; bg: '#F3F4F6'; className: string }
export const STATUS_LEGEND = '● On track · ◆ At risk: a task is overdue · ▲ Behind: a milestone is overdue'
export function suggestStatus(input: { overdueTasks: number; overdueMilestones: number }): TeamStatusValue
export function nextCheckIn(weekday: number, time: string, todayKey: string, nowMinutes?: number): string // yyyy-mm-dd
export function buildAgenda(tasks: PlanTaskDTO[], updates: TeamUpdateDTO[]): CheckInDTO['agenda']
```

### `src/lib/event-plans/dates.ts` (CORE, pure)

```ts
export function dueFromOffset(eventDayKey: string, offset: number): string
export function offsetFromDue(eventDayKey: string, dueKey: string): number
export function offsetLabel(offset: number): string // "12 weeks before", "3 days before", "The day before", "Event day", "2 days after"
export type PhaseKey = 'months4' | 'months1to4' | 'lastMonth' | 'finalWeek' | 'dayBefore' | 'eventDay' | 'after'
export const PHASES: { key: PhaseKey; label: string; from: number; to: number }[]
export function phaseOf(offset: number): PhaseKey
export function daysToGo(eventDayKey: string, todayKey: string): number
export function planMoves(items: { id: string; ownerId: string | null; dueOffsetDays: number | null; done: boolean }[], newEventDayKey: string):
  { id: string; ownerId: string | null; newDue: string }[]
```

### `src/lib/event-plans/templates.ts` (CORE)

```ts
export const PLAN_TEMPLATES: Record<PlanKindValue, PlanTemplate>
export function templateCounts(kind: PlanKindValue): { teams: number; tasks: number; milestones: number }
```

### `src/lib/event-plans/server.ts` (CORE, server only, not 'use server')

```ts
export async function eventPlanningOn(): Promise<boolean> // FeatureConfig EVENT_PLANNING isEnabled
export async function planViewerFromSession(): Promise<PlanViewer | null>
export async function getPlanForViewer(planId: string, viewer: PlanViewer): Promise<PlanForViewer | null> // null → notFound()
export async function listPlansForViewer(viewer: PlanViewer): Promise<{ planId: string; eventName: string; eventDay: string; daysToGo: number; myRole: PlanViewerRole; teamName: string | null }[]>
export async function getPlanSetupData(eventId: string): Promise<{ event: { id: string; name: string; eventDay: string; location: string | null; existingPlanId: string | null }; adults: { id: string; name: string }[]; templates: { kind: PlanKindValue; label: string; blurb: string; teams: { key: string; name: string; owns: string; doesntOwn: string; tasks: number; adultsOnly: boolean }[]; tasks: number; milestones: number }[] } | null>
export async function createPlanRecords(input: CreatePlanInput & { createdById: string }): Promise<{ planId: string }> // used by the action and the seed
export async function plansForMenu(userId: string): Promise<boolean> // is this user on any active plan
```

### `src/lib/actions/event-plans.ts` (CORE, 'use server'; every action returns `ActionResult`)

```ts
createPlanFromEvent(input: CreatePlanInput): ActionResult<{ planId: string }>
  // CreatePlanInput = { eventId, kind, eventLeadId, safeguardingLeadId: string | null, teams: { key: string; include: boolean; leadId: string }[] }
updatePlan(input: { planId; eventLeadId?; safeguardingLeadId?; checkInWeekday?; checkInTime?; checkInLink? })
archivePlan(planId)
addTeam(input: { planId; name; owns?; doesntOwn?; leadId; adultsOnly? })
updateTeam(input: { teamId; name?; owns?; doesntOwn?; leadId?; adultsOnly? })
addTeamMember(input: { teamId; userId; supervisorId?: string | null; consentOnFile?: boolean; dayRole?: string | null })
removeTeamMember(input: { teamId; userId })
setMinorDayDetails(input: { teamId; userId; supervisorId?; consentOnFile?; dayRole? })
setTeamStatus(input: { teamId; status: TeamStatusValue; done?; next?; needsHelp? })
addPlanTask(input: { teamId; title; assigneeId; dueOffsetDays: number; description? }): ActionResult<{ taskId: string }>
updatePlanTask(input: { taskId; title?; assigneeId?; dueOffsetDays?; teamId? })
setTaskBlocker(input: { taskId; waitingOnTaskId?: string | null; waitingOnUserId?: string | null; note?: string | null }) // all null = clear
addMilestone(input: { planId; name; dueOffsetDays; teamId? })
updateMilestone(input: { milestoneId; name?; dueOffsetDays?; teamId? })
completeMilestone(input: { milestoneId; done: boolean })
logDecision(input: { planId; teamId?: string | null; decision; decidedById; decidedOn: string })
saveCheckInNotes(input: { planId; heldOn: string; notes: string; post: boolean })
changeEventDate(input: { planId; eventDay: string }) // moves open tasks + milestones, one notice per owner
```

To change task status (To do / Doing / Done) and to add comments, screens reuse the existing actions in `src/lib/actions/tasks.ts`. Read that file for the exact names.

### `src/lib/event-plans/safeguarding.ts` (SAFE, pure, tested)

```ts
export function viewerRoleOnPlan(input: { viewer: PlanViewer; eventLeadId: string; safeguardingLeadId: string | null; teams: { leadId: string; memberIds: string[] }[] }): PlanViewerRole | null
export function canEditTeam(role: PlanViewerRole, viewerId: string, teamLeadId: string): boolean
export function checkLead(person: { isMinor: boolean }): string | null // error text or null
export function checkAddMember(input: { teamAdultsOnly: boolean; personIsMinor: boolean; supervisorId: string | null; supervisorIsMinor: boolean; safeguardingLeadId: string | null }): string | null
// CHANGED 2026-12-09 (QA): two kinds of channel.
// Plan channel = ADULTS ONLY: adult members of every team + event lead + safeguarding lead. Minors never.
export function planChannelMembersFor(input: { memberIds: string[]; minorIds: string[]; eventLeadId: string; safeguardingLeadId: string | null }): string[]
// Team channel = that team's members + its lead + safeguarding lead. With a minor in it: safeguarding lead required, >= 2 adults, else error.
export function teamChannelMembersFor(input: { teamMemberIds: string[]; leadId: string; minorIds: string[]; safeguardingLeadId: string | null }): { ids: string[]; error: string | null }
// Can this viewer read this channel of this plan? (minor: only their own team's channel)
export function canReadPlanChannel(input: { role: PlanViewerRole; viewerId: string; channel: { kind: 'PLAN' } | { kind: 'TEAM'; memberIds: string[] } }): boolean
export function forMinorViewer(input: { plan: { id: string; eventName: string; eventDay: string; daysToGo: number; channelHref: string | null }; team: { name: string; leadName: string }; supervisorName: string | null; dayRole: string | null; tasks: { id: string; title: string; group: TaskGroupValue; dueDay: string | null; description: string | null }[] }): PlanMinorDTO
export function stripContact<T extends Record<string, unknown>>(row: T): Omit<T, 'email' | 'phone'>
```

### `src/lib/event-plans/safeguarding-server.ts` (SAFE, server only)

```ts
export async function minorIdsAmong(userIds: string[]): Promise<Set<string>> // isMinor() from src/lib/messaging/guardians.ts via the Ambassador row
export async function syncPlanChannel(planId: string): Promise<{ ok: true } | { ok: false; error: string }> // syncs BOTH the adults-only plan channel (EventPlan.channelId) and every team's channel (PlanTeam.channelId, new column); creates any missing ones (private); never lets a member leave
```

### Components

```tsx
// src/components/event-plans/plan-shell.tsx (SHELL)
export function PlanShell(props: PlanShellProps) // breadcrumb, H1 + pills, buttons "Team channel", "Files", "Add task", tab bar (Overview, Check-in, Teams & tasks, Timeline)
// src/components/event-plans/status-pill.tsx (SHELL)
export function StatusPill(props: { status: TeamStatusValue | 'DONE'; size?: 'sm' | 'md' })
// src/components/event-plans/person-chip.tsx (SHELL)
export function PersonChip(props: { person: PersonRef; note?: string })
// src/components/event-plans/minor-plan-view.tsx (SAFE)
export function MinorPlanView(props: { plan: PlanMinorDTO })
// src/components/event-plans/task-form.tsx (TEAMS): the add/edit plan task dialog; SHELL's "Add task" button opens it
export function PlanTaskForm(props: { planId: string; teams: PlanTeamDTO[]; assignable: PlanAdultDTO['assignable']; eventDay: string; task?: PlanTaskDTO; defaultTeamId?: string; open: boolean; onClose: () => void })
```

## Routes

| Path | What it shows |
|---|---|
| `/admin/plans`, `/coach/plans`, `/ambassador/plans` | The list (SHELL) |
| `/{role}/plans/[planId]` | The overview (SHELL). A minor viewer gets `<MinorPlanView>` instead. |
| `/{role}/plans/[planId]/check-in` | Check-in (SHELL) |
| `/{role}/plans/[planId]/teams` | Teams & tasks (TEAMS). `?team=<id>` picks a team. |
| `/{role}/plans/[planId]/timeline` | Timeline (TEAMS) |
| `/admin/events/[eventId]/plan/new` | Set-up (SHELL) |

Every page does the same three things first:
1. If the flag is off, call `notFound()`.
2. Get the viewer from the session; if there's none, redirect to `/login`.
3. Call `getPlanForViewer`; if it returns null, call `notFound()`. If the viewer is a minor, redirect to `/ambassador/plans/[planId]`, except on that page itself.
