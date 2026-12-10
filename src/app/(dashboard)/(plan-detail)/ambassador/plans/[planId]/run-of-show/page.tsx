import { RosPage } from '@/components/event-plans/ros-page'

export const dynamic = 'force-dynamic'

export default function AmbassadorPlanRunOfShowPage({ params }: { params: { planId: string } }) {
  return <RosPage planId={params.planId} role="AMBASSADOR" />
}
