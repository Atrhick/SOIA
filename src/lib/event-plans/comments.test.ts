import { describe, expect, it } from 'vitest'
import { canCommentOnPlanTask, planCommentRecipients, type CanCommentInput } from './comments'

const task = { assigneeId: 'owner', createdById: 'creator', assignedById: 'assigner' }
const base: CanCommentInput = {
  role: 'MEMBER',
  viewerId: 'someone',
  task,
  teamLeadId: 'lead',
  safeguardingLeadId: 'safe',
  ownerIsMinor: false,
  setterLinked: false,
}
const can = (over: Partial<CanCommentInput>) => canCommentOnPlanTask({ ...base, ...over })

describe('canCommentOnPlanTask', () => {
  it('lets the owner in', () => {
    expect(can({ viewerId: 'owner' })).toBe(true)
  })
  it('lets the team lead, the event lead and admins in', () => {
    expect(can({ viewerId: 'lead', role: 'TEAM_LEAD' })).toBe(true)
    expect(can({ viewerId: 'ev', role: 'EVENT_LEAD' })).toBe(true)
    expect(can({ viewerId: 'adm', role: 'ADMIN' })).toBe(true)
  })
  it('lets the person who set or assigned it in only while still linked', () => {
    expect(can({ viewerId: 'creator', setterLinked: true })).toBe(true)
    expect(can({ viewerId: 'assigner', setterLinked: true })).toBe(true)
    expect(can({ viewerId: 'creator', setterLinked: false })).toBe(false)
    expect(can({ viewerId: 'someone', setterLinked: true })).toBe(false)
  })
  it('keeps other members, and the lead of another team, out', () => {
    expect(can({ viewerId: 'someone' })).toBe(false)
    expect(can({ viewerId: 'other-lead', role: 'TEAM_LEAD' })).toBe(false)
    expect(can({ viewerId: 'x', role: 'MEMBER', teamLeadId: null })).toBe(false)
  })
  it('lets the safeguarding lead in only on an under-18 owner’s task', () => {
    expect(can({ viewerId: 'safe', role: 'SAFEGUARDING_LEAD', ownerIsMinor: true })).toBe(true)
    expect(can({ viewerId: 'safe', role: 'SAFEGUARDING_LEAD', ownerIsMinor: false })).toBe(false)
  })
  it('limits an under-18 to their own tasks, whatever else is true', () => {
    expect(can({ role: 'MINOR', viewerId: 'owner' })).toBe(true)
    expect(can({ role: 'MINOR', viewerId: 'creator', setterLinked: true })).toBe(false)
    expect(can({ role: 'MINOR', viewerId: 'lead' })).toBe(false)
    expect(can({ role: 'MINOR', viewerId: 'kid', task: { ...task, assigneeId: null } })).toBe(false)
  })
  it('never matches a null owner', () => {
    expect(can({ viewerId: 'x', task: { ...task, assigneeId: null } })).toBe(false)
  })
})

describe('planCommentRecipients', () => {
  const linked = new Set(['assigner'])
  it('tells the owner, linked setters and the team lead, never the author', () => {
    const r = planCommentRecipients({
      authorId: 'lead', authorIsMinor: false, task, teamLeadId: 'lead', linked, minorIds: new Set(), teamChannelIds: [],
    })
    expect(r.sort()).toEqual(['assigner', 'owner'])
  })
  it('skips setters no longer linked', () => {
    const r = planCommentRecipients({
      authorId: 'owner', authorIsMinor: false, task, teamLeadId: 'lead', linked: new Set(), minorIds: new Set(), teamChannelIds: [],
    })
    expect(r).toEqual(['lead'])
  })
  it('an adult author reaches an under-18 owner, but no other under-18', () => {
    const r = planCommentRecipients({
      authorId: 'lead', authorIsMinor: false, task: { ...task, assigneeId: 'kid' }, teamLeadId: 'lead',
      linked: new Set(['assigner', 'creator']), minorIds: new Set(['kid', 'creator']), teamChannelIds: [],
    })
    expect(r.sort()).toEqual(['assigner', 'kid'])
  })
  it('an under-18 author reaches only adults on their team channel list', () => {
    const r = planCommentRecipients({
      authorId: 'kid',
      authorIsMinor: true,
      task: { assigneeId: 'kid', createdById: 'outsider', assignedById: 'lead' },
      teamLeadId: 'lead',
      linked: new Set(['outsider', 'lead']),
      minorIds: new Set(['kid', 'kid2']),
      teamChannelIds: ['kid', 'kid2', 'lead', 'safe', 'adult'],
    })
    expect(r).toEqual(['lead'])
  })
  it('an under-18 author with no team reaches nobody', () => {
    const r = planCommentRecipients({
      authorId: 'kid', authorIsMinor: true, task: { ...task, assigneeId: 'kid' }, teamLeadId: null,
      linked: new Set(['creator']), minorIds: new Set(['kid']), teamChannelIds: [],
    })
    expect(r).toEqual([])
  })
})
