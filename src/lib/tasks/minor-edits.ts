/**
 * Tasks: what an under-18 may do to a task's notes and "waiting on" text. Pure.
 *
 * An under-18 is shown these texts with contacts removed ("(contact removed)") or, for a plan task waiting on
 * someone outside her team, her team lead's name instead. Where what she sees differs from what is stored,
 * the field is LOCKED: saving her copy would overwrite the adult's original, so the panel shows it read-only
 * and the server keeps the original on an echo and refuses anything else. Where she sees the stored text
 * exactly (nothing was stripped), she edits it like anyone else and her text is saved as typed.
 */

export const MINOR_TEXT_LOCKED = 'Only an adult can change this. Add a comment instead.'

/** Per-task flags sent with an under-18's task views (never the original text). */
export type MinorLocks = { notesLocked?: boolean; waitingLocked?: boolean }

const norm = (s: string | null | undefined) => (s ?? '').trim()

/** Locked when what she is shown is not the stored text (contacts removed, or the waiting text replaced). */
export function minorTextLocked(stored: string | null, shown: string | null): boolean {
  return norm(stored) !== norm(shown)
}

/**
 * 'accept': nothing was hidden from her, save her text as typed.
 * 'same': the field is locked and she sent back what she was shown (or the stored text): keep the original.
 * 'refuse': the field is locked and she changed it.
 */
export function minorTextEdit(stored: string | null, shown: string | null, incoming: string | null | undefined): 'accept' | 'same' | 'refuse' {
  if (!minorTextLocked(stored, shown)) return 'accept'
  const next = norm(incoming)
  return next === norm(stored) || next === norm(shown) ? 'same' : 'refuse'
}

/** Adds the lock flags to views, comparing each stored row with the text in its view (adults: both false). */
export function withMinorLocks<V extends { id: string; description: string | null; waitingOn: string | null }>(
  rows: { id: string; description: string | null; waitingOn: string | null }[],
  views: V[]
): (V & MinorLocks)[] {
  const byId = new Map(rows.map((r) => [r.id, r]))
  return views.map((v) => {
    const r = byId.get(v.id)
    return {
      ...v,
      notesLocked: r ? minorTextLocked(r.description, v.description) : true,
      waitingLocked: r ? minorTextLocked(r.waitingOn, v.waitingOn) : true,
    }
  })
}
