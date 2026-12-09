'use client'

import { previewWaitingEmails } from '@/lib/actions/discovery-admin'

/** The question asked before a save that emails waiting prospects (exported for wording checks). */
export function waitingEmailsQuestion(count: number): string {
  const people = count === 1 ? '1 waiting prospect' : `${count} waiting prospects`
  return `Saving this will email up to ${people} who asked to hear when new times open. Save and send?`
}

/**
 * Before a save that can email waiting prospects: counts them (dry run) and, if there are any, asks first.
 * True = go ahead and save. Nobody waiting = no question. If the count fails the save goes ahead and reports
 * its own error.
 */
export async function confirmWaitingEmails(input: Parameters<typeof previewWaitingEmails>[0]): Promise<boolean> {
  try {
    const r = await previewWaitingEmails(input)
    if ('error' in r || r.count === 0) return true
    return window.confirm(waitingEmailsQuestion(r.count))
  } catch {
    return true
  }
}
