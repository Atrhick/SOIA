import { RosPage } from '@/components/event-plans/ros-page'

export const dynamic = 'force-dynamic'

export default function AdminPlanRunOfShowPage({ params }: { params: { planId: string } }) {
  return <RosPage planId={params.planId} role="ADMIN" />
}
