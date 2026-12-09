/**
 * Safeguarding check: an under-18 ambassador (Mia) and a parent must never be shown another person's email.
 * LOCAL testing only.
 *
 * How to run:
 *   1. npx tsx scripts/qa/seed-qa-accounts.ts and npx tsx scripts/qa/seed-old-minor-thread.ts (once)
 *   2. Start the app, then:
 *        node scripts/qa/email-scan.mjs [--base http://localhost:3000] [--roles MINOR,PARENT] [--out <file.json>]
 *      PW_EXE=<path to chrome> uses a browser you already have instead of `npx playwright install chromium`.
 *
 * For each role it signs in, opens every sidebar link (all sections) plus every message conversation, the
 * "New message" picker and a channel's @mention list, and looks for email addresses in three places:
 *   - the text on the page,
 *   - the HTML sent to the browser (this includes the data handed to client components),
 *   - every response from the app while the page loads (server actions such as the @mention list).
 * Any address other than the viewer's own is a failure. Exit code 1 on any failure or page error.
 * It only reads; the only clicks are "New message", opening a conversation and typing "@" (nothing is sent).
 */
import { chromium } from 'playwright'
import { readFileSync, writeFileSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { tmpdir } from 'os'
import { fileURLToPath } from 'url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..')

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const BASE = arg('base', process.env.QA_BASE_URL || 'http://localhost:3000').replace(/\/$/, '')
const OUT = resolve(arg('out', join(tmpdir(), 'email-scan.json')))
const ROLES = arg('roles', 'MINOR,PARENT').split(',').map((r) => r.trim().toUpperCase())

const env = Object.fromEntries(
  readFileSync(resolve(root, '.env.qa.local'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
)

// Same rule as foreignEmails() in src/lib/messaging/display-name.ts (tested there).
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
// Addresses that are part of the app, not a person (support inbox, sending address, placeholders in forms).
const ALLOWED = [/@nowtransformed\.org$/i, /@example\.(com|org)$/i, /^noreply@/i]
function foreignEmails(text, own) {
  const found = new Set()
  for (const m of text.matchAll(EMAIL_RE)) {
    const e = m[0].toLowerCase()
    if (e === own.toLowerCase() || ALLOWED.some((r) => r.test(e))) continue
    found.add(e)
  }
  return [...found]
}

async function signIn(browser, role) {
  const email = env[`QA_${role}_EMAIL`]
  const password = env[`QA_${role}_PASSWORD`]
  if (!email || !password) throw new Error(`No QA_${role}_EMAIL / QA_${role}_PASSWORD in .env.qa.local`)
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('#email', email)
  await page.fill('#password', password)
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 90_000, waitUntil: 'commit' }),
    page.click('button[type="submit"]'),
  ])
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {})
  return { context, page, email }
}

async function sidebarLinks(page) {
  const links = new Set()
  const collect = async () => {
    const hrefs = await page.$$eval('#dashboard-sidebar nav a[href^="/"]', (as) => as.map((a) => a.getAttribute('href')))
    hrefs.forEach((h) => links.add(h.split('#')[0]))
  }
  await collect()
  const toggles = await page.$$('#dashboard-sidebar nav button[aria-expanded]')
  for (const t of toggles) {
    if ((await t.getAttribute('aria-expanded')) !== 'true') await t.click()
    await page.waitForTimeout(150)
    await collect()
  }
  return [...links].filter((h) => !h.startsWith('/api'))
}

/** Collects the bodies of every same-site text response while `fn` runs. */
async function withResponses(page, fn) {
  const bodies = []
  const onResponse = async (res) => {
    try {
      if (!res.url().startsWith(BASE)) return
      const type = res.headers()['content-type'] || ''
      if (!/text|json|javascript|x-component/.test(type) || /javascript/.test(type)) return
      bodies.push(await res.text())
    } catch {
      /* response gone (navigation); ignore */
    }
  }
  // Server-action replies (POST) are streamed, and the browser often won't hand their body back afterwards,
  // so those are fetched through a route and read before the page gets them.
  const onRoute = async (route) => {
    const req = route.request()
    if (req.method() !== 'POST' || !req.url().startsWith(BASE)) return route.fallback()
    try {
      const res = await route.fetch()
      const body = await res.text()
      bodies.push(body)
      await route.fulfill({ response: res, body })
    } catch {
      await route.fallback().catch(() => {})
    }
  }
  page.on('response', onResponse)
  await page.route('**/*', onRoute)
  try {
    await fn()
    await page.waitForTimeout(400)
  } finally {
    page.off('response', onResponse)
    await page.unroute('**/*', onRoute)
  }
  return bodies
}

async function scan(page, own, label, action) {
  const entry = { page: label }
  try {
    const bodies = await withResponses(page, action)
    entry.landedOn = new URL(page.url()).pathname
    const text = await page.evaluate(() => document.body.innerText)
    const html = await page.content()
    entry.inText = foreignEmails(text, own)
    entry.inHtml = foreignEmails(html, own)
    entry.inResponses = foreignEmails(bodies.join('\n'), own)
  } catch (e) {
    entry.error = String(e && e.message ? e.message : e).slice(0, 200)
  }
  return entry
}

const goto = (page, href) => async () => {
  await page.goto(BASE + href, { waitUntil: 'domcontentloaded', timeout: 90_000 })
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {})
}

const results = { base: BASE, ranAt: new Date().toISOString(), roles: {} }
let failing = 0
const report = (role, e) => {
  const bad = [...new Set([...(e.inText || []), ...(e.inHtml || []), ...(e.inResponses || [])])]
  if (bad.length || e.error) failing++
  const status = e.error ? `ERROR ${e.error}` : bad.length ? `LEAK ${bad.join(', ')}` : 'ok'
  console.log(`${role.padEnd(7)} ${e.page.padEnd(52)} ${status}`)
}

const browser = await chromium.launch({ headless: true, ...(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {}) })
try {
  for (const role of ROLES) {
    const { context, page, email } = await signIn(browser, role)
    const home = new URL(page.url()).pathname
    const links = [...new Set([home, ...(await sidebarLinks(page))])]
    const out = (results.roles[role] = [])
    const push = (e) => {
      out.push(e)
      report(role, e)
    }
    for (const href of links) push(await scan(page, email, href, goto(page, href)))

    // Messages: every conversation, then the "New message" picker.
    const messages = links.find((h) => /\/messages$/.test(h))
    if (messages) {
      await goto(page, messages)()
      const threads = await page.$$('[data-dm-thread]')
      const count = Math.min(threads.length, 10)
      for (let i = 0; i < count; i++) {
        await goto(page, messages)()
        const list = await page.$$('[data-dm-thread]')
        if (!list[i]) break
        push(await scan(page, email, `${messages} (conversation ${i + 1})`, async () => {
          await list[i].click()
          await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {})
          await page.waitForTimeout(800)
        }))
      }
      await goto(page, messages)()
      const newBtn = page.getByRole('button', { name: /new message/i }).first()
      if (await newBtn.count()) {
        push(await scan(page, email, `${messages} (New message picker)`, async () => {
          await newBtn.click()
          await page.waitForTimeout(1500)
        }))
      }
    }

    // Channels: open the first channel and type "@" to load the mention list.
    const channels = links.find((h) => /\/channels$/.test(h))
    if (channels) {
      await goto(page, channels)()
      const first = page.locator('[data-channel-item]').first()
      if (await first.count()) {
        push(await scan(page, email, `${channels} (first channel + @mention list)`, async () => {
          await first.click().catch(() => {})
          await page.waitForTimeout(1500)
          const box = page.locator('textarea').first()
          if (await box.count()) {
            await box.click()
            await box.type('@')
            await page.waitForTimeout(1500)
            await box.fill('')
          }
        }))
      }
    }
    await context.close()
  }
} finally {
  await browser.close()
  writeFileSync(OUT, JSON.stringify(results, null, 2))
  console.log(`\nResults: ${OUT}\nPages with a leak or error: ${failing}`)
}
process.exit(failing > 0 ? 1 : 0)
