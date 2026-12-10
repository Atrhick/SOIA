import { GuestsPage } from '@/components/event-plans/guests-page'

export const dynamic = 'force-dynamic'

export default function CoachPlanGuestsPage({ params }: { params: { planId: string } }) {
  return <GuestsPage planId={params.planId} role="COACH" />
}
