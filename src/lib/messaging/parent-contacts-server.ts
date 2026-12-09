// Server-side only (not 'use server', so nothing here is a public endpoint).
import { prisma } from '@/lib/prisma'
import { childCoachIds, type ParentChildLink } from './parent-contacts'
import { ADMIN_TEAM_LABEL, profileName } from './display-name'

/** This parent's linked children: each child's login and their coach's login. */
export async function parentChildLinks(parentUserId: string): Promise<ParentChildLink[]> {
  const children = await prisma.ambassador.findMany({
    where: { parentUserId },
    select: { userId: true, coach: { select: { userId: true } } },
  })
  return children.map((c) => ({ childUserId: c.userId ?? null, coachUserId: c.coach?.userId ?? null }))
}

/**
 * Who a parent may start a conversation with, for the New Message picker: their child's coach(es), then the
 * admin team. Never an email: admins with a name are listed by name, and all admins without one are merged
 * into a single "Admin team" entry (it starts a conversation with the longest-serving of them). The server
 * checks the one person picked with parentMayMessage() in getOrCreateDirectMessage.
 */
export async function parentContacts(parentUserId: string) {
  const children = await parentChildLinks(parentUserId)
  const coachIds = childCoachIds(children)
  const childIds = children.map((c) => c.childUserId).filter((id): id is string => !!id)
  const users = await prisma.user.findMany({
    where: {
      status: 'ACTIVE',
      id: { not: parentUserId, notIn: childIds },
      OR: [{ id: { in: coachIds } }, { role: 'ADMIN' }],
    },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      email: true,
      role: true,
      coachProfile: { select: { firstName: true, lastName: true } },
      ambassadorProfile: { select: { firstName: true, lastName: true } },
      associateProfile: { select: { firstName: true, lastName: true } },
      discoveryHost: { select: { displayName: true } },
    },
  })
  const coaches: Contact[] = []
  const admins: Contact[] = []
  let adminTeam: Contact | null = null
  for (const u of users) {
    const name = profileName(u)
    if (coachIds.includes(u.id)) coaches.push({ id: u.id, email: '', role: "Your child's coach", name: name || "Your child's coach" })
    else if (name) admins.push({ id: u.id, email: '', role: ADMIN_TEAM_LABEL, name })
    else if (!adminTeam) adminTeam = { id: u.id, email: '', role: 'Admin', name: ADMIN_TEAM_LABEL }
  }
  const byName = (a: Contact, b: Contact) => a.name.localeCompare(b.name)
  return [...coaches.sort(byName), ...(adminTeam ? [adminTeam] : []), ...admins.sort(byName)]
}

type Contact = { id: string; email: string; role: string; name: string }
