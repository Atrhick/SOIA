/**
 * Server-level guest and coach-event checks (SPEC P3-12, P3-14; BUILD-PHASE3.md "Automated"). LOCAL ONLY.
 *
 *   npx tsx scripts/qa/event-guests-check.ts [--base http://localhost:3020]
 *
 * Needs a running dev server, EVENT_PLANNING on, the QA accounts (.env.qa.local) and the seeds:
 * seed-event-plan-sample (+ -people/-budget/-ros), -guests, seed-event-desk-day, seed-coach-event.
 * Signs in over HTTP (NextAuth credentials), no browser. Exit 1 on any failure.
 *
 * Checks:
 * 1. Desk API (GET and sync): 401 with no session; 404 for Mia (under 18) and for a COUNTS adult (the QA coach on
 *    Leadership Summit 2027, who leads Marketing, not a guest team).
 * 2. The desk snapshot for a DESK user (the adult QA ambassador on the desk-test plan) holds no "@".
 * 3. The Guests page HTML for the COUNTS adult holds no guest names.
 * 4. A second coach (QA_COACH2) gets a 404 on the first coach's plan pages and on the set-up page of the first
 *    coach's event, and their /coach/events HTML does not name it (editing is a dialog on that list, so there is
 *    no separate edit route to request).
 * 5. An unapproved coach page at /event/<slug> shows "Coming soon" with no form. If the first coach's event has a
 *    plan, its sign-up is opened (not approved) for the check and put back afterwards.
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { databaseUrl, isLocalDatabase } from '../program-info/db'

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const BASE = arg('base', process.env.QA_BASE_URL || 'http://localhost:3020').replace(/\/$/, '')
const root = resolve(__dirname, '..', '..')

function readEnv(file: string): Record<string, string> {
  try {
    return Object.fromEntries(
      readFileSync(resolve(root, file), 'utf8')
        .split(/\r?\n/)
        .filter((l) => /^\s*[A-Z0-9_]+\s*=/.test(l))
        .map((l) => {
          const [k, ...v] = l.split('=')
          return [k.trim(), v.join('=').trim().replace(/^["']|["']$/g, '')]
        })
    )
  } catch {
    return {}
  }
}

function guard() {
  const url = new URL(databaseUrl())
  const local = ['localhost', '127.0.0.1'].includes(url.hostname) && isLocalDatabase(url.toString(), readEnv('.env').DATABASE_URL ?? null)
  if (!local) {
    console.error('Refusing to run: local database only.')
    process.exit(1)
  }
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
    console.error('Refusing to run: --base must be a localhost URL.')
    process.exit(1)
  }
}

let failures = 0
const ok = (msg: string) => console.log(`  ok   ${msg}`)
const bad = (msg: string) => { failures++; console.log(`  FAIL ${msg}`) }
const check = (cond: boolean, msg: string) => (cond ? ok(msg) : bad(msg))
const skip = (msg: string) => console.log(`  skip ${msg}`)

type Jar = Map<string, string>
function store(jar: Jar, res: Response) {
  const raw = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? []
  for (const c of raw) {
    const [pair] = c.split(';')
    const i = pair.indexOf('=')
    jar.set(pair.slice(0, i).trim(), pair.slice(i + 1))
  }
}
const cookie = (jar: Jar) => Array.from(jar.entries()).map(([k, v]) => `${k}=${v}`).join('; ')

async function signIn(email: string, password: string): Promise<Jar> {
  const jar: Jar = new Map()
  const csrfRes = await fetch(`${BASE}/api/auth/csrf`)
  store(jar, csrfRes)
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string }
  const res = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie(jar) },
    body: new URLSearchParams({ email, password, csrfToken, callbackUrl: `${BASE}/` }).toString(),
  })
  store(jar, res)
  if (!Array.from(jar.keys()).some((k) => k.includes('session-token'))) throw new Error(`Could not sign in as ${email}`)
  return jar
}

async function get(path: string, jar?: Jar, init: RequestInit = {}) {
  const res = await fetch(`${BASE}${path}`, { redirect: 'manual', ...init, headers: { ...(init.headers ?? {}), ...(jar ? { Cookie: cookie(jar) } : {}) } })
  return { status: res.status, text: await res.text() }
}

const syncBody = JSON.stringify({ deviceId: 'qa-check', cursor: null, ops: [] })
const postSync = (planId: string, jar?: Jar) => get(`/api/event-plans/${planId}/desk/sync`, jar, { method: 'POST', body: syncBody, headers: { 'Content-Type': 'application/json' } })

async function main() {
  guard()
  const env = readEnv('.env.qa.local')
  const need = (k: string) => {
    if (!env[k]) throw new Error(`${k} missing in .env.qa.local (run scripts/qa/seed-qa-accounts.ts / seed-coach-event.ts)`)
    return env[k]
  }
  const { prisma } = await import('../../src/lib/prisma')
  try {
    const sample = await prisma.eventPlan.findFirst({ where: { event: { name: 'Leadership Summit 2027' } }, select: { id: true } })
    const deskPlan = await prisma.eventPlan.findFirst({ where: { event: { name: 'Community Meeting (desk test)' } }, select: { id: true } })
    if (!sample) throw new Error('Run scripts/seed-event-plan-sample.ts and seed-event-plan-guests.ts first.')

    const minor = await signIn(need('QA_MINOR_EMAIL'), need('QA_MINOR_PASSWORD'))
    const coach = await signIn(need('QA_COACH_EMAIL'), need('QA_COACH_PASSWORD'))

    console.log('1. Desk API refuses the wrong people')
    for (const planId of [sample.id, deskPlan?.id].filter(Boolean) as string[]) {
      check((await get(`/api/event-plans/${planId}/desk`)).status === 401, `GET desk with no session is 401 (${planId})`)
      check((await postSync(planId)).status === 401, `POST sync with no session is 401 (${planId})`)
      check((await get(`/api/event-plans/${planId}/desk`, minor)).status === 404, `GET desk as Mia is 404 (${planId})`)
      check((await postSync(planId, minor)).status === 404, `POST sync as Mia is 404 (${planId})`)
    }
    check((await get(`/api/event-plans/${sample.id}/desk`, coach)).status === 404, 'GET desk as a COUNTS adult (coach on Leadership Summit) is 404')
    check((await postSync(sample.id, coach)).status === 404, 'POST sync as a COUNTS adult is 404')

    console.log('2. The DESK snapshot holds no "@"')
    if (deskPlan && env.QA_AMBASSADOR_EMAIL) {
      const amb = await signIn(need('QA_AMBASSADOR_EMAIL'), need('QA_AMBASSADOR_PASSWORD'))
      const snap = await get(`/api/event-plans/${deskPlan.id}/desk`, amb)
      check(snap.status === 200, `the DESK user gets the snapshot (status ${snap.status})`)
      check(!snap.text.includes('@'), 'no "@" anywhere in the DESK snapshot')
    } else skip('no desk-test plan (run scripts/seed-event-desk-day.ts)')

    console.log('3. The Guests page for a COUNTS adult holds no guest names')
    const guests = await prisma.eventGuest.findMany({ where: { planId: sample.id }, select: { firstName: true, lastName: true } })
    const page = await get(`/coach/plans/${sample.id}/guests`, coach)
    check(page.status === 200, `the COUNTS adult can open the Guests tab (status ${page.status})`)
    // A guest who shares a full name with a user account (e.g. the seed's "Jordan Ellis") appears legitimately in
    // the page's people pickers ({"name":"…","isMinor":…}). Only occurrences outside those picker entries count.
    const occurrences = (text: string, needle: string) => text.split(needle).length - 1
    const leaked = guests.filter((g) => {
      const n = `${g.firstName} ${g.lastName}`
      // Picker labels may carry a suffix that tells same-name users apart ("Jordan Ellis · Coach · 2").
      const picker = occurrences(page.text, `\\"name\\":\\"${n}\\"`) + occurrences(page.text, `\\"name\\":\\"${n} · `) +
        occurrences(page.text, `"name":"${n}"`) + occurrences(page.text, `"name":"${n} · `) +
        // picker rows also carry the plain name for sentences (A8)
        occurrences(page.text, `\\"plainName\\":\\"${n}\\"`) + occurrences(page.text, `"plainName":"${n}"`)
      return occurrences(page.text, n) > picker
    })
    check(guests.length > 0 && leaked.length === 0, `no guest names in the HTML (${leaked.length} found of ${guests.length})`)

    console.log('4. A second coach cannot reach the first coach’s event')
    const event = await prisma.event.findFirst({ where: { name: 'Coach meetup (coach test)' }, select: { id: true, name: true, plan: { select: { id: true, signupOpen: true, signupSlug: true, signupApprovedAt: true } } } })
    if (!event || !env.QA_COACH2_EMAIL) {
      skip('no coach test event or QA_COACH2 login (run scripts/seed-coach-event.ts)')
    } else {
      const coach2 = await signIn(need('QA_COACH2_EMAIL'), need('QA_COACH2_PASSWORD'))
      check((await get(`/coach/events/${event.id}/plan/new`, coach2)).status === 404, 'set-up page of the first coach’s event is 404')
      const list = await get('/coach/events', coach2)
      check(!list.text.includes(event.name), '/coach/events does not show (or offer to edit) the first coach’s event')
      if (event.plan) {
        for (const sub of ['', '/teams', '/people', '/guests', '/budget']) {
          check((await get(`/coach/plans/${event.plan.id}${sub}`, coach2)).status === 404, `plan page ${sub || '/'} is 404`)
        }
      } else skip('the first coach’s event has no plan yet: plan pages not checked (plan it as the QA coach, then run again)')

      console.log('5. An unapproved coach page shows "Coming soon" and no form')
      if (event.plan) {
        const before = event.plan
        const slug = before.signupSlug ?? 'coach-meetup-coach-test-qa'
        await prisma.eventPlan.update({ where: { id: before.id }, data: { signupOpen: true, signupSlug: slug, signupApprovedAt: null } })
        try {
          const pub = await get(`/event/${slug}`)
          check(pub.status === 200, `/event/${slug} answers (status ${pub.status})`)
          check(pub.text.includes('Coming soon'), 'it says "Coming soon"')
          check(!/<form[\s>]/i.test(pub.text), 'it has no form')
        } finally {
          await prisma.eventPlan.update({
            where: { id: before.id },
            data: { signupOpen: before.signupOpen, signupSlug: before.signupSlug, signupApprovedAt: before.signupApprovedAt },
          })
        }
      } else skip('the first coach’s event has no plan, so it has no sign-up page yet')
    }
  } finally {
    await prisma.$disconnect()
  }
  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.')
  process.exit(failures ? 1 : 0)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
