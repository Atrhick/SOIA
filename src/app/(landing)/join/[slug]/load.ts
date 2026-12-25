/**
 * Data for the sign-up page (/join/[slug] and /join/[slug]/[program]). Server only.
 * Everything returned is plain JSON (dates formatted here) for the client component.
 */
import { userDisplayName } from '@/lib/get-involved/server'
import { inviterRoleOf } from '@/lib/get-involved/core'
import { invitePrograms, programDisplay, programForSignup } from '@/lib/get-involved/program-welcome-server'
import { parseOfferPage, type OfferPage } from '@/lib/get-involved/offer-page'
import { prisma } from '@/lib/prisma'
import { getInviteProfile, getOutreachSettings, getSignupOffer, nextMonthStart, smsEnabled } from '@/lib/get-involved/offer'
import type { SignupPageProps } from '@/components/get-involved/signup/signup-page'

const CHANNELS = ['text', 'whatsapp', 'email', 'dm', 'post', 'parent']

/** ?via= share channel: only the known values, lowercased; anything else is dropped. */
export function viaParam(v: string | string[] | undefined): string | null {
  const s = (Array.isArray(v) ? v[0] : v ?? '').trim().toLowerCase()
  return CHANNELS.includes(s) ? s : null
}

/** ?inv= token of an "Email them for me" invitation: shape check only (the sign-up action looks it up). */
export function invParam(v: string | string[] | undefined): string | null {
  const s = (Array.isArray(v) ? v[0] : v ?? '').trim()
  return /^[A-Za-z0-9_-]{8,100}$/.test(s) ? s : null
}

export async function loadSignupPage(inviter: { id: string; role: string; extraRoles?: readonly string[] | null }, slug: string, programSlug: string | null, via: string | null, inv: string | null = null): Promise<SignupPageProps> {
  const [name, profile, settings] = await Promise.all([userDisplayName(inviter.id), getInviteProfile(inviter.id), getOutreachSettings()])
  // With a program link that program; otherwise the inviter's chosen program, then their latest with an approved note.
  const program = await programForSignup(inviter.id, programSlug).catch(() => null)
  const [display, offer] = program
    ? await Promise.all([programDisplay(program.id).catch(() => null), getSignupOffer(program.id).catch(() => null)])
    : [null, null]
  // Public page: an under-18 shows as first name + last initial.
  const full = name?.public ?? 'A NowTransformed member'
  const initials = full.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => (w?.[0] || '?').toUpperCase()).join('') || '?'
  return {
    slug,
    via,
    inv,
    inviter: {
      name: full,
      first: name?.first ?? full,
      roleLabel: inviterRoleOf(inviter) === 'COACH' ? 'NowTransformed coach' : 'NowTransformed ambassador',
      photoUrl: profile?.photoUrl ?? null,
      initials,
      why: profile?.why?.trim() || null,
    },
    program: program
      ? { slug: programSlug ? program.slug : null, label: display?.label ?? program.name, headline: display?.headline ?? null, bullets: display?.bullets ?? [] }
      : null,
    offer: offer
      ? {
          // No prices or seat counts: those are for the team on the call.
          reason: offer.reason?.trim() || null,
          seatsOpen: offer.seatsLeft > 0,
          reopens: new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(nextMonthStart()),
        }
      : null,
    smsOn: smsEnabled(),
    mailingAddress: settings.mailingAddress.trim(),
  }
}

export interface OfferLandingData {
  page: OfferPage
  /** Who runs it, for "More from ..." and the footer. */
  business: string
  /** The owner's other live offerings, linked on the same inviter link. */
  more: { label: string; href: string }[]
}

/** The landing page for an offering, or null when it has none (or the saved page doesn't check out). */
export async function loadOfferLanding(programId: string, inviterId: string, slug: string, qs: string): Promise<OfferLandingData | null> {
  const p = await prisma.coachProgram.findUnique({ where: { id: programId }, select: { offerPage: true, organization: true, playbook: { select: { businessName: true } } } })
  const page = parseOfferPage(p?.offerPage)
  if (!p || !page) return null
  const others = (await invitePrograms(inviterId).catch(() => [])).filter((o) => o.id !== programId).slice(0, 6)
  return {
    page,
    business: p.playbook?.businessName?.trim() || p.organization?.trim() || 'NowTRANSFORMED',
    more: others.map((o) => ({ label: o.label, href: `/join/${encodeURIComponent(slug)}/${encodeURIComponent(o.slug)}${qs ? `?${qs}` : ''}` })),
  }
}
