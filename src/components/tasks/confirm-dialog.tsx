'use client'

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { cn } from '@/lib/utils'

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
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onCancel()}>
      <DialogContent className="max-w-md" role="alertdialog">
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="break-words text-lg font-semibold">{title}</DialogTitle>
          {description && <DialogDescription className="text-[15px] text-gray-700">{description}</DialogDescription>}
        </DialogHeader>
        {children}
        {error && (
          <p role="alert" className="text-sm font-semibold text-red-700">
            {error}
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
            {pending ? 'Working…' : confirmLabel}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
