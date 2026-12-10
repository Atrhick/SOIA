'use client'

import { kit } from '@/components/ui/kit/styles'
import { cn } from '@/lib/utils'

/** Opens the browser's print dialog (print or save as PDF). */
export function RosPrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className={cn(kit.primary, 'h-11 rounded-lg px-4 text-sm')}>
      Print / save as PDF
    </button>
  )
}
