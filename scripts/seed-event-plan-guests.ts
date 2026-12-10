/**
 * Phase 3 guest sample data for LOCAL testing (docs/conference-planning/BUILD-PHASE3.md "Seeds", GUESTS).
 *
 *   npx tsx scripts/seed-event-plan-guests.ts
 *
 * - LOCAL ONLY: the same guard as scripts/seed-event-plan-sample.ts (localhost and the repo's .env database).
 * - Runs after seed-event-plan-sample.ts (and -people, -budget, -ros). Safe to run twice: it replaces every guest
 *   and upload batch on the "Leadership Summit 2027" plan, and changes no other plan.
 *
 * What it makes on Leadership Summit 2027:
 * - sign-up open at /event/leadership-summit-2027, price note "Adults $25, paid at the door · under-18 places are free";
 * - 41 registered = 12 adults + 29 under-18s (24 CONFIRMED incl. "Jordan" with a pickup adult, 3 PENDING,
 *   2 MISSING from an "upload" batch), 1 cancelled adult;
 * - QA D3: the places are set to exactly the registered count (41), so the event is FULL and the waiting list is
 *   consistent: 4 waiting groups (Morgan Hale + under-18 Riley at the head, M3; then 3 adults on their own).
 *   A waiting list only exists when there is no free place, so "41 of 150" plus a queue could not both be true;
 *   keeping the 41 (and its 12 + 29 split, which the Budget, People and Run of show screens show) reads more
 *   naturally than inventing 109 more guests to fill 150.
 * - Invented names; every email is @example.com. Prints one consent link and one place link.
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { randomUUID } from 'crypto'
import { databaseUrl, isLocalDatabase } from './program-info/db'

function envFileUrl(): string | null {
  try {
    const line = readFileSync(resolve(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).find((l) => /^\s*DATABASE_URL\s*=/.test(l))
    return line?.split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '') || null
  } catch {
    return null
  }
}

function guard() {
  const url = new URL(databaseUrl())
  const host = url.hostname
  const local = ['localhost', '127.0.0.1'].includes(host) && isLocalDatabase(url.toString(), envFileUrl())
  console.log(`Database: ${host}:${url.port || '5432'}${url.pathname} (${local ? 'local' : 'REMOTE'})`)
  if (!local) {
    console.error('Refusing to run: this script only writes to the local database (localhost:5432 from .env).')
    process.exit(1)
  }
}

const EVENT_NAME = 'Leadership Summit 2027'
const SLUG = 'leadership-summit-2027'
const DAY = 86_400_000

const FIRST = ['Ana', 'Ben', 'Cara', 'Dev', 'Eli', 'Fay', 'Gus', 'Hana', 'Ivo', 'Jade', 'Kofi', 'Lia', 'Milo', 'Nia', 'Omar', 'Pia', 'Quin', 'Rosa', 'Sol', 'Tia', 'Uma', 'Vic', 'Wren', 'Xan', 'Yara', 'Zed', 'Ada', 'Bea', 'Cy', 'Dot', 'Eve', 'Fin', 'Gia', 'Hal', 'Ida', 'Jay', 'Kai', 'Lou', 'Max', 'Ned', 'Oda', 'Pam', 'Rae', 'Sid']
const LAST = ['Abara', 'Brook', 'Castillo', 'Dunn', 'Ekwueme', 'Fischer', 'Garza', 'Hale', 'Ito', 'Juma', 'Kaur', 'Lund', 'Mensah', 'Novak', 'Okafor', 'Price', 'Quist', 'Reyes', 'Sato', 'Tran']

/**
 * The links must be signed with the same secret the dev server uses (Next reads .env, then .env.local wins), so
 * load NEXTAUTH_SECRET / GUEST_LINK_SECRET / APP_URL the same way before anything makes a token.
 */
function loadAppEnv() {
  const vals: Record<string, string> = {}
  for (const file of ['.env', '.env.local']) {
    try {
      for (const line of readFileSync(resolve(__dirname, '..', file), 'utf8').split(/\r?\n/)) {
        const m = /^\s*(NEXTAUTH_SECRET|AUTH_SECRET|GUEST_LINK_SECRET|APP_URL|NEXTAUTH_URL)\s*=\s*(.*)$/.exec(line)
        if (m) vals[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
      }
    } catch {
      // no such file
    }
  }
  for (const [k, v] of Object.entries(vals)) if (!process.env[k]) process.env[k] = v
}

async function main() {
  guard()
  loadAppEnv()
  const { prisma } = await import('../src/lib/prisma')
  const { consentTokenFor, hashToken, placeTokenFor } = await import('../src/lib/event-plans/guest-consent')
  const { dedupeKey } = await import('../src/lib/event-plans/guests')
  const { consentLink, placeLink } = await import('../src/lib/event-plans/guest-emails')

  try {
    const plan = await prisma.eventPlan.findFirst({ where: { event: { name: EVENT_NAME } }, select: { id: true, eventLeadId: true, safeguardingLeadId: true } })
    if (!plan) {
      console.error(`No plan for "${EVENT_NAME}". Run scripts/seed-event-plan-sample.ts first.`)
      process.exit(1)
    }
    if (!plan.safeguardingLeadId) console.warn('Note: the plan has no safeguarding lead, so new under-18 guests would be refused.')

    // Replace our own rows.
    await prisma.eventGuest.deleteMany({ where: { planId: plan.id } })
    await prisma.guestImportBatch.deleteMany({ where: { planId: plan.id } })

    type Spec = { kind: 'ADULT' | 'MINOR'; status: 'REGISTERED' | 'WAITLISTED' | 'CANCELLED'; consent?: 'CONFIRMED' | 'PENDING' | 'MISSING'; upload?: boolean; jordan?: boolean }
    const specs: Spec[] = [
      ...Array.from({ length: 12 }, () => ({ kind: 'ADULT' as const, status: 'REGISTERED' as const })),
      { kind: 'MINOR', status: 'REGISTERED', consent: 'CONFIRMED', jordan: true },
      ...Array.from({ length: 23 }, () => ({ kind: 'MINOR' as const, status: 'REGISTERED' as const, consent: 'CONFIRMED' as const })),
      ...Array.from({ length: 3 }, () => ({ kind: 'MINOR' as const, status: 'REGISTERED' as const, consent: 'PENDING' as const })),
      ...Array.from({ length: 2 }, () => ({ kind: 'MINOR' as const, status: 'REGISTERED' as const, consent: 'MISSING' as const, upload: true })),
      ...Array.from({ length: 3 }, () => ({ kind: 'ADULT' as const, status: 'WAITLISTED' as const })),
      { kind: 'ADULT', status: 'CANCELLED' },
    ]
    // QA D3: a waiting list only makes sense when the event is full, so the places = the registered guests (41).
    const places = specs.filter((s) => s.status === 'REGISTERED').length

    // Another plan may hold the slug from an older run. Leave that plan alone (QA's other events) and keep ours as is.
    const slugTaken = await prisma.eventPlan.findFirst({ where: { signupSlug: SLUG, NOT: { id: plan.id } }, select: { id: true } })
    if (slugTaken) console.warn(`Note: another plan already uses /event/${SLUG}; this plan's sign-up address was left unchanged.`)
    await prisma.eventPlan.update({
      where: { id: plan.id },
      data: {
        guestCapacity: places, signupOpen: true, ...(slugTaken ? {} : { signupSlug: SLUG }), signupClosesOn: null, minorsWelcome: true,
        guestPriceNote: 'Adults $25, paid at the door · under-18 places are free',
        signupIntro: 'A day of workshops, youth showcases and talks for young leaders and the adults who back them. Lunch is included.',
      },
    })
    // The guest team flag on Registration (older sample plans were made before the flag existed).
    await prisma.planTeam.updateMany({ where: { planId: plan.id, name: { contains: 'Registration', mode: 'insensitive' } }, data: { handlesGuests: true } })

    const batch = await prisma.guestImportBatch.create({ data: { planId: plan.id, fileName: 'school-group.csv', rows: 2, added: 2, skipped: 0, createdById: plan.eventLeadId } })
    const now = Date.now()
    let n = 0
    const name = () => {
      const i = n++
      return { firstName: FIRST[i % FIRST.length], lastName: LAST[(i * 7) % LAST.length] }
    }
    const links: { consent: string | null; place: string | null } = { consent: null, place: null }

    let seq = (await prisma.eventPlan.findUnique({ where: { id: plan.id }, select: { guestSeq: true } }))?.guestSeq ?? 0
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i]
      const id = randomUUID()
      const createdAt = new Date(now - (60 - i) * DAY / 4)
      const nm = s.jordan ? { firstName: 'Jordan', lastName: 'Ellis' } : name()
      const minor = s.kind === 'MINOR'
      const parentName = minor ? `${s.jordan ? 'Robin' : FIRST[(i + 11) % FIRST.length]} ${nm.lastName}` : null
      const parentEmail = minor && s.consent !== 'MISSING' ? `parent.${nm.firstName}.${nm.lastName}.${i}@example.com`.toLowerCase() : null
      const email = minor ? null : `${nm.firstName}.${nm.lastName}.${i}@example.com`.toLowerCase()
      const requestedAt = s.consent === 'PENDING' ? new Date(now - (i % 3 + 1) * DAY) : s.consent === 'CONFIRMED' ? new Date(createdAt.getTime() + 3600_000) : null
      const rawConsent = requestedAt && s.consent === 'PENDING' ? consentTokenFor({ id, consentRequestCount: 1, consentRequestedAt: requestedAt }) : null
      seq++
      await prisma.eventGuest.create({
        data: {
          id, planId: plan.id, ...nm, isMinor: minor, email, phone: minor ? null : `+1 702 555 ${String(1000 + i).slice(-4)}`,
          needs: i % 9 === 0 ? 'Vegetarian' : i % 13 === 0 ? 'Step-free access, please' : null,
          status: s.status, waitlistedAt: s.status === 'WAITLISTED' ? createdAt : null,
          cancelledAt: s.status === 'CANCELLED' ? new Date(now - DAY) : null, cancelledReason: s.status === 'CANCELLED' ? 'Guest cancelled' : null,
          source: s.upload ? 'UPLOAD' : 'SIGNUP', addedById: s.upload ? plan.eventLeadId : null, importBatchId: s.upload ? batch.id : null,
          parentName, parentEmail, parentPhone: minor && parentEmail ? `+1 702 555 ${String(2000 + i).slice(-4)}` : null,
          parentRelationship: s.consent === 'CONFIRMED' ? 'Parent' : null,
          consent: minor ? s.consent! : 'NOT_NEEDED',
          consentRequestedAt: requestedAt, consentRequestCount: requestedAt ? 1 : 0, consentTokenHash: rawConsent ? hashToken(rawConsent) : null,
          consentConfirmedAt: s.consent === 'CONFIRMED' ? new Date(createdAt.getTime() + 2 * 3600_000) : null,
          consentSignature: s.consent === 'CONFIRMED' ? parentName : null,
          pickupName: s.consent === 'CONFIRMED' ? parentName : null,
          photoConsent: s.consent === 'CONFIRMED' ? i % 4 !== 0 : null,
          manageTokenHash: hashToken(placeTokenFor({ id, createdAt })),
          dedupeKey: s.status === 'CANCELLED' ? null : dedupeKey({ isMinor: minor, email, parentEmail, ...nm }),
          changeSeq: seq, createdAt,
        },
      })
      if (rawConsent && !links.consent) links.consent = consentLink(rawConsent)
      if (s.jordan) links.place = placeLink(placeTokenFor({ id, createdAt }))
    }
    // One sign-up group on the waiting list (an adult and their own under-18), at the head of the queue: they move
    // up together, and the adult gets one email with the confirm link for the child (M3, 2026-12-10).
    {
      const at = new Date(now - 30 * DAY)
      const adultId = randomUUID()
      const childId = randomUUID()
      const email = 'morgan.hale.group@example.com'
      seq++
      await prisma.eventGuest.create({
        data: {
          id: adultId, planId: plan.id, firstName: 'Morgan', lastName: 'Hale', isMinor: false, email, status: 'WAITLISTED', waitlistedAt: at,
          source: 'SIGNUP', consent: 'NOT_NEEDED', manageTokenHash: hashToken(placeTokenFor({ id: adultId, createdAt: at })),
          dedupeKey: dedupeKey({ isMinor: false, email, firstName: 'Morgan', lastName: 'Hale' }), changeSeq: seq, createdAt: at,
        },
      })
      seq++
      await prisma.eventGuest.create({
        data: {
          id: childId, planId: plan.id, firstName: 'Riley', lastName: 'Hale', isMinor: true, status: 'WAITLISTED', waitlistedAt: at, source: 'SIGNUP',
          bookedById: adultId, parentName: 'Morgan Hale', parentEmail: email, parentRelationship: 'Parent', consent: 'PENDING',
          manageTokenHash: hashToken(placeTokenFor({ id: childId, createdAt: at })),
          dedupeKey: dedupeKey({ isMinor: true, parentEmail: email, firstName: 'Riley', lastName: 'Hale' }), changeSeq: seq, createdAt: at,
        },
      })
      console.log(`Place link (Morgan Hale, waiting list with Riley): ${placeLink(placeTokenFor({ id: adultId, createdAt: at }))}`)
    }
    await prisma.eventPlan.update({ where: { id: plan.id }, data: { guestSeq: seq } })

    const counts = await prisma.eventGuest.groupBy({ by: ['status'], where: { planId: plan.id }, _count: true })
    console.log('Guests:', counts.map((c) => `${c.status} ${c._count}`).join(', '))
    const reg = counts.find((c) => c.status === 'REGISTERED')?._count ?? 0
    console.log(`Places: ${reg} of ${places} registered (${reg >= places ? 'full, so the waiting list is consistent' : 'NOT FULL: check the sample'})`)
    console.log(`Sign-up page: /event/${SLUG} (needs EVENT_PLANNING on)`)
    console.log(`Consent link (a PENDING under-18): ${links.consent}`)
    console.log(`Place link (Jordan, confirmed): ${links.place}`)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
