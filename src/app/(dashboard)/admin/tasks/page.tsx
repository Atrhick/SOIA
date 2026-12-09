import Link from 'next/link'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { kit } from '@/components/ui/kit/styles'
import { AssignTaskForm } from '@/components/tasks/assign-task-form'
import { PhoneDisclosure } from '@/components/tasks/phone-disclosure'
import { TimeZoneSync } from '@/components/time/time-zone-sync'
import { getAssignee } from '@/lib/actions/tasks'
import { getAdminTasks } from '@/lib/actions/admin-tasks'
import { DUE_FILTERS, DUE_FILTER_LABELS } from '@/lib/tasks/core'
import { AdminTasksClient } from './admin-tasks-client'

export const dynamic = 'force-dynamic'

type Search = {
  person?: string
  role?: string
  status?: string
  due?: string
  program?: string
  q?: string
  assign?: string
  task?: string
}

export default async function AdminTasksPage({ searchParams }: { searchParams: Search }) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') redirect('/login')

  const [data, preselected] = await Promise.all([
    getAdminTasks({ ...searchParams, timeZone: cookies().get('tz')?.value }),
    searchParams.assign ? getAssignee(searchParams.assign) : Promise.resolve(null),
  ])
  if ('error' in data) {
    return <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">{data.error}</div>
  }

  const f = data.filters
  // How many filters differ from the default (Open, everyone, any time...): shown on the phone "Filters" button.
  const activeFilters = [f.person, f.role, f.due, f.program, f.q, f.status !== 'OPEN'].filter(Boolean).length
  const filtered = activeFilters > 0
  const overdueTotal = data.overdue.reduce((n, o) => n + o.overdue, 0)

  return (
    <div className="mx-auto max-w-6xl space-y-4 sm:space-y-6">
      <TimeZoneSync />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-gray-600">System</p>
          <h1 className="mt-1 text-2xl font-semibold text-gray-900">All tasks</h1>
          <p className="mt-1.5 hidden text-[15px] text-gray-600 sm:block">
            Every task given to coaches and ambassadors, and the ones they added themselves.
          </p>
        </div>
        <a href="#assign" className={kit.secondary}>
          Assign a task
        </a>
      </div>

      {/* M2: overdue count per person (folded away on phones) */}
      <section aria-label="Overdue by person" className={`${kit.card} max-sm:border-0 max-sm:bg-transparent max-sm:p-0 max-sm:shadow-none`}>
        <PhoneDisclosure
          id="overdue-body"
          summary={
            <>
              Overdue by person
              {overdueTotal > 0 && (
                <span className="rounded-full bg-red-100 px-2 py-px text-xs font-semibold text-red-800">{overdueTotal} overdue</span>
              )}
            </>
          }
          header={<h2 className="text-lg font-semibold text-gray-900">Overdue by person</h2>}
          className="max-sm:mt-2 max-sm:rounded-xl max-sm:border max-sm:border-gray-200 max-sm:bg-white max-sm:px-4 max-sm:py-2"
        >
          {data.overdue.length === 0 ? (
            <p className="mt-1 text-[15px] text-gray-700">Nobody has an overdue task.</p>
          ) : (
            <div className="relative mt-2 max-h-64 overflow-y-auto">
              <table className="w-full text-left text-[15px]">
                <thead>
                  <tr className="border-b border-gray-200 text-sm text-gray-600">
                    <th scope="col" className="py-2 pr-3 font-semibold">
                      Person
                    </th>
                    <th scope="col" className="py-2 text-right font-semibold">
                      Overdue tasks
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.overdue.map((o) => (
                    <tr key={o.personId} className="border-b border-gray-100 last:border-0">
                      <td className="py-1 pr-3">
                        <Link
                          href={`/admin/tasks?person=${o.personId}&due=overdue`}
                          className={`inline-flex min-h-[44px] items-center break-words font-semibold text-primary-700 hover:underline ${kit.ring} rounded`}
                        >
                          {o.name}
                        </Link>
                      </td>
                      <td className="py-1 text-right font-semibold text-red-700">{o.overdue}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PhoneDisclosure>
      </section>

      <div className="flex flex-wrap items-start gap-6">
        <section aria-labelledby="all-tasks" className="min-w-0 flex-[999_1_560px] space-y-4">
          <h2 id="all-tasks" className="sr-only">
            All tasks
          </h2>
          {/* M1: filters, applied on the server through the URL (a "Filters" button on phones) */}
          <PhoneDisclosure
            id="task-filters"
            summary={
              <>
                Filters
                {activeFilters > 0 && (
                  <span className="rounded-full bg-primary-100 px-2 py-px text-xs font-semibold text-primary-800">{activeFilters} on</span>
                )}
              </>
            }
          >
            <form method="get" className={`${kit.card} grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3`}>
              <div className="min-w-0 sm:col-span-2 lg:col-span-3">
                <label htmlFor="filter-q" className={kit.label}>
                  Search task titles
                </label>
                <input id="filter-q" name="q" type="search" defaultValue={f.q} maxLength={100} className={kit.input} />
              </div>
              <div className="min-w-0">
                <label htmlFor="filter-person" className={kit.label}>
                  Person
                </label>
                <select id="filter-person" name="person" defaultValue={f.person ?? ''} className={kit.input}>
                  <option value="">Everyone</option>
                  {data.people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="filter-role" className={kit.label}>
                  Role
                </label>
                <select id="filter-role" name="role" defaultValue={f.role ?? ''} className={kit.input}>
                  <option value="">Any role</option>
                  <option value="COACH">Coaches</option>
                  <option value="AMBASSADOR">Ambassadors</option>
                  <option value="ADMIN">Admins</option>
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="filter-status" className={kit.label}>
                  Status
                </label>
                <select id="filter-status" name="status" defaultValue={f.status} className={kit.input}>
                  <option value="OPEN">Open: To do and Doing ({data.counts.OPEN})</option>
                  <option value="TODO">To do ({data.counts.TODO})</option>
                  <option value="DOING">Doing ({data.counts.DOING})</option>
                  <option value="DONE">Done ({data.counts.DONE})</option>
                  <option value="WAITING">Waiting on someone ({data.counts.WAITING})</option>
                  <option value="ALL">All, Done last ({data.counts.ALL})</option>
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="filter-due" className={kit.label}>
                  Due
                </label>
                <select id="filter-due" name="due" defaultValue={f.due ?? ''} className={kit.input}>
                  <option value="">Any time</option>
                  {DUE_FILTERS.map((d) => (
                    <option key={d} value={d}>
                      {DUE_FILTER_LABELS[d]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="filter-program" className={kit.label}>
                  Program
                </label>
                <select id="filter-program" name="program" defaultValue={f.program ?? ''} className={kit.input}>
                  <option value="">Any program</option>
                  {data.programs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-end gap-3 sm:col-span-2 lg:col-span-3">
                <button type="submit" className={kit.primary}>
                  Show tasks
                </button>
                {filtered && (
                  <Link href="/admin/tasks" className={kit.secondary}>
                    Clear filters
                  </Link>
                )}
              </div>
            </form>
          </PhoneDisclosure>

          <AdminTasksClient data={data} />
        </section>

        <section id="assign" aria-labelledby="assign-title-h" className={`${kit.card} min-w-0 flex-[1_1_340px] scroll-mt-24 space-y-1`}>
          <h2 id="assign-title-h" className="text-lg font-semibold text-gray-900">
            Assign a task
          </h2>
          <p className="pb-3 text-sm text-gray-600">Also on each person&apos;s admin page.</p>
          <AssignTaskForm
            key={preselected?.id ?? 'none'}
            projects={data.projects}
            programs={data.programs}
            initialPerson={preselected}
            readOnly={data.readOnly}
          />
        </section>
      </div>
    </div>
  )
}
