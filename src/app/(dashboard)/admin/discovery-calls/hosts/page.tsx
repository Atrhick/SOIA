import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { DiscoveryTabs } from '@/components/get-involved/discovery-tabs'
import { HostsClient } from './hosts-client'
import { UNDER18_HOST_USER_WHERE } from '@/lib/coach-path/server'

export const dynamic = 'force-dynamic'

export default async function HostsPage({ searchParams }: { searchParams: { edit?: string } }) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') redirect('/login')
  // Admins and coaches can host (both have a calls page). Existing hosts stay listed even if their account changed.
  const [people, upcoming, under18Ok] = await Promise.all([prisma.user.findMany({
    where: { OR: [{ role: { in: ['ADMIN', 'COACH'] }, status: 'ACTIVE' }, { discoveryHost: { isNot: null } }] },
    orderBy: [{ role: 'asc' }, { email: 'asc' }],
    select: {
      id: true, email: true, role: true,
      coachProfile: { select: { firstName: true, lastName: true } },
      discoveryHost: { include: { _count: { select: { availability: true } } } },
    },
  }), prisma.discoveryCall.groupBy({ by: ['hostId'], where: { status: 'BOOKED', startsAt: { gt: new Date() }, hostId: { not: null } }, _count: { _all: true } }),
  // Coach path: who may take under-18 calls (admins and Ready coaches).
  prisma.user.findMany({ where: UNDER18_HOST_USER_WHERE, select: { id: true } })])
  const under18Set = new Set(under18Ok.map((u) => u.id))
  const upcomingBy = new Map(upcoming.map((u) => [u.hostId, u._count._all]))
  return (
    <div className="space-y-6">
      <DiscoveryTabs active="/admin/discovery-calls/hosts" />
      <HostsClient
        initialOpen={searchParams.edit ?? null}
        people={people.map((a) => ({
          userId: a.id,
          email: a.email,
          role: a.role,
          under18Ok: under18Set.has(a.id),
          name: a.coachProfile ? `${a.coachProfile.firstName} ${a.coachProfile.lastName}`.trim() : '',
          host: a.discoveryHost
            ? { displayName: a.discoveryHost.displayName, active: a.discoveryHost.active, ageRanges: a.discoveryHost.ageRanges, meetingUrl: a.discoveryHost.meetingUrl ?? '', timezone: a.discoveryHost.timezone, blocks: a.discoveryHost._count.availability, upcoming: upcomingBy.get(a.id) ?? 0 }
            : null,
        }))}
      />
    </div>
  )
}
