import { beforeEach, describe, expect, it, vi } from 'vitest'

// Deleting hides, never erases; edits keep the earlier text; admins open both, audited (QA 2026-12-27).
const st = vi.hoisted(() => ({ session: null as null | { user: Record<string, unknown> }, paused: null as string | null }))
const db = vi.hoisted(() => ({
  channelPost: { findUnique: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
  channelPostReply: { findUnique: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn(), deleteMany: vi.fn() },
  postAttachment: { findUnique: vi.fn(), updateMany: vi.fn(), delete: vi.fn() },
  postEdit: { create: vi.fn(), findMany: vi.fn() },
  postMention: { updateMany: vi.fn() },
  auditLog: { create: vi.fn() },
  user: { findMany: vi.fn() },
  collaborationChannel: { findFirst: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  postReaction: { create: vi.fn() },
  adminNotification: { updateMany: vi.fn() },
  channelMember: { findMany: vi.fn(), delete: vi.fn() },
  $transaction: vi.fn(),
}))
const preview = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => st.session) }))
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/coach-path/paused', () => ({ refuseIfPaused: async () => st.paused, pausedRefusalFor: async () => st.paused }))
vi.mock('@/lib/messaging/notify-message', () => ({ replaceMessagePreview: preview, notifyDirectMessage: vi.fn(), markDirectMessageNoticesRead: vi.fn() }))
vi.mock('@/lib/messaging/minor-dm-server', () => ({ directThreadOpen: vi.fn(async () => true), activeAdminIds: vi.fn(), minorLinks: vi.fn(), minorThreadAllowed: vi.fn(async () => true) }))
vi.mock('@/lib/event-plans/safeguarding-server', () => ({ isEventPlanChannel: vi.fn(async () => false) }))
vi.mock('@/lib/messaging/email-privacy-server', () => ({ emailViewer: vi.fn(async () => ({ hides: false })), minorEmailSubjects: vi.fn(async () => new Set()) }))

import { addReaction, createReply, deleteChannel, deletePost, getDirectMessageHistory, getMessageRecordForStaff, leaveChannel, removeAttachment, togglePinPost, updatePost, updateReply } from './collaboration'

const POST = { id: 'p1', channelId: 'c1', authorId: 'coach', content: 'Do not tell your mum about this', deletedAt: null as Date | null, deletedById: null, isEdited: false, createdAt: new Date('2026-12-27T10:00:00Z') }
const as = (id: string, role: string, extra: Record<string, unknown> = {}) => (st.session = { user: { id, role, ...extra } })

beforeEach(() => {
  vi.clearAllMocks()
  st.paused = null
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db))
  db.channelPost.findUnique.mockResolvedValue({ ...POST })
  db.channelPost.updateMany.mockResolvedValue({ count: 1 })
  db.channelPostReply.updateMany.mockResolvedValue({ count: 1 })
  db.postAttachment.updateMany.mockResolvedValue({ count: 1 })
  db.user.findMany.mockResolvedValue([{ id: 'coach', email: 'casey@example.com', role: 'COACH', coachProfile: { firstName: 'Casey', lastName: 'Coach' } }])
  db.postEdit.findMany.mockResolvedValue([])
})

describe('deleting a message', () => {
  it('hides it: no row is erased, replies stay, mentions stop counting, the bell loses the text, an audit row', async () => {
    as('coach', 'COACH')
    expect(await deletePost('p1')).toEqual({ success: true })
    expect(db.channelPost.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p1', deletedAt: null }, data: expect.objectContaining({ deletedById: 'coach', deletedAt: expect.any(Date) }) }))
    expect(db.channelPost.delete).not.toHaveBeenCalled()
    expect(db.channelPostReply.deleteMany).not.toHaveBeenCalled()
    expect(db.postMention.updateMany).toHaveBeenCalledWith({ where: { postId: 'p1', isRead: false }, data: { isRead: true } })
    expect(preview).toHaveBeenCalledWith('c1', POST.content, 'This message was deleted.')
    expect(db.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'CHANNEL_POST_DELETED', entityId: 'p1' }) })
  })
  it('a paused coach can\'t delete at all', async () => {
    as('coach', 'COACH'); st.paused = 'Your coaching is paused for now. Please get in touch with the team.'
    expect(await deletePost('p1')).toEqual({ error: st.paused })
    expect(db.channelPost.updateMany).not.toHaveBeenCalled()
  })
  it('removing a file hides it too', async () => {
    as('coach', 'COACH')
    db.postAttachment.findUnique.mockResolvedValue({ id: 'a1', post: { authorId: 'coach' }, reply: null })
    expect(await removeAttachment('a1')).toEqual({ success: true })
    expect(db.postAttachment.delete).not.toHaveBeenCalled()
    expect(db.postAttachment.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'a1', deletedAt: null } }))
  })
  it('nobody is sent the text of a deleted message in the conversation', async () => {
    as('kid', 'AMBASSADOR')
    db.collaborationChannel.findFirst.mockResolvedValue({ id: 'c1', members: [{ userId: 'coach' }, { userId: 'kid' }], posts: [{ ...POST, deletedAt: new Date(), deletedById: 'coach' }] })
    const r = await getDirectMessageHistory('c1')
    expect(JSON.stringify(r)).not.toContain('mum')
    expect(r).toMatchObject({ conversation: { messages: [{ content: 'This message was deleted.', deleted: true }] } })
  })
  it("a deleted message can't be edited", async () => {
    as('coach', 'COACH')
    db.channelPost.findUnique.mockResolvedValue({ ...POST, deletedAt: new Date() })
    expect(await updatePost('p1', 'new words')).toEqual({ error: 'This message was deleted.' })
  })
})

describe('editing keeps the earlier text', () => {
  it('a post: the old text goes to PostEdit, guarded on the text read', async () => {
    as('coach', 'COACH')
    db.channelPost.findUniqueOrThrow.mockResolvedValue({ ...POST, content: 'Hello', isEdited: true, editedAt: new Date(), updatedAt: new Date() })
    expect(await updatePost('p1', 'Hello')).toMatchObject({ success: true })
    expect(db.channelPost.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p1', content: POST.content, deletedAt: null } }))
    expect(db.postEdit.create).toHaveBeenCalledWith({ data: expect.objectContaining({ postId: 'p1', previousContent: POST.content, editedById: 'coach' }) })
  })
  it('a reply too', async () => {
    as('kid', 'AMBASSADOR')
    db.channelPostReply.findUnique.mockResolvedValue({ id: 'r1', authorId: 'kid', content: 'ok', post: { channelId: 'c1', deletedAt: null } })
    db.channelPostReply.findUniqueOrThrow.mockResolvedValue({ id: 'r1', content: 'okay', createdAt: new Date(), updatedAt: new Date(), editedAt: new Date() })
    expect(await updateReply('r1', 'okay')).toMatchObject({ success: true })
    expect(db.postEdit.create).toHaveBeenCalledWith({ data: expect.objectContaining({ replyId: 'r1', previousContent: 'ok' }) })
  })
})

describe('admins open deleted and earlier text', () => {
  it('an admin sees it, marked, and every opening is audited', async () => {
    as('admin', 'ADMIN')
    db.channelPost.findUnique.mockResolvedValue({ ...POST, deletedAt: new Date('2026-12-27T11:00:00Z'), deletedById: 'coach' })
    db.postEdit.findMany.mockResolvedValue([{ previousContent: 'first words', editedById: 'coach', editedAt: new Date('2026-12-27T10:30:00Z') }])
    const r = await getMessageRecordForStaff('post', 'p1')
    expect(r).toMatchObject({ record: { content: POST.content, deletedBy: 'Casey Coach', earlier: [{ text: 'first words' }] } })
    expect(db.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'admin', action: 'MESSAGE_RECORD_VIEWED', entityId: 'p1' }) })
  })
  it('an admin viewing as someone: allowed, logged as the admin', async () => {
    as('kid', 'AMBASSADOR', { isImpersonating: true, originalAdminId: 'admin' })
    await getMessageRecordForStaff('post', 'p1')
    expect(db.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'admin' }) })
  })
  it('anyone else is refused and nothing is read', async () => {
    for (const role of ['COACH', 'AMBASSADOR', 'PARENT', 'SUB_ADMIN']) {
      as('x', role)
      expect(await getMessageRecordForStaff('post', 'p1')).toEqual({ error: 'Unauthorized' })
    }
    expect(db.channelPost.findUnique).not.toHaveBeenCalled()
    expect(db.auditLog.create).not.toHaveBeenCalled()
  })
})

describe('a deleted message takes nothing new (QA on cb93ab8)', () => {
  it('no reply, reaction or pin', async () => {
    as('kid', 'AMBASSADOR')
    db.channelPost.findUnique.mockResolvedValue({ ...POST, deletedAt: new Date(), channel: { id: 'c1', type: 'DIRECT_MESSAGE', allowedRoles: [], archivedAt: null } })
    const fd = new FormData(); fd.set('postId', 'p1'); fd.set('content', 'hello?')
    expect(await createReply(fd)).toEqual({ error: 'This message was deleted.' })
    expect(await addReaction('p1', null, 'heart')).toEqual({ error: 'Post not found' })
    expect(db.postReaction.create).not.toHaveBeenCalled()
    as('admin', 'ADMIN')
    expect(await togglePinPost('p1')).toEqual({ error: 'This message was deleted.' })
  })
})

describe('direct messages and channels are never lost (QA on cb93ab8)', () => {
  it('nobody can leave a direct message, paused or not', async () => {
    as('coach', 'COACH')
    db.collaborationChannel.findUnique.mockResolvedValue({ type: 'DIRECT_MESSAGE', members: [{ userId: 'coach' }, { userId: 'kid' }] })
    expect(await leaveChannel('c1')).toEqual({ error: "You can't leave a direct message." })
    expect(db.channelMember.delete).not.toHaveBeenCalled()
  })
  it('deleting a channel archives it: nothing erased, audited', async () => {
    as('admin', 'ADMIN')
    db.collaborationChannel.updateMany.mockResolvedValue({ count: 1 })
    expect(await deleteChannel('c1')).toEqual({ success: true })
    expect(db.collaborationChannel.updateMany).toHaveBeenCalledWith({ where: { id: 'c1', archivedAt: null }, data: { archivedAt: expect.any(Date), archivedById: 'admin' } })
    expect(db.channelPost.deleteMany).not.toHaveBeenCalled()
    expect(db.channelPostReply.deleteMany).not.toHaveBeenCalled()
    expect(db.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'CHANNEL_ARCHIVED', entityId: 'c1' }) })
  })
})

describe('an archived channel stays exactly as it was (QA on 945b241)', () => {
  it('no edit, reply edit, delete or attachment removal', async () => {
    as('coach', 'COACH')
    const LINE = 'This channel was deleted, so its messages can no longer be changed.'
    db.collaborationChannel.findUnique.mockResolvedValue({ archivedAt: new Date() })
    db.channelPost.findUnique.mockResolvedValue({ ...POST })
    db.channelPostReply.findUnique.mockResolvedValue({ id: 'r1', authorId: 'coach', postId: 'p1', content: 'x', post: { channelId: 'c1', deletedAt: null } })
    db.postAttachment.findUnique.mockResolvedValue({ id: 'a1', post: { authorId: 'coach', channelId: 'c1' }, reply: null })
    expect(await updatePost('p1', 'KEEPME changed')).toEqual({ error: LINE })
    expect(await updateReply('r1', 'KEEPME changed')).toEqual({ error: LINE })
    expect(await deletePost('p1')).toEqual({ error: LINE })
    expect(await removeAttachment('a1')).toEqual({ error: LINE })
    expect(db.channelPost.updateMany).not.toHaveBeenCalled()
    expect(db.channelPostReply.updateMany).not.toHaveBeenCalled()
    expect(db.postAttachment.updateMany).not.toHaveBeenCalled()
  })
})
