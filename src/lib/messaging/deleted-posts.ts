/**
 * Deleting a message hides it, never erases it (QA 2026-12-27): after a concern, the message is the evidence.
 * Everyone, admins included, sees this line in the thread; replies stay. Admins open the text, and every earlier
 * version of an edited message, with getMessageRecordForStaff (audited each time).
 */
export const DELETED_MESSAGE = 'This message was deleted.'

/** What anyone is sent of a post: a deleted one keeps its place, but none of its text, reactions or pin. */
export function shownPost<T extends { content: string; deletedAt: Date | null }>(p: T): T & { deleted: boolean } {
  if (!p.deletedAt) return { ...p, deleted: false }
  return { ...p, content: DELETED_MESSAGE, deletedById: null, isEdited: false, editedAt: null, isPinned: false, deleted: true }
}
