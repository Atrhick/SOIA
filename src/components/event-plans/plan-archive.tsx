'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ConfirmDialog } from '@/components/tasks/confirm-dialog'
import { kit } from '@/components/ui/kit/styles'
import { archivePlan, restorePlan } from '@/lib/actions/event-plans'
import { cn } from '@/lib/utils'
import { fmtDay } from './overview-format'

/** Admins only (the Overview renders it for them): "Archive plan" with a dialog that says exactly what happens. */
export function ArchivePlanSection({ planId, eventName, taskCount, openCount }: { planId: string; eventName: string; taskCount: number; openCount: number }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4" aria-labelledby="archive-h">
      <h2 id="archive-h" className="text-base font-semibold text-gray-900">Archive this plan</h2>
      <p className="mt-1 text-sm text-gray-700">
        For a plan that is finished or no longer needed. Only admins see this. You can restore it later.
      </p>
      <button
        type="button"
        onClick={() => {
          setError(null)
          setOpen(true)
        }}
        className={cn(kit.secondary, 'mt-3 h-11')}
      >
        Archive plan
      </button>
      <ConfirmDialog
        open={open}
        title={`Archive the plan for ${eventName}?`}
        confirmLabel="Yes, archive the plan"
        danger
        pending={pending}
        error={error}
        onCancel={() => setOpen(false)}
        onConfirm={() =>
          startTransition(async () => {
            const r = await archivePlan(planId)
            if (!r.ok) {
              setError(r.error)
              router.refresh()
              return
            }
            setOpen(false)
            router.refresh()
          })
        }
      >
        <ul className="list-disc space-y-1.5 pl-5 text-[15px] text-gray-700">
          <li>The plan leaves Event plans and the menus for everyone. Only admins can still open it, under Archived plans.</li>
          <li>
            Its {taskCount === 1 ? 'task is' : `${taskCount} tasks are`} archived
            {openCount > 0 ? ` (${openCount} still open)` : ''}, so they leave everyone&apos;s My tasks.
          </li>
          <li>
            The plan channel and the team channels close: everyone except admins is taken out, and their names start with
            &quot;Archived:&quot;. Their posts are kept.
          </li>
          <li>The event itself is not changed.</li>
          <li>
            The event keeps this plan, so it can&apos;t get a second one. To plan it again, restore this plan: the tasks, the
            channel members and the plan in the lists all come back.
          </li>
        </ul>
      </ConfirmDialog>
    </section>
  )
}

/** The archived banner on an archived plan's Overview (admins only can open it), with "Restore plan". */
export function ArchivedPlanBanner({ planId, archivedOn }: { planId: string; archivedOn: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  return (
    <section role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" aria-labelledby="archived-h">
      <h2 id="archived-h" className="text-base font-semibold">This plan is archived</h2>
      <p className="mt-1">
        Archived on {fmtDay(archivedOn, { year: true })}. Only admins can open it. Its tasks are out of My tasks and its channels are
        closed. Restore it before adding or changing teams. Restore it to plan this event again.
      </p>
      <button
        type="button"
        onClick={() => {
          setError(null)
          setOpen(true)
        }}
        className={cn(kit.primary, 'mt-3 h-11')}
      >
        Restore plan
      </button>
      <ConfirmDialog
        open={open}
        title="Restore this plan?"
        description="The plan comes back in Event plans and the menus for everyone on it. The tasks archived with it come back to My tasks, and everyone on the teams is put back in the plan and team channels."
        confirmLabel="Yes, restore it"
        pending={pending}
        error={error}
        onCancel={() => setOpen(false)}
        onConfirm={() =>
          startTransition(async () => {
            const r = await restorePlan(planId)
            if (!r.ok) {
              setError(r.error)
              router.refresh()
              return
            }
            setOpen(false)
            router.refresh()
          })
        }
      />
    </section>
  )
}
