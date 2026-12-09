import { TasksPage } from '@/components/tasks/tasks-pages'

export const dynamic = 'force-dynamic'

export default function AdminMyTasksPage() {
  return <TasksPage role="ADMIN" />
}
