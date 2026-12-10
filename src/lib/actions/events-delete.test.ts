import { beforeEach, describe, expect, it, vi } from 'vitest'

// QA 2026-12-09: deleting an Event with an EventPlan (archived or not) left the plan's Project, tasks and channels
// behind. deleteEvent now refuses whenever a plan exists.
const { state, db } = vi.hoisted(() => {
  const state = {
    session: null as null | { user: { id: string; role: string } },
    plan: null as null | { id: string; archivedAt: Date | null },
  }
  const db = {
    eventPlan: { findUnique: vi.fn(async () => state.plan) },
    event: { delete: vi.fn(async () => ({})) },
  }
  return { state, db }
})

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => state.session) }))
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/event-plans/server', () => ({ movePlanForEvent: vi.fn() }))

import { deleteEvent } from './events'

beforeEach(() => {
  vi.clearAllMocks()
  state.session = { user: { id: 'admin', role: 'ADMIN' } }
  state.plan = null
})

describe('deleteEvent', () => {
  it('refuses an event that has a plan and deletes nothing', async () => {
    state.plan = { id: 'P1', archivedAt: null }
    expect(await deleteEvent('e1')).toEqual({
      error: "This event has a plan, so it can't be deleted. Open the plan to archive it instead.",
    })
    expect(db.eventPlan.findUnique).toHaveBeenCalledWith({ where: { eventId: 'e1' }, select: { id: true, archivedAt: true } })
    expect(db.event.delete).not.toHaveBeenCalled()
  })

  it('says the plan is archived when it is, and deletes nothing', async () => {
    state.plan = { id: 'P1', archivedAt: new Date('2026-12-01T00:00:00Z') }
    expect(await deleteEvent('e1')).toEqual({
      error: "Its plan is archived. Plans are kept for the record, so the event can't be deleted.",
    })
    expect(db.event.delete).not.toHaveBeenCalled()
  })

  it('deletes an event with no plan', async () => {
    expect(await deleteEvent('e2')).toEqual({ success: true })
    expect(db.event.delete).toHaveBeenCalledWith({ where: { id: 'e2' } })
  })

  it('non-admins cannot delete', async () => {
    state.session = { user: { id: 'c', role: 'COACH' } }
    expect(await deleteEvent('e2')).toEqual({ error: 'Unauthorized' })
    expect(db.event.delete).not.toHaveBeenCalled()
  })
})
