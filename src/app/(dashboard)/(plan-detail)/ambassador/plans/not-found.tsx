import { PlanNotFound } from '@/components/event-plans/plans-list'

// Catches notFound() from the plans list and every /ambassador/plans/[planId] page below it (a real 404).
export default function NotFound() {
  return <PlanNotFound role="AMBASSADOR" />
}
