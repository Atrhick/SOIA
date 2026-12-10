// Event plans, Phase 3: debrief notices (in-app, plus push where the person has it; same mechanism as notify.ts).
// Server only, NOT 'use server'. Adults only: under-18s are never asked in Phase 3 (SPEC P3-13 Q5), so every
// recipient list is filtered through minorIdsAmong here as well as by the caller. Never to the person who did it,
// and a notice never fails the change that caused it.
import { createTaskNotice, loadPeople } from '@/lib/tasks/server'
import { minorIdsAmong } from './safeguarding-server'
import { planPathFor } from './notify'

/** "Tell us how {Event} went for {Team}: 3 short questions." to each lead and adult member of each team. */
export async function notifyDebriefAsked(
  actorId: string,
  input: { planId: string; eventName: string; teams: { id: string; name: string; peopleIds: string[] }[] }
): Promise<number> {
  try {
    const all = Array.from(new Set(input.teams.flatMap((t) => t.peopleIds)))
    const [minors, people] = await Promise.all([minorIdsAmong(all), loadPeople(all)])
    let sent = 0
    for (const team of input.teams) {
      for (const userId of Array.from(new Set(team.peopleIds))) {
        if (userId === actorId || minors.has(userId)) continue
        const person = people.get(userId)
        if (!person) continue
        await createTaskNotice(
          `plan-debrief-${team.id}`,
          {
            userId,
            title: 'Debrief: 3 short questions',
            message: `Tell us how ${input.eventName} went for ${team.name}: 3 short questions.`,
            entityType: 'PlanTeam',
            entityId: team.id,
            actionUrl: `${planPathFor(person, input.planId)}/debrief#team-${team.id}`,
          },
          minors
        )
        sent += 1
      }
    }
    return sent
  } catch (error) {
    console.error('Debrief ask notice failed:', error)
    return 0
  }
}

/** The once-a-day reminder to a team lead who hasn't sent their team's form. */
export async function notifyDebriefReminder(
  actorId: string,
  input: { planId: string; eventName: string; teamId: string; teamName: string; leadId: string }
) {
  if (input.leadId === actorId) return
  try {
    const [minors, people] = await Promise.all([minorIdsAmong([input.leadId]), loadPeople([input.leadId])])
    const person = people.get(input.leadId)
    if (!person || minors.has(input.leadId)) return
    await createTaskNotice(
      `plan-debrief-${input.teamId}`,
      {
        userId: input.leadId,
        title: 'Reminder: your team’s debrief',
        message: `A reminder: tell us how ${input.eventName} went for ${input.teamName}. It's 3 short questions.`,
        entityType: 'PlanTeam',
        entityId: input.teamId,
        actionUrl: `${planPathFor(person, input.planId)}/debrief#team-${input.teamId}`,
      },
      minors
    )
  } catch (error) {
    console.error('Debrief reminder notice failed:', error)
  }
}
