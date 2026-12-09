import { describe, it, expect } from 'vitest'
import { childCoachIds, parentMayMessage, type MessageTarget } from './parent-contacts'

const parent = 'parent-1'
const children = [{ childUserId: 'child-1', coachUserId: 'coach-1' }]
const user = (id: string, role: string, status = 'ACTIVE'): MessageTarget => ({ id, role, status })

describe('parentMayMessage', () => {
  it("allows the parent's own child's coach", () => {
    expect(parentMayMessage(parent, children, user('coach-1', 'COACH'))).toBe(true)
  })

  it('allows an active admin', () => {
    expect(parentMayMessage(parent, children, user('admin-1', 'ADMIN'))).toBe(true)
  })

  it('refuses another coach', () => {
    expect(parentMayMessage(parent, children, user('coach-2', 'COACH'))).toBe(false)
  })

  it('refuses another ambassador', () => {
    expect(parentMayMessage(parent, children, user('amb-9', 'AMBASSADOR'))).toBe(false)
  })

  it('refuses their own child', () => {
    expect(parentMayMessage(parent, children, user('child-1', 'AMBASSADOR'))).toBe(false)
  })

  it('refuses other roles, inactive logins and themselves', () => {
    expect(parentMayMessage(parent, children, user('sub-1', 'SUB_ADMIN'))).toBe(false)
    expect(parentMayMessage(parent, children, user('vol-1', 'VOLUNTEER'))).toBe(false)
    expect(parentMayMessage(parent, children, user('parent-2', 'PARENT'))).toBe(false)
    expect(parentMayMessage(parent, children, user('admin-2', 'ADMIN', 'SUSPENDED'))).toBe(false)
    expect(parentMayMessage(parent, children, user('coach-1', 'COACH', 'INACTIVE'))).toBe(false)
    expect(parentMayMessage(parent, children, user(parent, 'ADMIN'))).toBe(false)
  })

  it('allows a coach who is also an admin, and refuses any coach when the child has none', () => {
    expect(parentMayMessage(parent, [{ childUserId: 'child-1', coachUserId: 'admin-1' }], user('admin-1', 'ADMIN'))).toBe(true)
    expect(parentMayMessage(parent, [{ childUserId: 'child-1', coachUserId: null }], user('coach-1', 'COACH'))).toBe(false)
    expect(parentMayMessage(parent, [], user('coach-1', 'COACH'))).toBe(false)
  })
})

describe('childCoachIds', () => {
  it('drops blanks and duplicates', () => {
    expect(
      childCoachIds([
        { childUserId: 'a', coachUserId: 'c1' },
        { childUserId: 'b', coachUserId: 'c1' },
        { childUserId: 'c', coachUserId: null },
      ]),
    ).toEqual(['c1'])
  })
})
