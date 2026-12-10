import { FilesPage } from '@/components/event-plans/files-page'

export const dynamic = 'force-dynamic'

export default function AdminPlanFilesPage({ params }: { params: { planId: string } }) {
  return <FilesPage planId={params.planId} role="ADMIN" />
}
