import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { ListChecks } from 'lucide-react'
import { auth } from '@/lib/auth'
import { isFeatureEnabled } from '@/lib/actions/feature-config'
import { FeatureDisabled } from '@/components/ui/feature-disabled'
import { TimeZoneSync } from '@/components/time/time-zone-sync'
import { getMyTasks } from '@/lib/actions/tasks'
import { MyTasksScreen } from './my-tasks-screen'
import { AddTaskForm } from './add-task-form'

type Role = 'ADMIN' | 'COACH' | 'AMBASSADOR'
const BASE: Record<Role, string> = { ADMIN: '/admin/my-tasks', COACH: '/coach/tasks', AMBASSADOR: '/ambassador/tasks' }

/** Shared by /admin/my-tasks, /coach/tasks and /ambassador/tasks (and their /new pages). Behind PROJECT_MANAGEMENT. */
async function load(role: Role) {
  const session = await auth()
  if (!session || session.user.role !== role) redirect('/login')
  if (!(await isFeatureEnabled('PROJECT_MANAGEMENT', role, session.user.id))) return { disabled: true as const }
  // "Today" for due dates depends on the person's zone (set by TimeZoneSync on the first visit).
  return { disabled: false as const, result: await getMyTasks(cookies().get('tz')?.value) }
}

function ErrorBox({ message }: { message: string }) {
  return <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">{message}</div>
}

export async function TasksPage({ role }: { role: Role }) {
  const page = await load(role)
  if (page.disabled) return <FeatureDisabled title="My tasks" icon={ListChecks} />
  const { result } = page
  return (
    <>
      <TimeZoneSync />
      {'error' in result ? <ErrorBox message={result.error ?? 'Something went wrong.'} /> : <MyTasksScreen data={result} basePath={BASE[role]} section={role === 'ADMIN' ? 'System' : 'Tools'} />}
    </>
  )
}

export async function AddTaskPage({ role }: { role: Role }) {
  const page = await load(role)
  if (page.disabled) return <FeatureDisabled title="My tasks" icon={ListChecks} />
  const { result } = page
  if ('error' in result) return <ErrorBox message={result.error ?? 'Something went wrong.'} />
  return <AddTaskForm basePath={BASE[role]} projects={result.projects} programs={result.programs} readOnly={result.readOnly} canTime={result.canTime} />
}
