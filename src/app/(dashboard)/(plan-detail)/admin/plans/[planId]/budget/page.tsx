import { BudgetPage } from '@/components/event-plans/budget-page'

export const dynamic = 'force-dynamic'

export default function AdminPlanBudgetPage({ params }: { params: { planId: string } }) {
  return <BudgetPage planId={params.planId} role="ADMIN" />
}
