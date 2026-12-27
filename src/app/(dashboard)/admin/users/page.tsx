import { ageGroupLine } from '@/lib/ambassador-age/core'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { getAllUsers } from '@/lib/actions/users'
import { getAllFeatureConfigs } from '@/lib/actions/feature-config'
import prisma from '@/lib/prisma'
import { noDateOfBirth, notSetUpReason } from '@/lib/users/not-set-up'
import { UsersAdminClient } from './users-admin-client'

export default async function AdminUsersPage({ searchParams }: { searchParams: { q?: string; show?: string } }) {
  const session = await auth()

  if (!session || session.user.role !== 'ADMIN') {
    redirect('/login')
  }

  const [usersResult, featuresResult, lastSeen, logins] = await Promise.all([
    getAllUsers(),
    getAllFeatureConfigs(),
    // "Last active" column (kept out of getAllUsers so that shared action stays as it is).
    prisma.user.findMany({ where: { lastSeenAt: { not: null } }, select: { id: true, lastSeenAt: true } }),
    // "Not set up": active logins sign-in refuses because no role they hold has its profile (QA 2026-12-27).
    // "No date of birth": ambassador profiles without one (any status), so staff can ask and fill it in.
    prisma.user.findMany({ select: { id: true, status: true, role: true, extraRoles: true, coachProfile: { select: { id: true } }, ambassadorProfile: { select: { id: true, dateOfBirth: true } }, journeyProspect: { select: { ageRange: true } } } }),
  ])

  const seen = new Map(lastSeen.map((u) => [u.id, u.lastSeenAt?.toISOString() ?? null]))
  const notSetUp = new Map(
    logins
      .map((u) => [u.id, notSetUpReason({ status: u.status, role: u.role, extraRoles: u.extraRoles as string[], coachId: u.coachProfile?.id ?? null, ambassadorId: u.ambassadorProfile?.id ?? null })] as const)
      .filter((e): e is readonly [string, string] => !!e[1]),
  )
  // A Get Involved age band counts as a known age (QA): those people show "Age group: ..." instead of "No date of birth".
  const withoutDob = logins.filter((u) => noDateOfBirth({ ambassadorId: u.ambassadorProfile?.id ?? null, dateOfBirth: u.ambassadorProfile?.dateOfBirth ?? null }))
  const noDob = new Set(withoutDob.filter((u) => !u.journeyProspect?.ageRange).map((u) => u.id))
  const ageGroup = new Map(withoutDob.filter((u) => u.journeyProspect?.ageRange).map((u) => [u.id, ageGroupLine(u.journeyProspect!.ageRange!)]))
  const users = (usersResult.users || []).map((u) => ({ ...u, lastSeenAt: seen.get(u.id) ?? null, notSetUp: notSetUp.get(u.id) ?? null, noDob: noDob.has(u.id), ageGroup: ageGroup.get(u.id) ?? null }))
  const features = featuresResult.configs || []

  return (
    <UsersAdminClient
      users={users}
      features={features}
      currentUserId={session.user.id}
      initialQuery={(searchParams.q ?? '').slice(0, 200)}
      initialShow={searchParams.show ?? ''}
    />
  )
}
