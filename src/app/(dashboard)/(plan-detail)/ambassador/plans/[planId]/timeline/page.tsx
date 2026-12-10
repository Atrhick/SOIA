import { TimelinePage } from '@/components/event-plans/timeline-page'

export const dynamic = 'force-dynamic'

export default function AmbassadorPlanTimelinePage({ params }: { params: { planId: string } }) {
  return <TimelinePage planId={params.planId} role="AMBASSADOR" />
}
