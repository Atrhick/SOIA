// Event plans: in-app notices (AdminNotification rows, type TASK; the prisma middleware also pushes them,
// the same mechanism notifyAssigned in src/lib/tasks/server.ts uses). Server only, NOT 'use server'.
// Every function here swallows its own errors: a notice must never fail the change that caused it.
import { formatDueDay, noticePathFor } from '@/lib/tasks/core'
import { createTaskNotice, loadPeople, notifyAssigned, type ReleasedTask } from '@/lib/tasks/server'
import { blockerDoneNotices, minorCarryOnMessage } from './status'
import { minorIdsAmong } from './safeguarding-server'

/** The plan page for a person, from the roles they hold (admin first). */
export function planPathFor(user: { role: string; extraRoles?: readonly string[] | null }, planId: string): string {
  const all = [user.role, ...(user.extraRoles ?? [])]
  if (all.includes('ADMIN')) return `/admin/plans/${planId}`
  if (all.includes('COACH')) return `/coach/plans/${planId}`
  return `/ambassador/plans/${planId}`
}

/** "You're on the Venue & logistics team for Leadership Summit 2027." Never to the person who did it. */
export async function notifyAddedToTeam(
  actorId: string,
  userId: string,
  input: { planId: string; teamId: string; teamName: string; eventName: string; asLead?: boolean }
) {
  if (userId === actorId) return
  try {
    const people = await loadPeople([userId])
    const person = people.get(userId)
    if (!person) return
    const message = input.asLead
      ? `You lead the ${input.teamName} team for ${input.eventName}.`
      : `You're on the ${input.teamName} team for ${input.eventName}.`
    await createTaskNotice(`plan-team-${input.teamId}`, {
      userId,
      title: input.asLead ? 'You lead a team' : 'You were added to a team',
      message,
      entityType: 'PlanTeam',
      entityId: input.teamId,
      actionUrl: planPathFor(person, input.planId),
    })
  } catch (error) {
    console.error('Plan team notice failed:', error)
  }
}

/** Plan task assigned through addPlanTask / updatePlanTask: the standard task notice. */
export async function notifyPlanTaskAssigned(
  actorId: string,
  assigneeId: string,
  task: { id: string; title: string; dueDate: Date | null }
) {
  await notifyAssigned(actorId, assigneeId, [task])
}

/**
 * Tasks moved to Done released the tasks waiting on them (releaseWaitingOn, in the same transaction): each
 * released task tells its assignee "<blocker> is done. You can carry on with <task>." Never to the person
 * who finished it.
 */
export async function notifyBlockerDone(released: ReleasedTask[], actorId: string) {
  try {
    const withAssignee = released.filter((r) => r.assigneeId)
    if (!withAssignee.length) return
    const byBlocker = new Map<string, ReleasedTask[]>()
    for (const r of withAssignee) byBlocker.set(r.blocker.id, [...(byBlocker.get(r.blocker.id) ?? []), r])
    const notices = Array.from(byBlocker.values()).flatMap((list) => blockerDoneNotices(list[0].blocker, list, actorId))
    if (!notices.length) return
    const [people, minors] = await Promise.all([loadPeople(notices.map((n) => n.userId)), minorIdsAmong(notices.map((n) => n.userId))])
    const releasedById = new Map(withAssignee.map((w) => [w.id, w]))
    for (const n of notices) {
      const p = people.get(n.userId)
      const w = releasedById.get(n.taskId)
      if (!p || !w) continue
      // Safeguarding: an under-18 never hears another team's task title (createTaskNotice also strips contacts).
      const otherTeam = !w.planTeamId || w.planTeamId !== w.blocker.planTeamId
      const message = minors.has(n.userId) && otherTeam ? minorCarryOnMessage(w.title) : n.message
      await createTaskNotice(
        `task-${n.taskId}`,
        {
          userId: n.userId,
          title: 'You can carry on',
          message,
          entityType: 'Task',
          entityId: n.taskId,
          actionUrl: noticePathFor(p, 'assignee', n.taskId),
        },
        minors
      )
    }
  } catch (error) {
    console.error('Blocker-done notice failed:', error)
  }
}

/** One notice per owner listing what moved after the event date changed. Never to the person who moved it. */
export async function notifyDateMoved(
  actorId: string,
  input: {
    planId: string
    eventName: string
    newEventDay: string
    moved: { ownerId: string | null; title: string; newDue: string }[]
  }
) {
  try {
    const byOwner = new Map<string, { title: string; newDue: string }[]>()
    for (const m of input.moved) {
      if (!m.ownerId || m.ownerId === actorId) continue
      const list = byOwner.get(m.ownerId) ?? []
      list.push({ title: m.title, newDue: m.newDue })
      byOwner.set(m.ownerId, list)
    }
    if (!byOwner.size) return
    const people = await loadPeople(Array.from(byOwner.keys()))
    for (const [userId, items] of Array.from(byOwner.entries())) {
      const p = people.get(userId)
      if (!p) continue
      const sorted = items.sort((a, b) => a.newDue.localeCompare(b.newDue))
      const shown = sorted.slice(0, 5).map((i) => `${i.title} (now ${formatDueDay(i.newDue)})`).join('; ')
      const more = sorted.length > 5 ? `; and ${sorted.length - 5} more` : ''
      await createTaskNotice(`plan-date-${input.planId}`, {
        userId,
        title: `${input.eventName} moved to ${formatDueDay(input.newEventDay)}`,
        message: `Your dates moved with it: ${shown}${more}.`,
        entityType: 'EventPlan',
        entityId: input.planId,
        actionUrl: planPathFor(p, input.planId),
      })
    }
  } catch (error) {
    console.error('Date-moved notice failed:', error)
  }
}
