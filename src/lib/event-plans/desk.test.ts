import { describe, expect, it } from 'vitest'
import {
  applyDeskOp, applySyncResponse, canCheckIn, canUseDesk, clampOpTime, consentNoticeKey, deskConsentLabel, DESK_GRACE_MS, deskGuestFrom, deskOpClosed,
  deskPurgeDecision, jobStates, walkUpFloor, matchesSearch, mergeQueue, pastPurgeDay,
  clockInZone, deskJobs, refusalAmong, deskNotOpenMessage, deskNotOpenYet, deskOpensAt, deskRunOfShow, marksAttendance, opFloor,
  purgeAfterDay, purgeInstant, remapQueue, walkUpDedupeKey, type DeskGuestRow, type DeskOpInput, type DeskServerGuest,
} from './desk'
import type { DeskGuest, DeskOp } from './types'

const NOW = new Date('2027-04-24T15:00:00.000Z') // 10:00 CDT on the event day
const ZONE = 'America/Chicago'

function guest(over: Partial<DeskServerGuest> = {}): DeskServerGuest {
  return {
    id: 'g1',
    createdAt: new Date('2027-04-01T12:00:00.000Z'),
    isMinor: false,
    status: 'REGISTERED',
    consent: 'NOT_NEEDED',
    checkedInAt: null,
    checkedInById: null,
    checkedInOpId: null,
    checkedOutAt: null,
    ...over,
  }
}

function op(over: Partial<DeskOp> = {}): DeskOp {
  return { opId: 'op-1', kind: 'CHECK_IN', guestId: 'g1', at: '2027-04-24T14:41:00.000Z', ...over }
}

function input(over: Partial<DeskOpInput> = {}): DeskOpInput {
  return {
    op: op(),
    planId: 'p1',
    prior: null,
    guest: guest(),
    viewer: { id: 'sheila', access: 'DESK' },
    now: NOW,
    cutoff: null,
    zone: ZONE,
    opensAt: deskOpensAt('2027-04-24', ZONE),
    eventDay: '2027-04-24',
    ...over,
  }
}

describe('canUseDesk', () => {
  it('lets FULL and DESK adults in, never a minor or view-as', () => {
    expect(canUseDesk({ access: 'FULL', isMinor: false, isImpersonating: false })).toBe(true)
    expect(canUseDesk({ access: 'DESK', isMinor: false, isImpersonating: false })).toBe(true)
    expect(canUseDesk({ access: 'COUNTS', isMinor: false, isImpersonating: false })).toBe(false)
    expect(canUseDesk({ access: 'NONE', isMinor: false, isImpersonating: false })).toBe(false)
    expect(canUseDesk({ access: 'FULL', isMinor: true, isImpersonating: false })).toBe(false)
    expect(canUseDesk({ access: 'FULL', isMinor: false, isImpersonating: true })).toBe(false)
  })
})

describe('canCheckIn', () => {
  it('refuses an under-18 without CONFIRMED consent', () => {
    for (const consent of ['PENDING', 'MISSING', 'DECLINED', 'EXPIRED', 'NOT_NEEDED'] as const) {
      expect(canCheckIn({ isMinor: true, consent, status: 'REGISTERED' })).toBe(false)
    }
    expect(canCheckIn({ isMinor: true, consent: 'CONFIRMED', status: 'REGISTERED' })).toBe(true)
  })
  it('refuses WAITLISTED and CANCELLED guests', () => {
    expect(canCheckIn({ isMinor: false, consent: 'NOT_NEEDED', status: 'WAITLISTED' })).toBe(false)
    expect(canCheckIn({ isMinor: false, consent: 'NOT_NEEDED', status: 'CANCELLED' })).toBe(false)
    expect(canCheckIn({ isMinor: false, consent: 'NOT_NEEDED', status: 'REGISTERED' })).toBe(true)
  })
})

describe('applyDeskOp', () => {
  it('applies a check-in at the device time', () => {
    const d = applyDeskOp(input())
    expect(d.outcome).toBe('APPLIED')
    expect(d.effect).toEqual({ kind: 'check-in', at: new Date('2027-04-24T14:41:00.000Z') })
    expect(d.log).toBe(true)
  })

  it('never takes a device time later than the server receipt', () => {
    const d = applyDeskOp(input({ op: op({ at: '2027-05-01T00:00:00.000Z' }) }))
    expect(d.effect).toEqual({ kind: 'check-in', at: NOW })
  })

  it('returns the stored outcome for a clientOpId seen before, and writes nothing', () => {
    const d = applyDeskOp(input({ prior: { planId: 'p1', outcome: 'APPLIED', guestId: 'g1', note: null }, guest: guest({ checkedInAt: NOW }) }))
    expect(d.outcome).toBe('APPLIED')
    expect(d.effect.kind).toBe('none')
    expect(d.log).toBe(false)
  })

  it('a clientOpId from another plan is NOT_FOUND and not logged again', () => {
    const d = applyDeskOp(input({ prior: { planId: 'other', outcome: 'APPLIED', guestId: 'x', note: null } }))
    expect(d.outcome).toBe('NOT_FOUND')
    expect(d.log).toBe(false)
  })

  it('the first check-in wins: a second desk gets ALREADY with the time', () => {
    const first = guest({ checkedInAt: new Date('2027-04-24T13:41:00.000Z'), checkedInById: 'ben', checkedInOpId: 'op-ben' })
    const d = applyDeskOp(input({ guest: first, op: op({ opId: 'op-sheila' }) }))
    expect(d.outcome).toBe('ALREADY')
    expect(d.message).toBe('Already checked in at 8:41 am CT on another desk')
    expect(d.effect.kind).toBe('none')
  })

  it('refuses consent on the server even when the device thought it was confirmed', () => {
    const d = applyDeskOp(input({ guest: guest({ isMinor: true, consent: 'PENDING' }) }))
    expect(d.outcome).toBe('REFUSED_CONSENT')
    expect(d.effect.kind).toBe('none')
  })

  it('refuses a guest who is not REGISTERED', () => {
    expect(applyDeskOp(input({ guest: guest({ status: 'WAITLISTED' }) })).outcome).toBe('REFUSED_STATUS')
    expect(applyDeskOp(input({ guest: guest({ status: 'CANCELLED' }) })).outcome).toBe('REFUSED_STATUS')
  })

  it('an unknown guest is NOT_FOUND', () => {
    expect(applyDeskOp(input({ guest: null })).outcome).toBe('NOT_FOUND')
  })

  it('UNDO_STALE after another desk checked them in again', () => {
    const g = guest({ checkedInAt: NOW, checkedInById: 'ben', checkedInOpId: 'op-2' })
    const d = applyDeskOp(input({ guest: g, viewer: { id: 'ben', access: 'FULL' }, op: op({ kind: 'UNDO_CHECK_IN', opId: 'u1', undoOfOpId: 'op-1' }) }))
    expect(d.outcome).toBe('UNDO_STALE')
  })

  it('DESK cannot undo another person’s check-in, FULL can', () => {
    const g = guest({ checkedInAt: NOW, checkedInById: 'ben', checkedInOpId: 'op-ben' })
    const undo = op({ kind: 'UNDO_CHECK_IN', opId: 'u1', undoOfOpId: 'op-ben' })
    expect(applyDeskOp(input({ guest: g, op: undo, viewer: { id: 'sheila', access: 'DESK' } })).outcome).toBe('UNDO_STALE')
    const full = applyDeskOp(input({ guest: g, op: undo, viewer: { id: 'admin', access: 'FULL' } }))
    expect(full.outcome).toBe('APPLIED')
    expect(full.effect.kind).toBe('undo')
    const own = applyDeskOp(input({ guest: g, op: undo, viewer: { id: 'ben', access: 'DESK' } }))
    expect(own.outcome).toBe('APPLIED')
  })

  it('CHECK_OUT is refused for adults and before a check-in', () => {
    const adult = guest({ checkedInAt: NOW, checkedInOpId: 'op-1' })
    expect(applyDeskOp(input({ guest: adult, op: op({ kind: 'CHECK_OUT', opId: 'o1' }) })).outcome).toBe('REFUSED_STATUS')
    const child = guest({ isMinor: true, consent: 'CONFIRMED' })
    expect(applyDeskOp(input({ guest: child, op: op({ kind: 'CHECK_OUT', opId: 'o1' }) })).outcome).toBe('REFUSED_STATUS')
    const inside = guest({ isMinor: true, consent: 'CONFIRMED', checkedInAt: NOW, checkedInOpId: 'op-1' })
    expect(applyDeskOp(input({ guest: inside, op: op({ kind: 'CHECK_OUT', opId: 'o1' }) })).outcome).toBe('APPLIED')
    const out = { ...inside, checkedOutAt: NOW }
    expect(applyDeskOp(input({ guest: out, op: op({ kind: 'CHECK_OUT', opId: 'o2' }) })).outcome).toBe('ALREADY')
  })

  it('WALK_UP creates a guest with the device id; an under-18 is PENDING with no own email', () => {
    const adult = applyDeskOp(
      input({ guest: null, op: op({ kind: 'WALK_UP', guestId: 'uuid-1', walkUp: { firstName: 'Ana', lastName: 'Ruiz', isMinor: false, email: ' Ana@Example.com ' } }) })
    )
    expect(adult.outcome).toBe('APPLIED')
    expect(adult.guestId).toBe('uuid-1')
    if (adult.effect.kind !== 'create') throw new Error('expected create')
    expect(adult.effect.guest).toMatchObject({ id: 'uuid-1', consent: 'NOT_NEEDED', email: 'ana@example.com', dedupeKey: 'ana@example.com' })

    const child = applyDeskOp(
      input({
        guest: null,
        op: op({
          kind: 'WALK_UP',
          guestId: 'uuid-2',
          walkUp: { firstName: 'Kid', lastName: 'Ruiz', isMinor: true, email: 'kid@example.com', parentName: 'Ana Ruiz', parentEmail: 'ana@example.com', parentPhone: '555' },
        }),
      })
    )
    if (child.effect.kind !== 'create') throw new Error('expected create')
    expect(child.effect.guest).toMatchObject({ consent: 'PENDING', email: null, parentEmail: 'ana@example.com', dedupeKey: 'ana@example.com|kid|ruiz' })
  })

  it('WALK_UP dedupes on the key and returns the existing guest with ALREADY', () => {
    const match = guest({ id: 'existing' })
    const d = applyDeskOp(
      input({ guest: null, walkUpMatch: match, op: op({ kind: 'WALK_UP', guestId: 'uuid-1', walkUp: { firstName: 'Ana', lastName: 'Ruiz', isMinor: false, email: 'ana@example.com' } }) })
    )
    expect(d.outcome).toBe('ALREADY')
    expect(d.guestId).toBe('existing')
    expect(d.effect.kind).toBe('none')
  })

  it('WALK_UP of an under-18 is refused without a safeguarding lead or a parent email', () => {
    const w = { firstName: 'Kid', lastName: 'Ruiz', isMinor: true, parentName: 'A', parentEmail: 'a@example.com' }
    expect(applyDeskOp(input({ guest: null, minorsBlocked: 'Set a safeguarding lead first.', op: op({ kind: 'WALK_UP', walkUp: w }) })).outcome).toBe('REFUSED_STATUS')
    expect(applyDeskOp(input({ guest: null, op: op({ kind: 'WALK_UP', walkUp: { ...w, parentEmail: '' } }) })).outcome).toBe('REFUSED_STATUS')
  })

  it('refuses an op that arrives after the cut-off, whatever time the device claims (QA S1)', () => {
    const cutoff = new Date('2027-04-26T05:00:00.000Z')
    const late = { now: new Date('2027-05-02T12:00:00.000Z'), cutoff }
    expect(applyDeskOp(input({ ...late, op: op({ at: '2027-04-24T14:41:00.000Z' }) })).outcome).toBe('REFUSED_STATUS')
    expect(applyDeskOp(input({ ...late, op: op({ at: '2027-04-26T05:00:00.000Z' }) })).outcome).toBe('REFUSED_STATUS')
    // Arrived before the cut-off: taken.
    expect(applyDeskOp(input({ now: new Date('2027-04-26T04:59:00.000Z'), cutoff })).outcome).toBe('APPLIED')
  })

  it('takes an op within the 15-minute grace only if its clamped time is before the cut-off (QA S1)', () => {
    const cutoff = new Date('2027-04-26T05:00:00.000Z')
    const inGrace = new Date(cutoff.getTime() + 10 * 60_000)
    expect(applyDeskOp(input({ now: inGrace, cutoff, op: op({ at: '2027-04-26T04:50:00.000Z' }) })).outcome).toBe('APPLIED')
    expect(applyDeskOp(input({ now: inGrace, cutoff, op: op({ at: '2027-04-26T05:05:00.000Z' }) })).outcome).toBe('REFUSED_STATUS')
    const pastGrace = new Date(cutoff.getTime() + DESK_GRACE_MS)
    expect(applyDeskOp(input({ now: pastGrace, cutoff, op: op({ at: '2027-04-26T04:50:00.000Z' }) })).outcome).toBe('REFUSED_STATUS')
  })

  it('QA S1 repro: an archived plan refuses a check-in claimed an hour back', () => {
    const archivedAt = new Date('2027-04-24T12:00:00.000Z')
    const now = new Date('2027-04-24T15:00:00.000Z') // three hours after the archive
    const d = applyDeskOp(input({ now, cutoff: archivedAt, op: op({ at: '2027-04-24T14:00:00.000Z' }) }))
    expect(d.outcome).toBe('REFUSED_STATUS')
    expect(d.effect.kind).toBe('none')
  })

  it('never records a check-in before the guest signed up (QA S1)', () => {
    const createdAt = new Date('2027-04-24T14:30:00.000Z')
    const d = applyDeskOp(input({ guest: guest({ createdAt }), op: op({ at: '2027-04-24T13:00:00.000Z' }) }))
    expect(d.outcome).toBe('APPLIED')
    expect(d.effect).toEqual({ kind: 'check-in', at: createdAt })
  })

  it('clamps sign-outs the same way', () => {
    const createdAt = new Date('2027-04-24T14:30:00.000Z')
    const g = guest({ createdAt, isMinor: true, consent: 'CONFIRMED', checkedInAt: new Date('2027-04-24T14:40:00.000Z'), checkedInOpId: 'x' })
    expect(applyDeskOp(input({ guest: g, op: op({ kind: 'CHECK_OUT', at: '1999-01-01T00:00:00.000Z' }) })).effect).toEqual({ kind: 'check-out', at: createdAt })
    expect(applyDeskOp(input({ guest: g, op: op({ kind: 'CHECK_OUT', at: '2030-01-01T00:00:00.000Z' }) })).effect).toEqual({ kind: 'check-out', at: NOW })
  })

  it('a walk-up is dated no earlier than the start of the event day and no later than receipt (QA S1)', () => {
    const floor = walkUpFloor('2027-04-24', ZONE, NOW)
    expect(floor.toISOString()).toBe('2027-04-24T05:00:00.000Z')
    const w = { firstName: 'Ana', lastName: 'Ruiz', isMinor: false, email: 'ana@example.com' }
    const early = applyDeskOp(input({ guest: null, walkUpFloor: floor, op: op({ kind: 'WALK_UP', guestId: 'u1', at: '2027-04-20T00:00:00.000Z', walkUp: w }) }))
    if (early.effect.kind !== 'create') throw new Error('expected create')
    expect(early.effect.guest.createdAt).toEqual(floor)
    const ok = applyDeskOp(input({ guest: null, walkUpFloor: floor, op: op({ kind: 'WALK_UP', guestId: 'u1', at: '2027-04-24T14:41:00.000Z', walkUp: w }) }))
    if (ok.effect.kind !== 'create') throw new Error('expected create')
    expect(ok.effect.guest.createdAt).toEqual(new Date('2027-04-24T14:41:00.000Z'))
    // Before the event day (a practice run), the floor is receipt time.
    expect(walkUpFloor('2027-04-24', ZONE, new Date('2027-04-20T12:00:00.000Z')).toISOString()).toBe('2027-04-20T12:00:00.000Z')
  })

  it('a walk-up arriving after the grace is refused', () => {
    const cutoff = new Date('2027-04-26T05:00:00.000Z')
    const w = { firstName: 'Ana', lastName: 'Ruiz', isMinor: false, email: 'ana@example.com' }
    const d = applyDeskOp(input({ guest: null, cutoff, now: new Date('2027-04-26T06:00:00.000Z'), op: op({ kind: 'WALK_UP', guestId: 'u1', at: '2027-04-25T15:00:00.000Z', walkUp: w }) }))
    expect(d.outcome).toBe('REFUSED_STATUS')
  })
})

describe('no undo after a safeguarding sign-out', () => {
  const signedOut = guest({
    isMinor: true,
    consent: 'CONFIRMED',
    checkedInAt: new Date('2027-04-24T14:00:00.000Z'),
    checkedInById: 'sheila',
    checkedInOpId: 'op-in',
    checkedOutAt: new Date('2027-04-24T20:30:00.000Z'),
  })
  it('the server refuses UNDO_CHECK_IN once they are signed out, even for FULL', () => {
    for (const access of ['FULL', 'DESK'] as const) {
      const d = applyDeskOp(input({ guest: signedOut, viewer: { id: 'sheila', access }, op: op({ kind: 'UNDO_CHECK_IN', undoOfOpId: 'op-in' }) }))
      expect(d.outcome).toBe('UNDO_STALE')
      expect(d.effect.kind).toBe('none')
    }
  })
  it('the device does not apply a queued undo over a sign-out', () => {
    const g: DeskGuest = {
      id: 'g1', firstName: 'Jo', lastName: 'Smith', isMinor: true, status: 'REGISTERED', consent: 'CONFIRMED', pickupName: 'Ann', parentPhone: null,
      photoConsent: null, needs: null, checkedInAt: '2027-04-24T14:00:00.000Z', checkedInByName: 'Sheila', checkedInOpId: 'op-in', checkedOutAt: null,
    }
    const q: DeskOp[] = [
      { opId: 'out', kind: 'CHECK_OUT', guestId: 'g1', at: '2027-04-24T20:30:00.000Z' },
      { opId: 'undo', kind: 'UNDO_CHECK_IN', guestId: 'g1', at: '2027-04-24T20:31:00.000Z', undoOfOpId: 'op-in' },
    ]
    const v = mergeQueue([g], q, { firstName: 'Sheila' }).guests[0]
    expect(v.checkedInAt).toBe('2027-04-24T14:00:00.000Z')
    expect(v.checkedOutAt).toBe('2027-04-24T20:30:00.000Z')
  })
})

describe('deskConsentLabel', () => {
  it('says "Waiting for parent" for PENDING and keeps "Consent missing" for no request yet', () => {
    expect(deskConsentLabel('PENDING').text).toBe('◆ Waiting for parent')
    expect(deskConsentLabel('MISSING').text).toBe('▲ Consent missing')
    expect(deskConsentLabel('CONFIRMED').tone).toBe('ok')
    expect(deskConsentLabel('DECLINED').text).not.toContain('missing')
  })
})

describe('clampOpTime / deskOpClosed', () => {
  const floor = new Date('2027-04-24T10:00:00.000Z')
  it('clamps to [floor, now] and reads a bad time as now', () => {
    expect(clampOpTime('2027-04-24T09:00:00.000Z', floor, NOW)).toEqual(floor)
    expect(clampOpTime('2027-04-24T12:00:00.000Z', floor, NOW)).toEqual(new Date('2027-04-24T12:00:00.000Z'))
    expect(clampOpTime('2099-01-01T00:00:00.000Z', floor, NOW)).toEqual(NOW)
    expect(clampOpTime('not a date', floor, NOW)).toEqual(NOW)
    expect(clampOpTime('2027-04-24T09:00:00.000Z', null, NOW)).toEqual(new Date('2027-04-24T09:00:00.000Z'))
    // A floor after receipt gives receipt.
    expect(clampOpTime('2027-04-24T09:00:00.000Z', new Date('2027-05-01T00:00:00.000Z'), NOW)).toEqual(NOW)
  })
  it('decides by arrival, with the grace only for ops before the cut-off', () => {
    const cutoff = new Date('2027-04-24T16:00:00.000Z')
    expect(deskOpClosed(NOW, NOW, null)).toBe(false)
    expect(deskOpClosed(NOW, NOW, cutoff)).toBe(false)
    const t = (m: number) => new Date(cutoff.getTime() + m * 60_000)
    expect(deskOpClosed(t(-1), t(0), cutoff)).toBe(false)
    expect(deskOpClosed(t(0), t(0), cutoff)).toBe(true)
    expect(deskOpClosed(t(-1), t(14), cutoff)).toBe(false)
    expect(deskOpClosed(t(-1), t(15), cutoff)).toBe(true)
  })
})

describe('consentNoticeKey (QA S9)', () => {
  it('is one key per guest per plan-zone day', () => {
    const a = consentNoticeKey('g1', ZONE, new Date('2027-04-24T15:00:00.000Z'))
    const b = consentNoticeKey('g1', ZONE, new Date('2027-04-24T15:00:00.005Z'))
    expect(a.key).toBe('desk-consent-g1-2027-04-24')
    expect(b.key).toBe(a.key)
    expect(a.dayStart.toISOString()).toBe('2027-04-24T05:00:00.000Z')
    // 23:30 Chicago is still the 24th there, though the 25th in UTC.
    expect(consentNoticeKey('g1', ZONE, new Date('2027-04-25T04:30:00.000Z')).key).toBe('desk-consent-g1-2027-04-24')
    expect(consentNoticeKey('g1', ZONE, new Date('2027-04-25T05:30:00.000Z')).key).toBe('desk-consent-g1-2027-04-25')
    expect(consentNoticeKey('g2', ZONE, new Date('2027-04-24T15:00:00.000Z')).key).not.toBe(a.key)
  })
})

describe('deskGuestFrom', () => {
  const row: DeskGuestRow = {
    id: 'g1',
    firstName: 'Jordan',
    lastName: 'Smith',
    isMinor: true,
    status: 'REGISTERED',
    consent: 'CONFIRMED',
    email: 'jordan@example.com',
    phone: '702 555 0100',
    parentEmail: 'parent@example.com',
    parentPhone: '702 555 0199',
    pickupName: 'Pat Smith',
    photoConsent: false,
    needs: 'Nut allergy, call mom at 702-555-0199 or mom@example.com',
    checkedInAt: null,
    checkedInById: null,
    checkedInOpId: null,
    checkedOutAt: null,
  }

  it('never includes an email, and parentPhone only for under-18s', () => {
    const child = deskGuestFrom(row, null)
    expect(JSON.stringify(child)).not.toContain('@')
    expect(child.parentPhone).toBe('702 555 0199')
    expect(child.needs).not.toContain('555-0199')

    const adult = deskGuestFrom({ ...row, isMinor: false, consent: 'NOT_NEEDED' }, null)
    expect(adult.parentPhone).toBeNull()
    expect(adult.pickupName).toBeNull()
    expect(JSON.stringify(adult)).not.toContain('@')
    expect(JSON.stringify(adult)).not.toContain('702 555 0100')
  })

  it('carries the check-in with who did it', () => {
    const g = deskGuestFrom({ ...row, checkedInAt: NOW, checkedInById: 'u', checkedInOpId: 'op-1' }, 'Sheila')
    expect(g).toMatchObject({ checkedInAt: NOW.toISOString(), checkedInByName: 'Sheila', checkedInOpId: 'op-1' })
  })
})

describe('the purge day in the plan zone', () => {
  it('is event day + deskPurgeAfterDays, never before the event day', () => {
    expect(purgeAfterDay('2027-04-24', 1)).toBe('2027-04-25')
    expect(purgeAfterDay('2027-04-24', 0)).toBe('2027-04-24')
    expect(purgeAfterDay('2027-04-24', -3)).toBe('2027-04-24')
    expect(purgeAfterDay('2027-12-31', 1)).toBe('2028-01-01')
  })

  it('Chicago: holds until 23:59 local on the purge day, wipes at local midnight', () => {
    const base = { eventDay: '2027-04-24', deskPurgeAfterDays: 1, zone: 'America/Chicago', archivedAt: null }
    // 2027-04-25 23:59 CDT = 2027-04-26 04:59 UTC
    expect(deskPurgeDecision({ ...base, now: new Date('2027-04-26T04:59:00.000Z') }).purge).toBe(false)
    expect(deskPurgeDecision({ ...base, now: new Date('2027-04-26T05:00:00.000Z') }).purge).toBe(true)
    expect(purgeInstant('2027-04-24', 1, 'America/Chicago').toISOString()).toBe('2027-04-26T05:00:00.000Z')
  })

  it('Auckland: the UTC day is still the purge day when the local day has moved on', () => {
    const base = { eventDay: '2027-04-24', deskPurgeAfterDays: 1, zone: 'Pacific/Auckland', archivedAt: null }
    // NZST is UTC+12 from April. 2027-04-25 23:59 NZST = 11:59 UTC; 12:00 UTC is already the 26th there.
    expect(deskPurgeDecision({ ...base, now: new Date('2027-04-25T11:59:00.000Z') }).purge).toBe(false)
    expect(deskPurgeDecision({ ...base, now: new Date('2027-04-25T12:00:00.000Z') }).purge).toBe(true)
  })

  it('Los Angeles: the UTC day has moved on but the local day has not', () => {
    const base = { eventDay: '2027-04-24', deskPurgeAfterDays: 1, zone: 'America/Los_Angeles', archivedAt: null }
    // 2027-04-26 03:00 UTC = 2027-04-25 20:00 PDT: keep.
    expect(deskPurgeDecision({ ...base, now: new Date('2027-04-26T03:00:00.000Z') }).purge).toBe(false)
    expect(deskPurgeDecision({ ...base, now: new Date('2027-04-26T07:00:00.000Z') }).purge).toBe(true)
  })

  it('across a daylight-saving change (London, last Sunday of March)', () => {
    // Event Sat 27 Mar 2027, clocks go forward Sun 28 Mar. Purge day = 28th; wipe at 00:00 BST on the 29th = 23:00 UTC on the 28th.
    expect(purgeInstant('2027-03-27', 1, 'Europe/London').toISOString()).toBe('2027-03-28T23:00:00.000Z')
    const base = { eventDay: '2027-03-27', deskPurgeAfterDays: 1, zone: 'Europe/London', archivedAt: null }
    expect(deskPurgeDecision({ ...base, now: new Date('2027-03-28T22:59:00.000Z') }).purge).toBe(false)
    expect(deskPurgeDecision({ ...base, now: new Date('2027-03-28T23:00:00.000Z') }).purge).toBe(true)
  })

  it('an archived plan purges at once, and its cutoff is the archive time', () => {
    const archivedAt = new Date('2027-04-24T20:00:00.000Z')
    const d = deskPurgeDecision({ eventDay: '2027-04-24', deskPurgeAfterDays: 1, zone: ZONE, archivedAt, now: new Date('2027-04-24T21:00:00.000Z') })
    expect(d.purge).toBe(true)
    expect(d.cutoff).toEqual(archivedAt)
  })

  it('the device check uses the same day rule with its own clock', () => {
    expect(pastPurgeDay('2027-04-25', 'America/Chicago', new Date('2027-04-26T04:59:00.000Z'))).toBe(false)
    expect(pastPurgeDay('2027-04-25', 'America/Chicago', new Date('2027-04-26T05:00:00.000Z'))).toBe(true)
  })
})

describe('mergeQueue', () => {
  const base = (over: Partial<DeskGuest>): DeskGuest => ({
    id: 'g',
    firstName: 'A',
    lastName: 'A',
    isMinor: false,
    status: 'REGISTERED',
    consent: 'NOT_NEEDED',
    pickupName: null,
    parentPhone: null,
    photoConsent: null,
    needs: null,
    checkedInAt: null,
    checkedInByName: null,
    checkedInOpId: null,
    checkedOutAt: null,
    ...over,
  })
  const guests = [
    base({ id: 'a', firstName: 'Ann', lastName: 'Adams' }),
    base({ id: 'b', firstName: 'Bo', lastName: 'Brown', checkedInAt: '2027-04-24T13:00:00.000Z', checkedInOpId: 'x' }),
    base({ id: 'c', firstName: 'Cy', lastName: 'Cole', isMinor: true, consent: 'PENDING' }),
    base({ id: 'w', firstName: 'Wes', lastName: 'Wait', status: 'WAITLISTED' }),
  ]

  it('local ops on top of the snapshot give the right counts', () => {
    expect(mergeQueue(guests, [], { firstName: 'Me' }).counts).toEqual({ registered: 3, checkedIn: 1 })
    const queue: DeskOp[] = [
      op({ opId: '1', guestId: 'a' }),
      op({ opId: '2', guestId: 'c' }), // refused locally: no consent
      op({ opId: '3', guestId: 'w' }), // refused locally: waiting list
      op({ opId: '4', kind: 'UNDO_CHECK_IN', guestId: 'b', undoOfOpId: 'x' }),
      op({ opId: '5', kind: 'WALK_UP', guestId: 'new', walkUp: { firstName: 'Nia', lastName: 'New', isMinor: false } }),
      op({ opId: '6', guestId: 'new' }),
    ]
    const merged = mergeQueue(guests, queue, { firstName: 'Me' })
    expect(merged.counts).toEqual({ registered: 4, checkedIn: 2 })
    const a = merged.guests.find((g) => g.id === 'a')
    expect(a).toMatchObject({ checkedInByName: 'Me', checkedInOpId: '1', pending: true })
    expect(merged.guests.find((g) => g.id === 'c')?.checkedInAt).toBeNull()
    expect(merged.guests.find((g) => g.id === 'b')?.checkedInAt).toBeNull()
    expect(merged.guests.find((g) => g.id === 'new')?.checkedInAt).not.toBeNull()
  })

  it('applies a sync answer: changes, erasures, notes, and a walk-up matched to someone else', () => {
    const sent: DeskOp[] = [
      op({ opId: '1', guestId: 'a' }),
      op({ opId: '2', guestId: 'b' }),
      op({ opId: '3', kind: 'WALK_UP', guestId: 'tmp', walkUp: { firstName: 'Ann', lastName: 'Adams', isMinor: false, email: 'a@x.com' } }),
      op({ opId: '4', guestId: 'c' }),
    ]
    const withTmp = [...guests, base({ id: 'tmp', firstName: 'Ann', lastName: 'Adams' })]
    const res = {
      results: [
        { opId: '1', outcome: 'APPLIED' as const, message: null, guest: base({ id: 'a', firstName: 'Ann', lastName: 'Adams', checkedInAt: '2027-04-24T14:00:00.000Z', checkedInOpId: '1' }) },
        { opId: '2', outcome: 'ALREADY' as const, message: 'Already checked in at 08:00 on another desk', guest: guests[1] },
        { opId: '3', outcome: 'ALREADY' as const, message: 'Already on the list.', guest: base({ id: 'a', firstName: 'Ann', lastName: 'Adams', checkedInAt: '2027-04-24T14:00:00.000Z', checkedInOpId: '1' }) },
        { opId: '4', outcome: 'REFUSED_CONSENT' as const, message: 'x', guest: guests[2] },
      ],
      changes: [],
      removedIds: ['w'],
    }
    const out = applySyncResponse(withTmp, res, sent)
    expect(out.guests.map((g) => g.id).sort()).toEqual(['a', 'b', 'c'])
    expect(out.remap.get('tmp')).toBe('a')
    expect(out.notes.get('b')).toBe('Already checked in at 08:00 on another desk')
    expect(out.notes.get('c')).toBe('▲ Not checked in: consent isn’t confirmed')
    expect(out.appliedCheckIns).toEqual(['1'])
  })

  it('remaps a walk-up that matched someone onto the existing guest', () => {
    const q: DeskOp[] = [op({ opId: '6', guestId: 'new' })]
    expect(remapQueue(q, 'new', 'a')[0].guestId).toBe('a')
  })
})

describe('search', () => {
  it('is accent- and case-insensitive, by first or last name', () => {
    const g = { firstName: 'José', lastName: 'Núñez' }
    expect(matchesSearch(g, 'jose')).toBe(true)
    expect(matchesSearch(g, 'NUN')).toBe(true)
    expect(matchesSearch(g, 'jose nunez')).toBe(true)
    expect(matchesSearch(g, 'maria')).toBe(false)
    expect(matchesSearch(g, '  ')).toBe(false)
  })
})

describe('walkUpDedupeKey', () => {
  it('matches the EventGuest.dedupeKey rule', () => {
    expect(walkUpDedupeKey({ firstName: 'A', lastName: 'B', isMinor: false, email: ' X@Y.com ' })).toBe('x@y.com')
    expect(walkUpDedupeKey({ firstName: 'A', lastName: 'B', isMinor: false })).toBeNull()
    expect(walkUpDedupeKey({ firstName: ' Al ', lastName: 'Bo', isMinor: true, parentEmail: 'P@Q.com' })).toBe('p@q.com|al|bo')
  })
})

describe('jobStates (Today)', () => {
  const jobs = [
    { id: '1', day: '2027-04-24', startTime: '07:00', minutes: 30, title: 'Set up', place: null },
    { id: '2', day: '2027-04-24', startTime: '07:30', minutes: 120, title: 'Check-in', place: 'Foyer' },
    { id: '3', day: '2027-04-24', startTime: '09:30', minutes: 15, title: 'Hand over', place: null },
    { id: '4', day: '2027-04-24', startTime: '15:30', minutes: 60, title: 'Sign-out', place: null },
  ]
  it('marks Done, Now and Next with a countdown', () => {
    const s = jobStates(jobs, { today: '2027-04-24', eventDay: '2027-04-24', nowMinutes: 8 * 60 + 40 })
    expect(s.map((x) => x.state)).toEqual(['DONE', 'NOW', 'NEXT', 'LATER'])
    expect(s[2].startsInMinutes).toBe(50)
  })
})

describe('QA N4: the desk opens on the event day', () => {
  const EVENT_DAY = '2027-04-24'
  const OPENS = new Date('2027-04-24T05:00:00.000Z') // midnight CDT

  it('opens at midnight in the plan zone, across zones and daylight saving', () => {
    expect(deskOpensAt(EVENT_DAY, 'America/Chicago').toISOString()).toBe('2027-04-24T05:00:00.000Z')
    expect(deskOpensAt('2027-01-16', 'America/Chicago').toISOString()).toBe('2027-01-16T06:00:00.000Z') // CST
    expect(deskOpensAt(EVENT_DAY, 'Africa/Nairobi').toISOString()).toBe('2027-04-23T21:00:00.000Z')
    expect(deskOpensAt(EVENT_DAY, 'America/Los_Angeles').toISOString()).toBe('2027-04-24T07:00:00.000Z')
    // The day DST starts in the US (2 am jumps to 3 am): midnight is still CST.
    expect(deskOpensAt('2027-03-14', 'America/Chicago').toISOString()).toBe('2027-03-14T06:00:00.000Z')
  })

  it('one minute before midnight in the plan zone is not open; midnight is', () => {
    expect(deskNotOpenYet(EVENT_DAY, ZONE, new Date('2027-04-24T04:59:00.000Z'))).toBe(true)
    expect(deskNotOpenYet(EVENT_DAY, ZONE, OPENS)).toBe(false)
    // Already the event day in UTC, still the day before in Chicago.
    expect(deskNotOpenYet(EVENT_DAY, ZONE, new Date('2027-04-24T02:00:00.000Z'))).toBe(true)
    // Already the event day in Nairobi while it is still the day before in UTC.
    expect(deskNotOpenYet(EVENT_DAY, 'Africa/Nairobi', new Date('2027-04-23T21:30:00.000Z'))).toBe(false)
  })

  it('only check-in and sign-out mark attendance', () => {
    expect(marksAttendance('CHECK_IN')).toBe(true)
    expect(marksAttendance('CHECK_OUT')).toBe(true)
    expect(marksAttendance('UNDO_CHECK_IN')).toBe(false)
    expect(marksAttendance('WALK_UP')).toBe(false)
  })

  it('refuses a check-in for a registered guest weeks before the event day', () => {
    const now = new Date('2027-04-01T15:00:00.000Z')
    const d = applyDeskOp(input({ now, op: op({ at: '2027-04-01T15:00:00.000Z' }), guest: guest({ createdAt: new Date('2027-03-01T12:00:00.000Z') }) }))
    expect(d.outcome).toBe('REFUSED_STATUS')
    expect(d.effect.kind).toBe('none')
    expect(d.message).toBe(deskNotOpenMessage(EVENT_DAY))
    expect(d.message).toBe('Check-in opens on the event day, Sat 24 Apr. No one can be checked in or signed out before then.')
    expect(d.log).toBe(true)
  })

  it('decides by the server clock, never the device clock', () => {
    // The device claims the event day; the server receives it the evening before (Chicago).
    const now = new Date('2027-04-24T04:30:00.000Z')
    expect(applyDeskOp(input({ now, op: op({ at: '2027-04-24T15:00:00.000Z' }) })).outcome).toBe('REFUSED_STATUS')
    // The device claims weeks before; the server receives it on the event day: applied, dated at the earliest
    // at the start of the event day.
    const d = applyDeskOp(input({ op: op({ at: '2027-04-01T15:00:00.000Z' }) }))
    expect(d.outcome).toBe('APPLIED')
    expect(d.effect).toEqual({ kind: 'check-in', at: OPENS })
  })

  it('refuses a sign-out before the event day too', () => {
    const g = guest({ isMinor: true, consent: 'CONFIRMED', checkedInAt: new Date('2027-04-01T12:00:00.000Z'), checkedInOpId: 'x' })
    const d = applyDeskOp(input({ now: new Date('2027-04-10T12:00:00.000Z'), guest: g, op: op({ kind: 'CHECK_OUT', at: '2027-04-10T12:00:00.000Z' }) }))
    expect(d.outcome).toBe('REFUSED_STATUS')
    expect(d.effect.kind).toBe('none')
  })

  it('still lets an early check-in be undone (it clears attendance, never marks it)', () => {
    const g = guest({ checkedInAt: new Date('2027-04-01T12:00:00.000Z'), checkedInById: 'sheila', checkedInOpId: 'early' })
    const d = applyDeskOp(input({ now: new Date('2027-04-10T12:00:00.000Z'), guest: g, op: op({ opId: 'u', kind: 'UNDO_CHECK_IN', undoOfOpId: 'early' }) }))
    expect(d.outcome).toBe('APPLIED')
    expect(d.effect.kind).toBe('undo')
  })

  it('clamps op times to the start of the event day, or the sign-up when later', () => {
    expect(opFloor(new Date('2027-04-01T12:00:00.000Z'), OPENS)).toEqual(OPENS)
    const late = new Date('2027-04-24T14:30:00.000Z')
    expect(opFloor(late, OPENS)).toEqual(late)
    expect(opFloor(null, OPENS)).toEqual(OPENS)
    expect(opFloor(late, null)).toEqual(late)
    // A sign-out claimed before midnight, received on the day: dated midnight.
    const g = guest({ isMinor: true, consent: 'CONFIRMED', checkedInAt: new Date('2027-04-24T13:00:00.000Z'), checkedInOpId: 'x' })
    const d = applyDeskOp(input({ guest: g, op: op({ kind: 'CHECK_OUT', at: '2027-04-23T23:00:00.000Z' }) }))
    expect(d.effect).toEqual({ kind: 'check-out', at: OPENS })
  })

  it('a plan in another zone opens by its own midnight', () => {
    const zone = 'Africa/Nairobi'
    const opensAt = deskOpensAt(EVENT_DAY, zone) // 2027-04-23T21:00Z
    const before = applyDeskOp(input({ zone, opensAt, now: new Date('2027-04-23T20:59:00.000Z') }))
    expect(before.outcome).toBe('REFUSED_STATUS')
    const after = applyDeskOp(input({ zone, opensAt, now: new Date('2027-04-23T21:01:00.000Z'), op: op({ at: '2027-04-23T20:00:00.000Z' }) }))
    expect(after.outcome).toBe('APPLIED')
    expect(after.effect).toEqual({ kind: 'check-in', at: opensAt })
  })

  it('the device shows no queued check-in or sign-out before the event day', () => {
    const g: DeskGuest = {
      id: 'a', firstName: 'Ann', lastName: 'Adams', isMinor: false, status: 'REGISTERED', consent: 'NOT_NEEDED', pickupName: null,
      parentPhone: null, photoConsent: null, needs: null, checkedInAt: null, checkedInByName: null, checkedInOpId: null, checkedOutAt: null,
    }
    const q: DeskOp[] = [op({ opId: '1', guestId: 'a' })]
    expect(mergeQueue([g], q, { firstName: 'Me' }, { notOpenYet: true }).guests[0].checkedInAt).toBeNull()
    expect(mergeQueue([g], q, { firstName: 'Me' }, { notOpenYet: false }).guests[0].checkedInAt).not.toBeNull()
  })
})

describe('QA F9 + A14: check-in times use the app clock format with the zone label', () => {
  it('"8:41 am CT" in summer and winter, the plan zone\'s own label elsewhere, no ":00" on the hour', () => {
    expect(clockInZone('America/Chicago', '2027-04-24T13:41:00.000Z')).toBe('8:41 am CT')
    expect(clockInZone('America/Chicago', '2027-01-16T14:41:00.000Z')).toBe('8:41 am CT')
    expect(clockInZone('Africa/Nairobi', '2027-04-24T05:41:00.000Z')).toBe('8:41 am EAT')
    expect(clockInZone('America/Chicago', '2027-04-24T23:00:00.000Z')).toBe('6 pm CT')
    expect(clockInZone('America/Chicago', '2027-04-24T06:31:00.000Z')).toBe('1:31 am CT')
    expect(clockInZone('America/Chicago', '2027-04-24T17:05:00.000Z')).toBe('12:05 pm CT')
  })
})

describe('QA F10: the desk run of show', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'r1', day: '2027-04-24', startTime: '08:00', endTime: '09:00', minutes: 60, title: 'Doors open', place: 'Foyer',
    owner: { id: 'sheila', name: 'Sheila Sherman' }, support: null as string | null, notes: null as string | null, ...over,
  })

  it('keeps only the event day, marks my rows, strips contact details from free text', () => {
    const out = deskRunOfShow(
      [
        row(),
        row({ id: 'r0', day: '2027-04-23', title: 'Set-up' }),
        row({ id: 'r2', owner: { id: 'ben', name: 'Ben Ode' }, notes: 'Call Ben on 555-201-3344 or ben@example.com', support: 'Chris' }),
        row({ id: 'r3', owner: null }),
      ],
      { eventDay: '2027-04-24', viewerId: 'sheila', access: 'DESK' }
    )
    expect(out.map((r) => r.id)).toEqual(['r1', 'r2', 'r3'])
    expect(out[0]).toMatchObject({ mine: true, onPoint: 'Sheila Sherman', title: 'Doors open', place: 'Foyer' })
    expect(out[1].mine).toBe(false)
    expect(out[1].notes ?? '').not.toMatch(/555|@example/)
    expect(out[1].support).toBe('Chris')
    expect(out[2]).toMatchObject({ onPoint: null, mine: false })
    // Nothing beyond the listed fields reaches the device (no owner id, no audiences, no status).
    expect(Object.keys(out[0]).sort()).toEqual(['endTime', 'id', 'mine', 'minutes', 'notes', 'onPoint', 'place', 'startTime', 'support', 'title'])
  })
})

describe('QA A3: nothing on a DESK device carries a phone or an email', () => {
  const PHONE = /\d{3}[\s.-]?\d{3}[\s.-]?\d{4}/
  const rosRows = [
    {
      id: 'r1', day: '2027-04-24', startTime: '08:00', endTime: '09:00', minutes: 60,
      title: 'Doors open, call Ray on 312 555 0199', place: 'Room B (ray.title@example.com)',
      owner: { id: 'me', name: 'Sheila Sherman' }, support: 'Ray 312-555-0199', notes: 'Backup: ray@example.com',
    },
    {
      id: 'r2', day: '2027-04-24', startTime: '09:00', endTime: '09:30', minutes: 30,
      title: '312.555.0199', place: 'ray@example.com', owner: null, support: null, notes: null,
    },
  ]
  const jobs = [{ id: 'r1', day: '2027-04-24', startTime: '08:00', minutes: 60, title: 'Doors open, call Ray on 312 555 0199', place: 'Room B (ray.title@example.com)' }]

  /** Every string anywhere in `value`, with its path. */
  function strings(value: unknown, path = '$'): [string, string][] {
    if (typeof value === 'string') return [[path, value]]
    if (Array.isArray(value)) return value.flatMap((v, i) => strings(v, `${path}[${i}]`))
    if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => strings(v, `${path}.${k}`))
    return []
  }

  it('strips title and place in the run of show and in my jobs for DESK, keeping the rest of the words', () => {
    const ros = deskRunOfShow(rosRows, { eventDay: '2027-04-24', viewerId: 'me', access: 'DESK' })
    expect(ros[0].title).toMatch(/^Doors open, call Ray on /)
    expect(ros[0].place).toMatch(/^Room B /)
    expect(ros[1].title).not.toBe('') // a title that was only a phone still shows something
    const mine = deskJobs(jobs, 'DESK')
    expect(mine[0].title).toMatch(/^Doors open/)
    for (const [path, text] of strings({ ros, mine })) {
      expect(text, path).not.toMatch(PHONE)
      expect(text, path).not.toContain('@')
    }
  })

  it('a whole DESK snapshot (guests, jobs, run of show, names) holds no phone or "@" outside the under-18 parent phone', () => {
    const guestRow: DeskGuestRow = {
      id: 'g1', firstName: 'Eda', lastName: 'Ekin', isMinor: true, status: 'REGISTERED', consent: 'CONFIRMED',
      email: 'eda@example.com', phone: '312 555 0100', parentEmail: 'mum@example.com', parentPhone: '312 555 0101',
      pickupName: 'Mum (312 555 0101, mum@example.com)', photoConsent: true, needs: 'Inhaler; call 312-555-0101',
      checkedInAt: null, checkedInById: null, checkedInOpId: null, checkedOutAt: null,
    }
    const adultRow: DeskGuestRow = { ...guestRow, id: 'g2', firstName: 'Al', isMinor: false, consent: 'NOT_NEEDED' }
    const snapshot = {
      planId: 'p1', eventName: 'Spring Summit', eventDay: '2027-04-24', timeZone: ZONE,
      viewer: { id: 'me', firstName: 'Sheila', access: 'DESK' as const },
      safeguardingLead: { name: 'Sam Lee' }, guestTeamLead: { name: 'Gina Park' }, eventLead: { name: 'Ed Lead' },
      supervises: [{ firstName: 'Tendai' }],
      myJobs: deskJobs(jobs, 'DESK'),
      guests: [deskGuestFrom(guestRow, 'Sheila'), deskGuestFrom(adultRow, null)],
      runOfShow: deskRunOfShow(rosRows, { eventDay: '2027-04-24', viewerId: 'me', access: 'DESK' }),
    }
    const all = strings(snapshot)
    for (const [path, text] of all) {
      expect(text, path).not.toContain('@')
      // The parent's phone of an under-18 is the one phone the desk keeps on purpose (sign-out, SPEC P3-7).
      if (/\.parentPhone$/.test(path)) continue
      expect(text, path).not.toMatch(PHONE)
    }
    expect(snapshot.guests[0].pickupName).toMatch(/^Mum/)
  })

  it('FULL keeps title and place as written (support and notes are still stripped)', () => {
    const ros = deskRunOfShow(rosRows, { eventDay: '2027-04-24', viewerId: 'me', access: 'FULL' })
    expect(ros[0].title).toBe('Doors open, call Ray on 312 555 0199')
    expect(ros[0].place).toBe('Room B (ray.title@example.com)')
    expect(ros[0].support ?? '').not.toMatch(PHONE)
    expect(ros[0].notes ?? '').not.toContain('@')
    expect(deskJobs(jobs, 'FULL')[0].title).toBe(jobs[0].title)
  })
})

describe('QA A7: a refused op replaces its success line', () => {
  const results = [
    { opId: 'a', outcome: 'APPLIED' as const, message: null },
    { opId: 'b', outcome: 'REFUSED_STATUS' as const, message: deskNotOpenMessage('2027-04-24') },
    { opId: 'c', outcome: 'REFUSED_CONSENT' as const, message: null },
    { opId: 'w', outcome: 'ALREADY' as const, message: 'Already on the list.' },
  ]
  it('finds the refusal of a watched op, and nothing when it went through or is not watched', () => {
    expect(refusalAmong(results, ['b'])).toBe('Check-in opens on the event day, Sat 24 Apr. No one can be checked in or signed out before then.')
    expect(refusalAmong(results, ['c'])).toBe('Not checked in: consent isn’t confirmed')
    expect(refusalAmong(results, ['a'])).toBeNull()
    expect(refusalAmong(results, ['z'])).toBeNull()
    expect(refusalAmong(results, [])).toBeNull()
  })
  it('a walk-up matched to someone on the list is not a refusal when its check-in went through', () => {
    expect(refusalAmong(results, ['w', 'a'], ['w'])).toBeNull()
    expect(refusalAmong(results, ['w'])).toBe('Already on the list.')
  })
})
