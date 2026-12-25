/**
 * The bell notice a learner gets when their coach (or an admin) comments on an exercise answer.
 * Pure, unit tested in comment-notice.test.ts. In-app only: no email, no text, and never the
 * answer or the comment itself.
 */
import { headingSlug } from './lesson-quiz'

/** Several comments on the same answer within this many minutes make one notice. */
export const COMMENT_NOTICE_MERGE_MINUTES = 10

export interface CommentNoticeInput {
  actorId: string
  /** How the commenter is named (their name, or "Admin team"; never an email). */
  actorName: string
  isImpersonating: boolean
  learnerId: string
  /** 'ambassador' or 'coach': whose learning pages the link opens. */
  learnerArea: 'ambassador' | 'coach'
  courseId: string
  lessonId: string
  exerciseTitle: string | null
  answerId: string
}

export interface CommentNotice {
  userId: string
  title: string
  message: string
  entityType: 'LMS_EXERCISE_COMMENT'
  entityId: string
  actionUrl: string
}

/** null = tell nobody (commenting on your own work, or an admin viewing as someone else). */
export function commentNotice(i: CommentNoticeInput): CommentNotice | null {
  if (i.isImpersonating || !i.learnerId || i.actorId === i.learnerId) return null
  const title = i.exerciseTitle?.trim()
  const anchor = title ? `#${headingSlug(title)}` : ''
  return {
    userId: i.learnerId,
    title: `${i.actorName} commented on your answer${title ? `: ${title}` : ''}`,
    message: 'Open the lesson to read it.',
    entityType: 'LMS_EXERCISE_COMMENT',
    entityId: i.answerId,
    actionUrl: `/${i.learnerArea}/learning/${i.courseId}/${i.lessonId}${anchor}`,
  }
}

/** An unread notice for the same answer from the last few minutes means: don't add another. */
export function isRecentNotice(n: { isRead: boolean; createdAt: Date } | null | undefined, now: Date): boolean {
  return !!n && !n.isRead && now.getTime() - n.createdAt.getTime() < COMMENT_NOTICE_MERGE_MINUTES * 60_000
}

/** Which learning area a learner's link opens: ambassadors' own pages, else the coach pages. */
export const learnerArea = (role: string, extraRoles: string[] = []): 'ambassador' | 'coach' =>
  role === 'AMBASSADOR' || (role !== 'COACH' && extraRoles.includes('AMBASSADOR')) ? 'ambassador' : 'coach'
