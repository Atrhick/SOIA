'use client'

import { useCallback, useRef, useState } from 'react'
import { previewWaitingEmails } from '@/lib/actions/discovery-admin'
import { ConfirmDialog } from '@/components/tasks/confirm-dialog'

/** The question asked before a save that emails waiting prospects (exported for wording checks). */
export function waitingEmailsQuestion(count: number): string {
  const people = count === 1 ? '1 waiting prospect' : `${count} waiting prospects`
  return `Saving this will email up to ${people} who asked to hear when new times open. Save and send?`
}

type Input = Parameters<typeof previewWaitingEmails>[0]

/**
 * Before a save that can email waiting prospects: counts them (dry run) and, if there are any, asks first in the
 * app's own dialog (never window.confirm). `confirmWaitingEmails` resolves true = go ahead and save. Nobody
 * waiting = no question. If the count fails the save goes ahead and reports its own error.
 * Render `dialog` once in the component that uses it.
 */
export function useConfirmWaitingEmails() {
  const [count, setCount] = useState<number | null>(null)
  const resolver = useRef<((ok: boolean) => void) | null>(null)

  const finish = useCallback((ok: boolean) => {
    resolver.current?.(ok)
    resolver.current = null
    setCount(null)
  }, [])

  const confirmWaitingEmails = useCallback(async (input: Input): Promise<boolean> => {
    try {
      const r = await previewWaitingEmails(input)
      if ('error' in r || r.count === 0) return true
      resolver.current?.(false)
      return await new Promise<boolean>((resolve) => {
        resolver.current = resolve
        setCount(r.count)
      })
    } catch {
      return true
    }
  }, [])

  const dialog = (
    <ConfirmDialog
      open={count !== null}
      title="Email waiting prospects?"
      description={count !== null ? waitingEmailsQuestion(count) : undefined}
      confirmLabel="Save and send"
      onConfirm={() => finish(true)}
      onCancel={() => finish(false)}
    />
  )

  return { confirmWaitingEmails, dialog }
}
