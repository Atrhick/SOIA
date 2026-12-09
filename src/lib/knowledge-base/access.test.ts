import { describe, it, expect } from 'vitest'
import { articleScope, canReadArticle, canReadCategory, categoryScope, requestedStatus } from './access'

describe('knowledge base access rules', () => {
  it('admins have no limit and may pick a status', () => {
    expect(articleScope('ADMIN')).toEqual({})
    expect(categoryScope('ADMIN')).toEqual({})
    expect(requestedStatus('ADMIN', 'DRAFT')).toBe('DRAFT')
    expect(requestedStatus('ADMIN', 'NONSENSE')).toBeUndefined()
    expect(canReadArticle('ADMIN', { status: 'DRAFT', allowedRoles: [] })).toBe(true)
  })

  it('anyone else: published, own role only; a requested status is ignored', () => {
    expect(articleScope('COACH')).toEqual({ status: 'PUBLISHED', allowedRoles: { has: 'COACH' } })
    expect(categoryScope('AMBASSADOR')).toEqual({ allowedRoles: { has: 'AMBASSADOR' } })
    expect(requestedStatus('COACH', 'DRAFT')).toBeUndefined()
    expect(canReadArticle('COACH', { status: 'PUBLISHED', allowedRoles: ['COACH'] })).toBe(true)
    expect(canReadArticle('COACH', { status: 'DRAFT', allowedRoles: ['COACH'] })).toBe(false)
    expect(canReadArticle('COACH', { status: 'ARCHIVED', allowedRoles: ['COACH'] })).toBe(false)
    expect(canReadArticle('COACH', { status: 'PUBLISHED', allowedRoles: ['ADMIN'] })).toBe(false)
    expect(canReadArticle('SUB_ADMIN', { status: 'PUBLISHED', allowedRoles: ['ADMIN'] })).toBe(false)
  })

  it('categories: admins see all, others only their role', () => {
    expect(canReadCategory('ADMIN', { allowedRoles: [] })).toBe(true)
    expect(canReadCategory('COACH', { allowedRoles: ['COACH'] })).toBe(true)
    expect(canReadCategory('AMBASSADOR', { allowedRoles: ['ADMIN', 'COACH'] })).toBe(false)
  })
})
