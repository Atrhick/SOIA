'use client'

import { useEffect, useRef } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { cn } from '@/lib/utils'
import { NoBreak } from '@/components/ui/no-break'

/** A yes/no question in a dialog (never window.confirm). Focus starts on the safe choice. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  danger = false,
  pending = false,
  error,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean
  title: string
  description?: string
  confirmLabel: string
  cancelLabel?: string
  danger?: boolean
  pending?: boolean
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
  children?: React.ReactNode
}) {
  // The dialog is opened from code, not a Radix trigger, so remember what had focus
  // (usually the button that asked) and put focus back there when it closes.
  // Captured during the render that opens it: the dialog's own effects move focus
  // inside before any effect here would run.
  const returnTo = useRef<HTMLElement | null>(null)
  const wasOpen = useRef(false)
  if (open && !wasOpen.current && typeof document !== 'undefined') {
    const el = document.activeElement
    returnTo.current = el instanceof HTMLElement && el !== document.body ? el : null
  }
  useEffect(() => {
    wasOpen.current = open
  }, [open])
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onCancel()}>
      <DialogContent
        className="max-w-md"
        role="alertdialog"
        onCloseAutoFocus={(e) => {
          const el = returnTo.current
          if (el && el.isConnected) {
            e.preventDefault()
            el.focus()
          }
        }}
      >
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="break-words text-lg font-semibold"><NoBreak>{title}</NoBreak></DialogTitle>
          {description && <DialogDescription className="text-[15px] text-gray-700"><NoBreak>{description}</NoBreak></DialogDescription>}
        </DialogHeader>
        {children}
        {error && (
          <p role="alert" className="text-sm font-semibold text-red-700">
            <NoBreak>{error}</NoBreak>
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" autoFocus onClick={onCancel} disabled={pending} className={kit.secondary}>
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={pending}
            className={cn(danger ? 'inline-flex h-12 items-center justify-center rounded-xl bg-red-700 px-5 text-base font-semibold text-white hover:bg-red-800 disabled:opacity-60 ' + kit.ring : kit.primary)}
          >
            <NoBreak>{pending ? 'Working…' : confirmLabel}</NoBreak>
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
