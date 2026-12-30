import { coachFeeCard } from '@/lib/coach-fee/server'
import { pendingCheckIns } from '@/lib/groups/check-in-server'
import { CheckInCards } from '@/components/groups/check-in-card'
import { HostNights } from '@/components/practice-nights/host-nights'
import { hostedNights } from '@/lib/coach-path/practice-nights-server'
import { PRACTICE_NIGHTS_ON } from '@/lib/package-b-switch'
import { CoachFeeCard } from '@/components/fees/coach-fee-card'
import { isUpcomingEvent, upcomingQueryFrom } from '@/lib/event-plans/dates'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Button } from '@/components/ui/button'
import { StatsCard } from '@/components/ui/stats-card'
import { NeedsAttention, TargetBar } from '@/components/dashboard/needs-attention'
import { getCoachDashboard } from '@/lib/actions/crm'
import { AlertBanner } from '@/components/ui/alert-banner'
import { WelcomeHeader, SectionHeader } from '@/components/ui/page-header'
import { InlineEmptyState } from '@/components/ui/empty-state'
import { coachEventsWhere } from '@/lib/event-plans/coach-events-server'
import {
  Users,
  CheckSquare,
  Target,
  DollarSign,
  Calendar,
  MessageSquare,
  ArrowRight,
  Briefcase,
  TrendingUp,
  HandCoins,
} from 'lucide-react'
import { loadCoachPathPage } from '@/lib/coach-path/coach-ready'

async function getCoachData(userId: string) {
  const coachProfile = await prisma.coachProfile.findUnique({
    where: { userId },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      coachStatus: true,
      // Use counts instead of loading all ambassadors
      _count: {
        select: {
          ambassadors: true,
        },
      },
      onboardingProgress: {
        select: {
          status: true,
          task: {
            select: {
              isRequired: true,
            },
          },
        },
      },
      weeklyGoals: {
        where: {
          weekStart: {
            gte: new Date(new Date().setDate(new Date().getDate() - 7)),
          },
        },
        select: {
          status: true,
        },
      },
      incomeEntries: {
        where: {
          date: {
            gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
          },
        },
        select: {
          amount: true,
        },
      },
      businessExcellenceCRM: {
        select: {
          crmActivated: true,
          crmSubscriptionActive: true,
        },
      },
      websiteContentStatus: {
        select: {
          logoSubmitted: true,
          servicesSubmitted: true,
          productsSubmitted: true,
          pricingSubmitted: true,
          targetAudienceSubmitted: true,
          contactSubmitted: true,
          aboutSubmitted: true,
          visionMissionSubmitted: true,
          bioSubmitted: true,
        },
      },
    },
  })

  return coachProfile
}

// Get ambassador counts separately for better efficiency
async function getAmbassadorCounts(coachId: string) {
  const [pendingCount, approvedCount] = await Promise.all([
    prisma.ambassador.count({ where: { coachId, status: 'PENDING' } }),
    prisma.ambassador.count({ where: { coachId, status: 'APPROVED' } }),
  ])
  return { pendingCount, approvedCount }
}

// P3-14: organization events, plus coach events of this coach or with them on the plan (coachEventsWhere).
async function getUpcomingEvents(userId: string) {
  // Stored times are wall clocks in each event's zone: query a little wide, then keep the ones not started yet.
  const now = new Date()
  const rows = await prisma.event.findMany({
    where: {
      AND: [coachEventsWhere(userId), { startDate: { gte: upcomingQueryFrom(now) } }],
    },
    orderBy: { startDate: 'asc' },
    take: 12,
    select: {
      id: true,
      name: true,
      location: true,
      startDate: true,
      plan: { select: { timeZone: true } },
    },
  })
  return rows.filter((e) => isUpcomingEvent(e, now)).slice(0, 3).map(({ plan: _plan, ...e }) => e)
}

interface PageProps {
  searchParams: Promise<{ skip?: string }>
}

export default async function CoachDashboard({ searchParams }: PageProps) {
  const session = await auth()

  if (!session || session.user.role !== 'COACH') {
    redirect('/login')
  }

  const params = await searchParams
  const skipRedirect = params.skip === 'true'

  const [coachData, coachPath, upcomingEvents, fee] = await Promise.all([
    getCoachData(session.user.id),
    loadCoachPathPage(session.user.id),
    getUpcomingEvents(session.user.id),
    coachFeeCard(session.user.id, !!session.user.isImpersonating),
  ])

  if (!coachData) {
    redirect('/login')
  }

  // Auto-redirect new coaches to onboarding page (unless they explicitly skipped)
  if (coachData.coachStatus === 'ONBOARDING_INCOMPLETE' && !skipRedirect) {
    redirect('/coach/onboarding')
  }

  // Fetch ambassador counts in parallel (only after we have coachData.id)
  const [ambassadorCounts, dashboard] = await Promise.all([
    getAmbassadorCounts(coachData.id),
    getCoachDashboard(),
  ])
  const summary = 'error' in dashboard ? null : dashboard

  // Coach path (three steps): shown until Ready. Not on hold: that coach's own page has the neutral line.
  const pathNext = coachPath?.view.next
  // Ready by an override with Coach Ready still open and not passed: keep pointing them at the course.
  const courseOpenForReady = pathNext?.kind === 'READY' && !!pathNext.button
  const showPath = !!coachPath && ((pathNext?.kind !== 'READY' && pathNext?.kind !== 'HOLD') || courseOpenForReady)
  const pathDone = coachPath?.view.doneCount ?? 0

  // Ambassador stats from database counts
  const pendingAmbassadors = ambassadorCounts.pendingCount
  const approvedAmbassadors = ambassadorCounts.approvedCount

  // Calculate income stats
  const monthlyIncome = coachData.incomeEntries.reduce(
    (sum, entry) => sum + Number(entry.amount),
    0
  )

  // Calculate weekly goals
  const completedGoals = coachData.weeklyGoals.filter(
    (g) => g.status === 'COMPLETED'
  ).length
  const totalGoals = coachData.weeklyGoals.length

  // Website content progress
  const websiteStatus = coachData.websiteContentStatus
  const websiteItems = websiteStatus
    ? [
        websiteStatus.logoSubmitted,
        websiteStatus.servicesSubmitted,
        websiteStatus.productsSubmitted,
        websiteStatus.pricingSubmitted,
        websiteStatus.targetAudienceSubmitted,
        websiteStatus.contactSubmitted,
        websiteStatus.aboutSubmitted,
        websiteStatus.visionMissionSubmitted,
        websiteStatus.bioSubmitted,
      ].filter(Boolean).length
    : 0

  // Build alerts array
  const alerts = []
  if (pendingAmbassadors > 0) {
    alerts.push({
      variant: 'warning' as const,
      iconName: 'Users',
      message: `You have ${pendingAmbassadors} pending ambassador${pendingAmbassadors > 1 ? 's' : ''} awaiting approval`,
      action: { label: 'Review', href: '/coach/ambassadors' },
    })
  }
  if (showPath) {
    alerts.push({
      variant: 'info' as const,
      iconName: 'CheckSquare',
      message: courseOpenForReady ? 'Coach Ready is open for you' : `Your coach path: ${pathDone} of 3 steps done`,
      action: { label: courseOpenForReady ? 'Open Coach Ready' : 'See my steps', href: '/coach/onboarding' },
    })
  }

  return (
    <div className="space-y-8">
      {/* Welcome Header */}
      <WelcomeHeader
        name={coachData.firstName}
        message="Here's your dashboard overview"
        actions={
          <Badge
            variant={coachData.coachStatus === 'ACTIVE_COACH' ? 'success' : 'warning'}
            size="lg"
            dot
            dotColor={coachData.coachStatus === 'ACTIVE_COACH' ? 'green' : 'yellow'}
          >
            {coachData.coachStatus === 'ACTIVE_COACH' ? 'Active Coach' : 'Onboarding'}
          </Badge>
        }
      />

      {/* After-meeting check-in (Release 3): one tap per meeting, for 7 days after it ends. */}
      <CheckInCards items={await pendingCheckIns(session.user.id)} readOnly={!!session.user.isImpersonating} />
      {PRACTICE_NIGHTS_ON && <HostNights nights={await hostedNights(session.user.id)} me={session.user.id} readOnly={!!session.user.isImpersonating} />}

      {/* Coach fee: on the home page only until it's settled. */}
      {fee && fee.status === 'DUE' && <CoachFeeCard fee={fee} />}

      {/* Alerts */}
      {alerts.length > 0 && (
        <div className="space-y-3">
          {alerts.map((alert, index) => (
            <AlertBanner key={index} {...alert} />
          ))}
        </div>
      )}

      {/* What needs doing, before how you are tracking. Renders nothing when
          there is nothing to act on. */}
      {summary && (
        <NeedsAttention
          items={[
            {
              count: summary.attention.overdueFollowUps,
              label: 'follow-ups due',
              href: '/coach/crm?filter=NEEDS_ATTENTION',
              urgent: true,
            },
            {
              count: summary.attention.neverContacted,
              label: 'new contacts not yet contacted',
              href: '/coach/crm?filter=NEW',
              urgent: true,
            },
            {
              count: summary.attention.sentBack,
              label: 'program pages sent back for changes',
              href: '/coach/programs',
              urgent: true,
            },
            {
              count: summary.attention.unclassified,
              label: 'leads not yet classified',
              href: '/coach/crm?filter=ALL',
            },
            {
              count: summary.attention.incompleteForm,
              label: 'signups who never finished the form',
              href: '/coach/crm?filter=ALL',
            },
          ]}
        />
      )}

      {/* This month against target */}
      {summary?.month.hasPrograms && (
        <Card variant="default">
          <CardHeader>
            <SectionHeader title="This month" description="Against your monthly targets" />
          </CardHeader>
          <CardContent className="space-y-4">
            <TargetBar
              label="Signups from your program pages"
              actual={summary.month.signups}
              target={summary.month.signupTarget}
            />
            <TargetBar
              label="Converted"
              actual={summary.month.converted}
              target={summary.month.convertTarget}
            />
            {summary.month.unparsedGoals > 0 && (
              <p className="text-xs text-gray-500">
                {summary.month.unparsedGoals} program
                {summary.month.unparsedGoals === 1 ? ' has a goal' : 's have goals'} that could not
                be read as a number, so they are not counted above. An administrator can set these
                on the program.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Stats Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Only until the coach is Ready. */}
        {showPath && (
          <StatsCard
            title={courseOpenForReady ? 'Coach Ready' : 'Coach path'}
            value={courseOpenForReady ? 'Open for you' : `${pathDone} of 3`}
            icon={CheckSquare}
            iconColor="primary"
            footer={{
              label: 'See my steps',
              href: '/coach/onboarding',
            }}
          >
            {!courseOpenForReady && <Progress value={(pathDone / 3) * 100} className="mt-2" />}
          </StatsCard>
        )}

        <StatsCard
          title="Ambassadors"
          value={approvedAmbassadors}
          icon={Users}
          iconColor="green"
          footer={{
            label: `${approvedAmbassadors} approved`,
            value: pendingAmbassadors > 0 ? `${pendingAmbassadors} pending` : undefined,
            variant: pendingAmbassadors > 0 ? 'warning' : 'success',
            href: '/coach/ambassadors',
          }}
        />

        <StatsCard
          title="Weekly Goals"
          value={`${completedGoals}/${totalGoals}`}
          icon={Target}
          iconColor="yellow"
          trend={
            totalGoals > 0
              ? {
                  value: Math.round((completedGoals / totalGoals) * 100),
                  label: 'completed',
                  direction: completedGoals === totalGoals ? 'up' : undefined,
                }
              : undefined
          }
          footer={{
            label: 'Goals completed this week',
            href: '/coach/income-goals',
          }}
        />

        <StatsCard
          title="Monthly Income"
          value={`$${monthlyIncome.toLocaleString()}`}
          icon={DollarSign}
          iconColor="green"
          footer={{
            label: 'Tracked this month',
            href: '/coach/income-goals',
          }}
        />
      </div>

      {/* Business Excellence & Events */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Business Excellence Summary */}
        <Card variant="default">
          <CardHeader>
            <SectionHeader
              title="Business Excellence"
              icon={Briefcase}
              actions={
                <Link href="/coach/business-excellence">
                  <Button variant="ghost" size="sm">
                    View Details <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                </Link>
              }
            />
          </CardHeader>
          <CardContent className="space-y-4">
            {/* CRM Status */}
            <div className="flex items-center justify-between p-3 rounded-lg bg-gray-50">
              <span className="text-sm font-medium text-gray-700">CRM Activated</span>
              <Badge variant={coachData.businessExcellenceCRM?.crmActivated ? 'success' : 'secondary'}>
                {coachData.businessExcellenceCRM?.crmActivated ? 'Yes' : 'No'}
              </Badge>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg bg-gray-50">
              <span className="text-sm font-medium text-gray-700">CRM Subscription</span>
              <Badge variant={coachData.businessExcellenceCRM?.crmSubscriptionActive ? 'success' : 'secondary'}>
                {coachData.businessExcellenceCRM?.crmSubscriptionActive ? 'Active' : 'Inactive'}
              </Badge>
            </div>
            {/* Website Content */}
            <div className="p-3 rounded-lg bg-gray-50">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-gray-700">Website Content</span>
                <span className="text-sm font-semibold text-primary-700">{websiteItems}/9 items</span>
              </div>
              <Progress value={(websiteItems / 9) * 100} />
            </div>
          </CardContent>
        </Card>

        {/* Upcoming Events */}
        <Card variant="default">
          <CardHeader>
            <SectionHeader
              title="Upcoming Events"
              icon={Calendar}
              actions={
                <Link href="/coach/events">
                  <Button variant="ghost" size="sm">
                    View All <ArrowRight className="ml-2 h-4 w-4" />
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
                    href={`/coach/events/${event.id}`}
                    className="flex items-center justify-between p-3 rounded-lg border border-gray-100 hover:border-gray-200 hover:bg-gray-50 transition-all duration-150"
                  >
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-lg bg-primary-50 flex items-center justify-center">
                        <Calendar className="h-5 w-5 text-primary-700" />
                      </div>
                      <div>
                        <p className="font-medium text-gray-900">{event.name}</p>
                        <p className="text-sm text-gray-500">{event.location}</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold text-primary-700">
                        {new Date(event.startDate).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                        })}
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
            <Link href="/coach/income-goals" className="quick-action group">
              <Target className="h-6 w-6 text-gray-400 quick-action-icon mb-2" />
              <span className="text-sm font-medium text-gray-700 group-hover:text-primary-700">
                Set Weekly Goals
              </span>
            </Link>
            <Link href="/coach/income-goals" className="quick-action group">
              <DollarSign className="h-6 w-6 text-gray-400 quick-action-icon mb-2" />
              <span className="text-sm font-medium text-gray-700 group-hover:text-primary-700">
                Log Income
              </span>
            </Link>
            <Link href="/coach/sponsorship" className="quick-action group">
              <HandCoins className="h-6 w-6 text-gray-400 quick-action-icon mb-2" />
              <span className="text-sm font-medium text-gray-700 group-hover:text-primary-700">
                Request Sponsorship
              </span>
            </Link>
            <Link href="/coach/messages" className="quick-action group">
              <MessageSquare className="h-6 w-6 text-gray-400 quick-action-icon mb-2" />
              <span className="text-sm font-medium text-gray-700 group-hover:text-primary-700">
                Contact Admin
              </span>
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
