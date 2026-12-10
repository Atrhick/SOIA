import { NoBreak } from '@/components/ui/no-break'
import { DONE_META, STATUS_META } from '@/lib/event-plans/status'
import type { TeamStatusValue } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'

/** A team status as colour + shape + word (STATUS_META), or the grey "Done" pill. */
export function StatusPill({ status, size = 'md' }: { status: TeamStatusValue | 'DONE'; size?: 'sm' | 'md' }) {
  const meta = status === 'DONE' ? { word: DONE_META.word, shape: null as string | null, className: DONE_META.className } : STATUS_META[status]
  return (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-full font-semibold',
        size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-[13px]',
        meta.className
      )}
    >
      {/* A no-break space keeps the shape on the same line as its word. */}
      {meta.shape && <span aria-hidden="true">{meta.shape}{'\u00A0'}</span>}
      <NoBreak>{meta.word}</NoBreak>
    </span>
  )
}
