/**
 * Interest assessments: one counted event (server only). Counts only: the event name and the question id, never an
 * answer or anything about the person. Refused unless the assessment is open, the version is LIVE or RETIRED and
 * the event fits that version's own questions; limited per IP. Never throws, so a failed count can't stop a visitor.
 */
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { INTERESTS_STAGE_1 } from '@/lib/interests-switch'
import { rateLimited } from '@/lib/get-involved/server'
import { KIND_DB, type InterestContent } from './content'
import { addTally, inviterIdBySlug, interestReplier, openingProblems, tallyEventOk } from './server'

/** Per IP per 10 minutes. A visit is about 13 events and whole classrooms or event rooms share one wifi. */
export const INTEREST_EVENTS_PER_IP = 1000

const kindSchema = z.enum(['young', 'coach'])

export async function recordInterestEvent(input: unknown, ip: string): Promise<void> {
  try {
    if (!INTERESTS_STAGE_1) return
    const p = z.object({ kind: kindSchema, versionNumber: z.number().int().min(1).max(100000), slug: z.string().max(120).nullable(), event: z.string().max(50) }).safeParse(input)
    if (!p.success) return
    if (rateLimited(`interest-event:${ip}`, INTEREST_EVENTS_PER_IP, 10 * 60_000)) return
    const { kind, versionNumber, slug, event } = p.data
    if ((await openingProblems(kind)).length) return
    const v = await prisma.interestVersion.findFirst({ where: { kind: KIND_DB[kind], number: versionNumber, status: { in: ['LIVE', 'RETIRED'] } }, select: { content: true } })
    if (!v || !tallyEventOk(v.content as unknown as InterestContent, event)) return
    // The counted inviter is the person actually shown (a paused coach's link counts for the team).
    const who = await interestReplier(kind, await inviterIdBySlug(slug))
    await addTally(kind, versionNumber, who.person ? who.inviterId ?? '' : '', event)
  } catch {
    // Counting failures never reach the visitor.
  }
}

