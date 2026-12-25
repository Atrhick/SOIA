import { describe, expect, it } from 'vitest'
import { commentNotice, isRecentNotice, learnerArea, type CommentNoticeInput } from './comment-notice'

const base: CommentNoticeInput = {
  actorId: 'coach1',
  actorName: 'Casey Coach',
  isImpersonating: false,
  learnerId: 'amb1',
  learnerArea: 'ambassador',
  courseId: 'c1',
  lessonId: 'l1',
  exerciseTitle: 'Proof I’m becoming: week 2',
  answerId: 'a1',
}

describe('notice to a learner about a comment on their answer', () => {
  it('goes to the learner, names the commenter and the exercise, and opens the lesson at that exercise', () => {
    const n = commentNotice(base)!
    expect(n.userId).toBe('amb1')
    expect(n.title).toBe('Casey Coach commented on your answer: Proof I’m becoming: week 2')
    expect(n.actionUrl).toMatch(/^\/ambassador\/learning\/c1\/l1#h-/)
    expect(n.entityId).toBe('a1')
  })
  it('never carries the answer or the comment text', () => {
    const n = commentNotice(base)!
    expect(n.message).toBe('Open the lesson to read it.')
  })
  it('nobody is told when you comment on your own work', () => {
    expect(commentNotice({ ...base, actorId: 'amb1' })).toBeNull()
  })
  it('nobody is told while an admin is viewing as someone else', () => {
    expect(commentNotice({ ...base, actorId: 'admin1', isImpersonating: true })).toBeNull()
  })
  it('a coach learner gets a link to the coach learning pages', () => {
    expect(commentNotice({ ...base, learnerArea: 'coach' })!.actionUrl.startsWith('/coach/learning/')).toBe(true)
    expect(learnerArea('COACH', ['AMBASSADOR'])).toBe('coach')
    expect(learnerArea('AMBASSADOR')).toBe('ambassador')
    expect(learnerArea('ADMIN', ['AMBASSADOR'])).toBe('ambassador')
  })
  it('several comments within a few minutes make one notice (while it is unread)', () => {
    const now = new Date('2026-12-25T12:00:00Z')
    expect(isRecentNotice({ isRead: false, createdAt: new Date('2026-12-25T11:55:00Z') }, now)).toBe(true)
    expect(isRecentNotice({ isRead: true, createdAt: new Date('2026-12-25T11:55:00Z') }, now)).toBe(false)
    expect(isRecentNotice({ isRead: false, createdAt: new Date('2026-12-25T11:45:00Z') }, now)).toBe(false)
    expect(isRecentNotice(null, now)).toBe(false)
  })
})
