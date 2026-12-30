'use server'

import { refuseIfPaused } from '@/lib/coach-path/paused'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { STAFF_ROLES } from '@/lib/roles'
import { checkGuardians } from '@/lib/messaging/guardians-server'
import { markDirectMessageNoticesRead, notifyDirectMessage, replaceMessagePreview } from '@/lib/messaging/notify-message'
import { DELETED_MESSAGE, shownPost } from '@/lib/messaging/deleted-posts'
import { parentMayMessage, PARENT_MESSAGE_REFUSED } from '@/lib/messaging/parent-contacts'
import { dmDisplayName, dmEmail, hidesEmails, profileName } from '@/lib/messaging/display-name'
import { emailViewer, minorEmailSubjects } from '@/lib/messaging/email-privacy-server'
import { parentChildLinks, parentContacts } from '@/lib/messaging/parent-contacts-server'
import { MINOR_DM_OFF, MINOR_DM_REFUSED } from '@/lib/messaging/minor-dm'
import { activeAdminIds, directThreadOpen, minorLinks, minorThreadAllowed } from '@/lib/messaging/minor-dm-server'
import { isEventPlanChannel } from '@/lib/event-plans/safeguarding-server'
import { PLAN_CHANNEL_LOCKED } from '@/lib/event-plans/safeguarding'
import { afterDirectMessage } from '@/lib/ambassador-checklist/server'

/** Parents see only the channels and conversations they were added to; everyone else goes by the channel's roles, plus any private channel they are a member of. */
async function canUseChannel(
  user: { id: string; role: string },
  channel: { id: string; allowedRoles: string[] },
): Promise<boolean> {
  if (user.role === 'PARENT') {
    const member = await prisma.channelMember.findUnique({
      where: { channelId_userId: { channelId: channel.id, userId: user.id } },
      select: { id: true },
    })
    return !!member
  }
  if (user.role === 'ADMIN' || channel.allowedRoles.includes(user.role)) return true
  // Private channels (e.g. an ambassador group's chat, allowedRoles []) are open to their members.
  const member = await prisma.channelMember.findUnique({
    where: { channelId_userId: { channelId: channel.id, userId: user.id } },
    select: { id: true },
  })
  return !!member
}

/**
 * May this person use this channel or conversation? Channels: canUseChannel. Direct messages and other private
 * conversations: members only (the same rule createReply uses). Missing channel: false.
 */
async function canUseChannelById(user: { id: string; role: string }, channelId: string | null | undefined): Promise<boolean> {
  if (!channelId) return false
  const channel = await prisma.collaborationChannel.findUnique({
    where: { id: channelId, archivedAt: null },
    select: { id: true, type: true, allowedRoles: true },
  })
  if (!channel) return false
  if (channel.type === 'CHANNEL') return canUseChannel(user, channel)
  const member = await prisma.channelMember.findUnique({
    where: { channelId_userId: { channelId: channel.id, userId: user.id } },
    select: { id: true },
  })
  return !!member
}

/** The channel a post or reply lives in (null if neither exists). A reply must belong to the post when both are given. */
async function channelOfPostOrReply(postId: string | null, replyId: string | null, opts: { liveOnly?: boolean } = {}): Promise<string | null> {
  if (replyId) {
    const reply = await prisma.channelPostReply.findUnique({ where: { id: replyId }, select: { postId: true, post: { select: { channelId: true, deletedAt: true, channel: { select: { archivedAt: true } } } } } })
    if (!reply || (postId && reply.postId !== postId)) return null
    if (opts.liveOnly && (reply.post.deletedAt || reply.post.channel?.archivedAt)) return null
    return reply.post.channelId
  }
  if (postId) {
    const post = await prisma.channelPost.findUnique({ where: { id: postId }, select: { channelId: true, deletedAt: true, channel: { select: { archivedAt: true } } } })
    // liveOnly: nothing new (reactions, files, links) is added to a deleted message or in an archived channel.
    if (opts.liveOnly && (post?.deletedAt || post?.channel?.archivedAt)) return null
    return post?.channelId ?? null
  }
  return null
}

// Channel schemas
const createChannelSchema = z.object({
  name: z.string().min(1, 'Channel name is required').max(100),
  description: z.string().optional(),
  isPrivate: z.boolean().default(false),
  allowedRoles: z.array(z.string()).default(['ADMIN', 'COACH', 'AMBASSADOR']),
})

const createPostSchema = z.object({
  channelId: z.string().min(1, 'Channel ID is required'),
  content: z.string().min(1, 'Content is required'),
})

const createReplySchema = z.object({
  postId: z.string().min(1, 'Post ID is required'),
  content: z.string().min(1, 'Content is required'),
})

// Helper to revalidate all collaboration paths (layout-level covers sub-routes)
function revalidateCollaboration() {
  revalidatePath('/admin/collaboration', 'layout')
  revalidatePath('/coach/collaboration', 'layout')
  revalidatePath('/ambassador/collaboration', 'layout')
}

// ============ CHANNELS ============

/** An archived channel (deleteChannel) is kept exactly as it was: nothing in it is edited, deleted or removed. */
const ARCHIVED_CHANNEL = 'This channel was deleted, so its messages can no longer be changed.'
async function channelArchived(channelId: string): Promise<boolean> {
  const c = await prisma.collaborationChannel.findUnique({ where: { id: channelId }, select: { archivedAt: true } })
  return !!c?.archivedAt
}

export async function getChannels() {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    const channels = await prisma.collaborationChannel.findMany({
      where: {
        type: 'CHANNEL',
        archivedAt: null,
        ...(session.user.role === 'ADMIN'
          ? {}
          : session.user.role === 'PARENT'
            ? { members: { some: { userId: session.user.id } } }
            : { OR: [{ allowedRoles: { has: session.user.role } }, { members: { some: { userId: session.user.id } } }] }),
      },
      include: {
        _count: {
          select: { posts: true, members: true }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })

    return {
      channels: channels.map(c => ({
        ...c,
        name: c.name || 'Untitled Channel',
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
        postCount: c._count.posts,
        memberCount: c._count.members,
      }))
    }
  } catch (error) {
    console.error('Error fetching channels:', error)
    return { error: 'Failed to fetch channels' }
  }
}

export async function getChannel(channelId: string) {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    const channel = await prisma.collaborationChannel.findUnique({
      where: { id: channelId, archivedAt: null },
      include: {
        posts: {
          include: {
            replies: {
              include: {
                reactions: true,
              },
              orderBy: { createdAt: 'asc' }
            },
            reactions: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        },
        members: true,
        _count: {
          select: { posts: true, members: true }
        }
      },
    })

    if (!channel) {
      return { error: 'Channel not found' }
    }

    // Check access
    if (!(await canUseChannel(session.user, channel))) {
      return { error: 'Access denied' }
    }

    // Get user info for post/reply authors and reactions
    const authorIds = new Set<string>()
    channel.posts.forEach(p => {
      authorIds.add(p.authorId)
      p.replies.forEach(r => authorIds.add(r.authorId))
      p.reactions.forEach(r => authorIds.add(r.userId))
      p.replies.forEach(reply => reply.reactions.forEach(r => authorIds.add(r.userId)))
    })

    const users = await prisma.user.findMany({
      where: { id: { in: Array.from(authorIds) } },
      select: {
        id: true,
        email: true,
        role: true,
        coachProfile: { select: { firstName: true, lastName: true } },
        ambassadorProfile: { select: { firstName: true, lastName: true } },
        associateProfile: { select: { firstName: true, lastName: true } },
        discoveryHost: { select: { displayName: true } },
      },
    })
    // Safeguarding: an under-18 ambassador or a parent never gets any part of someone else's email.
    const viewer = await emailViewer(session.user.id, session.user.role)
    const userMap = new Map(
      users.map(u => [
        u.id,
        hidesEmails(viewer) && u.id !== session.user.id
          ? dmDisplayName(u, viewer)
          : profileName(u) || u.email.split('@')[0],
      ])
    )

    return {
      channel: {
        ...channel,
        createdAt: channel.createdAt.toISOString(),
        updatedAt: channel.updatedAt.toISOString(),
        // Deleted posts keep their place and their replies, with none of their text (deleted-posts.ts).
        posts: channel.posts.map(shownPost).map(p => ({
          ...p,
          authorName: userMap.get(p.authorId) || 'Unknown',
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
          deletedAt: p.deletedAt?.toISOString() ?? null,
          reactions: (p.deleted ? [] : p.reactions).map(r => ({
            ...r,
            userName: userMap.get(r.userId),
            createdAt: r.createdAt.toISOString(),
          })),
          replies: p.replies.map(r => ({
            ...r,
            authorName: userMap.get(r.authorId) || 'Unknown',
            createdAt: r.createdAt.toISOString(),
            reactions: r.reactions.map(reaction => ({
              ...reaction,
              userName: userMap.get(reaction.userId),
              createdAt: reaction.createdAt.toISOString(),
            })),
          }))
        })),
        members: channel.members.map(m => ({
          ...m,
          joinedAt: m.joinedAt.toISOString(),
        })),
      }
    }
  } catch (error) {
    console.error('Error fetching channel:', error)
    return { error: 'Failed to fetch channel' }
  }
}

export async function createChannel(formData: FormData) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  const data = {
    name: formData.get('name') as string,
    description: formData.get('description') as string || undefined,
    isPrivate: formData.get('isPrivate') === 'true',
    allowedRoles: JSON.parse(formData.get('allowedRoles') as string || '["ADMIN", "COACH", "AMBASSADOR"]'),
  }

  const validated = createChannelSchema.safeParse(data)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Invalid data' }
  }

  try {
    const channel = await prisma.collaborationChannel.create({
      data: {
        ...validated.data,
        type: 'CHANNEL',
        createdById: session.user.id,
      },
    })

    revalidateCollaboration()
    return { success: true, channel }
  } catch (error) {
    console.error('Error creating channel:', error)
    return { error: 'Failed to create channel' }
  }
}

export async function updateChannel(channelId: string, formData: FormData) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  // Event plan channels are managed by the plan (private, members synced): never edited or deleted here.
  if (await isEventPlanChannel(channelId)) {
    return { error: PLAN_CHANNEL_LOCKED }
  }

  const data = {
    name: formData.get('name') as string,
    description: formData.get('description') as string || undefined,
    isPrivate: formData.get('isPrivate') === 'true',
    allowedRoles: JSON.parse(formData.get('allowedRoles') as string || '["ADMIN", "COACH", "AMBASSADOR"]'),
  }

  const validated = createChannelSchema.safeParse(data)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Invalid data' }
  }

  try {
    const channel = await prisma.collaborationChannel.update({
      where: { id: channelId },
      data: validated.data,
    })

    revalidateCollaboration()
    return { success: true, channel }
  } catch (error) {
    console.error('Error updating channel:', error)
    return { error: 'Failed to update channel' }
  }
}

export async function deleteChannel(channelId: string) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  // Event plan channels are managed by the plan (private, members synced): never edited or deleted here.
  if (await isEventPlanChannel(channelId)) {
    return { error: PLAN_CHANNEL_LOCKED }
  }

  try {
    // Archive, never erase (QA 2026-12-27): hidden from everyone (every channel read filters archivedAt),
    // members and every message kept. Its unread @mentions and message bells are marked read.
    const archived = await prisma.collaborationChannel.updateMany({
      where: { id: channelId, archivedAt: null },
      data: { archivedAt: new Date(), archivedById: session.user.id },
    })
    if (archived.count === 1) {
      await prisma.postMention.updateMany({ where: { isRead: false, OR: [{ post: { channelId } }, { reply: { post: { channelId } } }] }, data: { isRead: true } })
      await prisma.adminNotification.updateMany({ where: { type: 'MESSAGE', entityId: channelId, isRead: false }, data: { isRead: true, readAt: new Date() } })
      await prisma.auditLog.create({ data: { userId: session.user.id, action: 'CHANNEL_ARCHIVED', entityType: 'CollaborationChannel', entityId: channelId, details: '{}' } })
    }

    revalidateCollaboration()
    return { success: true }
  } catch (error) {
    console.error('Error deleting channel:', error)
    return { error: 'Failed to delete channel' }
  }
}

// ============ POSTS ============

export async function createPost(formData: FormData) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }
  // A paused coach can't post or message here (Release 3). Support messages to the team still work.

  const data = {
    channelId: formData.get('channelId') as string,
    content: formData.get('content') as string,
  }

  const validated = createPostSchema.safeParse(data)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Invalid data' }
  }

  try {
    // Verify channel access
    const channel = await prisma.collaborationChannel.findUnique({
      where: { id: validated.data.channelId, archivedAt: null },
    })

    if (!channel) {
      return { error: 'Channel not found' }
    }

    if (!(await canUseChannel(session.user, channel))) {
      return { error: 'Access denied' }
    }
    // Safeguarding: no new messages in a private conversation that breaks the under-18 rule.
    if (channel.type === 'DIRECT_MESSAGE' && !(await directThreadOpen(channel.id))) {
      return { error: MINOR_DM_OFF }
    }

    const post = await prisma.channelPost.create({
      data: {
        channelId: validated.data.channelId,
        authorId: session.user.id,
        content: validated.data.content,
      },
    })
    // Release C: "Talk to your coach" ticks once both have typed in their conversation.
    if (channel.type === 'DIRECT_MESSAGE') await afterDirectMessage(validated.data.channelId)

    revalidateCollaboration()
    return { success: true, post }
  } catch (error) {
    console.error('Error creating post:', error)
    return { error: 'Failed to create post' }
  }
}

export async function createReply(formData: FormData) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }
  // A paused coach can't post or message here (Release 3). Support messages to the team still work.

  const data = {
    postId: formData.get('postId') as string,
    content: formData.get('content') as string,
  }

  const validated = createReplySchema.safeParse(data)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Invalid data' }
  }

  try {
    // Only someone who can use the post's channel may reply to it.
    const post = await prisma.channelPost.findUnique({
      where: { id: validated.data.postId },
      select: { deletedAt: true, channel: { select: { id: true, type: true, allowedRoles: true, archivedAt: true } } },
    })
    if (!post || post.channel.archivedAt) {
      return { error: 'Post not found' }
    }
    if (post.deletedAt) {
      return { error: DELETED_MESSAGE }
    }
    const allowed = post.channel.type === 'CHANNEL'
      ? await canUseChannel(session.user, post.channel)
      : !!(await prisma.channelMember.findUnique({
          where: { channelId_userId: { channelId: post.channel.id, userId: session.user.id } },
          select: { id: true },
        }))
    if (!allowed) {
      return { error: 'Access denied' }
    }
    if (post.channel.type === 'DIRECT_MESSAGE' && !(await directThreadOpen(post.channel.id))) {
      return { error: MINOR_DM_OFF }
    }

    const reply = await prisma.channelPostReply.create({
      data: {
        postId: validated.data.postId,
        authorId: session.user.id,
        content: validated.data.content,
      },
    })
    if (post.channel.type === 'DIRECT_MESSAGE') await afterDirectMessage(post.channel.id) // Release C

    revalidateCollaboration()
    return { success: true, reply }
  } catch (error) {
    console.error('Error creating reply:', error)
    return { error: 'Failed to create reply' }
  }
}

export async function togglePinPost(postId: string) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  try {
    const post = await prisma.channelPost.findUnique({
      where: { id: postId },
    })

    if (!post) {
      return { error: 'Post not found' }
    }
    if (post.deletedAt) {
      return { error: DELETED_MESSAGE }
    }

    const updated = await prisma.channelPost.update({
      where: { id: postId },
      data: { isPinned: !post.isPinned },
    })

    revalidateCollaboration()
    return { success: true, isPinned: updated.isPinned }
  } catch (error) {
    console.error('Error toggling pin:', error)
    return { error: 'Failed to toggle pin' }
  }
}

export async function deletePost(postId: string) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }
  // Viewing as someone is read-only.
  if (session.user.isImpersonating) {
    return { error: 'Not available while viewing as another user' }
  }

  try {
    const post = await prisma.channelPost.findUnique({
      where: { id: postId },
    })

    if (!post) {
      return { error: 'Post not found' }
    }
    if (await channelArchived(post.channelId)) return { error: ARCHIVED_CHANNEL }

    // Only admin or author can delete
    if (session.user.role !== 'ADMIN' && post.authorId !== session.user.id) {
      return { error: 'Unauthorized' }
    }

    // Hide, never erase (QA 2026-12-27): the text, replies, files and history stay for admins (deleted-posts.ts).
    if (post.deletedAt) return { success: true }
    const now = new Date()
    const hidden = await prisma.channelPost.updateMany({
      where: { id: postId, deletedAt: null },
      data: { deletedAt: now, deletedById: session.user.id, isPinned: false },
    })
    if (hidden.count === 1) {
      // Its @mentions stop counting as unread, and the message bell no longer shows its text.
      await prisma.postMention.updateMany({ where: { postId, isRead: false }, data: { isRead: true } })
      await replaceMessagePreview(post.channelId, post.content, DELETED_MESSAGE)
      await prisma.auditLog.create({
        data: { userId: session.user.id, action: 'CHANNEL_POST_DELETED', entityType: 'ChannelPost', entityId: postId, details: JSON.stringify({ channelId: post.channelId, authorId: post.authorId }) },
      })
    }

    revalidateCollaboration()
    return { success: true }
  } catch (error) {
    console.error('Error deleting post:', error)
    return { error: 'Failed to delete post' }
  }
}

// ============ SHARED DOCUMENTS ============

export async function getSharedDocuments() {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  // `isPublic` on a document means "public to staff", not "public to anyone
  // with a login". Roles outside the staff set (associates, PARENT, SUB_ADMIN)
  // get nothing.
  if (!STAFF_ROLES.includes(session.user.role)) {
    return { documents: [] }
  }

  try {
    const documents = await prisma.sharedDocument.findMany({
      where: session.user.role === 'ADMIN'
        ? {}
        : {
            OR: [
              { isPublic: true },
              { allowedRoles: { has: session.user.role } },
            ],
            // An event plan's files (category "plan:<planId>") live on that plan's Files tab, for the
            // people on the plan only (src/lib/actions/event-plan-files.ts). Never in the general list.
            AND: [{ OR: [{ category: null }, { NOT: { category: { startsWith: 'plan:' } } }] }],
          },
      orderBy: { createdAt: 'desc' },
    })

    return {
      documents: documents.map(d => ({
        ...d,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      }))
    }
  } catch (error) {
    console.error('Error fetching documents:', error)
    return { error: 'Failed to fetch documents' }
  }
}

export async function createSharedDocument(formData: FormData) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session || (session.user.role !== 'ADMIN' && session.user.role !== 'COACH')) {
    return { error: 'Unauthorized' }
  }
  // A paused coach can't post or message here (Release 3). Support messages to the team still work.

  const title = formData.get('title') as string
  const description = formData.get('description') as string
  const fileName = formData.get('fileName') as string
  const fileUrl = formData.get('fileUrl') as string
  const fileSize = parseInt(formData.get('fileSize') as string) || null
  const mimeType = formData.get('mimeType') as string
  const isPublic = formData.get('isPublic') === 'true'
  const allowedRoles = JSON.parse(formData.get('allowedRoles') as string || '["ADMIN", "COACH", "AMBASSADOR"]')
  const category = formData.get('category') as string

  if (!title || !fileName || !fileUrl) {
    return { error: 'Title, file name, and URL are required' }
  }

  try {
    const document = await prisma.sharedDocument.create({
      data: {
        uploaderId: session.user.id,
        title,
        description,
        fileName,
        fileUrl,
        fileSize,
        mimeType,
        isPublic,
        allowedRoles,
        category,
      },
    })

    revalidateCollaboration()
    return { success: true, document }
  } catch (error) {
    console.error('Error creating document:', error)
    return { error: 'Failed to create document' }
  }
}

export async function deleteSharedDocument(documentId: string) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  try {
    await prisma.sharedDocument.delete({
      where: { id: documentId },
    })

    revalidateCollaboration()
    return { success: true }
  } catch (error) {
    console.error('Error deleting document:', error)
    return { error: 'Failed to delete document' }
  }
}

// ============ CHANNEL MEMBERS ============

export async function joinChannel(channelId: string) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    const channel = await prisma.collaborationChannel.findUnique({
      where: { id: channelId, archivedAt: null },
    })

    if (!channel) {
      return { error: 'Channel not found' }
    }

    // Event plan channels (plan + team): the plan's teams decide who is in them.
    if (await isEventPlanChannel(channelId)) {
      return { error: PLAN_CHANNEL_LOCKED }
    }

    // Parents can't join channels themselves; they are added to their child's groups. Nobody joins a private conversation.
    if (channel.type !== 'CHANNEL' || session.user.role === 'PARENT' || !(await canUseChannel(session.user, channel))) {
      return { error: 'Access denied' }
    }

    await prisma.channelMember.upsert({
      where: {
        channelId_userId: {
          channelId,
          userId: session.user.id,
        }
      },
      update: {},
      create: {
        channelId,
        userId: session.user.id,
      },
    })

    revalidateCollaboration()
    return { success: true }
  } catch (error) {
    console.error('Error joining channel:', error)
    return { error: 'Failed to join channel' }
  }
}

export async function leaveChannel(channelId: string) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    // Event plan channels (plan + team): the plan's teams decide who is in them.
    if (await isEventPlanChannel(channelId)) {
      return { error: PLAN_CHANNEL_LOCKED }
    }

    // A parent can't step out of a private conversation that their under-18 child is in with an adult.
    const channel = await prisma.collaborationChannel.findUnique({
      where: { id: channelId },
      select: { type: true, members: { select: { userId: true } } },
    })
    // Nobody leaves a direct message (QA 2026-12-27): the thread must stay findable by viewing as either person.
    if (channel?.type === 'DIRECT_MESSAGE') {
      return { error: "You can't leave a direct message." }
    }
    if (channel && channel.type !== 'CHANNEL') {
      const remaining = channel.members.map(m => m.userId).filter(id => id !== session.user.id)
      const check = await checkGuardians(remaining)
      if (!check.ok || check.parentIds.length > 0) {
        return { error: 'You need to stay in this conversation because your child is in it with an adult.' }
      }
    }

    await prisma.channelMember.delete({
      where: {
        channelId_userId: {
          channelId,
          userId: session.user.id,
        }
      },
    })

    revalidateCollaboration()
    return { success: true }
  } catch (error) {
    console.error('Error leaving channel:', error)
    return { error: 'Failed to leave channel' }
  }
}

// ============ DIRECT MESSAGES ============

export async function getDirectMessages() {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    // Get all DM conversations where user is a member
    const dms = await prisma.collaborationChannel.findMany({
      where: {
        type: 'DIRECT_MESSAGE',
        archivedAt: null,
        members: {
          some: { userId: session.user.id }
        }
      },
      include: {
        members: {
          include: {
            // We need to get user info - but ChannelMember doesn't have direct user relation
            // So we'll fetch separately
          }
        },
        posts: {
          orderBy: { createdAt: 'desc' },
          take: 1, // Get last message for preview
        },
        _count: {
          select: { posts: true }
        }
      },
      orderBy: { updatedAt: 'desc' },
    })

    // Get user info for each DM's members
    const memberUserIds = dms.flatMap(dm => dm.members.map(m => m.userId))
    const users = await prisma.user.findMany({
      where: { id: { in: memberUserIds } },
      select: {
        id: true,
        email: true,
        role: true,
        coachProfile: { select: { firstName: true, lastName: true } },
        ambassadorProfile: { select: { firstName: true, lastName: true } },
        associateProfile: { select: { firstName: true, lastName: true } },
        discoveryHost: { select: { displayName: true } },
      }
    })

    const userMap = new Map(users.map(u => [u.id, u]))
    // A parent or an under-18 ambassador never sees another person's email (display-name.ts).
    const viewer = await emailViewer(session.user.id, session.user.role)
    // An under-18's email goes only to admins and their current coach.
    const minorEmails = await minorEmailSubjects(users.map((u) => u.id))

    return {
      directMessages: dms.map(dm => {
        // Get other participants (exclude current user)
        const otherMembers = dm.members
          .filter(m => m.userId !== session.user.id)
          .map(m => {
            const user = userMap.get(m.userId)
            if (!user) return null
            return {
              userId: m.userId,
              name: dmDisplayName(user, viewer),
              email: dmEmail(user, viewer, false, minorEmails),
              role: user.role,
            }
          })
          .filter(Boolean)

        return {
          id: dm.id,
          participants: otherMembers,
          lastMessage: dm.posts[0] ? {
            content: dm.posts[0].deletedAt ? DELETED_MESSAGE : dm.posts[0].content,
            createdAt: dm.posts[0].createdAt.toISOString(),
            authorId: dm.posts[0].authorId,
          } : null,
          messageCount: dm._count.posts,
          createdAt: dm.createdAt.toISOString(),
          updatedAt: dm.updatedAt.toISOString(),
        }
      })
    }
  } catch (error) {
    console.error('Error fetching direct messages:', error)
    return { error: 'Failed to fetch direct messages' }
  }
}

export async function getOrCreateDirectMessage(otherUserId: string) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }
  // A paused coach can't post or message here (Release 3). Support messages to the team still work.

  if (otherUserId === session.user.id) {
    return { error: 'Cannot create DM with yourself' }
  }

  try {
    // Safeguarding: a parent may start a conversation only with their own child's coach or the admin team.
    if (session.user.role === 'PARENT') {
      const [children, target] = await Promise.all([
        parentChildLinks(session.user.id),
        prisma.user.findUnique({ where: { id: otherUserId }, select: { id: true, role: true, status: true } }),
      ])
      if (!target || !parentMayMessage(session.user.id, children, target)) {
        return { error: PARENT_MESSAGE_REFUSED }
      }
    }

    // An adult never messages an under-18 ambassador alone: their parent joins the conversation.
    const guardians = await checkGuardians([session.user.id, otherUserId])
    if (!guardians.ok) {
      return { error: guardians.error }
    }
    const memberIds = guardians.memberIds

    // Safeguarding: an under-18 ambassador talks privately only with their current coach and active admins
    // (plus the parent added above). Read from the database on every request, so a coach change applies at once.
    if (!(await minorThreadAllowed(memberIds))) {
      return { error: MINOR_DM_REFUSED }
    }

    // Check if a DM already exists with exactly these people
    const existingDM = await prisma.collaborationChannel.findFirst({
      where: {
        type: 'DIRECT_MESSAGE',
        archivedAt: null,
        AND: memberIds.map(userId => ({ members: { some: { userId } } })),
        members: {
          every: {
            userId: { in: memberIds }
          }
        }
      },
      include: {
        members: true,
        _count: { select: { members: true } }
      }
    })

    if (existingDM && existingDM._count.members === memberIds.length) {
      return { channelId: existingDM.id, isNew: false }
    }

    // Create new DM
    const dm = await prisma.collaborationChannel.create({
      data: {
        type: 'DIRECT_MESSAGE',
        name: null,
        isPrivate: true,
        createdById: session.user.id,
        allowedRoles: [],
        members: {
          create: memberIds.map(userId => ({ userId }))
        }
      },
    })

    revalidateCollaboration()
    return { channelId: dm.id, isNew: true }
  } catch (error) {
    console.error('Error creating direct message:', error)
    return { error: 'Failed to create direct message' }
  }
}

export async function sendDirectMessage(channelId: string, content: string) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }
  // A paused coach can't post or message here (Release 3). Support messages to the team still work.

  if (!content.trim()) {
    return { error: 'Message cannot be empty' }
  }

  try {
    // Verify user is a member of this DM
    const dm = await prisma.collaborationChannel.findFirst({
      where: {
        id: channelId,
        type: 'DIRECT_MESSAGE',
        archivedAt: null,
        members: { some: { userId: session.user.id } }
      }
    })

    if (!dm) {
      return { error: 'Conversation not found or access denied' }
    }
    // Safeguarding: an old conversation that breaks the under-18 rule keeps its history but takes no new messages.
    if (!(await directThreadOpen(channelId))) {
      return { error: MINOR_DM_OFF }
    }

    // Create message (using post model)
    const message = await prisma.channelPost.create({
      data: {
        channelId,
        authorId: session.user.id,
        content: content.trim(),
      }
    })

    // Update DM timestamp
    await prisma.collaborationChannel.update({
      where: { id: channelId },
      data: { updatedAt: new Date() }
    })

    // Tell the other people in the conversation (bell, phone, and email after a quiet hour).
    await notifyDirectMessage(channelId, session.user.id, message.content)
    await afterDirectMessage(channelId) // Release C: "Talk to your coach"

    revalidateCollaboration()
    return {
      success: true,
      message: {
        id: message.id,
        content: message.content,
        authorId: message.authorId,
        createdAt: message.createdAt.toISOString(),
      }
    }
  } catch (error) {
    console.error('Error sending direct message:', error)
    return { error: 'Failed to send message' }
  }
}

export async function getDirectMessageHistory(channelId: string) {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    // Verify access
    const dm = await prisma.collaborationChannel.findFirst({
      where: {
        id: channelId,
        type: 'DIRECT_MESSAGE',
        archivedAt: null,
        members: { some: { userId: session.user.id } }
      },
      include: {
        members: true,
        // The newest 100, flipped below so the conversation reads top to bottom. Taking the first 100 in date
        // order (as this used to) froze long conversations: new messages, even your own, never appeared.
        posts: {
          orderBy: { createdAt: 'desc' },
          take: 100,
        }
      }
    })

    if (!dm) {
      return { error: 'Conversation not found or access denied' }
    }

    // Opening the conversation clears its bell notice (not when an admin is only viewing as them).
    if (!session.user.isImpersonating) await markDirectMessageNoticesRead(channelId, session.user.id)

    // Get user info for participants
    const memberUserIds = dm.members.map(m => m.userId)
    const users = await prisma.user.findMany({
      where: { id: { in: memberUserIds } },
      select: {
        id: true,
        email: true,
        role: true,
        coachProfile: { select: { firstName: true, lastName: true } },
        ambassadorProfile: { select: { firstName: true, lastName: true } },
        associateProfile: { select: { firstName: true, lastName: true } },
        discoveryHost: { select: { displayName: true } },
      }
    })

    const userMap = new Map(users.map(u => [u.id, u]))
    // A parent or an under-18 ambassador never sees another person's email (display-name.ts).
    const viewer = await emailViewer(session.user.id, session.user.role)

    const minorEmails = await minorEmailSubjects(memberUserIds)

    const getUserName = (userId: string) => {
      const user = userMap.get(userId)
      if (!user) return 'Unknown'
      return dmDisplayName(user, viewer)
    }

    const canSend = await minorThreadAllowed(dm.members.map((m) => m.userId))

    return {
      conversation: {
        id: dm.id,
        canSend,
        participants: dm.members.map(m => ({
          userId: m.userId,
          name: getUserName(m.userId),
          email: dmEmail({ id: m.userId, email: userMap.get(m.userId)?.email || '' }, viewer, m.userId === session.user.id, minorEmails),
          role: userMap.get(m.userId)?.role || '',
          isCurrentUser: m.userId === session.user.id,
        })),
        messages: [...dm.posts].reverse().map(p => ({
          id: p.id,
          content: p.deletedAt ? DELETED_MESSAGE : p.content,
          deleted: !!p.deletedAt,
          edited: !p.deletedAt && p.isEdited,
          authorId: p.authorId,
          authorName: getUserName(p.authorId),
          isCurrentUser: p.authorId === session.user.id,
          createdAt: p.createdAt.toISOString(),
        }))
      }
    }
  } catch (error) {
    console.error('Error fetching DM history:', error)
    return { error: 'Failed to fetch messages' }
  }
}

export async function getUsersForDM() {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    // Get users based on role
    // Admin can message anyone
    // Coach can message admins and their ambassadors
    // Ambassador can message their coach and admins

    let whereClause: Record<string, unknown> = {}

    if (session.user.role === 'ADMIN') {
      // Admin can message coaches and ambassadors
      whereClause = {
        role: { in: ['COACH', 'AMBASSADOR', 'ADMIN'] },
        id: { not: session.user.id }
      }
    } else if (session.user.role === 'COACH') {
      // Coach can message admins and ambassadors assigned to them
      const coach = await prisma.coachProfile.findUnique({
        where: { userId: session.user.id },
        include: { ambassadors: { select: { userId: true } } }
      })
      const ambassadorUserIds = coach?.ambassadors.map(a => a.userId).filter(Boolean) || []

      whereClause = {
        OR: [
          { role: 'ADMIN' },
          { id: { in: ambassadorUserIds } }
        ],
        id: { not: session.user.id }
      }
    } else if (session.user.role === 'AMBASSADOR') {
      // Ambassador can message their coach and admins
      const ambassador = await prisma.ambassador.findUnique({
        where: { userId: session.user.id },
        include: { coach: { select: { userId: true } } }
      })
      // An under-18 ambassador sees only their current coach and active admins.
      const minor = (await minorLinks([session.user.id])).length > 0

      whereClause = {
        OR: [
          ...(minor
            ? [{ role: 'ADMIN', status: 'ACTIVE' }, { extraRoles: { has: 'ADMIN' }, status: 'ACTIVE' }]
            : [{ role: 'ADMIN' }]),
          ...(ambassador?.coach?.userId ? [{ id: ambassador.coach.userId }] : [])
        ],
        id: { not: session.user.id }
      }
    } else if (session.user.role === 'PARENT') {
      // Parents: only their own child's coach and the admin team (same rule as getOrCreateDirectMessage).
      return { users: await parentContacts(session.user.id) }
    } else {
      // Any other role (SUB_ADMIN, associate roles) has no DM directory.
      // Without this branch whereClause stays {} and findMany returns every user.
      return { users: [] }
    }

    const users = await prisma.user.findMany({
      where: whereClause,
      select: {
        id: true,
        email: true,
        role: true,
        coachProfile: { select: { firstName: true, lastName: true } },
        ambassadorProfile: { select: { firstName: true, lastName: true } },
        associateProfile: { select: { firstName: true, lastName: true } },
        discoveryHost: { select: { displayName: true } },
      },
      orderBy: { email: 'asc' }
    })
    // A parent or an under-18 ambassador never sees another person's email; other non-admins see a
    // nameless admin as "Admin team" (display-name.ts).
    const viewer = await emailViewer(session.user.id, session.user.role)

    // Safeguarding: nobody's list shows an under-18 ambassador unless they are that minor's coach or an active admin.
    const minors = await minorLinks(users.map((u) => u.id))
    const viewerIsAdmin = minors.length > 0 && (await activeAdminIds([session.user.id])).has(session.user.id)
    const hidden = new Set(
      minors.filter((m) => !viewerIsAdmin && m.coachUserId !== session.user.id).map((m) => m.userId)
    )
    const minorEmails = new Map(minors.map((m) => [m.userId, m.coachUserId]))

    return {
      users: users.filter((u) => !hidden.has(u.id)).map(u => ({
        id: u.id,
        email: dmEmail(u, viewer, false, minorEmails),
        role: u.role,
        name: dmDisplayName(u, viewer),
      }))
    }
  } catch (error) {
    console.error('Error fetching users for DM:', error)
    return { error: 'Failed to fetch users' }
  }
}

// ============ DOCUMENT UPLOAD ============

export async function uploadDocument(formData: FormData) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session || (session.user.role !== 'ADMIN' && session.user.role !== 'COACH')) {
    return { error: 'Unauthorized' }
  }
  // A paused coach can't post or message here (Release 3). Support messages to the team still work.

  const title = formData.get('title') as string
  const description = formData.get('description') as string
  const fileName = formData.get('fileName') as string
  const fileUrl = formData.get('fileUrl') as string
  const category = formData.get('category') as string
  const isPublic = formData.get('isPublic') === 'true'
  const allowedRoles = JSON.parse(formData.get('allowedRoles') as string || '["ADMIN", "COACH", "AMBASSADOR"]')

  if (!title || !fileName || !fileUrl) {
    return { error: 'Title, file name, and URL are required' }
  }

  try {
    const document = await prisma.sharedDocument.create({
      data: {
        uploaderId: session.user.id,
        title,
        description: description || null,
        fileName,
        fileUrl,
        category: category || null,
        isPublic,
        allowedRoles,
      },
    })

    revalidateCollaboration()
    return {
      success: true,
      document: {
        ...document,
        createdAt: document.createdAt.toISOString(),
        updatedAt: document.updatedAt.toISOString(),
      }
    }
  } catch (error) {
    console.error('Error uploading document:', error)
    return { error: 'Failed to upload document' }
  }
}

// ============ REACTIONS ============

const SUPPORTED_EMOJIS = ['+1', '-1', 'heart', 'smile', 'laugh', 'thinking', 'clap', 'fire', 'eyes', 'check', 'x', 'question', 'celebration']

export async function addReaction(postId: string | null, replyId: string | null, emoji: string) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  if (!postId && !replyId) {
    return { error: 'Post ID or Reply ID is required' }
  }

  if (!SUPPORTED_EMOJIS.includes(emoji)) {
    return { error: 'Invalid emoji' }
  }

  try {
    // Only someone who can use the post's channel may react to it.
    const channelId = await channelOfPostOrReply(postId, replyId, { liveOnly: true })
    if (!channelId) return { error: 'Post not found' }
    if (!(await canUseChannelById(session.user, channelId))) return { error: 'Access denied' }

    const reaction = await prisma.postReaction.create({
      data: {
        postId,
        replyId,
        userId: session.user.id,
        emoji,
      },
    })

    revalidateCollaboration()
    return { success: true, reaction }
  } catch (error: any) {
    // Handle unique constraint violation (user already reacted with this emoji)
    if (error?.code === 'P2002') {
      return { error: 'You already reacted with this emoji' }
    }
    console.error('Error adding reaction:', error)
    return { error: 'Failed to add reaction' }
  }
}

export async function removeReaction(reactionId: string) {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    const reaction = await prisma.postReaction.findUnique({
      where: { id: reactionId },
    })

    if (!reaction) {
      return { error: 'Reaction not found' }
    }

    // Only the user who created the reaction can remove it
    if (reaction.userId !== session.user.id && session.user.role !== 'ADMIN') {
      return { error: 'Unauthorized' }
    }
    const reactionChannelId = await channelOfPostOrReply(reaction.postId, reaction.replyId)
    if (!reactionChannelId || !(await canUseChannelById(session.user, reactionChannelId))) {
      return { error: 'Access denied' }
    }

    await prisma.postReaction.delete({
      where: { id: reactionId },
    })

    revalidateCollaboration()
    return { success: true }
  } catch (error) {
    console.error('Error removing reaction:', error)
    return { error: 'Failed to remove reaction' }
  }
}

export async function getPostReactions(postId: string) {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    const channelId = await channelOfPostOrReply(postId, null)
    if (!channelId || !(await canUseChannelById(session.user, channelId))) {
      return { error: 'Post not found' }
    }
    const reactions = await prisma.postReaction.findMany({
      where: { postId },
    })

    // Group by emoji and count
    const grouped = reactions.reduce((acc, r) => {
      if (!acc[r.emoji]) {
        acc[r.emoji] = { count: 0, userIds: [], hasUserReacted: false }
      }
      acc[r.emoji].count++
      acc[r.emoji].userIds.push(r.userId)
      if (r.userId === session.user.id) {
        acc[r.emoji].hasUserReacted = true
      }
      return acc
    }, {} as Record<string, { count: number; userIds: string[]; hasUserReacted: boolean }>)

    return { reactions: grouped }
  } catch (error) {
    console.error('Error fetching reactions:', error)
    return { error: 'Failed to fetch reactions' }
  }
}

// ============ MENTIONS ============

// Parse @mentions from content: @[Name](user:userId)
// Note: This is a helper function, not exported as a server action
function parseMentions(content: string): string[] {
  const mentionRegex = /@\[([^\]]+)\]\(user:([^)]+)\)/g
  const mentions: string[] = []
  let match

  while ((match = mentionRegex.exec(content)) !== null) {
    mentions.push(match[2]) // userId
  }

  return mentions
}

export async function getMentionableUsers(channelId: string) {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    const channel = await prisma.collaborationChannel.findUnique({
      where: { id: channelId, archivedAt: null },
      include: {
        members: true,
      }
    })

    if (!channel) {
      return { error: 'Channel not found' }
    }

    // Only someone who can actually see the channel may enumerate its members.
    // Without this, possession of a channel id returned every member's email
    // and role to any logged-in account.
    const isMember = channel.members.some(m => m.userId === session.user.id)
    // Private conversations and parents: members only.
    const roleAllowed =
      channel.type === 'CHANNEL' &&
      session.user.role !== 'PARENT' &&
      channel.allowedRoles.includes(session.user.role)
    if (session.user.role !== 'ADMIN' && !isMember && !roleAllowed) {
      return { error: 'Channel not found' }
    }

    // Get all members of the channel
    const memberIds = channel.members.map(m => m.userId)

    const users = await prisma.user.findMany({
      where: { id: { in: memberIds } },
      select: {
        id: true,
        email: true,
        role: true,
        coachProfile: { select: { firstName: true, lastName: true } },
        ambassadorProfile: { select: { firstName: true, lastName: true } },
        associateProfile: { select: { firstName: true, lastName: true } },
        discoveryHost: { select: { displayName: true } },
      }
    })
    // A parent or an under-18 ambassador never sees another person's email (display-name.ts).
    const viewer = await emailViewer(session.user.id, session.user.role)
    // Safeguarding: an under-18's email goes only to admins and their current coach, never to the other
    // adults in a shared (e.g. event plan team) channel.
    const minorEmails = await minorEmailSubjects(users.map((u) => u.id))
    // Emails in this list go only to admins, to a weekly group's own coach (in that group's chat) and to a coach
    // for their own ambassadors; everyone else sees names only (QA 2026-12-27: a group's second adult and other
    // adults must not collect parents' or ambassadors' addresses).
    const viewerIsAdmin = session.user.role === 'ADMIN'
    const group = viewerIsAdmin ? null : await prisma.ambassadorGroup.findFirst({ where: { channelId }, select: { coach: { select: { userId: true } } } })
    const viewerIsGroupCoach = !!group && group.coach.userId === session.user.id
    const coachOf = new Map<string, string | null>()
    if (!viewerIsAdmin && !viewerIsGroupCoach && session.user.role === 'COACH') {
      const ambs = await prisma.ambassador.findMany({ where: { userId: { in: memberIds } }, select: { userId: true, coach: { select: { userId: true } } } })
      for (const a of ambs) if (a.userId) coachOf.set(a.userId, a.coach?.userId ?? null)
    }
    const mayGetEmail = (id: string) => viewerIsAdmin || viewerIsGroupCoach || coachOf.get(id) === session.user.id
    // A parent with no profile name shows by the name on their child's record, else "<child>'s parent", never an email.
    const parentIds = users.filter((u) => u.role === 'PARENT').map((u) => u.id)
    const parentName = new Map<string, string>()
    if (parentIds.length) {
      const kids = await prisma.ambassador.findMany({
        where: { parentUserId: { in: parentIds } },
        select: { parentUserId: true, userId: true, firstName: true, parentFirstName: true, parentLastName: true },
        orderBy: { firstName: 'asc' },
      })
      for (const k of kids.sort((x, y) => Number(memberIds.includes(y.userId ?? '')) - Number(memberIds.includes(x.userId ?? '')))) {
        if (!k.parentUserId || parentName.has(k.parentUserId)) continue
        const own = `${k.parentFirstName ?? ''} ${k.parentLastName ?? ''}`.trim()
        parentName.set(k.parentUserId, own || `${k.firstName}'s parent`)
      }
    }

    return {
      users: users.map(u => ({
        id: u.id,
        email: u.id === session.user.id || mayGetEmail(u.id) ? dmEmail(u, viewer, u.id === session.user.id, minorEmails) : '',
        role: u.role,
        name: u.role === 'PARENT' && parentName.has(u.id) ? parentName.get(u.id)! : u.role === 'PARENT' ? dmDisplayName({ ...u, email: '' }, viewer) || 'A parent' : dmDisplayName(u, viewer),
      }))
    }
  } catch (error) {
    console.error('Error fetching mentionable users:', error)
    return { error: 'Failed to fetch users' }
  }
}

export async function getUserMentions() {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    const mentions = await prisma.postMention.findMany({
      where: { mentionedUserId: session.user.id },
      include: {
        post: {
          include: {
            channel: true,
          }
        },
        reply: {
          include: {
            post: {
              include: {
                channel: true,
              }
            }
          }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    })

    return {
      mentions: mentions.map(m => ({
        id: m.id,
        isRead: m.isRead,
        createdAt: m.createdAt.toISOString(),
        postId: m.postId,
        replyId: m.replyId,
        channelId: m.post?.channelId || m.reply?.post?.channelId,
        channelName: m.post?.channel?.name || m.reply?.post?.channel?.name,
      }))
    }
  } catch (error) {
    console.error('Error fetching user mentions:', error)
    return { error: 'Failed to fetch mentions' }
  }
}

export async function markMentionAsRead(mentionId: string) {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    const mention = await prisma.postMention.findUnique({
      where: { id: mentionId },
    })

    if (!mention || mention.mentionedUserId !== session.user.id) {
      return { error: 'Mention not found' }
    }

    await prisma.postMention.update({
      where: { id: mentionId },
      data: { isRead: true },
    })

    return { success: true }
  } catch (error) {
    console.error('Error marking mention as read:', error)
    return { error: 'Failed to mark mention as read' }
  }
}

// ============ ATTACHMENTS ============

export async function attachDocumentToPost(postId: string | null, replyId: string | null, documentId: string) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }
  // A paused coach can't post or message here (Release 3). Support messages to the team still work.

  if (!postId && !replyId) {
    return { error: 'Post ID or Reply ID is required' }
  }

  try {
    // Only the author of the post or reply (or an admin) attaches to it, and only while they can use its channel.
    const channelId = await channelOfPostOrReply(postId, replyId, { liveOnly: true })
    if (!channelId) return { error: 'Post not found' }
    const target = replyId
      ? await prisma.channelPostReply.findUnique({ where: { id: replyId }, select: { authorId: true } })
      : await prisma.channelPost.findUnique({ where: { id: postId as string }, select: { authorId: true } })
    if (!target || (target.authorId !== session.user.id && session.user.role !== 'ADMIN')) {
      return { error: 'Unauthorized' }
    }
    if (!(await canUseChannelById(session.user, channelId))) return { error: 'Access denied' }

    // Verify document exists and user has access
    const document = await prisma.sharedDocument.findUnique({
      where: { id: documentId },
    })

    if (!document) {
      return { error: 'Document not found' }
    }

    if (!document.isPublic && !document.allowedRoles.includes(session.user.role) && session.user.role !== 'ADMIN') {
      return { error: 'Access denied to document' }
    }

    const attachment = await prisma.postAttachment.create({
      data: {
        postId,
        replyId,
        documentId,
      },
    })

    revalidateCollaboration()
    return { success: true, attachment }
  } catch (error) {
    console.error('Error attaching document:', error)
    return { error: 'Failed to attach document' }
  }
}

export async function removeAttachment(attachmentId: string) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }
  if (session.user.isImpersonating) {
    return { error: 'Not available while viewing as another user' }
  }

  try {
    const attachment = await prisma.postAttachment.findUnique({
      where: { id: attachmentId },
      include: {
        post: true,
        reply: true,
      }
    })

    if (!attachment) {
      return { error: 'Attachment not found' }
    }
    const attChannel = attachment.post?.channelId ?? (attachment.reply ? (await prisma.channelPost.findUnique({ where: { id: attachment.reply.postId }, select: { channelId: true } }))?.channelId : null)
    if (attChannel && (await channelArchived(attChannel))) return { error: ARCHIVED_CHANNEL }

    // Only author or admin can remove
    const authorId = attachment.post?.authorId || attachment.reply?.authorId
    if (authorId !== session.user.id && session.user.role !== 'ADMIN') {
      return { error: 'Unauthorized' }
    }

    // Hide, never erase (QA 2026-12-27).
    await prisma.postAttachment.updateMany({
      where: { id: attachmentId, deletedAt: null },
      data: { deletedAt: new Date(), deletedById: session.user.id },
    })

    revalidateCollaboration()
    return { success: true }
  } catch (error) {
    console.error('Error removing attachment:', error)
    return { error: 'Failed to remove attachment' }
  }
}

// ============ MEETING LINKS ============

const meetingProviders = ['ZOOM', 'GOOGLE_MEET', 'MICROSOFT_TEAMS', 'CUSTOM'] as const

export async function addMeetingLink(
  channelId: string | null,
  postId: string | null,
  provider: string,
  url: string,
  title?: string,
  scheduledAt?: string,
  duration?: number
) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }
  // A paused coach can't post or message here (Release 3). Support messages to the team still work.

  if (!channelId && !postId) {
    return { error: 'Channel ID or Post ID is required' }
  }

  if (!url) {
    return { error: 'Meeting URL is required' }
  }

  if (!meetingProviders.includes(provider as any)) {
    return { error: 'Invalid meeting provider' }
  }

  try {
    // Only someone who can use the channel (and the post's channel) may add a link to it.
    if (channelId && !(await canUseChannelById(session.user, channelId))) {
      return { error: 'Access denied' }
    }
    if (postId) {
      const postChannelId = await channelOfPostOrReply(postId, null, { liveOnly: true })
      if (!postChannelId) return { error: 'Post not found' }
      if (channelId && postChannelId !== channelId) return { error: 'Post not found' }
      if (!(await canUseChannelById(session.user, postChannelId))) return { error: 'Access denied' }
    }
    // Safeguarding: nothing new in a private conversation that breaks the under-18 rule.
    const targetChannelId = channelId ?? (postId ? await channelOfPostOrReply(postId, null) : null)
    if (targetChannelId && !(await directThreadOpen(targetChannelId))) {
      return { error: MINOR_DM_OFF }
    }

    const meetingLink = await prisma.meetingLink.create({
      data: {
        channelId,
        postId,
        provider: provider as any,
        url,
        title,
        scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
        duration,
        createdById: session.user.id,
      },
    })

    revalidateCollaboration()
    return {
      success: true,
      meetingLink: {
        ...meetingLink,
        createdAt: meetingLink.createdAt.toISOString(),
        scheduledAt: meetingLink.scheduledAt?.toISOString() || null,
      }
    }
  } catch (error) {
    console.error('Error adding meeting link:', error)
    return { error: 'Failed to add meeting link' }
  }
}

export async function removeMeetingLink(linkId: string) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    const link = await prisma.meetingLink.findUnique({
      where: { id: linkId },
    })

    if (!link) {
      return { error: 'Meeting link not found' }
    }

    // Only creator or admin can remove
    if (link.createdById !== session.user.id && session.user.role !== 'ADMIN') {
      return { error: 'Unauthorized' }
    }
    const linkChannelId = link.channelId ?? (link.postId ? await channelOfPostOrReply(link.postId, null) : null)
    if (linkChannelId && !(await canUseChannelById(session.user, linkChannelId))) {
      return { error: 'Access denied' }
    }

    await prisma.meetingLink.delete({
      where: { id: linkId },
    })

    revalidateCollaboration()
    return { success: true }
  } catch (error) {
    console.error('Error removing meeting link:', error)
    return { error: 'Failed to remove meeting link' }
  }
}

export async function getChannelMeetingLinks(channelId: string) {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    // Only someone who can use the channel may read its links.
    if (!(await canUseChannelById(session.user, channelId))) {
      return { error: 'Channel not found' }
    }
    const links = await prisma.meetingLink.findMany({
      // A link posted with a message that was later deleted goes with it.
      where: { channelId, OR: [{ postId: null }, { post: { deletedAt: null } }] },
      orderBy: { createdAt: 'desc' },
    })

    return {
      meetingLinks: links.map(l => ({
        ...l,
        createdAt: l.createdAt.toISOString(),
        scheduledAt: l.scheduledAt?.toISOString() || null,
      }))
    }
  } catch (error) {
    console.error('Error fetching meeting links:', error)
    return { error: 'Failed to fetch meeting links' }
  }
}

// ============ POST EDITING ============

export async function updatePost(postId: string, content: string) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }
  // A paused coach can't post or message here (Release 3). Support messages to the team still work.

  if (!content.trim()) {
    return { error: 'Content cannot be empty' }
  }

  try {
    const post = await prisma.channelPost.findUnique({
      where: { id: postId },
    })

    if (!post) {
      return { error: 'Post not found' }
    }
    if (post.deletedAt) {
      return { error: DELETED_MESSAGE }
    }
    if (await channelArchived(post.channelId)) return { error: ARCHIVED_CHANNEL }

    // Only author or admin can edit
    if (post.authorId !== session.user.id && session.user.role !== 'ADMIN') {
      return { error: 'Unauthorized' }
    }
    if (!(await directThreadOpen(post.channelId))) {
      return { error: MINOR_DM_OFF }
    }

    // The earlier text is kept (PostEdit, admins only). Guarded on the text we read, so two edits never lose one.
    const now = new Date()
    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.channelPost.updateMany({
        where: { id: postId, content: post.content, deletedAt: null },
        data: { content: content.trim(), isEdited: true, editedAt: now },
      })
      if (changed.count !== 1) return null
      await tx.postEdit.create({ data: { postId, previousContent: post.content, editedById: session.user.id, editedAt: now } })
      return tx.channelPost.findUniqueOrThrow({ where: { id: postId } })
    })
    if (!updated) {
      return { error: 'This message changed. Reload the page and try again.' }
    }
    await replaceMessagePreview(post.channelId, post.content, updated.content)

    revalidateCollaboration()
    return {
      success: true,
      post: {
        ...updated,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
        editedAt: updated.editedAt?.toISOString() || null,
      }
    }
  } catch (error) {
    console.error('Error updating post:', error)
    return { error: 'Failed to update post' }
  }
}

export async function updateReply(replyId: string, content: string) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }
  // A paused coach can't post or message here (Release 3). Support messages to the team still work.

  if (!content.trim()) {
    return { error: 'Content cannot be empty' }
  }

  try {
    const reply = await prisma.channelPostReply.findUnique({
      where: { id: replyId },
      include: { post: { select: { channelId: true, deletedAt: true } } },
    })

    if (!reply) {
      return { error: 'Reply not found' }
    }
    if (await channelArchived(reply.post.channelId)) return { error: ARCHIVED_CHANNEL }

    // Only author or admin can edit
    if (reply.authorId !== session.user.id && session.user.role !== 'ADMIN') {
      return { error: 'Unauthorized' }
    }
    if (!(await directThreadOpen(reply.post.channelId))) {
      return { error: MINOR_DM_OFF }
    }

    // The earlier text is kept (PostEdit, admins only), guarded like updatePost.
    const now = new Date()
    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.channelPostReply.updateMany({
        where: { id: replyId, content: reply.content },
        data: { content: content.trim(), isEdited: true, editedAt: now },
      })
      if (changed.count !== 1) return null
      await tx.postEdit.create({ data: { replyId, previousContent: reply.content, editedById: session.user.id, editedAt: now } })
      return tx.channelPostReply.findUniqueOrThrow({ where: { id: replyId } })
    })
    if (!updated) {
      return { error: 'This message changed. Reload the page and try again.' }
    }

    revalidateCollaboration()
    return {
      success: true,
      reply: {
        ...updated,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
        editedAt: updated.editedAt?.toISOString() || null,
      }
    }
  } catch (error) {
    console.error('Error updating reply:', error)
    return { error: 'Failed to update reply' }
  }
}

// ============ UNREAD TRACKING ============

export async function markChannelAsRead(channelId: string) {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    await prisma.channelMember.update({
      where: {
        channelId_userId: {
          channelId,
          userId: session.user.id,
        }
      },
      data: { lastReadAt: new Date() },
    })

    return { success: true }
  } catch (error) {
    console.error('Error marking channel as read:', error)
    return { error: 'Failed to mark channel as read' }
  }
}

export async function getUnreadCounts() {
  const session = await auth()
  if (!session) {
    return { error: 'Unauthorized' }
  }

  try {
    // Get all channels user is a member of
    const memberships = await prisma.channelMember.findMany({
      where: { userId: session.user.id, channel: { archivedAt: null } },
      include: {
        channel: {
          include: {
            _count: {
              select: { posts: true }
            },
            posts: {
              orderBy: { createdAt: 'desc' },
              take: 1,
            }
          }
        }
      }
    })

    const unreadCounts: Record<string, number> = {}

    for (const membership of memberships) {
      // Count posts created after lastReadAt
      const unreadPosts = await prisma.channelPost.count({
        where: {
          channelId: membership.channelId,
          createdAt: { gt: membership.lastReadAt },
          deletedAt: null,
        }
      })
      if (unreadPosts > 0) {
        unreadCounts[membership.channelId] = unreadPosts
      }
    }

    // Get unread mentions count
    const unreadMentions = await prisma.postMention.count({
      where: {
        mentionedUserId: session.user.id,
        isRead: false,
      }
    })

    return {
      channels: unreadCounts,
      mentions: unreadMentions,
    }
  } catch (error) {
    console.error('Error fetching unread counts:', error)
    return { error: 'Failed to fetch unread counts' }
  }
}

// ============ DELETED AND EDITED MESSAGES (ADMINS ONLY) ============

/**
 * QA 2026-12-27: what a message really says (also when deleted) and every earlier version, for admins only
 * (also while viewing as someone, which is how an admin reaches a conversation they're not in; the audit row is
 * the real admin). Every opening writes an audit row, MESSAGE_RECORD_VIEWED.
 */
export async function getMessageRecordForStaff(kind: 'post' | 'reply', id: string) {
  const session = await auth()
  // An admin, or an admin viewing as someone (read only; the session check already re-checked that admin).
  const adminId = session?.user.isImpersonating ? session.user.originalAdminId : session?.user.role === 'ADMIN' ? session.user.id : null
  if (!session || !adminId) {
    return { error: 'Unauthorized' }
  }
  if ((kind !== 'post' && kind !== 'reply') || typeof id !== 'string' || !id) return { error: 'Message not found' }
  try {
    const row = kind === 'post'
      ? await prisma.channelPost.findUnique({ where: { id }, select: { id: true, channelId: true, authorId: true, content: true, createdAt: true, deletedAt: true, deletedById: true } })
      : await prisma.channelPostReply.findUnique({ where: { id }, select: { id: true, authorId: true, content: true, createdAt: true, post: { select: { channelId: true } } } })
    if (!row) return { error: 'Message not found' }
    const edits = await prisma.postEdit.findMany({
      where: kind === 'post' ? { postId: id } : { replyId: id },
      orderBy: { editedAt: 'asc' },
      select: { previousContent: true, editedById: true, editedAt: true },
    })
    const deletedAt = 'deletedAt' in row ? row.deletedAt : null
    const deletedById = 'deletedById' in row ? row.deletedById : null
    const names = await prisma.user.findMany({
      where: { id: { in: Array.from(new Set([row.authorId, ...(deletedById ? [deletedById] : []), ...edits.map((e) => e.editedById)])) } },
      select: { id: true, email: true, role: true, coachProfile: { select: { firstName: true, lastName: true } }, ambassadorProfile: { select: { firstName: true, lastName: true } }, associateProfile: { select: { firstName: true, lastName: true } }, discoveryHost: { select: { displayName: true } } },
    })
    const nameOf = (uid: string | null) => {
      const u = names.find((n) => n.id === uid)
      return u ? profileName(u) || u.email : 'Unknown'
    }
    await prisma.auditLog.create({
      data: {
        userId: adminId, action: 'MESSAGE_RECORD_VIEWED', entityType: kind === 'post' ? 'ChannelPost' : 'ChannelPostReply', entityId: id,
        details: JSON.stringify({ deleted: !!deletedAt, versions: edits.length }),
      },
    })
    return {
      record: {
        author: nameOf(row.authorId),
        sentAt: row.createdAt.toISOString(),
        content: row.content,
        deletedAt: deletedAt?.toISOString() ?? null,
        deletedBy: deletedAt ? nameOf(deletedById) : null,
        earlier: edits.map((e) => ({ text: e.previousContent, replacedAt: e.editedAt.toISOString(), by: nameOf(e.editedById) })),
      },
    }
  } catch (error) {
    console.error('Error loading message record:', error)
    return { error: 'Failed to load the message' }
  }
}
