'use client'

import { useState, type ReactNode } from 'react'

/**
 * A visible label for an icon-only button, shown on mouse hover and on keyboard focus (not on a mouse click),
 * hidden again with Escape. The button keeps its own (fuller) aria-label, so the tooltip itself is hidden from
 * screen readers and they don't hear the same words twice.
 */
export function IconTooltip({
  label,
  children,
  align = 'right',
}: {
  label: string
  children: ReactNode
  /** Which edge of the button the tooltip lines up with (right keeps it inside a right-hand table column). */
  align?: 'left' | 'right' | 'center'
}) {
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const open = (hover || focus) && !dismissed
  const pos = align === 'left' ? 'left-0' : align === 'center' ? 'left-1/2 -translate-x-1/2' : 'right-0'

  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => { setHover(true); setDismissed(false) }}
      onMouseLeave={() => setHover(false)}
      onFocus={(e) => {
        // Keyboard focus only: a mouse click also focuses the button, and the hover already shows it.
        const el = e.target as HTMLElement
        if (el.matches?.(':focus-visible')) { setFocus(true); setDismissed(false) }
      }}
      onBlur={() => setFocus(false)}
      onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setDismissed(true) } }}
    >
      {children}
      <span
        aria-hidden="true"
        className={`absolute bottom-full z-20 mb-1 whitespace-nowrap rounded bg-gray-900 px-2 py-1 text-xs font-medium text-white shadow ${pos} ${open ? 'block' : 'hidden'}`}
      >
        {label}
      </span>
    </span>
  )
}
