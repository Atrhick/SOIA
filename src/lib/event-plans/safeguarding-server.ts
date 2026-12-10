// Server-side only (not 'use server', so nothing here is a public endpoint).
//
// The database side of the event-plan safeguarding rules (pure rules: safeguarding.ts).
// - minorIdsAmong: who is under 18, read fresh from the Ambassador rows each call.
// - syncPlanChannel: the plan channel (ADULTS ONLY) and one channel per team, each private, members set
//   exactly from the plan. Members can't join or leave these by hand (guard in src/lib/actions/collaboration.ts).
//   An archived plan's channels keep only the admins in them and are renamed "Archived: ..." (channels have
//   no archive flag); restoring the plan and syncing again puts everyone back and restores the names.

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isMinor } from '@/lib/messaging/guardians'
import { planChannelMembersFor, teamChannelMembersFor } from './safeguarding'
import { archivedChannelMemberIds, channelNameFor } from './plan-admin'

/** The under-18s among these logins (isMinor() on their Ambassador row). No Ambassador row = an adult. */
export async function minorIdsAmong(userIds: string[]): Promise<Set<string>> {
  const ids = Array.from(new Set(userIds.filter(Boolean)))
  if (ids.length === 0) return new Set()
  const ambassadors = await prisma.ambassador.findMany({
    where: { userId: { in: ids } },
    select: {
      userId: true,
      dateOfBirth: true,
      parentUserId: true,
      parentFirstName: true,
      parentLastName: true,
      parentEmail: true,
      parentPhone: true,
    },
  })
  const today = new Date()
  return new Set(
    ambassadors
      .filter((a): a is typeof a & { userId: string } => !!a.userId)
      .filter((a) => isMinor(a, today))
      .map((a) => a.userId)
  )
}

/** Is this channel an event plan's channel (the plan channel or a team channel)? Used by join/leave. */
export async function isEventPlanChannel(channelId: string): Promise<boolean> {
  const [plan, team] = await Promise.all([
    prisma.eventPlan.findFirst({ where: { channelId }, select: { id: true } }),
    prisma.planTeam.findFirst({ where: { channelId }, select: { id: true } }),
  ])
  return !!plan || !!team
}

type Tx = Prisma.TransactionClient

/**
 * Returns the id of a channel that exists: `currentId` if it still does (renamed to `data.name` if that changed,
 * e.g. after a team rename or a restore), else a new private channel.
 * `claim(newId)` stores the new id only if nobody else stored one meanwhile; if it loses, the new channel is
 * removed and the winner's id is used.
 */
async function ensureChannel(
  tx: Tx,
  currentId: string | null,
  data: { name: string; description: string; createdById: string },
  claim: (newId: string) => Promise<boolean>,
  reread: () => Promise<string | null>
): Promise<string> {
  if (currentId) {
    const found = await tx.collaborationChannel.findUnique({ where: { id: currentId }, select: { id: true, name: true } })
    if (found) {
      const name = data.name.slice(0, 100)
      if (found.name !== name) await tx.collaborationChannel.update({ where: { id: found.id }, data: { name } })
      return found.id
    }
  }
  const channel = await tx.collaborationChannel.create({
    data: {
      type: 'CHANNEL',
      name: data.name.slice(0, 100),
      description: data.description,
      isPrivate: true,
      // No roles: the channel is listed and opened only by its members (and admins), like group chats.
      allowedRoles: [],
      createdById: data.createdById,
    },
    select: { id: true },
  })
  if (await claim(channel.id)) return channel.id
  await tx.collaborationChannel.delete({ where: { id: channel.id } })
  const winner = await reread()
  if (!winner) throw new Error('Could not set up the channel. Try again.')
  return winner
}

/** Members of `channelId` become exactly `ids`. */
async function setMembers(tx: Tx, channelId: string, ids: string[]) {
  await tx.channelMember.deleteMany({ where: { channelId, userId: { notIn: ids } } })
  if (ids.length > 0) {
    await tx.channelMember.createMany({ data: ids.map((userId) => ({ channelId, userId })), skipDuplicates: true })
  }
}

/**
 * Syncs the plan's channels from the plan:
 * - the plan channel ("<Event> team"): ADULTS ONLY, every adult on any team + the event lead + the safeguarding lead;
 * - one channel per team ("<Event>: <Team>"): the team's members + its lead + the safeguarding lead. With an
 *   under-18 in it, the safeguarding lead must be set and at least 2 adults must be in it.
 * Missing channels are created (private). If any team breaks the rule, nothing is changed and the error is
 * returned, so an under-18 is never put in a channel that fails the rule.
 */
export async function syncPlanChannel(planId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const plan = await prisma.eventPlan.findUnique({
    where: { id: planId },
    select: {
      id: true,
      channelId: true,
      eventLeadId: true,
      safeguardingLeadId: true,
      createdById: true,
      archivedAt: true,
      event: { select: { name: true } },
      teams: {
        select: { id: true, name: true, leadId: true, channelId: true, members: { select: { userId: true } } },
        orderBy: { sortOrder: 'asc' },
      },
    },
  })
  if (!plan) return { ok: false, error: 'That plan was not found.' }
  if (plan.archivedAt) return closeArchivedChannels(plan)

  const everyone = [
    plan.eventLeadId,
    plan.safeguardingLeadId,
    ...plan.teams.flatMap((t) => [t.leadId, ...t.members.map((m) => m.userId)]),
  ].filter((x): x is string => !!x)
  const minorIds = Array.from(await minorIdsAmong(everyone))

  const teamPlans: { team: (typeof plan.teams)[number]; ids: string[] }[] = []
  for (const team of plan.teams) {
    const r = teamChannelMembersFor({
      teamMemberIds: team.members.map((m) => m.userId),
      leadId: team.leadId,
      minorIds,
      safeguardingLeadId: plan.safeguardingLeadId,
    })
    if (r.error) return { ok: false, error: plan.teams.length > 1 ? `${team.name}: ${r.error}` : r.error }
    teamPlans.push({ team, ids: r.ids })
  }

  const planIds = planChannelMembersFor({
    memberIds: plan.teams.flatMap((t) => [t.leadId, ...t.members.map((m) => m.userId)]),
    minorIds,
    eventLeadId: plan.eventLeadId,
    safeguardingLeadId: plan.safeguardingLeadId,
  })
  const eventName = plan.event.name

  try {
    await prisma.$transaction(
      async (tx) => {
        const planChannelId = await ensureChannel(
          tx,
          plan.channelId,
          {
            name: `${eventName} team`,
            description: `For the adults planning ${eventName}: check-in notes and decisions are posted here.`,
            createdById: plan.createdById,
          },
          async (newId) =>
            (await tx.eventPlan.updateMany({ where: { id: plan.id, channelId: plan.channelId }, data: { channelId: newId } }))
              .count > 0,
          async () => (await tx.eventPlan.findUnique({ where: { id: plan.id }, select: { channelId: true } }))?.channelId ?? null
        )
        await setMembers(tx, planChannelId, planIds)

        for (const { team, ids } of teamPlans) {
          const teamChannelId = await ensureChannel(
            tx,
            team.channelId,
            {
              name: `${eventName}: ${team.name}`,
              description: `The ${team.name} team for ${eventName}. Everyone on the team is here, with at least two adults.`,
              createdById: plan.createdById,
            },
            async (newId) =>
              (await tx.planTeam.updateMany({ where: { id: team.id, channelId: team.channelId }, data: { channelId: newId } }))
                .count > 0,
            async () => (await tx.planTeam.findUnique({ where: { id: team.id }, select: { channelId: true } }))?.channelId ?? null
          )
          await setMembers(tx, teamChannelId, ids)
        }
      },
      { timeout: 20_000 }
    )
  } catch (error) {
    console.error('Error syncing event plan channels:', error)
    return { ok: false, error: 'Could not update the team channels. Try again.' }
  }
  return { ok: true }
}

/**
 * An archived plan: its existing channels keep only the admins already in them (admins can open any channel)
 * and get the "Archived: " name; no channel is created. Everyone else drops out, so the channels leave their
 * lists. Restoring the plan and calling syncPlanChannel again rebuilds the members and the names.
 */
async function closeArchivedChannels(plan: {
  channelId: string | null
  teams: { channelId: string | null }[]
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const channelIds = [plan.channelId, ...plan.teams.map((t) => t.channelId)].filter((x): x is string => !!x)
  if (channelIds.length === 0) return { ok: true }
  try {
    await prisma.$transaction(
      async (tx) => {
        const channels = await tx.collaborationChannel.findMany({
          where: { id: { in: channelIds } },
          select: { id: true, name: true, members: { select: { userId: true } } },
        })
        const memberIds = Array.from(new Set(channels.flatMap((c) => c.members.map((m) => m.userId))))
        const admins = await tx.user.findMany({ where: { id: { in: memberIds }, role: 'ADMIN' }, select: { id: true } })
        const adminIds = admins.map((a) => a.id)
        for (const c of channels) {
          await setMembers(tx, c.id, archivedChannelMemberIds(c.members.map((m) => m.userId), adminIds))
          const name = channelNameFor(c.name ?? '', true)
          if (name !== c.name) await tx.collaborationChannel.update({ where: { id: c.id }, data: { name } })
        }
      },
      { timeout: 20_000 }
    )
  } catch (error) {
    console.error('Error closing archived event plan channels:', error)
    return { ok: false, error: 'Could not close the plan channels. Try again.' }
  }
  return { ok: true }
}
