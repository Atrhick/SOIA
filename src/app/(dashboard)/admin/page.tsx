import { isUpcomingEvent, upcomingQueryFrom } from '@/lib/event-plans/dates'
import { pendingCheckIns } from '@/lib/groups/check-in-server'
import { CheckInCards } from '@/components/groups/check-in-card'
import { HostNights } from '@/components/practice-nights/host-nights'
import { hostedNights } from '@/lib/coach-path/practice-nights-server'
import { PRACTICE_NIGHTS_ON } from '@/lib/package-b-switch'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { StatsCard } from '@/components/ui/stats-card'
import { AlertBanner } from '@/components/ui/alert-banner'
import { WelcomeHeader, SectionHeader } from '@/components/ui/page-header'
import { EmptyState, InlineEmptyState } from '@/components/ui/empty-state'
import { NeedsYou } from '@/components/admin/needs-you'
import { needsYouRows } from '@/lib/admin-home/needs-you'
import { getNeedsYouCounts } from '@/lib/admin-home/needs-you-server'
import {
  Users,
  UserCheck,
  HandCoins,
  Building2,
  Calendar,
  MessageSquare,
  ArrowRight,
  TrendingUp,
  Plus,
  BarChart3,
} from 'lucide-react'

async function getDashboardStats() {
  const [
    totalCoaches,
    activeCoaches,
    inactiveCoaches,
    onboardingIncomplete,
    totalAmbassadors,
    pendingAmbassadors,
    approvedAmbassadors,
    pendingSponsorships,
    pendingResourceCenters,
    openMessages,
  ] = await Promise.all([
    prisma.coachProfile.count(),
    prisma.coachProfile.count({ where: { coachStatus: 'ACTIVE_COACH' } }),
    prisma.user.count({ where: { role: 'COACH', status: 'INACTIVE' } }),
    prisma.coachProfile.count({ where: { coachStatus: 'ONBOARDING_INCOMPLETE' } }),
    prisma.ambassador.count(),
    prisma.ambassador.count({ where: { status: 'PENDING' } }),
    prisma.ambassador.count({ where: { status: 'APPROVED' } }),
    prisma.sponsorshipRequest.count({ where: { status: 'SUBMITTED' } }),
    prisma.resourceCenterApplication.count({ where: { status: 'UNDER_REVIEW' } }),
    prisma.messageThread.count({ where: { status: 'OPEN' } }),
  ])

  return {
    totalCoaches,
    activeCoaches,
    inactiveCoaches,
    onboardingIncomplete,
    totalAmbassadors,
    pendingAmbassadors,
    approvedAmbassadors,
    pendingSponsorships,
    pendingResourceCenters,
    openMessages,
  }
}

async function getUpcomingEvents() {
  // Stored times are wall clocks in each event's zone: query a little wide, then keep the ones not started yet.
  const now = new Date()
  const rows = await prisma.event.findMany({
    where: {
      isActive: true,
      startDate: { gte: upcomingQueryFrom(now) },
    },
    orderBy: { startDate: 'asc' },
    take: 15,
    select: {
      plan: { select: { timeZone: true } },
      id: true,
      name: true,
      location: true,
      startDate: true,
      _count: {
        select: {
          qualifications: { where: { status: 'QUALIFIED' } },
          rsvps: { where: { status: 'YES' } },
        },
      },
    },
  })
  return rows.filter((e) => isUpcomingEvent(e, now)).slice(0, 5).map(({ plan: _plan, ...e }) => e)
}

async function getRecentActivity() {
  const recentCoaches = await prisma.coachProfile.findMany({
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: {
      id: true,
      firstName: true,
      lastName: true,
      coachStatus: true,
      user: {
        select: {
          email: true,
        },
      },
    },
  })

  return { recentCoaches }
}

export default async function AdminDashboard() {
  const session = await auth()

  if (!session || session.user.role !== 'ADMIN') {
    redirect('/login')
  }

  const [stats, upcomingEvents, recentActivity, needsYou] = await Promise.all([
    getDashboardStats(),
    getUpcomingEvents(),
    getRecentActivity(),
    getNeedsYouCounts(),
  ])

  // Build alerts array
  const alerts = []
  if (stats.pendingSponsorships > 0) {
    alerts.push({
      variant: 'warning' as const,
      iconName: 'HandCoins',
      message: `${stats.pendingSponsorships} pending sponsorship request${stats.pendingSponsorships > 1 ? 's' : ''} awaiting review`,
      action: { label: 'Review', href: '/admin/sponsorship' },
    })
  }
  if (stats.pendingResourceCenters > 0) {
    alerts.push({
      variant: 'info' as const,
      iconName: 'Building2',
      message: `${stats.pendingResourceCenters} Resource Center application${stats.pendingResourceCenters > 1 ? 's' : ''} under review`,
      action: { label: 'Review', href: '/admin/resource-centers' },
    })
  }
  if (stats.openMessages > 0) {
    alerts.push({
      variant: 'info' as const,
      iconName: 'MessageSquare',
      message: `${stats.openMessages} open message thread${stats.openMessages > 1 ? 's' : ''} need attention`,
      action: { label: 'View', href: '/admin/messages' },
    })
  }

  return (
    <div className="space-y-8">
      {/* Welcome Header */}
      <WelcomeHeader
        name="Admin"
        message="Here's an overview of your platform"
        actions={
          <Link href="/admin/coaches/new">
            <Button variant="gradient">
              <Plus className="mr-2 h-4 w-4" />
              Add Coach
            </Button>
          </Link>
        }
      />

      {/* After-meeting check-in, for an admin who is a group's second adult (Release 3). */}
      <CheckInCards items={await pendingCheckIns(session.user.id)} readOnly={!!session.user.isImpersonating} />
      {PRACTICE_NIGHTS_ON && <HostNights nights={await hostedNights(session.user.id)} me={session.user.id} readOnly={!!session.user.isImpersonating} />}

      {/* Alerts */}
      {alerts.length > 0 && (
        <div className="space-y-3">
          {alerts.map((alert, index) => (
            <AlertBanner key={index} {...alert} />
          ))}
        </div>
      )}

      {/* What is waiting on the admin team */}
      <NeedsYou rows={needsYouRows(needsYou)} />

      {/* Stats Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatsCard
          title="Total Coaches"
          value={stats.totalCoaches}
          icon={Users}
          iconColor="primary"
          footer={{
            label: `${stats.activeCoaches} active`,
            value: stats.onboardingIncomplete > 0 ? `${stats.onboardingIncomplete} onboarding` : undefined,
            variant: 'secondary',
            href: '/admin/coaches',
          }}
        >
          {/* What "active" counts: coachStatus ACTIVE_COACH, set by onboarding.ts once every required
              onboarding step is approved and the coach has 2 approved ambassadors. */}
          <p className="mt-2 text-sm text-gray-600">
            Active = finished onboarding (every required step approved and 2 approved ambassadors).{' '}
            <Link
              href="/admin/coaches?filter=active"
              className="inline-flex min-h-[44px] items-center font-medium text-primary-700 hover:underline"
            >
              See active coaches
            </Link>
          </p>
        </StatsCard>

        <StatsCard
          title="Total Ambassadors"
          value={stats.totalAmbassadors}
          icon={UserCheck}
          iconColor="green"
          footer={{
            label: `${stats.approvedAmbassadors} approved`,
            value: stats.pendingAmbassadors > 0 ? `${stats.pendingAmbassadors} pending` : undefined,
            variant: stats.pendingAmbassadors > 0 ? 'warning' : 'success',
            href: '/admin/ambassadors',
          }}
        />

        <StatsCard
          title="Sponsorship Requests"
          value={stats.pendingSponsorships}
          icon={HandCoins}
          iconColor="yellow"
          footer={{
            label: 'Awaiting review',
            href: '/admin/sponsorship',
          }}
        />

        <StatsCard
          title="Resource Center Apps"
          value={stats.pendingResourceCenters}
          icon={Building2}
          iconColor="purple"
          footer={{
            label: 'Under review',
            href: '/admin/resource-centers',
          }}
        />
      </div>

      {/* Events & Recent Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Upcoming Events */}
        <Card variant="default">
          <CardHeader>
            <SectionHeader
              title="Upcoming Events"
              actions={
                <Link href="/admin/events">
                  <Button variant="ghost" size="sm">
                    Manage <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                </Link>
              }
            />
          </CardHeader>
          <CardContent>
            {upcomingEvents.length > 0 ? (
              <div className="space-y-3">
                {upcomingEvents.map((event) => (
                  <Link
                    key={event.id}
                    href={`/admin/events/${event.id}`}
                    className="flex items-center justify-between gap-3 p-3 rounded-lg border border-gray-100 hover:border-gray-200 hover:bg-gray-50 transition-all duration-150"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="h-10 w-10 shrink-0 rounded-lg bg-primary-50 flex items-center justify-center">
                        <Calendar className="h-5 w-5 text-primary-700" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-medium text-gray-900">{event.name}</p>
                        <p className="truncate text-sm text-gray-500">{event.location}</p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-semibold text-primary-700">
                        {new Date(event.startDate).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                        })}
                      </p>
                      <p className="text-xs text-gray-500">
                        {event._count.qualifications} qualified
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <InlineEmptyState
                icon={Calendar}
                message="No upcoming events scheduled"
              />
            )}
          </CardContent>
        </Card>

        {/* Recent Coaches */}
        <Card variant="default">
          <CardHeader>
            <SectionHeader
              title="Recent Coaches"
              actions={
                <Link href="/admin/coaches">
                  <Button variant="ghost" size="sm">
                    View All <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                </Link>
              }
            />
          </CardHeader>
          <CardContent>
            {recentActivity.recentCoaches.length > 0 ? (
              <div className="space-y-3">
                {recentActivity.recentCoaches.map((coach) => (
                  <Link
                    key={coach.id}
                    href={`/admin/coaches/${coach.id}`}
                    className="flex items-center justify-between gap-3 p-3 rounded-lg border border-gray-100 hover:border-gray-200 hover:bg-gray-50 transition-all duration-150"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="h-10 w-10 shrink-0 rounded-full bg-gradient-to-br from-primary-700 to-primary-800 flex items-center justify-center shadow-sm">
                        <span className="text-sm font-semibold text-white">
                          {(coach.firstName?.[0] || '?').toUpperCase()}{(coach.lastName?.[0] || '?').toUpperCase()}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-medium text-gray-900">
                          {coach.firstName} {coach.lastName}
                        </p>
                        <p className="truncate text-sm text-gray-500">{coach.user.email}</p>
                      </div>
                    </div>
                    <Badge
                      variant={coach.coachStatus === 'ACTIVE_COACH' ? 'success' : 'warning'}
                      dot
                      dotColor={coach.coachStatus === 'ACTIVE_COACH' ? 'green' : 'yellow'}
                    >
                      {coach.coachStatus === 'ACTIVE_COACH' ? 'Active' : 'Onboarding'}
                    </Badge>
                  </Link>
                ))}
              </div>
            ) : (
              <InlineEmptyState
                icon={Users}
                message="No coaches registered yet"
              />
            )}
          </CardContent>
        </Card>
      </div>

      {/* Quick Actions */}
      <Card variant="default">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-gray-400" />
            Quick Actions
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Link href="/admin/coaches/new" className="quick-action group">
              <Users className="h-6 w-6 text-gray-400 quick-action-icon mb-2" />
              <span className="text-sm font-medium text-gray-700 group-hover:text-primary-700">
                Add New Coach
              </span>
            </Link>
            <Link href="/admin/events/new" className="quick-action group">
              <Calendar className="h-6 w-6 text-gray-400 quick-action-icon mb-2" />
              <span className="text-sm font-medium text-gray-700 group-hover:text-primary-700">
                Create Event
              </span>
            </Link>
            <Link href="/admin/reports" className="quick-action group">
              <BarChart3 className="h-6 w-6 text-gray-400 quick-action-icon mb-2" />
              <span className="text-sm font-medium text-gray-700 group-hover:text-primary-700">
                View Reports
              </span>
            </Link>
            <Link href="/admin/messages" className="quick-action group">
              <MessageSquare className="h-6 w-6 text-gray-400 quick-action-icon mb-2" />
              <span className="text-sm font-medium text-gray-700 group-hover:text-primary-700">
                Message Center
              </span>
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
