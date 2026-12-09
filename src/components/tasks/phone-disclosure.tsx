'use client'

import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { kit } from '@/components/ui/kit/styles'
import { cn } from '@/lib/utils'

/**
 * Phones (below 640px): the content folds away behind a button, closed at first, so the list
 * further down starts on the first screen. Wider screens: the button is hidden and the content
 * (with `header`, if given) always shows.
 */
export function PhoneDisclosure({
  id,
  summary,
  header,
  className,
  children,
}: {
  id: string
  /** The phone button's text, e.g. "Filters (2 on)". */
  summary: ReactNode
  /** Shown above the content on wider screens only (the phone button stands in for it). */
  header?: ReactNode
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className={cn(kit.secondary, 'h-11 w-full justify-between rounded-lg px-4 text-[15px] sm:hidden')}
      >
        <span className="flex min-w-0 items-center gap-2">{summary}</span>
        <ChevronDown className={cn('h-4 w-4 flex-none transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {header && <div className="hidden sm:block">{header}</div>}
      <div id={id} className={cn(open ? 'block' : 'hidden', 'sm:block', className)}>
        {children}
      </div>
    </>
  )
}
