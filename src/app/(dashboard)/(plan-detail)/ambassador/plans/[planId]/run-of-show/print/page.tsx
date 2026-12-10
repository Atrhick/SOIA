import { RosPrintPage } from '@/components/event-plans/ros-print'

export const dynamic = 'force-dynamic'

export default function AmbassadorPlanRunOfShowPrintPage({
  params,
  searchParams,
}: {
  params: { planId: string }
  searchParams: { for?: string | string[] }
}) {
  return <RosPrintPage planId={params.planId} role="AMBASSADOR" forParam={searchParams.for} />
}
