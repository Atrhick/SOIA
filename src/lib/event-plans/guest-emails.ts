/**
 * Guest emails G1 to G8 (SPEC P3-4 "Emails"). Pure: each returns { subject, html }; the caller sends with
 * sendEmail (replyTo = the event lead's email) after primeEmailFooter(). Every value that came from a person
 * goes through esc(). Transactional: no prospect stop links (no prospectId). The footer says why the email came
 * ("you signed up for <event>"), not the Get Involved line ("you asked about a NowTransformed program").
 */
import { P, SMALL, appUrl, esc, footerHtml, layout } from '@/lib/get-involved/emails'
import { releaseDayWords } from './guest-consent'
import { listWords, placesOpenWords, plural, possessive, possessiveList, splitNames } from './guests'

export type Mail = { subject: string; html: string }
/** `eventDay` (yyyy-mm-dd), when given, lets a late request say "needed before the event starts". */
export type EventFacts = { eventName: string; whenText: string; location: string | null; priceNote: string | null; eventDay?: string }

export const consentLink = (token: string) => appUrl(`/event-consent/${token}`)
export const placeLink = (token: string) => appUrl(`/event-place/${token}`)
export const signupLink = (slug: string) => appUrl(`/event/${slug}`)

/** Subjects are plain text (no HTML), so only line breaks are removed. */
const subj = (s: string) => s.replace(/[\r\n]+/g, ' ').slice(0, 200)

const firstOf = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] || ''

const FOOT = 'text-align:center;color:#6b7280;font-size:12px;line-height:1.6;margin:4px 0 0'

/** Why this email came: "you signed up for X" to the guest, "<Child> was signed up for X" to a parent. */
export function guestFooterLine(event: { eventName: string }, childFirst?: string | null): string {
  return childFirst
    ? `You're getting this because ${esc(childFirst)} was signed up for ${esc(event.eventName)}.`
    : `You're getting this because you signed up for ${esc(event.eventName)}.`
}

/** layout() with the guest footer line in place of the Get Involved one. */
function frame(body: string, cta: { label: string; url: string } | undefined, after: string, event: { eventName: string }, childFirst?: string | null): string {
  const html = layout(body, cta, after, { audience: 'team' })
  const team = footerHtml({ audience: 'team' })
  const mine = team.replace('</p>', `</p>\n  <p style="${FOOT}">${guestFooterLine(event, childFirst)}</p>`)
  return html.replace(team, mine)
}

function whereWhen(e: EventFacts): string {
  return `${esc(e.whenText)}${e.location ? `, at ${esc(e.location)}` : ''}`
}

/** "Ana, Ben and Cal" (the shared listWords helper, QA A9). */
export const namesList = listWords

const isAre = (n: number) => (n > 1 ? 'are' : 'is')
/** "Max's place" / "Ana's and Ben's places" (QA F4, A9): `names` is one name or a listWords list. */
const placeOf = (names: string, n: number) => (n > 1 ? `${possessiveList(splitNames(names))} places` : `${possessive(names)} place`)
/** The same, HTML-escaped (each name is escaped, the apostrophe stays as typed). */
const escPos = (name: string) => `${esc(name)}'s`
const escPlaceOf = (names: string, n: number) => (n > 1 ? `${listWords(splitNames(names).map(escPos))} places` : `${escPos(names)} place`)
/** How many children a "Ana, Ben and Cal" list names. */
const countNames = (names: string) => (names.includes(' and ') ? splitNames(names).length : 1)

/**
 * P3-4a: "<First>'s place is held until a parent or guardian confirms ..." A late request (release day = the
 * event day) says the OK is needed before the event starts instead of naming a release day after it.
 */
export function heldLine(childFirst: string, parentEmail: string | null, releaseDay: string, eventDay?: string | null): string {
  const to = parentEmail ? `We've emailed ${parentEmail}. ` : ''
  if (eventDay && releaseDay >= eventDay) {
    return `${possessive(childFirst)} place is held until a parent or guardian confirms. ${to}We need the OK before the event starts on ${releaseDayWords(eventDay)}: without it, ${childFirst} can't be checked in.`
  }
  return `${possessive(childFirst)} place is held until a parent or guardian confirms. ${to}If it isn't confirmed by ${releaseDayWords(releaseDay)}, the place is released.`
}

/** The same for several children an adult signed up as their own (one link). */
function heldManyLine(names: string, many: boolean, releaseDay: string, eventDay?: string | null): string {
  const their = many ? 'Their places are' : `${possessive(names)} place is`
  if (eventDay && releaseDay >= eventDay) {
    return `${their} held until you confirm. We need your OK before the event starts on ${releaseDayWords(eventDay)}: without it, ${names} can't be checked in.`
  }
  return `${their} held until you confirm. If ${many ? "they aren't" : "it isn't"} confirmed by ${releaseDayWords(releaseDay)}, the ${many ? 'places are' : 'place is'} released.`
}

/** S6: a parent asked to confirm for a child another adult signed up. */
function bookedByLines(bookedBy: string, child: string): { intro: string; unknown: string } {
  return {
    intro: `${esc(bookedBy)} signed ${esc(child)} up and gave your name and email as ${escPos(child)} parent or guardian.`,
    unknown: `If you don't know this person, choose "No, remove ${escPos(child)} details" and we'll delete them.`,
  }
}

/** G1: an adult is signed up. */
export function signedUpEmail(p: { first: string; event: EventFacts; placeUrl: string }): Mail {
  return {
    subject: subj(`You're signed up for ${p.event.eventName}`),
    html: frame(
      `<p style="${P}">Hi ${esc(p.first)}, you're signed up for <strong>${esc(p.event.eventName)}</strong> on ${whereWhen(p.event)}.</p>
       ${p.event.priceNote ? `<p style="${P}">${esc(p.event.priceNote)}</p>` : ''}
       <p style="${P}">If your plans change, please cancel so someone on the waiting list can come.</p>`,
      { label: 'See or cancel my place', url: p.placeUrl },
      '',
      p.event
    ),
  }
}

/** "everyone on Pia's sign-up (3)" when a parent's child waits in a bigger group, else placesOpenWords. */
function parentPlacesOpen(childFirst: string, n: number, groupSize: number): string {
  if (groupSize > n) return `enough places open for everyone on ${possessive(childFirst)} sign-up (${groupSize})`
  return n > 1 ? 'enough places open for all of them' : 'a place opens'
}

/**
 * G2: on the waiting list. To an adult (`childFirsts` = EVERY under-18 on their sign-up form, QA B6; `confirmFor`
 * = the ones they are the parent of, asked to confirm later), or to a parent for an under-18 (`childFirst`;
 * `bookedBy` = the adult who signed the child up, when it wasn't the parent). `groupSize` = everyone on the form
 * (QA B7), so "enough places open for all of you (3)".
 */
export function waitlistEmail(p: {
  first: string
  event: EventFacts
  position: number
  placeUrl: string
  childFirst?: string | null
  childFirsts?: string[]
  confirmFor?: string[]
  bookedBy?: string | null
  groupSize?: number
}): Mail {
  const kids = p.childFirsts ?? []
  const confirmFor = p.confirmFor ?? kids
  if (p.childFirst) {
    const c = esc(p.childFirst)
    const n = countNames(p.childFirst)
    const by = p.bookedBy ? bookedByLines(p.bookedBy, p.childFirst) : null
    const opens = parentPlacesOpen(p.childFirst, n, p.groupSize ?? n)
    return {
      subject: subj(`${p.childFirst} ${isAre(n)} on the waiting list for ${p.event.eventName}`),
      html: frame(
        `<p style="${P}">Hi ${esc(p.first) || 'there'}, ${by ? `${by.intro} ` : ''}<strong>${esc(p.event.eventName)}</strong> on ${whereWhen(p.event)} is full right now, so ${c} ${isAre(n)} number ${p.position} on the waiting list.</p>
         <p style="${P}">We'll email you to confirm for ${c} when ${esc(opens)}. Because ${c} ${isAre(n)} under 18, we'll ask for your OK then.</p>
         ${by ? `<p style="${SMALL}">If you don't know this person, open the link and cancel ${escPlaceOf(p.childFirst, n)}, and we'll stop emailing you.</p>` : ''}`,
        { label: 'See or cancel', url: p.placeUrl },
        '',
        p.event,
        p.childFirst
      ),
    }
  }
  const names = namesList(kids)
  const size = p.groupSize ?? 1 + kids.length
  return {
    subject: subj(`You're on the waiting list for ${p.event.eventName}`),
    html: frame(
      `<p style="${P}">Hi ${esc(p.first)}, <strong>${esc(p.event.eventName)}</strong> on ${whereWhen(p.event)} is full right now. You're number ${p.position} on the waiting list${kids.length ? `, with ${esc(names)}` : ''}.</p>
       <p style="${P}">If ${placesOpenWords(size, 'IN_GROUP')}, we'll email you straight away, and ${plural(size, 'the place is yours', 'the places are yours')}.${confirmFor.length ? ` We'll ask you then to confirm for ${esc(namesList(confirmFor))}.` : ''}</p>`,
      { label: 'See or cancel', url: p.placeUrl },
      '',
      p.event
    ),
  }
}

/**
 * G3: a parent is asked to confirm one under-18 (or several, `childFirst` = "Ana and Ben", `count` = 2).
 * `bookedBy` (first and last name) when another adult signed the child up (S6).
 */
export function consentRequestEmail(p: {
  parentFirst: string
  childFirst: string
  event: EventFacts
  consentUrl: string
  releaseDay: string
  bookedBy?: string | null
  count?: number
}): Mail {
  const c = esc(p.childFirst)
  const n = p.count ?? 1
  const by = p.bookedBy ? bookedByLines(p.bookedBy, p.childFirst) : null
  const held = n > 1 ? heldManyLine(p.childFirst, true, p.releaseDay, p.event.eventDay).replace('held until you confirm', 'held until a parent or guardian confirms') : heldLine(p.childFirst, null, p.releaseDay, p.event.eventDay)
  return {
    subject: subj(`Please confirm ${p.childFirst} can come to ${p.event.eventName}`),
    html: frame(
      `<p style="${P}">Hi ${esc(p.parentFirst) || 'there'}, ${by ? by.intro : `${c} signed up for`} ${by ? `The event is <strong>${esc(p.event.eventName)}</strong>` : `<strong>${esc(p.event.eventName)}</strong>`} on ${whereWhen(p.event)}.</p>
       <p style="${P}">Because ${c} ${isAre(n)} under 18, we need your OK before ${n > 1 ? 'their places are' : `${escPlaceOf(p.childFirst, 1)} is`} confirmed. It takes about a minute. ${esc(held)}</p>
       <p style="${SMALL}">${by ? by.unknown : `If you weren't expecting this, open the link and choose "No, remove ${escPos(p.childFirst)} details", and we'll delete them.`}</p>`,
      { label: `Confirm for ${p.childFirst}`, url: p.consentUrl },
      '',
      p.event,
      p.childFirst
    ),
  }
}

/** G1 + G3b in ONE email: an adult signed up with their own children; confirming is the consent. */
export function adultWithChildrenEmail(p: {
  first: string
  childFirsts: string[]
  event: EventFacts
  consentUrl: string
  placeUrl: string
  releaseDay: string
  waitlisted: boolean
}): Mail {
  const names = namesList(p.childFirsts)
  const many = p.childFirsts.length > 1
  return {
    subject: subj(`Please confirm your place and ${placeOf(names, p.childFirsts.length)}`),
    html: frame(
      `<p style="${P}">Hi ${esc(p.first)}, ${p.waitlisted ? "you're on the waiting list" : "you're signed up"} for <strong>${esc(p.event.eventName)}</strong> on ${whereWhen(p.event)}, with ${esc(names)}.</p>
       <p style="${P}">Because ${esc(names)} ${isAre(p.childFirsts.length)} under 18, we need your OK as ${many ? 'their' : `${escPos(names)}`} parent or guardian before ${many ? 'their places are' : `${escPlaceOf(names, 1)} is`} confirmed. It takes about a minute: you'll name who collects them at the end of the day.</p>
       <p style="${P}">${esc(heldManyLine(names, many, p.releaseDay, p.event.eventDay))}</p>
       ${p.event.priceNote ? `<p style="${P}">${esc(p.event.priceNote)}</p>` : ''}
       <p style="${SMALL}"><a href="${esc(p.placeUrl)}" style="color:#0369a1">See or cancel your place</a>.</p>`,
      { label: `Confirm for ${names}`, url: p.consentUrl },
      '',
      p.event
    ),
  }
}

/**
 * QA N3: an adult already on the list signed up again and brought under-18s. They join the adult's sign-up.
 * - `own`: the adult's own children; with a place, the confirm link (`consentUrl`) is in this email;
 * - `others`: children with another parent (that parent was emailed separately);
 * - `waitlisted`: the new children wait (as one group, `position` on the list), so no link yet.
 */
export function childrenAddedEmail(p: {
  first: string
  own: string[]
  others: string[]
  event: EventFacts
  placeUrl: string
  consentUrl: string | null
  releaseDay: string
  waitlisted: boolean
  position: number
  /** QA B7: everyone waiting on this sign-up now (the adult too when `adultWaiting`), for "all of you (3)". */
  groupSize?: number
  adultWaiting?: boolean
}): Mail {
  const all = [...p.own, ...p.others]
  const allNames = namesList(all)
  const own = namesList(p.own)
  const many = p.own.length > 1
  const n = all.length
  const lines: string[] = [
    `<p style="${P}">Hi ${esc(p.first) || 'there'}, you're already signed up for <strong>${esc(p.event.eventName)}</strong> on ${whereWhen(p.event)}, so we've added ${esc(allNames)} to your sign-up.</p>`,
  ]
  if (p.waitlisted) {
    lines.push(
      `<p style="${P}">${p.adultWaiting ? `You're on the waiting list, so ${esc(allNames)} ${n > 1 ? 'wait' : 'waits'} with you as number ${p.position}` : `The event is full right now, so ${esc(allNames)} ${isAre(n)} number ${p.position} on the waiting list`}. If ${placesOpenWords(p.groupSize ?? (p.adultWaiting ? n + 1 : n), p.adultWaiting ? 'IN_GROUP' : 'NOT_IN_GROUP')}, we'll email you straight away.${p.own.length ? ` We'll ask you then to confirm for ${esc(own)}.` : ''}</p>`
    )
  } else if (p.own.length && p.consentUrl) {
    lines.push(
      `<p style="${P}">Because ${esc(own)} ${isAre(p.own.length)} under 18, we need your OK as ${many ? 'their' : escPos(own)} parent or guardian before ${many ? 'their places are' : `${escPlaceOf(own, 1)} is`} confirmed. It takes about a minute: you'll name who collects ${many ? 'them' : esc(own)} at the end of the day.</p>`,
      `<p style="${P}">${esc(heldManyLine(own, many, p.releaseDay, p.event.eventDay))}</p>`
    )
  }
  if (p.others.length) {
    const o = namesList(p.others)
    lines.push(`<p style="${P}">We've emailed ${esc(p.others.length > 1 ? 'the other parents' : `${possessive(o)} parent`)} to ${p.waitlisted ? 'let them know' : 'confirm'}.</p>`)
  }
  const confirmNow = !p.waitlisted && p.own.length > 0 && !!p.consentUrl
  if (confirmNow) lines.push(`<p style="${SMALL}"><a href="${esc(p.placeUrl)}" style="color:#0369a1">See or cancel your place</a>.</p>`)
  return {
    subject: subj(confirmNow ? `Please confirm ${placeOf(own, p.own.length)} at ${p.event.eventName}` : `We've added ${allNames} to your sign-up for ${p.event.eventName}`),
    html: frame(lines.join('\n       '), confirmNow ? { label: `Confirm for ${own}`, url: p.consentUrl as string } : { label: 'See or cancel', url: p.placeUrl }, '', p.event),
  }
}

/** G4: consent confirmed. */
export function consentConfirmedEmail(p: { parentFirst: string; childFirsts: string[]; pickup: string; event: EventFacts; placeUrl: string }): Mail {
  const names = namesList(p.childFirsts)
  const many = p.childFirsts.length > 1
  return {
    subject: subj(`${placeOf(names, p.childFirsts.length)} at ${p.event.eventName} ${many ? 'are' : 'is'} confirmed`),
    html: frame(
      `<p style="${P}">Thank you${p.parentFirst ? `, ${esc(p.parentFirst)}` : ''}. ${escPlaceOf(names, p.childFirsts.length)} ${many ? 'are' : 'is'} confirmed for <strong>${esc(p.event.eventName)}</strong> on ${whereWhen(p.event)}.</p>
       <p style="${P}">At the end of the day we'll hand ${esc(names)} only to ${esc(p.pickup)}.</p>`,
      { label: many ? 'See their places' : `See ${placeOf(p.childFirsts[0], 1)}`, url: p.placeUrl },
      '',
      p.event,
      names
    ),
  }
}

/** G5: day-3 / day-10 reminder while still pending. */
export function consentReminderEmail(p: { parentFirst: string; childFirst: string; event: EventFacts; consentUrl: string; releaseDay: string }): Mail {
  const late = !!p.event.eventDay && p.releaseDay >= p.event.eventDay
  const held = late
    ? `We need your OK before the event starts on ${releaseDayWords(p.event.eventDay as string)}: without it, ${p.childFirst} can't be checked in.`
    : `${placeOf(p.childFirst, 1)} is held until ${releaseDayWords(p.releaseDay)}. If it isn't confirmed by then, the place is released.`
  return {
    subject: subj(`Reminder: please confirm ${placeOf(p.childFirst, 1)}`),
    html: frame(
      `<p style="${P}">Hi ${esc(p.parentFirst) || 'there'}, we still need your OK for ${esc(p.childFirst)} to come to <strong>${esc(p.event.eventName)}</strong> on ${whereWhen(p.event)}.</p>
       <p style="${P}">${esc(held)}</p>`,
      { label: `Confirm for ${p.childFirst}`, url: p.consentUrl },
      `<p style="${SMALL}">If you weren't expecting this, open the link and choose "No, remove ${escPos(p.childFirst)} details".</p>`,
      p.event,
      p.childFirst
    ),
  }
}

/** G6: released at expiry (once). */
export function consentExpiredEmail(p: { parentFirst: string; childFirst: string; event: EventFacts; signupUrl: string | null }): Mail {
  return {
    subject: subj(`${placeOf(p.childFirst, 1)} at ${p.event.eventName} has been released`),
    html: frame(
      `<p style="${P}">Hi ${esc(p.parentFirst) || 'there'}, we didn't hear back, so we've released ${escPlaceOf(p.childFirst, 1)} at <strong>${esc(p.event.eventName)}</strong>.</p>
       ${p.signupUrl ? `<p style="${P}">If ${esc(p.childFirst)} still wants to come, sign up again: <a href="${esc(p.signupUrl)}" style="color:#0369a1">${esc(p.signupUrl)}</a>.</p>` : ''}`,
      undefined,
      '',
      p.event,
      p.childFirst
    ),
  }
}

/**
 * G7: a place opened up.
 * - `minor`: to a parent; the place is for one child or several from one sign-up (`childFirst` "Ana and Ben",
 *   `count`), with the consent button; `bookedBy` when another adult signed them up.
 * - `children`: to an adult whose own under-18s moved up with them: one email, one confirm link for all of them.
 */
export function placeOpenedEmail(p: {
  first: string
  event: EventFacts
  placeUrl: string
  minor: { childFirst: string; consentUrl: string; releaseDay: string; count?: number; bookedBy?: string | null } | null
  children?: { childFirsts: string[]; consentUrl: string; releaseDay: string } | null
}): Mail {
  if (p.minor) {
    const c = esc(p.minor.childFirst)
    const n = p.minor.count ?? 1
    const by = p.minor.bookedBy ? bookedByLines(p.minor.bookedBy, p.minor.childFirst) : null
    const held = n > 1
      ? heldManyLine(p.minor.childFirst, true, p.minor.releaseDay, p.event.eventDay).replace('held until you confirm', 'held until a parent or guardian confirms')
      : heldLine(p.minor.childFirst, null, p.minor.releaseDay, p.event.eventDay)
    return {
      subject: subj(`A place opened up at ${p.event.eventName}`),
      html: frame(
        `<p style="${P}">Good news, ${esc(p.first) || 'there'}: ${n > 1 ? 'places' : 'a place'} opened up at <strong>${esc(p.event.eventName)}</strong> on ${whereWhen(p.event)}, and ${n > 1 ? "they're" : "it's"} ${listWords(splitNames(p.minor.childFirst).map(escPos))}.${by ? ` ${by.intro}` : ''}</p>
         <p style="${P}">Because ${c} ${isAre(n)} under 18, we still need your OK. ${esc(held)}</p>
         ${by ? `<p style="${SMALL}">${by.unknown}</p>` : ''}`,
        { label: `Confirm for ${p.minor.childFirst}`, url: p.minor.consentUrl },
        '',
        p.event,
        p.minor.childFirst
      ),
    }
  }
  if (p.children && p.children.childFirsts.length) {
    const names = namesList(p.children.childFirsts)
    const many = p.children.childFirsts.length > 1
    return {
      subject: subj(`Places opened up at ${p.event.eventName}`),
      html: frame(
        `<p style="${P}">Good news, ${esc(p.first)}: places opened up at <strong>${esc(p.event.eventName)}</strong> on ${whereWhen(p.event)} for you and ${esc(names)}.</p>
         <p style="${P}">Because ${esc(names)} ${isAre(p.children.childFirsts.length)} under 18, we need your OK as ${many ? 'their' : escPos(names)} parent or guardian before ${many ? 'their places are' : `${escPlaceOf(names, 1)} is`} confirmed. It takes about a minute: you'll name who collects them at the end of the day.</p>
         <p style="${P}">${esc(heldManyLine(names, many, p.children.releaseDay, p.event.eventDay))}</p>
         ${p.event.priceNote ? `<p style="${P}">${esc(p.event.priceNote)}</p>` : ''}
         <p style="${SMALL}">If you can't come after all, please cancel so the next person can: <a href="${esc(p.placeUrl)}" style="color:#0369a1">see or cancel your place</a>.</p>`,
        { label: `Confirm for ${names}`, url: p.children.consentUrl },
        '',
        p.event
      ),
    }
  }
  return {
    subject: subj(`A place opened up at ${p.event.eventName}`),
    html: frame(
      `<p style="${P}">Good news, ${esc(p.first)}: a place opened up at <strong>${esc(p.event.eventName)}</strong> on ${whereWhen(p.event)}, and it's yours.</p>
       ${p.event.priceNote ? `<p style="${P}">${esc(p.event.priceNote)}</p>` : ''}
       <p style="${P}">If you can't come after all, please cancel so the next person can.</p>`,
      { label: 'See or cancel my place', url: p.placeUrl },
      '',
      p.event
    ),
  }
}

/**
 * G8: a place is cancelled. By staff, or (`byYou`, QA A11) by the guest or parent on their "my place" page, as a
 * confirmation. "your place and Uli's and Vin's places" (QA A9).
 */
export function placeCancelledEmail(p: { first: string; childFirst: string | null; event: EventFacts; alsoChildren?: string[]; byYou?: boolean; signupUrl?: string | null }): Mail {
  const kids = p.childFirst ? [] : p.alsoChildren ?? []
  const whose = p.childFirst ? escPlaceOf(p.childFirst, 1) : kids.length ? `your place and ${escPlaceOf(listWords(kids), kids.length)}` : 'your place'
  const after = p.byYou
    ? `<p style="${P}">${p.signupUrl ? `If your plans change again, you can sign up again while sign-up is open: <a href="${esc(p.signupUrl)}" style="color:#0369a1">${esc(p.signupUrl)}</a>.` : 'Thank you for letting us know.'}</p>
       <p style="${SMALL}">If you didn't cancel this, reply to this email.</p>`
    : `<p style="${P}">If you think this is a mistake, reply to this email.</p>`
  return {
    subject: subj(kids.length ? `Your places at ${p.event.eventName} are cancelled` : `${p.childFirst ? possessive(p.childFirst) : 'Your'} place at ${p.event.eventName} is cancelled`),
    html: frame(
      `<p style="${P}">Hi ${esc(p.first) || 'there'}, ${p.byYou ? 'as you asked, ' : ''}${whose} at <strong>${esc(p.event.eventName)}</strong> on ${whereWhen(p.event)} ${kids.length ? 'have' : 'has'} been cancelled.</p>
       ${after}`,
      undefined,
      '',
      p.event,
      p.childFirst
    ),
  }
}

export const addLink = (token: string) => appUrl(`/event-place/add/${token}`)

/**
 * QA A1/A2: someone signed up with an email already on the list and asked to bring under-18s. Nothing changed;
 * this goes ONLY to the address on file (so it may greet by the stored name) and holds the one-use "Add" link.
 * `outcome` says what would happen to the children if the owner adds them now.
 */
export function addChildrenRequestEmail(p: {
  first: string
  childFirsts: string[]
  event: EventFacts
  addUrl: string
  outcome: 'PLACE' | 'WAIT_WITH_YOU' | 'WAITLIST'
  /** The group number on the waiting list they would have (WAIT_WITH_YOU, WAITLIST). */
  position: number | null
  /**
   * QA D2: which of `childFirsts` are the signer's own (parent email = this address, see isOwnChild) and which
   * have another parent. Decided by email, never by the "mine" tick, so each child gets the right wording.
   */
  own: string[]
  others: string[]
  linkDays: number
  /**
   * QA B7: the whole waiting group once they are added (WAIT_WITH_YOU: the adult, anyone already waiting with
   * them and these children), for "when enough places open for all of you (3)".
   */
  groupSize?: number
}): Mail {
  const names = listWords(p.childFirsts)
  const n = p.childFirsts.length
  const them = n > 1 ? 'them' : esc(names)
  const opens = p.outcome === 'WAIT_WITH_YOU' ? placesOpenWords(p.groupSize ?? n + 1, 'IN_GROUP') : placesOpenWords(n, 'NOT_IN_GROUP')
  const what = p.outcome === 'PLACE'
    ? `There's room right now, so if you add ${them}, ${esc(names)} ${n > 1 ? 'get places' : 'gets a place'} straight away (if ${plural(n, 'the place is', 'the places are')} still free when you click).`
    : p.outcome === 'WAIT_WITH_YOU'
      ? `You're on the waiting list${p.position ? ` (number ${p.position})` : ''}, so if you add ${them}, ${esc(names)} ${isAre(n)} added to your place in the queue and ${n > 1 ? 'wait' : 'waits'} with you. We'll email you when ${opens}.`
      : `The event is full right now${p.position ? `, so if you add ${them}, ${esc(names)} ${n > 1 ? 'go' : 'goes'} on the waiting list as number ${p.position}` : `, so if you add ${them}, ${esc(names)} ${n > 1 ? 'go' : 'goes'} on the waiting list`}. We'll email you when ${opens}.`
  // QA D2: a mixed group names each child, so the reader knows who they confirm for and who another parent does.
  const mixed = p.own.length > 0 && p.others.length > 0
  const ownNames = namesList(p.own)
  const otherNames = namesList(p.others)
  const ownMany = p.own.length > 1
  const consent = [
    // QA C7: the sentence before already says when places open; "then" points back to it (said once, not twice).
    p.own.length
      ? mixed
        ? `Because ${esc(ownNames)} ${isAre(p.own.length)} under 18, we'll then ask you, as ${ownMany ? 'their' : escPos(ownNames)} parent or guardian, to confirm.`
        : `Because they're under 18, we'll then ask you, as their parent or guardian, to confirm.`
      : '',
    p.others.length
      ? mixed
        ? `For ${esc(otherNames)}, we'll ${p.outcome === 'PLACE' ? 'then email the parent named on the form to confirm' : 'let the parent named on the form know'}.`
        : `We'll ${p.outcome === 'PLACE' ? 'then email the parent named on the form to confirm' : 'let the parent named on the form know'}.`
      : '',
  ].filter(Boolean).join(' ')
  return {
    subject: subj(`Add ${names} to your sign-up for ${p.event.eventName}?`),
    html: frame(
      `<p style="${P}">Hi ${esc(p.first) || 'there'}, someone asked to add ${esc(names)} to your sign-up for <strong>${esc(p.event.eventName)}</strong> on ${whereWhen(p.event)}.</p>
       <p style="${P}">If this was you, choose <strong>Add ${esc(names)}</strong>. Otherwise ignore this email, and nothing changes.</p>
       <p style="${P}">${what}${consent ? ` ${consent}` : ''}</p>
       <p style="${SMALL}">The link works once, for ${p.linkDays} days.</p>`,
      { label: `Add ${names}`, url: p.addUrl },
      '',
      p.event
    ),
  }
}

/**
 * The same person signs up again: nothing new is revealed on the page; this email holds the place link.
 * `first` is the name we already have on file. For an under-18 (`childFirst`), it goes to the parent.
 */
export function alreadySignedUpEmail(p: { first: string; event: EventFacts; placeUrl: string; childFirst?: string | null }): Mail {
  if (p.childFirst) {
    const c = esc(p.childFirst)
    const n = countNames(p.childFirst)
    return {
      subject: subj(`${p.childFirst} ${isAre(n)} already signed up for ${p.event.eventName}`),
      html: frame(
        `<p style="${P}">Hi ${esc(p.first) || 'there'}, someone just tried to sign ${c} up for <strong>${esc(p.event.eventName)}</strong> with your email address as the parent's, and ${c} ${isAre(n)} already on the list.</p>
         <p style="${P}">Use the button to see ${escPlaceOf(p.childFirst, n)} or cancel ${n > 1 ? 'them' : 'it'}. If this wasn't expected, you can ignore this email.</p>`,
        { label: `See ${placeOf(p.childFirst, n)}`, url: p.placeUrl },
        '',
        p.event,
        p.childFirst
      ),
    }
  }
  return {
    subject: subj(`You're already signed up for ${p.event.eventName}`),
    html: frame(
      `<p style="${P}">Hi ${esc(p.first) || 'there'}, someone just tried to sign up for <strong>${esc(p.event.eventName)}</strong> with this email address, and you're already on the list.</p>
       <p style="${P}">Use the button to see your place or cancel it. If this wasn't you, you can ignore this email.</p>`,
      { label: 'See my place', url: p.placeUrl },
      '',
      p.event
    ),
  }
}

export { firstOf }
