import { TeamsPage } from '@/components/event-plans/teams-page'

export const dynamic = 'force-dynamic'

export default function AmbassadorPlanTeamsPage({
  params,
  searchParams,
}: {
  params: { planId: string }
  searchParams: Record<string, string | string[] | undefined>
}) {
  return <TeamsPage planId={params.planId} role="AMBASSADOR" team={searchParams.team} searchParams={searchParams} />
}
