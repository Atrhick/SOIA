import { describe, expect, it } from 'vitest'
import { ARCHIVED_PREFIX, archivedChannelMemberIds, channelNameFor, sameTeamName, teamFormProblems } from './plan-admin'

const ok = { name: 'Hospitality', leadId: 'u1', owns: 'Food and drinks', doesntOwn: '' }

describe('teamFormProblems', () => {
  it('accepts a named team with a lead', () => {
    expect(teamFormProblems(ok, ['Budget'], { needsLead: true })).toEqual([])
  })
  it('needs a name and a lead', () => {
    expect(teamFormProblems({ ...ok, name: '  ', leadId: '' }, [], { needsLead: true })).toEqual([
      'Give the team a name.',
      'Choose the team lead.',
    ])
  })
  it('does not ask for a lead when the lead is not being changed', () => {
    expect(teamFormProblems({ ...ok, leadId: '' }, [], { needsLead: false })).toEqual([])
  })
  it('refuses a name another team already has, ignoring case and spaces', () => {
    expect(teamFormProblems({ ...ok, name: ' budget ' }, ['Budget'], { needsLead: true })).toEqual([
      'There is already a team called "budget" on this plan.',
    ])
  })
  it('caps the lengths', () => {
    const long = 'x'.repeat(501)
    expect(teamFormProblems({ ...ok, name: 'n'.repeat(81) }, [], { needsLead: true })).toEqual(['Keep the name under 80 characters.'])
    expect(teamFormProblems({ ...ok, owns: long, doesntOwn: long }, [], { needsLead: true })).toHaveLength(2)
  })
})

describe('sameTeamName', () => {
  it('matches whole names only', () => {
    expect(sameTeamName('Venue  & logistics', ['venue & logistics'])).toBe(true)
    expect(sameTeamName('Venue', ['Venue & logistics'])).toBe(false)
    expect(sameTeamName('', [''])).toBe(false)
  })
})

describe('channelNameFor', () => {
  it('adds the prefix once while archived and takes it off on restore', () => {
    expect(channelNameFor('Summit: Budget', true)).toBe(`${ARCHIVED_PREFIX}Summit: Budget`)
    expect(channelNameFor(`${ARCHIVED_PREFIX}Summit: Budget`, true)).toBe(`${ARCHIVED_PREFIX}Summit: Budget`)
    expect(channelNameFor(`${ARCHIVED_PREFIX}Summit: Budget`, false)).toBe('Summit: Budget')
    expect(channelNameFor('Summit: Budget', false)).toBe('Summit: Budget')
  })
  it('keeps to the 100-character channel name limit', () => {
    expect(channelNameFor('a'.repeat(120), true)).toHaveLength(100)
  })
})

describe('archivedChannelMemberIds', () => {
  it('keeps only the admins already in the channel', () => {
    expect(archivedChannelMemberIds(['lead', 'admin1', 'minor', 'admin1'], ['admin1', 'admin2'])).toEqual(['admin1'])
    expect(archivedChannelMemberIds(['lead', 'minor'], new Set(['admin1']))).toEqual([])
  })
})
