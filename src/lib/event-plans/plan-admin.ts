/**
 * Event plans: pure rules for adding/editing teams and archiving a plan. No database here.
 * Used by the Teams "Add a team" / "Edit team" forms, the team actions and syncPlanChannel.
 */

export const TEAM_NAME_MAX = 80
export const TEAM_TEXT_MAX = 500
/** Put in front of an archived plan's channel names, so anyone who can still see them knows. */
export const ARCHIVED_PREFIX = 'Archived: '
const CHANNEL_NAME_MAX = 100

export type TeamFormInput = { name: string; leadId: string; owns: string; doesntOwn: string }

/**
 * What is wrong with an add/edit team form, as plain sentences (empty = fine).
 * `otherNames` = the names of the plan's other teams (a name may not repeat, ignoring case and spaces).
 * `needsLead` = false when the lead isn't being changed (a team lead editing their own team).
 */
export function teamFormProblems(input: TeamFormInput, otherNames: string[], opts: { needsLead: boolean }): string[] {
  const out: string[] = []
  const name = input.name.trim()
  if (!name) out.push('Give the team a name.')
  else if (name.length > TEAM_NAME_MAX) out.push(`Keep the name under ${TEAM_NAME_MAX} characters.`)
  else if (sameTeamName(name, otherNames)) out.push(`There is already a team called "${name}" on this plan.`)
  if (opts.needsLead && !input.leadId) out.push('Choose the team lead.')
  if (input.owns.trim().length > TEAM_TEXT_MAX) out.push(`Keep "What it owns" under ${TEAM_TEXT_MAX} characters.`)
  if (input.doesntOwn.trim().length > TEAM_TEXT_MAX) out.push(`Keep "What it doesn't own" under ${TEAM_TEXT_MAX} characters.`)
  return out
}

/** Is `name` already used by one of `names` (case and extra spaces ignored)? */
export function sameTeamName(name: string, names: string[]): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
  const n = norm(name)
  return n.length > 0 && names.some((x) => norm(x) === n)
}

/** A plan channel's name for its plan's state: "Archived: <name>" while archived, the plain name otherwise. */
export function channelNameFor(name: string, archived: boolean): string {
  const plain = name.startsWith(ARCHIVED_PREFIX) ? name.slice(ARCHIVED_PREFIX.length) : name
  return (archived ? `${ARCHIVED_PREFIX}${plain}` : plain).slice(0, CHANNEL_NAME_MAX)
}

/**
 * Who stays in an archived plan's channels: only the admins already in them (admins can open every channel
 * anyway). Everyone else is taken out, so the channel leaves their channel list. Restoring the plan puts
 * them back from the plan's teams.
 */
export function archivedChannelMemberIds(memberIds: string[], adminIds: Iterable<string>): string[] {
  const admins = new Set(adminIds)
  return Array.from(new Set(memberIds.filter((id) => admins.has(id))))
}
