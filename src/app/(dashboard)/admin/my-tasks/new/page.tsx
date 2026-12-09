import { AddTaskPage } from '@/components/tasks/tasks-pages'

export const dynamic = 'force-dynamic'

export default function AdminAddTaskPage() {
  return <AddTaskPage role="ADMIN" />
}
