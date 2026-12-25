/**
 * Ambassador onboarding: which steps count. The source of truth is the onboarding config
 * (`AmbassadorOnboardingTask`, active rows, in sortOrder), exactly as the coach checklist uses
 * `OnboardingTask`. An ambassador's progress rows only add a status; a step with no row yet is
 * "Not started". So the ambassador's own screen, the admin person page and the menu all count
 * the same steps. Pure, tested in ambassador-core.test.ts.
 */

export interface OnboardingConfigTask {
  id: string
  isRequired: boolean
}

export interface OnboardingProgressRow {
  taskId: string
  status: string
}

/** Each active config task with its status (NOT_STARTED when the ambassador has no row for it). */
export function mergeOnboarding<T extends OnboardingConfigTask, R extends OnboardingProgressRow>(
  tasks: T[],
  rows: R[],
): { task: T; row: R | null; status: string }[] {
  const byTask = new Map(rows.map((r) => [r.taskId, r]))
  return tasks.map((task) => {
    const row = byTask.get(task.id) ?? null
    return { task, row, status: row?.status ?? 'NOT_STARTED' }
  })
}

/** Required steps approved, out of required steps. Rows for inactive or unknown tasks don't count. */
export function countOnboarding(tasks: OnboardingConfigTask[], rows: OnboardingProgressRow[]) {
  const required = mergeOnboarding(tasks, rows).filter((s) => s.task.isRequired)
  const approved = required.filter((s) => s.status === 'APPROVED').length
  return { approved, required: required.length, done: approved >= required.length }
}

/** "Onboarding 2 of 5 steps", "Onboarding 0 of 1 step" / "Onboarding finished" (no steps set up counts as finished). */
export function onboardingSummary({ approved, required }: { approved: number; required: number }) {
  if (required === 0 || approved >= required) return 'Onboarding finished'
  return `Onboarding ${approved} of ${required} ${required === 1 ? 'step' : 'steps'}`
}

/**
 * The note an ambassador (or anyone but an admin) may see on a checklist step. Interview steps never
 * show one: older rows kept interview notes in `notes`, and new ones keep them in `adminNotes`.
 * The WhatsApp step keeps its "Group link: ..." note.
 */
export function learnerVisibleNote(taskType: string, notes: string | null | undefined): string | null {
  if (taskType === 'INTERVIEW') return null
  return notes?.trim() ? notes : null
}
