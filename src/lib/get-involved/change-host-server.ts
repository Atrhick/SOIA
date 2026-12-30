/**
 * Change host on a booked discovery call (Package B). Server only, NOT 'use server'. Rules in change-host.ts.
 * The change is one guarded write inside the booking lock: still BOOKED, not started, same old host, and the new
 * host still allowed, with a link, and not busy with another call at that time.
 */
import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { sendEmail } from '@/lib/email'
import { sendPushToUser } from '@/lib/push'
import { ageRangeLabel, type AgeRangeValue } from './core'
import { canChangeHost, canPickHost, hostFit, sortHosts, type HostFit } from './change-host'
import { busyBlocks, callsPathFor, eligibleHosts, journeyUrl, userDisplayName } from './server'
import { blockedDaysByUser, lockBookings } from './discovery-slots'
import * as mail from './emails'

export interface HostOption { userId: string; name: string; fit: HostFit }

/** Hosts allowed for this call's age range (current host left out), each with how they fit the time. */
export async function hostOptionsFor(callId: string, now = new Date(), db: Prisma.TransactionClient | typeof prisma = prisma): Promise<{ options: HostOption[]; currentHostId: string | null } | null> {
  const call = await db.discoveryCall.findUnique({ where: { id: callId }, select: { id: true, status: true, startsAt: true, endsAt: true, hostId: true, prospect: { select: { ageRange: true } } } })
  if (!call || !canChangeHost(call, now)) return null
  const hosts = (await eligibleHosts(call.prospect.ageRange as AgeRangeValue | null)).filter((h) => h.userId !== call.hostId)
  const [busy, blocked] = await Promise.all([busyBlocks(hosts.map((h) => h.userId), now, call.id, db), blockedDaysByUser(hosts, now, db)])
  const options = hosts.map((h) => ({
    userId: h.userId,
    name: h.displayName,
    fit: hostFit(call, { userId: h.userId, timezone: h.timezone, meetingUrl: h.meetingUrl, availability: h.availability, blockedDays: blocked.get(h.userId) ?? [] }, busy),
  }))
  return { options: sortHosts(options), currentHostId: call.hostId }
}

export type ChangeHostError = 'GONE' | 'CHANGED' | 'NOT_ALLOWED' | 'BUSY' | 'NO_LINK' | 'NEEDS_CHECK'

export const CHANGE_HOST_ERROR: Record<ChangeHostError, string> = {
  GONE: 'Only upcoming booked calls can have their host changed.',
  CHANGED: 'This call just changed. Reload the page.',
  NOT_ALLOWED: "That host can't take this call (age range, paused or not Ready).",
  BUSY: 'That host has another call at that time.',
  NO_LINK: "That host has no meeting link yet, so they can't be picked.",
  NEEDS_CHECK: "That time is on their day off or outside their times. Tick \"I've checked with them\" first.",
}

export async function changeHost(callId: string, input: { hostUserId: string; checked: boolean; expectedHostId: string | null }, adminId: string, now = new Date()): Promise<{ ok: true } | { ok: false; error: ChangeHostError }> {
  let before: { hostId: string | null } | null = null
  try {
    await prisma.$transaction(async (tx) => {
      await lockBookings(tx)
      const cur = await tx.discoveryCall.findUnique({ where: { id: callId }, select: { status: true, startsAt: true, hostId: true } })
      if (!cur || !canChangeHost(cur, now)) throw new Error('GONE')
      if (cur.hostId !== input.expectedHostId) throw new Error('CHANGED')
      const opts = await hostOptionsFor(callId, now, tx)
      const pick = opts?.options.find((o) => o.userId === input.hostUserId)
      if (!pick) throw new Error('NOT_ALLOWED')
      if (pick.fit === 'BUSY_CALL') throw new Error('BUSY')
      if (pick.fit === 'NO_LINK') throw new Error('NO_LINK')
      if (!canPickHost(pick.fit, input.checked)) throw new Error('NEEDS_CHECK')
      const host = await tx.discoveryHost.findUnique({ where: { userId: input.hostUserId }, select: { meetingUrl: true } })
      const r = await tx.discoveryCall.updateMany({
        where: { id: callId, status: 'BOOKED', hostId: cur.hostId },
        data: { hostId: input.hostUserId, meetingUrl: host!.meetingUrl!.trim(), calendarSequence: { increment: 1 } },
      })
      if (r.count !== 1) throw new Error('CHANGED')
      await tx.auditLog.create({ data: { userId: adminId, action: 'DISCOVERY_CALL_HOST_CHANGED', entityType: 'DiscoveryCall', entityId: callId, details: JSON.stringify({ fromHostId: cur.hostId, toHostId: input.hostUserId, fit: pick.fit, checked: input.checked }) } })
      before = { hostId: cur.hostId }
    })
  } catch (e) {
    const code = e instanceof Error ? e.message : ''
    if (['GONE', 'CHANGED', 'NOT_ALLOWED', 'BUSY', 'NO_LINK', 'NEEDS_CHECK'].includes(code)) return { ok: false, error: code as ChangeHostError }
    throw e
  }
  await afterHostChange(callId, before!.hostId)
  return { ok: true }
}

/** The person (and the parent for 17 and under), the new host and the old host. Never throws. */
export async function afterHostChange(callId: string, oldHostId: string | null): Promise<void> {
  try {
    const c = await prisma.discoveryCall.findUnique({ where: { id: callId }, include: { prospect: true } })
    if (!c || !c.hostId) return
    const p = c.prospect
    const minor = p.ageRange === 'UNDER_18'
    const host = await userDisplayName(c.hostId)
    const token = p.journeyToken ?? ''
    const base = { firstName: p.firstName, startsAt: c.startsAt, tz: c.timezone, hostName: host?.full ?? 'our team', meetingUrl: c.meetingUrl, manageUrl: journeyUrl(token), calendarUrl: mail.appUrl(`/discovery/${token}/calendar`), prospectId: p.id }
    await sendEmail({ to: p.email, ...mail.hostChangedEmail(base) }).catch((e) => console.error('[CHANGE-HOST] person email failed', e))
    if (minor && p.parentEmail) await sendEmail({ to: p.parentEmail, ...mail.hostChangedEmail({ ...base, parent: { first: (p.parentName ?? '').split(' ')[0] || 'Hi' } }) }).catch((e) => console.error('[CHANGE-HOST] parent email failed', e))
    const parent = minor && p.parentName && p.parentEmail ? { name: p.parentName, email: p.parentEmail, phone: p.parentPhone } : null
    const name = `${p.firstName} ${p.lastName}`.trim()
    const tellHost = async (userId: string, kind: 'new' | 'reassigned') => {
      const h = await userDisplayName(userId)
      if (!h) return
      const path = callsPathFor(h.role)
      const title = kind === 'new' ? `You're now hosting ${name}'s discovery call` : `${name}'s discovery call moved to another host`
      await prisma.adminNotification.create({ data: { userId, type: 'PROSPECT_STATUS_CHANGED', title, message: kind === 'new' ? 'An admin gave you this call. It is on your calls page.' : "An admin gave this call to another host. You don't need to do anything.", entityType: 'DiscoveryCall', entityId: callId, actionUrl: path } }).catch(() => null)
      if (kind === 'new') await sendPushToUser(userId, { title, body: 'Open your calls page.', url: path, tag: `call-host-${callId}` }).catch(() => 0)
      await sendEmail({ to: h.email, ...mail.hostCallEmail({ kind, hostName: h.first, prospectName: name, startsAt: c.startsAt, ageLabel: ageRangeLabel(p.ageRange), inviterName: null, phone: p.phone, parent: kind === 'new' ? parent : null, callsUrl: mail.appUrl(path), tz: h.tz }) }).catch((e) => console.error('[CHANGE-HOST] host email failed', e))
    }
    await tellHost(c.hostId, 'new')
    if (oldHostId && oldHostId !== c.hostId) await tellHost(oldHostId, 'reassigned')
  } catch (e) {
    console.error('[CHANGE-HOST] notices failed', e)
  }
}
