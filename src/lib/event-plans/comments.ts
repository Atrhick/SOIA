/**
 * Event plans: who may read and post comments on a plan task (the handoff threads), and who hears about a
 * new comment. Pure, tested in comments.test.ts. The comments themselves are ordinary TaskComment rows, so
 * the My tasks panel shows the same thread.
 *
 * Read + post:
 * - the task's owner (an under-18 only ever on their own tasks, and on nothing else);
 * - whoever set or assigned it, while still linked to the task (the My tasks rule, tasks/core stillLinked);
 * - the lead of the task's team;
 * - the event lead and admins, on every task in the plan;
 * - the safeguarding lead, on tasks owned by an under-18 (so a youth thread is never adult-and-youth only).
 */

import type { PlanViewerRole } from './types'

export type PlanCommentTask = {
  assigneeId: string | null
  createdById: string
  assignedById: string | null
}

export type CanCommentInput = {
  role: PlanViewerRole
  viewerId: string
  task: PlanCommentTask
  /** Lead of the task's team (null: no team). */
  teamLeadId: string | null
  safeguardingLeadId: string | null
  /** Is the task's owner under 18? */
  ownerIsMinor: boolean
  /** The viewer set or assigned the task and is still linked to it (tasks/server linkedFor). */
  setterLinked: boolean
}

export function canCommentOnPlanTask(input: CanCommentInput): boolean {
  const { role, viewerId, task } = input
  const isOwner = task.assigneeId !== null && task.assigneeId === viewerId
  // Under-18s: their own tasks only. Nothing else, whatever else is true.
  if (role === 'MINOR') return isOwner
  if (isOwner) return true
  if (role === 'ADMIN' || role === 'EVENT_LEAD') return true
  if (input.teamLeadId && input.teamLeadId === viewerId) return true
  if (input.ownerIsMinor && input.safeguardingLeadId && input.safeguardingLeadId === viewerId) return true
  const isSetter = task.createdById === viewerId || task.assignedById === viewerId
  return isSetter && input.setterLinked
}

export type CommentRecipientsInput = {
  authorId: string
  authorIsMinor: boolean
  task: PlanCommentTask
  teamLeadId: string | null
  /** Setters still linked to the task (tasks/server linkedFor), as notifyComment uses. */
  linked: ReadonlySet<string>
  /** Every under-18 among the people involved. */
  minorIds: ReadonlySet<string>
  /** The team's channel list: members + lead + safeguarding lead (minors included; filtered here). */
  teamChannelIds: readonly string[]
}

/**
 * Who gets a notice: the people notifyComment would tell (owner, linked setters) plus the team lead,
 * never the author.
 * - An under-18 author: only ADULTS on that team's channel list, so a youth comment never opens a
 *   one-to-one path to an adult outside their team (and never reaches another under-18).
 * - An adult author: the owner (even an under-18, on their own task) and adults; never any other under-18.
 */
export function planCommentRecipients(input: CommentRecipientsInput): string[] {
  const { authorId, task, minorIds } = input
  const keep = (id: string | null | undefined) => (id && input.linked.has(id) ? id : null)
  const base = [task.assigneeId, keep(task.assignedById), keep(task.createdById), input.teamLeadId]
  const ids = Array.from(new Set(base.filter((id): id is string => Boolean(id) && id !== authorId)))
  if (input.authorIsMinor) {
    const adultsOnTeam = new Set(input.teamChannelIds.filter((id) => !minorIds.has(id)))
    return ids.filter((id) => adultsOnTeam.has(id))
  }
  return ids.filter((id) => !minorIds.has(id) || id === task.assigneeId)
}

/** What the browser gets per comment: names only, never an email. */
export type PlanTaskCommentDTO = {
  id: string
  authorName: string
  mine: boolean
  body: string
  createdAt: string // ISO
}
